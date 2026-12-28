import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { extractInvoice, Invoice, keepMain, OcrLine, OcrResult } from "../src/index";

type Box = [text: string, x0: number, y0: number, x1?: number];
const page = (boxes: Box[], change = (t: string, _pass: number) => t): OcrResult => ({ rotated: 0, sharpness: 200, width: 989, height: 1280, qr: null,
  passes: [0, 1, 2].map((n) => boxes.map(([text, x0, y0, x1]): OcrLine => ({ text: change(text, n), conf: 0.97, x0, y0, x1: x1 ?? x0 + text.length * 8, y1: y0 + 18 }))) });
const COMPANIES = [{ gstin: "32AADCS5616E1ZQ", name: "Synthite" }, { gstin: "32AAFCK3763N1Z9", name: "Intergrow" }];
const read = (...pages: Box[][]) => extractInvoice(pages.map((p) => page(p)), COMPANIES);
const get = (r: Invoice, label: string) => r.details.find((d) => d.label === label);
const value = (r: Invoice, label: string) => get(r, label)?.value;
const everything = (r: Invoice) => JSON.stringify([r.details.map((d) => [d.label, d.value, d.alternatives]), r.otherText]);

const HEAD: Box[] = [["Invoice", 728, 81], ["Acme Traders", 63, 60], ["Invoice Number", 529, 179], ["INV-3337", 686, 179], ["Invoice Date", 529, 227], ["January 25,2026", 685, 227]];
const ITEMS: Box[] = [["Qty", 77, 502], ["Service", 153, 502], ["Rate/Price", 526, 502], ["Sub Total", 765, 502, 830], ["Web Design Secret", 155, 534], ["$85.00", 551, 539], ["$85.00", 785, 539, 831], ["1.00", 89, 540], ["a secret description", 155, 556]];
const TOTALS: Box[] = [["Sub Total", 603, 640], ["$85.00", 785, 640, 831], ["Tax", 635, 664], ["$8.50", 793, 664, 831], ["Total", 627, 688], ["$93.50", 785, 688, 831]];

test("item rows are never read, and the money below them is", () => {
  const r = read([...HEAD, ...ITEMS, ...TOTALS]);
  assert.doesNotMatch(everything(r), /secret/i);
  assert.deepEqual(["Total before tax", "Tax", "Grand total"].map((l) => [value(r, l), get(r, l)?.status]), [["$85.00", "ok"], ["$8.50", "ok"], ["$93.50", "ok"]]);
});
test("a table that runs on to the next page is skipped there too", () => {
  const more: Box[] = [["Another Secret", 155, 100], ["$10.00", 785, 100, 831], ["Hidden Secret", 155, 130], ["$20.00", 785, 130, 831]];
  const r = read([...HEAD, ...ITEMS], [...more, ...TOTALS, ["Bank Name: ANZ", 63, 900]]);
  assert.doesNotMatch(everything(r), /secret/i);
  assert.equal(value(r, "Grand total"), "$93.50"); assert.equal(get(r, "Grand total")?.page, 2);
  assert.equal(value(r, "Bank"), "ANZ");
  // No totals at all: text well below the last row is still read
  const s = read([...HEAD, ...ITEMS, ["Zen Corporation footer", 60, 900]]);
  assert.doesNotMatch(everything(s), /secret/i); assert.match(everything(s), /footer/);
});
test("a page of terms after the table is not mistaken for items", () => {
  assert.match(everything(read([...HEAD, ...ITEMS], [["All goods remain our property", 60, 100], ["until they are paid for", 60, 130]])), /remain our property/);
});

test("money that does not add up needs a check", () => {
  const r = read([...HEAD, ...ITEMS, ...TOTALS.map(([t, ...at]): Box => [t === "$93.50" ? "$98.50" : t, ...at])]);
  for (const l of ["Total before tax", "Tax", "Grand total"]) { assert.equal(get(r, l)?.status, "check", l); assert.match(get(r, l)!.note!, /add up/); }
});
test("freight, discount, round off and two GST lines", () => {
  const money = (rows: [string, string][]) => read([...HEAD, ...rows.flatMap(([l, v], i): Box[] => [[l, 500, 600 + i * 26], [v, 785, 600 + i * 26]])]);
  const a = money([["Taxable Value", "32,042.50"], ["CGST", "801.06"], ["SGST", "801.06"], ["Round Off", "0.38"], ["Grand Total", "33,645.00"]]);
  assert.deepEqual(a.details.filter((d) => d.group === "money").map((d) => [d.label, d.value, d.status]), [["Total before tax", "32,042.50", "ok"], ["CGST", "801.06", "ok"], ["SGST", "801.06", "ok"], ["Round off", "0.38", "ok"], ["Grand total", "33,645.00", "ok"]]);
  const b = money([["SUBTOTAL", "100.00"], ["Discount", "10.00"], ["Shipping & Handling", "50.00"], ["Sales Tax", "9.00"], ["TOTAL DUE", "149.00"]]);
  assert.equal(get(b, "Grand total")?.status, "ok"); assert.equal(value(b, "Freight"), "50.00");
});
test("total quantity is not read", () => {
  const r = read([...HEAD, ...ITEMS, ["Total Quantity", 500, 600], ["309.00 KGS", 785, 600], ["Total", 500, 640], ["9.155MT", 640, 640], ["33,645.00", 785, 640]]);
  assert.doesNotMatch(everything(r), /309|9\.155/); assert.equal(value(r, "Grand total"), "33,645.00");
});

test("labels with the value beside, below or in the same box", () => {
  const r = read([...HEAD, ["Due Date", 529, 251], ["January 31,2026", 684, 251], ["TERMS", 771, 383], ["Due after 30 days", 713, 419], ["SALESPERSON", 199, 383], ["Marie Curie", 105, 419, 289], ["Customer ID:CN0044", 460, 300], ["Tel+49228698629", 68, 1064], ["ACC #12341234", 63, 1100]]);
  assert.deepEqual(["Due date", "Terms", "Salesperson", "Customer ID", "Phone", "Account number"].map((l) => value(r, l)), ["2026-01-31", "Due after 30 days", "Marie Curie", "CN0044", "+49228698629", "12341234"]);
});
test("labels nobody listed are still read", () => {
  const r = read([...HEAD, ["Gate Pass: GP-77", 60, 300], ["Weighbridge Slip:", 60, 340], ["WB 1182", 260, 340]]);
  assert.deepEqual([value(r, "Gate Pass"), value(r, "Weighbridge Slip")], ["GP-77", "WB 1182"]);
});
test("a label is never a value", () => {
  const r = read([...HEAD, ["Delivery Note", 421, 300], ["Mode/Terms of Payment", 666, 300], ["Reference No. & Date.", 419, 326], ["Other References", 672, 326], ["Destination", 671, 426], ["Kadayiruppu", 671, 452], ["Dispatched through", 422, 426], ["Lorry", 424, 452]]);
  assert.deepEqual([value(r, "Destination"), value(r, "Dispatched through")], ["Kadayiruppu", "Lorry"]);
  for (const d of r.details) assert.doesNotMatch(d.value, /Reference|Terms|Delivery/);
});
test("a value that could be beside or below needs a check", () => {
  const r = read([...HEAD, ["Destination", 60, 400], ["Kochi", 200, 400], ["Mumbai", 60, 424]]);
  assert.equal(get(r, "Destination")?.status, "check"); assert.ok(get(r, "Destination")!.alternatives.includes("Mumbai"));
});

test("a value never jumps over another label", () => {
  const r = read([...HEAD, ["Dispatch Doc No,", 419, 376], ["Dispatched through", 422, 402], ["Lorry", 424, 428]]);
  assert.equal(value(r, "Dispatch document"), undefined); assert.equal(value(r, "Dispatched through"), "Lorry");
});
test("a GSTIN that fails its own check digit is never ok", () => {
  assert.equal(get(read([...HEAD, ["Transporter GSTIN: 29AATFK6974E1ZX", 419, 376]]), "Transporter GSTIN")?.status, "check");
  // A 2 that can only be a Z is put right
  assert.equal(value(read([...HEAD, ["Transporter GSTIN: 29AATFK6974E12K", 419, 376]]), "Transporter GSTIN"), "29AATFK6974E1ZK");
});
test("a total with its due date in the label", () => {
  const r = read([...HEAD, ["Subtotal", 709, 871], ["187700", 823, 871], ["Sales Tax", 702, 903], ["18770", 832, 903], ["Total Due By: November 12, 2026", 533, 965, 765], ["206470", 831, 965]]);
  assert.deepEqual([value(r, "Grand total"), get(r, "Grand total")?.status, value(r, "Due date")], ["206470", "ok", "2026-11-12"]);
});
test("addresses, also when the text is lined up on the right", () => {
  const r = read([...HEAD, ["To:", 63, 354], ["Test Business", 63, 373], ["12 Somewhere St", 63, 391], ["Melbourne, VIC 3000", 63, 410], ["test@test.example", 62, 429], ["SHIP TO:", 547, 354, 600], ["Caitlin Roe", 779, 354, 867], ["89 Annfield Rd", 760, 373, 867]]);
  assert.equal(value(r, "Billed to"), "Test Business, 12 Somewhere St, Melbourne, VIC 3000");
  assert.equal(value(r, "Shipped to"), "Caitlin Roe, 89 Annfield Rd");
  assert.equal(value(r, "Email"), "test@test.example");
});
test("the supplier is guessed from the top of the page, never as ok", () => {
  const r = read([...HEAD, ["5 Rue Bader", 63, 80]]);
  assert.deepEqual([r.fields.supplier.value, r.fields.supplier.status], ["Acme Traders", "check"]);
  assert.equal(value(r, "Supplier address"), "5 Rue Bader");
  // Not the customer
  assert.equal(read([["Invoice No. 1213", 545, 152], ["To", 56, 225], ["La Galerie", 57, 243]]).fields.supplier.value, "");
});

test("invoice numbers and dates in the layouts of the samples", () => {
  for (const [t, no] of [["INVOICE#BPXINV-00550", "BPXINV-00550"], ["INVOICE 0012820", "0012820"], ["Invoice # 5512", "5512"], ["Invoice number: NP#00183", "NP#00183"]] as const) {
    const { fields: f } = read([["Acme", 60, 60], [t, 600, 160], ["DATE:23.05.2026", 700, 179]]);
    assert.deepEqual([f.invoiceNo.value, f.invoiceDate.value], [no, "2026-05-23"], t);
  }
  assert.equal(read([["Invoice Note 12345", 60, 60]]).fields.invoiceNo.value, "");
  const { fields: f } = read([["Neid", 60, 60], ["Date", 172, 205], ["October 12,2026", 173, 231]]);
  assert.deepEqual([f.invoiceDate.value, f.invoiceDate.status], ["2026-10-12", "check"]);
});
test("a PO number with letters goes in the PO field, to be checked", () => {
  const r = read([...HEAD, ["P.O. NUMBER", 511, 485], ["BPXPO-00536", 443, 519]]);
  assert.deepEqual([r.fields.poNo.value, r.fields.poNo.status], ["BPXPO-00536", "check"]);
});
test("details missing on page 1 come from later pages, and a different bill inside the file is flagged", () => {
  const r = read([["Acme", 60, 60]], HEAD);
  assert.deepEqual([r.fields.invoiceNo.value, r.fields.invoiceNo.page], ["INV-3337", 2]);
  const s = read(HEAD, HEAD.map(([t, ...at]): Box => [t === "INV-3337" ? "INV-4448" : t, ...at]));
  assert.equal(s.fields.invoiceNo.status, "check"); assert.match(s.fields.invoiceNo.note!, /Page 2/);
});
test("the same detail on several pages is listed once", () => {
  const r = read([...HEAD, ["Phone: +33140260294", 60, 300]], [...HEAD, ["Phone: +33140260294", 60, 300]]);
  assert.equal(r.details.filter((d) => d.label === "Phone").length, 1);
});
test("text that fits nowhere is kept, and nothing is listed twice", () => {
  const r = read([...HEAD, ["Subject to Kochi jurisdiction", 60, 1000], ["Phone: +33140260294", 60, 300]]);
  assert.ok(r.otherText.includes("Subject to Kochi jurisdiction")); assert.doesNotMatch(r.otherText.join(), /3314|INV-3337/);
});

test("reads that differ need a check, with every read offered", () => {
  const r = extractInvoice([page([...HEAD, ["Bank Name: ANZ Bank", 60, 900]], (t, n) => (n === 1 ? t.replace("ANZ", "AMZ") : t))], COMPANIES);
  assert.equal(get(r, "Bank")?.status, "check"); assert.deepEqual(get(r, "Bank")?.alternatives, ["AMZ Bank"]);
});
test("random misreads never give a wrong ok amount", () => {
  let seed = 11; const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let ok = 0;
  for (let i = 0; i < 300; i++) {
    const r = extractInvoice([page([...HEAD, ...ITEMS, ...TOTALS], (t) => (/\$/.test(t) && rnd() < 0.2 ? t.replace(/\d/, () => String(Math.floor(rnd() * 10))) : t))], COMPANIES);
    for (const [l, v] of [["Total before tax", "$85.00"], ["Tax", "$8.50"], ["Grand total", "$93.50"]]) if (get(r, l)?.status === "ok") { ok++; assert.equal(value(r, l), v); }
  }
  assert.ok(ok > 100, `${ok} ok`);
});

test("the real Elma bill: transport and money, no item and no weight", () => {
  const r = extractInvoice([JSON.parse(readFileSync(new URL("./fixtures/elma.json", import.meta.url), "utf8"))], COMPANIES);
  assert.deepEqual(["Destination", "Dispatched through", "Total before tax", "CGST", "SGST", "Round off", "Grand total"].map((l) => value(r, l)), ["Kadayiruppu", "Lorry", "32,042.50", "801.06", "801.06", "0.38", "33,645.00"]);
  assert.doesNotMatch(everything(r), /Wood Chips|9\.155/);
  // These are blank on the bill
  for (const l of ["Reference", "Dispatch document", "Delivery note date"]) assert.equal(value(r, l), undefined, l);
});
test("the real SIMCO bill: no item text, and unproven tax amounts are not ok", () => {
  const r = extractInvoice([JSON.parse(readFileSync(new URL("./fixtures/simco.json", import.meta.url), "utf8"))], COMPANIES);
  assert.equal(value(r, "Payment terms"), "NET45"); assert.doesNotMatch(everything(r), /39219099|309\.00/);
  for (const d of r.details.filter((x) => x.group === "money")) assert.notEqual(d.status, "ok", d.label);
});
test("keepMain leaves only invoice details and contacts, and does not touch the main fields", () => {
  const all = read([...HEAD, ["Due Date", 529, 260], ["January 30,2026", 685, 260], ["PAN: ABCDE1234F", 529, 300], ["Bill To", 63, 200], ["Zen Mills", 63, 226], ...ITEMS, ...TOTALS, ["Bank Name: ANZ", 63, 900], ["Colour code: Blue", 63, 960], ["Thank you for your business", 63, 1100]]);
  for (const g of ["buyer", "money", "bank", "other"]) assert.ok(all.details.some((d) => d.group === g), g);
  const r = keepMain(all);
  assert.deepEqual(r.details.map((d) => [d.label, d.value]), [["Due date", "2026-01-30"], ["PAN", "ABCDE1234F"]]);
  assert.deepEqual(r.otherText, []); assert.deepEqual(r.fields, all.fields);
});
