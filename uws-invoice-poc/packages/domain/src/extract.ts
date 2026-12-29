import { compact, findGstin, parseDate, parseInvoiceNo, parseQuantity, parseVehicle, similarity } from "./formats";
import { readLabels } from "./labels";
import { blockOf, partyHeading, spaceName, tidyPage } from "./tidy";
import { Company, FIELD_KEYS, FieldKey, Fields, OcrLine, OcrResult, WEIGHT_UNITS } from "./types";
import { compactNumber, Read, vote } from "./vote";

/** Printed labels. Listing the ones we don't need stops "OC Number" being taken for "PO Number". */
const LABELS: Record<string, string[]> = {
  invoiceNo: ["Invoice No", "Invoice Number", "Bill No"],
  invoiceDate: ["Invoice Date"],
  dated: ["Dated", "Date"],
  poNo: ["PO Number", "PO No", "Buyers Order No", "Purchase Order No", "Cust Ord No", "Customer Order No"],
  description: ["Description", "Description of Goods"],
  hsn: ["HSN/SAC", "HSN/SAC Code"],
  transporterGstin: ["Transporter GSTIN"],
  other: ["OC Number", "IRN Number", "Ack No", "Ack Date", "OC Date", "PO Date", "Cust Ord Date", "Customer Order Date", "Payment Date", "Vehicle Number",
    "Motor Vehicle No", "E Way Bill", "e-Way Bill No", "Delivery Note", "Delivery Note Date", "Dispatch Doc No", "Quantity",
    "Total Quantity", "Rate", "Amount", "Taxable Amount", "Transporter Name", "Payment Terms"],
};

function labelOf(line: OcrLine): string | null {
  let best = "", score = 0.68;
  for (const [key, names] of Object.entries(LABELS))
    for (const n of names) {
      const s = similarity(line.text, n, score);
      if (s > score) { score = s; best = key; }
    }
  return best || null;
}

const cy = (l: OcrLine) => (l.y0 + l.y1) / 2;
const height = (l: OcrLine) => Math.max(l.y1 - l.y0, 10);

/** Value printed to the right of a label, or just below it. */
function valueFor<T>(label: OcrLine, lines: OcrLine[], parse: (l: OcrLine) => T | null): { line: OcrLine; value: T } | null {
  const h = height(label);
  // Photos are slightly tilted, so two rows can both look "level": height counts for more than distance
  const cost = (l: OcrLine) => l.x0 - label.x1 + 8 * Math.abs(cy(l) - cy(label));
  const right = lines.filter((l) => l !== label && l.x0 > label.x1 - 5 && Math.abs(cy(l) - cy(label)) < 0.75 * h).sort((a, b) => cost(a) - cost(b));
  const below = lines.filter((l) => l !== label && Math.abs(l.x0 - label.x0) < 40 && cy(l) > cy(label) + 0.4 * h && cy(l) - cy(label) < 3 * h).sort((a, b) => cy(a) - cy(b))[0];
  // On a tilted bill two boxes can fit about equally well
  for (const line of [...right.filter((l) => cost(l) - cost(right[0]) < 40), below]) {
    const value = line && parse(line);
    if (value) return { line, value };
  }
  return null;
}

type Reads = Partial<Record<FieldKey, Read>>;

/** An invoice number after its label. Extra words mean nobody can be sure where it ends. */
function invoiceNoIn(text: string): { value: string; doubt?: string } | null {
  const words = text.replace(/\s*([\/\-])\s*/g, "$1").split(/\s+/);
  const whole = /\d/.test(words[0]) ? words[0] : words.join("");
  const no = /^\d{12,}$/.test(compact(whole)) ? null : parseInvoiceNo(whole);
  if (!no) return null;
  const doubt = words.length > 1 || /\d[A-Z]{5,}$/.test(no.value) ? "Check where the number ends" : no.suspicious ? "Financial year looks wrong" : no.repaired ? "Letters were unclear" : undefined;
  return { value: no.value, doubt };
}

function readPass(lines: OcrLine[], companies: Company[]): Reads {
  const out: Reads = {};
  const inside = lines.flatMap((line) => readLabels(line.text).map((v) => ({ ...v, line })));
  // A box that holds its own value is not a heading for the boxes around it
  const full = new Set(inside.filter((v) => /\d/.test(v.value)).map((v) => v.line));
  const tagged = lines.map((line) => ({ line, label: full.has(line) ? null : labelOf(line) }));
  /** Values printed in the same box as their label. */
  const inBox = (key: string, parse: (text: string) => { value: string; doubt?: string } | null): Read[] =>
    inside.filter((v) => v.key === key).flatMap((v) => { const p = parse(v.value); return p ? [{ ...p, conf: v.line.conf * (p.doubt ? 0.8 : 1), line: v.line }] : []; });
  /** The first one, flagged if the bill gives another value for the same thing. */
  const settle = (reads: Read[]): Read | undefined => {
    const others = [...new Set(reads.map((r) => r.value))].filter((v) => v !== reads[0].value);
    return reads[0] && (others.length ? { ...reads[0], others, doubt: "The bill shows more than one" } : reads[0]);
  };
  const labels = (key: string) => tagged.filter((t) => t.label === key).map((t) => t.line);

  // Invoice number, then its date
  let heading: Read | undefined;
  for (const label of labels("invoiceNo")) {
    const hit = valueFor(label, lines, (l) => (/^\d{12,}$/.test(compact(l.text)) ? null : parseInvoiceNo(l.text)));
    if (!hit) continue;
    const { value, repaired, suspicious } = hit.value;
    heading = { value, line: hit.line, conf: hit.line.conf * (suspicious ? 0.5 : 1), doubt: suspicious ? "Financial year looks wrong" : repaired ? "Letters were unclear" : undefined };
    break;
  }
  out.invoiceNo = settle([...inBox("invoiceNo", invoiceNoIn), ...(heading ? [heading] : [])]);
  if (!out.invoiceNo) {
    // "INVOICE 0012820" or "INVOICE#AB-550"
    out.invoiceNo = settle(lines.flatMap((line) => {
      const no = line.text.match(/^\s*(?:tax\s*)?invoice\s*[#:]*\s*(?=\S*\d)([^\s#:]\S*)$/i), v = no && invoiceNoIn(no[1]);
      return v && /[#\s\d]/.test(line.text.replace(/^\s*(?:tax\s*)?invoice/i, "")[0]) ? [{ ...v, conf: line.conf, line }] : [];
    }));
  }
  let invoiceLine = out.invoiceNo?.line;
  if (!invoiceLine) {
    // Label too blurry: look for a number that contains a financial year, such as ABC/26-27/1136
    for (const l of lines) {
      const no = /\d\d-\d\d\/\d{2,}/.test(l.text) ? parseInvoiceNo(l.text) : null;
      if (!no || no.suspicious) continue;
      invoiceLine = l;
      out.invoiceNo = { value: no.value, conf: l.conf * 0.8, line: l, doubt: "Invoice number label was unclear" };
      break;
    }
  }
  const anchor = invoiceLine ? cy(invoiceLine) : 0;
  // Some bills print the number twice, and the date may be beside either one
  const anchors = invoiceLine ? [anchor, ...lines.filter((l) => compact(l.text).includes(compact(out.invoiceNo!.value))).map(cy)] : [];
  const off = (l: OcrLine) => Math.min(Infinity, ...anchors.map((y) => Math.abs(cy(l) - y)));
  const near = (a: OcrLine, b: OcrLine) => off(a) - off(b);
  const dateLabels = labels("invoiceDate").length ? labels("invoiceDate") : labels("dated").sort(near).filter((l) => off(l) < 40).slice(0, 1);
  const dateIn = (text: string) => { const value = parseDate(text.replace(/\s+\d{1,2}:\d{2}.*$/, "")); return value ? { value } : null; };
  out.invoiceDate = settle(inBox("invoiceDate", dateIn));
  // "Dated" alone can belong to anything, so it must be level with the invoice number
  if (!out.invoiceDate && !labels("invoiceDate").length) out.invoiceDate = settle(inBox("dated", dateIn).filter((r) => off(r.line) < 40).sort((a, b) => near(a.line, b.line)).slice(0, 1));
  if (!out.invoiceDate) for (const label of dateLabels) {
    const hit = valueFor(label, lines, (l) => parseDate(l.text));
    if (hit) { out.invoiceDate = { value: hit.value, conf: hit.line.conf, line: hit.line }; break; }
  }
  if (!out.invoiceDate && invoiceLine) {
    const l = lines.filter((x) => parseDate(x.text) && off(x) < 20).sort(near)[0];
    if (l) out.invoiceDate = { value: parseDate(l.text)!, conf: l.conf, line: l, doubt: "Date label was unclear" };
  }

  if (!out.invoiceDate && !labels("invoiceDate").length && labels("dated").length === 1) {
    const hit = valueFor(labels("dated")[0], lines, (l) => parseDate(l.text));
    if (hit) out.invoiceDate = { value: hit.value, conf: hit.line.conf, line: hit.line, doubt: "The bill only says “Date”" };
  }

  // PO number
  const poIn = (text: string) => {
    const t = compact(text.replace(/^(\d{6,12})\s*[\/|,].*$/, "$1")); // "4500055746/14.12.2026" has the date behind it
    return /^\d{6,12}$/.test(t) && !parseDate(text) ? t : null;
  };
  out.poNo = settle(inBox("poNo", (t) => { const value = poIn(t); return value ? { value } : null; }));
  if (!out.poNo) for (const label of labels("poNo")) {
    const hit = valueFor(label, lines, (l) => poIn(l.text));
    if (hit) { out.poNo = { value: hit.value, conf: hit.line.conf, line: hit.line }; break; }
  }
  if (!out.poNo) {
    // Nearly all the sample POs look like this
    out.poNo = settle(lines.flatMap((l) => (l.text.match(/(?<!\d)45\d{8}(?!\d)/g) ?? []).map((value) => ({ value, conf: l.conf, line: l, doubt: "PO label was unclear" }))));
  }

  // Fields with a format of their own, wherever they are printed
  out.vehicleNo = settle(inBox("vehicleNo", (t) => { const value = parseVehicle(t); return value ? { value } : null; }));
  out.ewayBillNo = settle(inBox("ewayBillNo", (t) => {
    const no = compact(t);
    if (/^00\d{12}$/.test(no)) return { value: no.slice(2), doubt: "Printed with 00 in front" };
    return /^\d{12}$/.test(no) ? { value: no } : null;
  }));
  const sellers: Read[] = [];
  const transporterRows = labels("transporterGstin").map(cy);
  for (const l of lines) {
    const vehicle = parseVehicle(l.text);
    if (vehicle && !out.vehicleNo) out.vehicleNo = { value: vehicle, conf: l.conf, line: l };
    if (/^\d{12}$/.test(l.text.trim()) && !out.ewayBillNo) out.ewayBillNo = { value: l.text.trim(), conf: l.conf, line: l };
    const gstin = findGstin(l.text);
    if (!gstin) continue;
    if (companies.some((c) => c.gstin === gstin)) out.buyerGstin ??= { value: gstin, conf: l.conf, line: l };
    else if (!transporterRows.some((y) => Math.abs(y - cy(l)) < height(l)) && blockOf(l, lines) !== "buyer") sellers.push({ value: gstin, conf: l.conf, line: l });
  }
  out.supplierGstin = settle(sellers);

  // Quantity: the one printed most often (item row and total row agree), else the largest
  const quantities = lines.flatMap((l) => { const q = parseQuantity(l.text); return q && WEIGHT_UNITS.includes(q.unit) ? [{ ...q, conf: l.conf, line: l }] : []; });
  const count = (q: { quantity: string }) => quantities.filter((x) => x.quantity === q.quantity).length;
  const q = [...quantities].sort((a, b) => count(b) - count(a) || +b.quantity - +a.quantity)[0];
  if (q) {
    const doubt = quantities.some((x) => x.quantity !== q.quantity) ? "More than one quantity on the bill" : undefined;
    out.quantity = { value: q.quantity, conf: q.conf, line: q.line, doubt };
    out.unit = { value: q.unit, conf: q.conf, line: q.line };
  }

  // Material: first text line under the Description header, left of the HSN column
  const header = labels("description").sort((a, b) => cy(a) - cy(b))[0];
  if (header) {
    const hsn = labels("hsn").find((l) => Math.abs(cy(l) - cy(header)) < 30);
    const line = tagged.filter(({ line: l, label }) => !label && cy(l) > cy(header) + 0.6 * height(header) && cy(l) - cy(header) < 6 * height(header)
      && l.x0 < header.x1 && (!hsn || l.x1 < hsn.x0 + 10) && /[A-Za-z]{4}/.test(l.text)).map((t) => t.line).sort((a, b) => cy(a) - cy(b))[0];
    if (line) out.material = { value: line.text.replace(/^\d+[.\s]+/, "").trim(), conf: line.conf, line };
  }

  // Supplier: the "for <Company>" line above the signature
  const signed = (l: OcrLine) => lines.some((x) => /AUTHORI[SZ]ED|AUTH.{0,4}S[IG]/.test(compact(x.text)) && cy(x) > cy(l) && cy(x) - cy(l) < 130);
  const sign = lines.filter((l) => l.text.length > 7 && (/^[Ff]or\s*[A-Z]/.test(l.text) || (/^[Ff]or\s+[a-z].*[A-Z]/.test(l.text) && signed(l)))).pop();
  if (sign) out.supplier = named(sign.text.replace(/^for\s*/i, ""), sign);
  else {
    // Or the first line under "Consignor"
    const head = lines.find((l) => partyHeading(l) === "seller");
    const name = head && lines.filter((l) => cy(l) > cy(head) + 4 && cy(l) - cy(head) < 3 * height(head) && Math.abs(l.x0 - head.x0) < 40 && /[A-Za-z]{4}/.test(l.text) && !/\d/.test(l.text)).sort((a, b) => cy(a) - cy(b))[0];
    if (name) out.supplier = named(name.text, name);
  }
  function named(text: string, line: OcrLine): Read {
    const value = spaceName(text);
    if (!line.cut) return { value, conf: line.conf, line };
    // Cut off by the edge of the photo: the same name may be whole somewhere else
    const t = compact(value), whole = lines.filter((l) => l !== line && !l.cut && t.length >= 10 && compact(l.text).startsWith(t.slice(0, -1)) && compact(l.text).length <= t.length + 15).map((l) => spaceName(l.text)).sort((a, b) => b.length - a.length)[0];
    return { value: whole ?? value, conf: line.conf, line, doubt: whole && compact(whole) === t ? undefined : "Cut off at the edge of the photo" };
  }
  return out;
}

export function extractFields(page: OcrResult, companies: Company[]): Fields {
  const ocr = tidyPage(page);
  const passes = ocr.passes.map((p) => readPass(p, companies));
  const fields = Object.fromEntries(FIELD_KEYS.map((k) => [k, vote(passes.flatMap((p) => (p[k] ? [p[k]] : [])), ocr, k === "quantity" ? compactNumber : undefined)])) as Fields;

  const qr = ocr.qr;
  if (qr) {
    const fromQr: Partial<Record<FieldKey, string | null | undefined>> = {
      invoiceNo: qr.DocNo, invoiceDate: qr.DocDt && parseDate(qr.DocDt), supplierGstin: qr.SellerGstin, buyerGstin: qr.BuyerGstin,
    };
    for (const [k, value] of Object.entries(fromQr) as [FieldKey, string | null | undefined][])
      if (value) fields[k] = { value, status: "ok", source: "qr", alternatives: [], box: fields[k].box };
  }
  if (fields.buyerGstin.value && !companies.some((c) => c.gstin === fields.buyerGstin.value))
    fields.buyerGstin = { ...fields.buyerGstin, status: "check", note: "Not one of our companies" };
  return fields;
}

export function photoProblem(ocr: OcrResult): string | null {
  const longest = Math.max(...ocr.passes.map((p) => p.length));
  if (longest < 12) return "Hardly any text was found. Fill the screen with the whole bill and try again.";
  if (ocr.sharpness < 60) return "The photo is blurry. Hold the phone steady and take it again.";
  return null;
}
