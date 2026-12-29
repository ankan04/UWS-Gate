import { compact, findGstin, parseDate, parseQuantity, parseVehicle, similarity } from "./formats";
import { beforeTaxOf, parseAmount } from "./items";
import { Company, Detail, DetailGroup, Field, Fields, FieldKey, Invoice, OcrLine, OcrResult } from "./types";
import { extractFields } from "./extract";
import { readLabels } from "./labels";
import { partyHeading, tidyPage } from "./tidy";
import { Read, vote } from "./vote";

/** Reads everything on a bill except the item rows: labels with values, addresses, money, and any text left over. */

type Known = { label: string; group: DetailGroup; field?: FieldKey; money?: Money; date?: boolean };
type Money = "before" | "tax" | "taxTotal" | "charge" | "discount" | "round" | "total" | "skip";
const known = new Map<string, Known>();
const add = (group: DetailGroup, names: Record<string, string>, extra: Partial<Known> = {}) => {
  for (const [label, printed] of Object.entries(names)) for (const n of [label, ...printed.split("|")].filter(Boolean)) known.set(compact(n), { label, group, ...extra });
};
/** Label shown on screen: other ways it is printed. */
add("invoice", { "Invoice number": "Invoice No|Tax Invoice No|Bill No|Bill Number|Inv No" }, { field: "invoiceNo" });
add("invoice", { "Invoice date": "Bill Date|Inv Date|Date of Invoice|Date|Dated|Dt" }, { field: "invoiceDate", date: true });
add("invoice", { "PO number": "PO No|Purchase Order No|Purchase Order Number|Buyers Order No|Buyer Order No|PO Number & Date|PO No & Date|Cust Ord No|Customer Order No|Customer PO No" }, { field: "poNo" });
add("transport", { "Vehicle number": "Vehicle No|Motor Vehicle No|Lorry No|Truck No" }, { field: "vehicleNo" });
add("transport", { "E-way bill number": "E Way Bill No|E Way Bill" }, { field: "ewayBillNo" });
add("invoice", { "Due date": "Payment Date|Payment Due Date|Total Due By", "Order date": "", "PO date": "Cust Ord Date|Customer Order Date", "OC date": "", "Acknowledgement date": "Ack Date", "Delivery note date": "" }, { date: true });
add("invoice", {
  "Order number": "Order No", "OC number": "OC No", "SO number": "SO No", "Customer ID": "Customer No|Customer Number|Client ID", Terms: "", "Payment terms": "Payment Term|Terms of Payment|Mode/Terms of Payment",
  Salesperson: "Sales Person", IRN: "IRN No|IRN Number", "Acknowledgement number": "Ack No", "Place of supply": "", "Reverse charge": "", Reference: "Reference No|Reference No & Date|Ref No",
  "Other references": "", "Delivery note": "Delivery Note No", Instructions: "Special Instructions|Comments or special instructions|Comments", State: "State Name", "Payment status": "",
});
add("transport", { Destination: "", "Dispatched through": "Despatched through", "Dispatch document": "Dispatch Doc No", "LR number": "LR No|Bill of Lading|Bill of Lading/LR-RR No|LR-RR No", "Terms of delivery": "", Transporter: "Transporter Name", "Transporter GSTIN": "", Driver: "Driver Name", "Mode of transport": "" });
add("contact", { Phone: "Tel|Telephone|Ph|Phone No|Mobile|Mobile No|Mob|Contact No", Fax: "Fax No", Email: "E-mail|Email ID", Website: "Web", "Contact person": "", GSTIN: "Buyer GSTIN|Supplier GSTIN|GSTIN/UIN|GST No|GSTIN No", PAN: "PAN No", CIN: "CIN No", TAN: "TAN No", "VAT number": "VAT No|VAT|VAT ID" });
add("other", { "State code": "", FSSAI: "FSSAI No", "Udyam number": "Udyam No", "IEC number": "IEC No", "LUT number": "LUT No", "LUT date": "LUT Dt", "LR date": "LR Dt", "Type of sale": "", Mode: "", "Freight type": "", "Transport by": "" });
add("bank", { Bank: "Bank Name|Name of Bank", "Account number": "Account No|A/c No|Acc No|Acc|Bank Account No", IFSC: "IFSC Code", IBAN: "", SWIFT: "Swift Code|BIC", BSB: "BSB No", Branch: "Branch Name", "Account name": "Account Holder" });
const money = (kind: Money, names: Record<string, string>) => add("money", names, { money: kind });
money("before", { "Total before tax": "Sub Total|Taxable Value|Taxable Amount|Total Taxable Value|Total Taxable Amount|Assessable Value|Total Amount before tax|Net Total" });
money("tax", { CGST: "Output CGST|Add CGST", SGST: "Output SGST|Add SGST|UTGST|SGST/UTGST", IGST: "Output IGST|Add IGST", Cess: "", Tax: "Sales Tax|GST|VAT Amount" });
money("taxTotal", { "Total tax": "Total GST|Total Tax Amount|Tax Amount" });
money("charge", { Freight: "Shipping|Shipping & Handling|Freight Charges|Transport Charges|Delivery Charges", Packing: "Packing Charges|Packing & Forwarding", Insurance: "" });
money("discount", { Discount: "Less Discount" });
money("round", { "Round off": "Rounded Off|Rounding" });
money("total", { "Grand total": "Total|Total Due|Amount Due|Balance Due|Invoice Total|Total Amount|Net Payable|Amount Payable|Invoice Value|Total Invoice Value|Total Amount after tax" });
money("skip", { "Total quantity": "Total Qty|Total Weight|Net Weight|Gross Weight" }); // the item side of the bill

const PARTIES: Record<string, string> = {
  BILLTO: "Billed to", TO: "Billed to", BILLEDTO: "Billed to", BILLING: "Billed to", BUYER: "Billed to", BUYERBILLTO: "Billed to", INVOICETO: "Billed to", CUSTOMER: "Billed to",
  SHIPTO: "Shipped to", SHIPPEDTO: "Shipped to", SHIPPING: "Shipped to", CONSIGNEE: "Shipped to", CONSIGNEESHIPTO: "Shipped to", DELIVERTO: "Shipped to", FROM: "Supplier address",
};
const HEADS: Record<string, string[]> = {
  what: ["Description", "Description of Goods", "Product", "Product Name", "Item", "Item Name", "Service", "Ordered Service", "Particulars", "Material", "Make/Model", "Product Code", "Item No", "HSN/SAC", "HSN/SAC Code", "HSN"],
  many: ["Quantity", "Qty", "Hrs/Qty", "Hours", "Units"], price: ["Rate", "Unit Price", "Item Price", "Price", "Rate/Price", "Per", "UOM"],
  money: ["Amount", "Total", "Sub Total", "Taxable", "Taxable Amount", "Taxable Value", "Line Total", "Value", "Tax Amount"],
};

const cx = (l: OcrLine) => (l.x0 + l.x1) / 2;
const cy = (l: OcrLine) => (l.y0 + l.y1) / 2;
const height = (l: OcrLine) => Math.max(l.y1 - l.y0, 10);
const overlap = (a: OcrLine, b: OcrLine) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
const EMAIL = /[\w.+-]+\s?@\s?[\w-]+(\.[\w-]+)+/, PHONE = /^\+?\(?\d[\d\s()\-]{8,}$/, SITE = /^(https?:\/\/|www\.)\S+$|^[a-z0-9-]{3,}(\.[a-z0-9-]+)*\.(com|in|net|org|de|co|eu|fr|pt)$/i;
const MARK = String.raw`(?:[$€£₹]|RS\.?|INR|USD|EUR|GBP)`;
/** An amount with any currency mark removed. */
const amountIn = (text: string) => parseAmount(text.trim().replace(new RegExp(`^-?${MARK}\\s*`, "i"), "").replace(new RegExp(`\\s*${MARK}$`, "i"), ""));
/** The reader often sees the thousands comma as a point. */
const tidyAmount = (text: string) => text.trim().replace(/[.](?=\d{3}(?:[.,]\d{3})*[.,]\d{2}$)/g, ",");

const lookup = new Map<string, Known | null>();
/** The label a text is, if it is nothing but a label. Short ones must match exactly. */
function labelled(text: string): Known | null {
  const t = compact(text);
  if (!lookup.has(t)) {
    let best = known.get(t) ?? null, score = 0.82;
    if (!best && t.length > 5) for (const [name, k] of known) if (name.length > 5) { const s = similarity(t, name, score); if (s > score) { score = s; best = k; } }
    if (lookup.size > 5000) lookup.clear();
    lookup.set(t, best);
  }
  return lookup.get(t)!;
}
const partyOf = (l: OcrLine) => PARTIES[compact(l.text)] ?? null;

/** "Bank Name: ANZ" or "Tel +49 228": a label and its value in one box. */
function pairIn(text: string): { label: string; value: string } | null {
  const m = text.match(/^\s*([A-Za-z][^:]{1,40}?)\s*:\s*(?!\/\/)(\S.*)$/);
  if (m) return { label: m[1], value: m[2] };
  const n = text.match(/^\s*([A-Za-z][A-Za-z.\/\- ]*?)\s*[#.\-]*\s*([+\d].*)$/);
  const k = n && known.get(compact(n[1]));
  return n && k && !k.money && !k.date ? { label: n[1], value: n[2] } : null;
}
const isHeading = (l: OcrLine) => !l.value && (!!labelled(l.text) || !!partyOf(l) || /:\s*$/.test(l.text) || !!pairIn(l.text));

interface Found { label: string; group: DetailGroup; at: OcrLine; read: Read; money?: Money; amount?: number; field?: FieldKey }
/** A table still open at the end of a page: where its money column is. */
type Open = { x0: number; x1: number } | null;
interface PageRead { found: Found[]; other: OcrLine[]; open: Open; top?: Read }

/** Marks the lines that belong to item tables. */
function itemLines(lines: OcrLine[], open: Open): { inside: Set<OcrLine>; open: Open } {
  const inside = new Set<OcrLine>();
  const isEnd = (l: OcrLine) => { const k = labelled(l.text); return !!k?.money && k.label !== "Total tax"; };
  const kind = (l: OcrLine) => { const t = l.text.replace(/\[.*?\]|\(.*?\)/g, ""); return Object.keys(HEADS).find((k) => HEADS[k].some((h) => (h.length > 5 ? similarity(t, h, 0.8) >= 0.8 : compact(t) === compact(h)))); };
  const heads = lines.flatMap((l) => { const k = kind(l); return k ? [{ l, k }] : []; });
  let from = 0, column = open, first = true;
  while (true) {
    if (!column || !first) {
      const start = heads.filter((h) => cy(h.l) > from).sort((a, b) => cy(a.l) - cy(b.l)).map((h) => heads.filter((x) => Math.abs(cy(x.l) - cy(h.l)) < 32))
        .find((row) => row.some((x) => x.k === "what") && row.some((x) => x.k !== "what") && new Set(row.map((x) => x.l)).size >= 2);
      if (!start) return { inside, open: null };
      const row = start.map((x) => x.l), last = [...row].sort((a, b) => b.x1 - a.x1)[0];
      column = { x0: last.x0, x1: Math.max(last.x1, last.x0 + 60) };
      from = Math.max(...row.map(cy)) + 4;
      const top = Math.min(...row.map(cy)) - 10;
      for (const l of lines) if (cy(l) >= top && cy(l) <= from) inside.add(l);
    }
    const total = lines.filter((l) => cy(l) > from && isEnd(l)).sort((a, b) => cy(a) - cy(b))[0];
    let end: number;
    if (total) end = cy(total) - 0.6 * height(total);
    else {
      // No totals on this page: up to the last amount, and any lines tight below it
      const rows = lines.filter((l) => cy(l) > from && amountIn(l.text) !== null && Math.min(l.x1, column!.x1) - Math.max(l.x0, column!.x0) > 0);
      if (!rows.length) return { inside, open: first && open ? null : column };
      end = Math.max(...rows.map((l) => l.y1));
      for (const l of [...lines].sort((a, b) => cy(a) - cy(b))) if (cy(l) > end && cy(l) - end < 1.4 * height(l)) end = l.y1;
    }
    for (const l of lines) if (cy(l) > from && cy(l) < end) inside.add(l);
    if (!total) return { inside, open: column };
    // A tax summary further down repeats item codes, so its total row goes too
    if (!first) { for (const l of lines) if (Math.abs(cy(l) - cy(total)) < 14 && compact(total.text) === "TOTAL") inside.add(l); }
    from = cy(total); column = null; first = false;
  }
}

function readPage(lines: OcrLine[], open: Open, isFirst: boolean, supplier: string): PageRead {
  const table = itemLines(lines, open);
  const free = lines.filter((l) => !table.inside.has(l) && /[A-Za-z0-9]{2}/.test(l.text)).map((l) => ({ ...l, text: l.text.replace(/：/g, ":") }));
  const used = new Set<OcrLine>(), found: Found[] = [];
  const heading = new Map(free.map((l) => [l, isHeading(l)]));
  const read = (line: OcrLine, value: string, doubt?: string, others?: string[]): Read => ({ value: value.trim(), conf: line.conf, line, doubt, others });
  const push = (k: Known | null, printed: string, at: OcrLine, r: Read) => {
    if (k?.date) { const d = parseDate(r.value); if (d) r = { ...r, value: d }; else if (k.field) return; }
    // The check digit makes small repairs safe
    if (/GSTIN$/.test(k?.label ?? "")) { const g = findGstin(r.value); r = g ? { ...r, value: g } : { ...r, doubt: "Not a valid GSTIN" }; }
    if (k?.money === "skip" || parseQuantity(r.value)) return;
    const label = k?.label ?? "", t = compact(r.value);
    if (/^(Phone|Fax)$/.test(label) && t.replace(/\D/g, "").length < 6) return;
    if ((label === "PAN" && !/^[A-Z]{5}\d{4}[A-Z]$/.test(t)) || (label === "IRN" && !/^[0-9A-F]{64}$/.test(t))) r = { ...r, doubt: `Not a valid ${label}` };
    found.push({ label: k?.label ?? printed.replace(/[\s:.]+$/, "").trim(), group: k?.group ?? "other", field: k?.field, at, read: r });
  };

  // Address blocks: lines close together under a heading, lined up left or right
  const block = (start: OcrLine | undefined, label: string, at: OcrLine) => {
    const parts: OcrLine[] = [];
    for (let l = start; l; ) {
      parts.push(l);
      const prev: OcrLine = l, first = parts[0];
      l = free.filter((x) => cy(x) > cy(prev) + 5 && cy(x) - cy(prev) < 2.3 * height(prev) && !used.has(x) && (Math.abs(x.x0 - first.x0) < 25 || Math.abs(x.x0 - at.x0) < 15 || Math.abs(x.x1 - first.x1) < 25)).sort((a, b) => cy(a) - cy(b))[0];
      if (l && (heading.get(l) || EMAIL.test(l.text) || PHONE.test(l.text) || SITE.test(l.text) || findGstin(l.text) || parts.length >= 7)) l = undefined;
    }
    if (!parts.length) return;
    parts.forEach((p) => used.add(p));
    const line = { ...parts[0], x0: Math.min(...parts.map((p) => p.x0)), x1: Math.max(...parts.map((p) => p.x1)), y1: parts[parts.length - 1].y1, conf: Math.min(...parts.map((p) => p.conf)) };
    found.push({ label, group: label === "Supplier address" ? "supplier" : "buyer", at, read: read(line, parts.map((p) => p.text.replace(/[,\s]+$/, "")).join(", ")) });
  };
  for (const l of free) {
    const label = partyOf(l);
    if (!label) continue;
    used.add(l);
    const plain = (x: OcrLine) => x !== l && !heading.get(x) && !used.has(x);
    const below = free.filter((x) => plain(x) && cy(x) > cy(l) + 5 && cy(x) - cy(l) < 2.6 * height(l) && (Math.abs(x.x0 - l.x0) < 30 || (x.x0 > l.x0 && x.x0 - l.x1 < 15))).sort((a, b) => cy(a) - cy(b))[0];
    const right = free.filter((x) => plain(x) && x.x0 > l.x1 && Math.abs(cy(x) - cy(l)) < 0.6 * height(l)).sort((a, b) => a.x0 - b.x0)[0];
    block(below ?? right, label, l);
  }

  /** The value sits right under a heading of its own, as in a grid, so it is not for the label to its left. */
  const taken = (x: OcrLine, l: OcrLine) => free.some((h) => h !== l && h.x0 > l.x1 && heading.get(h) && !pairIn(h.text) && Math.abs(h.x0 - x.x0) < 40 && cy(x) - cy(h) > 0.4 * height(h) && cy(x) - cy(h) < 1.9 * height(h));
  for (const l of free) {
    if (used.has(l) || l.value) continue;
    const pair = labelled(l.text) ? null : pairIn(l.text);
    const k = labelled(pair ? pair.label : l.text);
    if (pair) {
      if (k?.money) continue; // needs an amount of its own, below
      used.add(l); push(k, pair.label, l, read(l, pair.value)); continue;
    }
    if (k?.money || (!k && !/[A-Za-z]{2}.*:\s*$/.test(l.text))) continue;
    used.add(l);
    if (k?.field && k.field !== "poNo") continue; // read with its own rules in extract.ts
    const plain = (x: OcrLine) => x !== l && !heading.get(x) && !used.has(x);
    const right = free.filter((x) => plain(x) && !taken(x, l) && x.x0 > l.x1 - 5 && x.x0 - l.x1 < 350 && Math.abs(cy(x) - cy(l)) < 0.7 * height(l)).sort((a, b) => a.x0 - b.x0)[0];
    const below = free.filter((x) => plain(x) && cy(x) > cy(l) + 0.4 * height(l) && cy(x) - cy(l) < 3 * height(l) && (Math.abs(x.x0 - l.x0) < 40 || overlap(x, l) > 0)).sort((a, b) => cy(a) - cy(b))[0];
    // Something between the label and the value beside it means that value may be another label's
    // A label in between owns whatever is under it
    const blocked = below && free.some((x) => x !== l && heading.get(x) && cy(x) > cy(l) + 0.4 * height(l) && cy(x) < cy(below) - 2 && overlap(x, l) > 0);
    const hit = right ?? (blocked ? undefined : below);
    if (!hit) continue;
    used.add(hit);
    const both = right && below && !blocked && Math.abs(below.x0 - l.x0) < 40 && cy(below) - cy(l) < 1.8 * height(l);
    push(k, l.text, l, read(hit, hit.text, both ? "Could be beside or below its label" : undefined, both ? [below.text] : undefined));
  }

  // Money: exactly one amount level with the label
  const amounts = free.flatMap((l) => { const v = amountIn(l.text); return v === null || used.has(l) ? [] : [{ l, v }]; });
  for (const l of free) {
    const pair = labelled(l.text) ? null : pairIn(l.text), due = /^(TOTAL|AMOUNT|BALANCE)DUEBY/.test(compact(l.text)), k = due ? known.get("TOTALDUE") : labelled(pair ? pair.label : l.text);
    if (!k?.money) continue;
    used.add(l);
    if (k.money === "skip") { free.filter((x) => Math.abs(cy(x) - cy(l)) < 0.7 * height(l) && x.x0 > l.x1).forEach((x) => used.add(x)); continue; }
    const own = pair && !due ? amountIn(pair.value) : null;
    const level = amounts.filter((a) => a.l.x0 > l.x1 - 5 && Math.abs(cy(a.l) - cy(l)) < 0.7 * height(l));
    const under = amounts.filter((a) => cy(a.l) > cy(l) + 5 && cy(a.l) - cy(l) < 2.2 * height(l) && overlap(a.l, l) > 0);
    const hit = own !== null ? { l, v: own } : level.length === 1 ? level[0] : !level.length && under.length === 1 ? under[0] : null;
    if (!hit) continue;
    used.add(hit.l);
    free.filter((x) => Math.abs(cy(x) - cy(l)) < 0.7 * height(l) && x.x0 > l.x1 && parseQuantity(x.text)).forEach((x) => used.add(x));
    const doubt = own === null && !level.length ? "Check that this amount belongs to this label" : undefined;
    found.push({ label: k.label, group: "money", at: l, money: k.money, amount: hit.v, read: read(hit.l, tidyAmount(own !== null ? pair!.value : hit.l.text), doubt) });
  }
  if (!found.some((f) => f.money === "before")) {
    // Some bills give it only in the tax summary
    const v = beforeTaxOf(lines), line = v === undefined ? undefined : lines.filter((l) => amountIn(l.text) === v).pop();
    if (line) found.push({ label: "Total before tax", group: "money", at: line, money: "before", amount: v, read: read(line, tidyAmount(line.text)) });
  }

  for (const l of free) {
    if (used.has(l)) continue;
    const label = EMAIL.test(l.text) ? "Email" : SITE.test(l.text.trim()) ? "Website" : PHONE.test(l.text.trim()) && !parseDate(l.text) && /[+\s()\-]/.test(l.text.trim()) ? "Phone" : null;
    if (label) { used.add(l); found.push({ label, group: "contact", at: l, read: read(l, label === "Email" ? l.text.match(EMAIL)![0].replace(/\s/g, "") : l.text) }); }
  }

  // The supplier's name is usually the first plain words on the page, above any customer block
  const firstParty = Math.min(...free.filter((l) => partyOf(l) && partyOf(l) !== "Supplier address").map(cy), 450);
  const name = isFirst && free.filter((l) => !used.has(l) && cy(l) < firstParty + 10 && (!supplier || similarity(l.text, supplier) >= 0.6) && /[A-Za-z]{4}/.test(l.text) && !/\d|@/.test(l.text) && !/^(TAX|E|GST|SALES|PROFORMA|COMMERCIAL)?INVOICE|ORIGINAL|DUPLICATE|RECIPIENT|^PAGE/.test(compact(l.text)) && !heading.get(l)).sort((a, b) => cy(a) - cy(b))[0];
  let top: Read | undefined;
  if (name) {
    top = read(name, name.text, "Guessed from the top of the bill"); used.add(name);
    if (!found.some((f) => f.label === "Supplier address")) {
      const next = free.filter((x) => !used.has(x) && !heading.get(x) && /\d|,/.test(x.text) && cy(x) > cy(name) + 5 && cy(x) - cy(name) < 3.5 * height(name) && Math.abs(x.x0 - name.x0) < 30).sort((a, b) => cy(a) - cy(b))[0];
      block(next, "Supplier address", name);
    }
  }
  return { found, other: free.filter((l) => !used.has(l)), open: table.open, top };
}

/** Puts the same detail from each read of the page together. */
function group(reads: Found[][]): Found[][] {
  const groups: Found[][] = [];
  for (const [n, read] of reads.entries()) for (const f of read) {
    const fits = groups.filter((g) => !read.some((x) => x !== f && g.includes(x)) && Math.abs(cy(g[0].at) - cy(f.at)) < 25 && Math.abs(g[0].at.x0 - f.at.x0) < 60
      && (g[0].label === f.label || (g[0].group === "other" && similarity(g[0].label, f.label) >= 0.7)));
    const best = fits.sort((a, b) => Math.abs(cy(a[0].at) - cy(f.at)) - Math.abs(cy(b[0].at) - cy(f.at)))[0];
    if (best && n) best.push(f); else groups.push([f]);
  }
  return groups;
}

type Draft = Detail & { money?: Money; amount?: number; field?: FieldKey };

/** Money is trusted only if it adds up: total before tax, plus tax and charges, is the grand total. */
function checkMoney(all: Draft[]) {
  const list = all.filter((d) => d.money), of = (k: Money) => list.filter((d) => d.money === k);
  const totals = of("total").sort((a, b) => b.amount! - a.amount!), before = of("before");
  const say = (note: string) => { for (const d of list) if (d.status === "ok" || d.note === undefined) { d.status = "check"; d.note = note; } };
  for (const d of totals.slice(1)) if (d.amount !== totals[0].amount) { d.label = "Other total"; }
  if (!totals.length || before.length !== 1 || !(of("tax").length || of("taxTotal").length)) return say("Could not be proven by adding up the bill");
  const sum = (k: Money) => of(k).reduce((s, d) => s + d.amount!, 0);
  const taxes = [sum("tax"), sum("taxTotal")].filter((t, i) => of(i ? "taxTotal" : "tax").length);
  const fits = taxes.some((t) => [1, -1].some((sign) => Math.abs(before[0].amount! + t + sum("charge") - sum("discount") + sign * sum("round") - totals[0].amount!) < 0.011));
  if (!fits) return say("The amounts on the bill do not add up");
  if (taxes.length === 2 && Math.abs(taxes[0] - taxes[1]) > 0.011) say("The amounts on the bill do not add up");
}

const ORDER: DetailGroup[] = ["supplier", "buyer", "invoice", "transport", "money", "bank", "contact", "other"];

/** Everything on the bill except its items. */
export function extractInvoice(scanned: OcrResult[], companies: Company[]): Invoice {
  const pages = scanned.map(tidyPage);
  const each = pages.map((p) => extractFields(p, companies));
  const fields = { ...each[0] };
  each.forEach((f, i) => { if (i) for (const k of Object.keys(f) as FieldKey[]) if (!fields[k].value && f[k].value) fields[k] = { ...f[k], page: i + 1 }; });
  // A file can hold more than one bill
  each.forEach((f, i) => {
    const no = f.invoiceNo.value;
    if (i && no && !f.invoiceNo.note && compact(no) !== compact(fields.invoiceNo.value)) fields.invoiceNo = { ...fields.invoiceNo, status: "check", note: `Page ${i + 1} shows ${no}. Is this more than one bill?`, alternatives: [...new Set([...fields.invoiceNo.alternatives, no])] };
  });

  const drafts: Draft[] = [], otherText: string[] = [];
  const open: Open[] = [];
  pages.forEach((page, p) => {
    const reads = page.passes.map((lines, n) => { const r = readPage(lines, open[n] ?? null, !p, fields.supplier.value); open[n] = r.open; return r; });
    const top = reads.flatMap((r) => r.top ?? []);
    if (!p && !fields.supplier.value && top.length) fields.supplier = vote(top, page);
    for (const g of group(reads.map((r) => r.found))) {
      const isMoney = g[0].group === "money";
      const field: Field = vote(g.map((f) => f.read), page, isMoney ? (s) => String(amountIn(s)) : undefined);
      if (!field.value) continue;
      const label = g.map((f) => f.label).sort((a, b) => g.filter((f) => f.label === b).length - g.filter((f) => f.label === a).length)[0];
      drafts.push({ ...field, label, group: g[0].group, page: p + 1, money: g[0].money, amount: isMoney ? amountIn(field.value) ?? undefined : undefined, field: g[0].field });
    }
    const shown = compact([...Object.values(fields).map((f) => f.value), ...drafts.map((d) => d.value)].join("|"));
    for (const l of [...(reads[0]?.other ?? []), ...(reads[0]?.top ? [reads[0].top.line] : [])].sort((a, b) => cy(a) - cy(b) || cx(a) - cx(b)))
      if (!shown.includes(compact(l.text)) && !parseQuantity(l.text) && !isCore(l.text, fields) && !otherText.includes(l.text)) otherText.push(l.text.trim());
  });

  const po = drafts.find((d) => d.field === "poNo" && /\d/.test(d.value) && /^[A-Z0-9\/\-]{4,20}$/i.test(d.value) && !parseDate(d.value));
  if (po && !fields.poNo.value) { const { value, box, source, alternatives, page } = po; fields.poNo = { value, box, source, alternatives, page, status: "check", note: "Not the usual kind of PO number" }; }

  const seen = new Set<string>(), details = drafts.filter((d) => {
    const key = `${d.label}|${d.money ? d.amount : compact(d.value)}`, core = d.field ?? (d.label === "GSTIN" ? "supplierGstin" : undefined);
    if (seen.has(key) || (core && (compact(fields[core].value) === compact(d.value) || (d.field && fields[core].value)))) return false;
    if (d.label === "GSTIN" && [fields.buyerGstin.value, fields.supplierGstin.value].includes(findGstin(d.value) ?? "-")) return false;
    // The same address glued to other words
    if (d.label === "Email" && drafts.some((x) => x !== d && x.label === "Email" && x.value.length < d.value.length && d.value.endsWith(x.value))) return false;
    seen.add(key); return true;
  });
  checkMoney(details);
  details.sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group));
  return { fields, otherText, details: details.map(({ money: _m, amount: _a, field: _f, ...d }) => d) };
}

/** Kept unless everything is asked for. */
const KEPT: readonly DetailGroup[] = ["invoice", "contact"];
/** Drops addresses, transport, money, bank details, unknown labels and leftover text. */
export const keepMain = (invoice: Invoice): Invoice => ({ ...invoice, details: invoice.details.filter((d) => KEPT.includes(d.group)), otherText: [] });

/** Already shown as one of the main details. */
const isCore = (text: string, f: Fields) => {
  const date = parseDate(text), t = compact(text);
  const inBox = readLabels(text).some((v) => { const x = parseDate(v.value); return !!x && x === f.invoiceDate.value; });
  return inBox || /^(TAX|E)?INVOICE$/.test(t) || !!labelled(text) || (!!date && date === f.invoiceDate.value) || (parseVehicle(text) ?? "-") === f.vehicleNo.value || [findGstin(text)].some((g) => !!g && (g === f.supplierGstin.value || g === f.buyerGstin.value))
    || [f.invoiceNo.value, f.supplier.value, f.poNo.value, f.vehicleNo.value, f.ewayBillNo.value].some((v) => compact(v).length >= 4 && t.includes(compact(v)));
};
