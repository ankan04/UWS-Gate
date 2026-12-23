import { compact, findGstin, parseDate, parseInvoiceNo, parseQuantity, parseVehicle, similarity } from "./formats";
import { Company, Field, FIELD_KEYS, FieldKey, Fields, OcrLine, OcrResult } from "./types";

/** Printed labels. Listing the ones we don't need stops "OC Number" being taken for "PO Number". */
const LABELS: Record<string, string[]> = {
  invoiceNo: ["Invoice No", "Invoice Number", "Bill No"],
  invoiceDate: ["Invoice Date"],
  dated: ["Dated"],
  poNo: ["PO Number", "PO No", "Buyers Order No", "Purchase Order No"],
  description: ["Description", "Description of Goods"],
  hsn: ["HSN/SAC", "HSN/SAC Code"],
  transporterGstin: ["Transporter GSTIN"],
  other: ["OC Number", "IRN Number", "Ack No", "Ack Date", "OC Date", "PO Date", "Payment Date", "Vehicle Number",
    "Motor Vehicle No", "E Way Bill", "e-Way Bill No", "Delivery Note", "Delivery Note Date", "Dispatch Doc No", "Quantity",
    "Total Quantity", "Rate", "Amount", "Taxable Amount", "Transporter Name", "Payment Terms"],
};

function labelOf(line: OcrLine): string | null {
  let best = "", score = 0.68;
  for (const [key, names] of Object.entries(LABELS))
    for (const n of names) {
      const s = similarity(line.text, n);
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
  const right = lines.filter((l) => l !== label && l.x0 > label.x1 - 5 && Math.abs(cy(l) - cy(label)) < 0.75 * h).sort((a, b) => cost(a) - cost(b))[0];
  const below = lines.filter((l) => l !== label && Math.abs(l.x0 - label.x0) < 40 && cy(l) > cy(label) + 0.4 * h && cy(l) - cy(label) < 3 * h).sort((a, b) => cy(a) - cy(b))[0];
  for (const line of [right, below]) {
    const value = line && parse(line);
    if (value) return { line, value };
  }
  return null;
}

interface Read { value: string; conf: number; line: OcrLine; doubt?: string }
type Reads = Partial<Record<FieldKey, Read>>;

function readPass(lines: OcrLine[], companies: Company[]): Reads {
  const out: Reads = {};
  const tagged = lines.map((line) => ({ line, label: labelOf(line) }));
  const labels = (key: string) => tagged.filter((t) => t.label === key).map((t) => t.line);

  // Invoice number, then its date
  let invoiceLine: OcrLine | undefined;
  for (const label of labels("invoiceNo")) {
    const hit = valueFor(label, lines, (l) => (/^\d{12,}$/.test(compact(l.text)) ? null : parseInvoiceNo(l.text)));
    if (!hit) continue;
    invoiceLine = hit.line;
    const { value, repaired, suspicious } = hit.value;
    out.invoiceNo = { value, line: hit.line, conf: hit.line.conf * (suspicious ? 0.5 : 1), doubt: suspicious ? "Financial year looks wrong" : repaired ? "Letters were unclear" : undefined };
    break;
  }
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
  const near = (a: OcrLine, b: OcrLine) => Math.abs(cy(a) - anchor) - Math.abs(cy(b) - anchor);
  const dateLabels = labels("invoiceDate").length ? labels("invoiceDate") : labels("dated").sort(near).filter((l) => invoiceLine && Math.abs(cy(l) - anchor) < 40).slice(0, 1);
  for (const label of dateLabels) {
    const hit = valueFor(label, lines, (l) => parseDate(l.text));
    if (hit) { out.invoiceDate = { value: hit.value, conf: hit.line.conf, line: hit.line }; break; }
  }
  if (!out.invoiceDate && invoiceLine) {
    const l = lines.filter((x) => parseDate(x.text) && Math.abs(cy(x) - anchor) < 20).sort(near)[0];
    if (l) out.invoiceDate = { value: parseDate(l.text)!, conf: l.conf, line: l, doubt: "Date label was unclear" };
  }

  // PO number
  for (const label of labels("poNo")) {
    const hit = valueFor(label, lines, (l) => { const t = compact(l.text); return /^\d{6,12}$/.test(t) ? t : null; });
    if (hit) { out.poNo = { value: hit.value, conf: hit.line.conf, line: hit.line }; break; }
  }
  if (!out.poNo) {
    const l = lines.find((x) => /^45\d{8}$/.test(x.text.trim())); // both sample POs look like this
    if (l) out.poNo = { value: l.text.trim(), conf: l.conf, line: l, doubt: "PO label was unclear" };
  }

  // Fields with a format of their own, wherever they are printed
  const transporterRows = labels("transporterGstin").map(cy);
  for (const l of lines) {
    const vehicle = parseVehicle(l.text);
    if (vehicle && !out.vehicleNo) out.vehicleNo = { value: vehicle, conf: l.conf, line: l };
    if (/^\d{12}$/.test(l.text.trim()) && !out.ewayBillNo) out.ewayBillNo = { value: l.text.trim(), conf: l.conf, line: l };
    const gstin = findGstin(l.text);
    if (!gstin) continue;
    if (companies.some((c) => c.gstin === gstin)) out.buyerGstin ??= { value: gstin, conf: l.conf, line: l };
    else if (!transporterRows.some((y) => Math.abs(y - cy(l)) < height(l))) out.supplierGstin ??= { value: gstin, conf: l.conf, line: l };
  }

  // Quantity: the one printed most often (item row and total row agree), else the largest
  const quantities = lines.flatMap((l) => { const q = parseQuantity(l.text); return q ? [{ ...q, conf: l.conf, line: l }] : []; });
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
  const sign = lines.filter((l) => /^for\s*[A-Z]/i.test(l.text) && /^[Ff]or\s*[A-Z]/.test(l.text) && l.text.length > 7).pop();
  if (sign) out.supplier = { value: sign.text.replace(/^for\s*/i, "").trim(), conf: sign.conf, line: sign };
  return out;
}

const empty = (): Field => ({ value: "", status: "missing", source: "none", alternatives: [] });

/** Combine the reads from each pass. A field is "ok" only when every read agrees. */
function vote(reads: Read[], ocr: OcrResult): Field {
  if (!reads.length) return empty();
  const groups = new Map<string, Read[]>();
  for (const r of reads) groups.set(compact(r.value), [...(groups.get(compact(r.value)) ?? []), r]);
  const weight = (g: Read[]) => g.reduce((s, r) => s + r.conf, 0);
  const ranked = [...groups.values()].sort((a, b) => weight(b) - weight(a));
  // Same characters, but one read kept the spaces between words
  const show = (g: Read[]) => g.map((r) => r.value).sort((a, b) => b.length - a.length)[0];
  const doubt = ranked[0].every((r) => r.doubt) ? ranked[0][0].doubt : undefined;
  const note = doubt ?? (ranked.length > 1 ? "Read differently each time" : reads.length < 2 ? "Read only once" : undefined);
  const { x0, y0, x1, y1 } = ranked[0][0].line;
  const box = { x: x0 / ocr.width, y: y0 / ocr.height, w: (x1 - x0) / ocr.width, h: (y1 - y0) / ocr.height };
  return { box, value: show(ranked[0]), status: note ? "check" : "ok", source: "ocr", note, alternatives: ranked.slice(1).map(show) };
}

export function extractFields(ocr: OcrResult, companies: Company[]): Fields {
  const passes = ocr.passes.map((p) => readPass(p, companies));
  const fields = Object.fromEntries(FIELD_KEYS.map((k) => [k, vote(passes.flatMap((p) => (p[k] ? [p[k]] : [])), ocr)])) as Fields;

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
