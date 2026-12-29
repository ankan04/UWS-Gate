import { compact } from "./formats";
import { labelAt } from "./labels";
import { OcrLine, OcrResult } from "./types";

/** The reader often puts two things in one box: "5204603674Date:26.12.2026". These rules take them apart. */

/** Too common to be a label unless a value ends right before them: "Quote Date:" is not "Date:". */
const COMMON = new Set(["DATE", "DATED", "DT"]);
const INNER = new Set(["DATE", "DATED", "DT", "EMAIL", "EMAILID", "WEB", "WEBSITE", "PH", "PHONE", "TEL", "MOB", "MOBILE", "FAX", "GSTIN", "GSTINNO", "GSTINUIN", "PAN", "PANNO", "CIN", "CINNO", "TANNO", "TAN",
  "STATE", "STATECODE", "UDYAMNO", "IECNO", "FSSAI", "FSSAINO", "LUTNO", "LUTDT", "LRDT", "IRN", "INVOICENO", "INVOICEDATE", "EWAYBILLNO", "VEHICLENO", "PONO", "DUEDATE"]);

/** Where a new label starts inside a text that already holds a value. */
function innerLabel(text: string): number {
  for (let colon = text.indexOf(":"); colon > 0; colon = text.indexOf(":", colon + 1)) {
    let best = -1;
    for (let i = colon - 1; i > 0 && colon - i <= 16; i--) {
      if (!/[A-Za-z]/.test(text[i]) || !INNER.has(compact(text.slice(i, colon)))) continue;
      const before = text.slice(0, i).trimEnd();
      if (COMMON.has(compact(text.slice(i, colon))) ? /\d$/.test(before) : /[:\d]/.test(before)) best = i;
    }
    if (best > 0) return best;
  }
  return -1;
}
/** Where a heading starts that is stuck to the end of something else: "2026-2027Invoice No.", or "e-Way Bill No.Dated". */
function endLabel(text: string): number {
  const first = labelAt(text), rest = first && text.slice(first.end).replace(/^[\s.:]+/, "");
  if (rest) { const next = labelAt(rest); if (next && !/[A-Za-z0-9]/.test(rest.slice(next.end))) return text.length - rest.length; }
  for (let i = 3; i <= text.length - 8; i++) {
    if (!/[a-z\d)]/.test(text[i - 1]) || !/[A-Z]/.test(text[i])) continue;
    const l = labelAt(text.slice(i));
    if (l && l.size >= 8 && !/[A-Za-z0-9]/.test(text.slice(i + l.end))) return i;
  }
  return -1;
}
/** "51212971577928-Dec-26" is an e-way bill number and a date. */
const numberThenDate = (text: string) => (/^\d{12}\s*\d{1,2}[-\s][A-Za-z]{3}[-\s]\d{2,4}$/.test(text) ? 12 : -1);

function split(line: OcrLine): OcrLine[] {
  const whole = line.text.replace(/：/g, ":"), text = whole.replace(/^\s*[:.]\s*(?=\S)/, "").trim();
  const at = [innerLabel(text), endLabel(text), numberThenDate(text)].filter((i) => i > 0).sort((a, b) => a - b)[0];
  if (!at) return [/^\s*:\s*\S/.test(whole) ? { ...line, text, value: true } : { ...line, text }];
  const x = Math.round(line.x0 + ((line.x1 - line.x0) * at) / text.length);
  return [...split({ ...line, text: text.slice(0, at).replace(/[\s|,;\/]+$/, ""), x1: x - 2 }), ...split({ ...line, text: text.slice(at), x0: x + 2 })];
}

const done = new WeakSet<OcrResult>();
/** The same page with one thing in each box. */
export function tidyPage(page: OcrResult): OcrResult {
  if (done.has(page)) return page;
  const out = { ...page, passes: page.passes.map((lines) => lines.flatMap(split)) };
  done.add(out);
  return out;
}

const PARTY = /BILL(ED)?TO|SH[IL]?P(PED)?TO|CONSIGNEE|RECEIVER|BUYER|INVOICETO|DELIVERTO|CUSTOMERDETAILS/, SELLER = /CONSIGNOR|SELLER|INVOICEFROM|SOLDBY|DETAILSOFSUPPLIER/;
const cy = (l: OcrLine) => (l.y0 + l.y1) / 2;
/** Whether a line starts the block for the buyer or for the seller. */
export function partyHeading(l: OcrLine): "buyer" | "seller" | null {
  const t = compact(l.text);
  if (t.length > 40 || /ORDER|ORIGINAL|DUPLICATE|TRIPLICATE|COPY|GSTIN|PAN/.test(t)) return null;
  return SELLER.test(t) ? "seller" : PARTY.test(t) ? "buyer" : null;
}
/** Whose block a line is in: the nearest heading above it in the same column. */
export function blockOf(line: OcrLine, lines: OcrLine[]): "buyer" | "seller" | null {
  const above = lines.filter((h) => partyHeading(h) && cy(h) < cy(line) && cy(line) - cy(h) < 260 && Math.min(h.x1, line.x1) - Math.max(h.x0, line.x0) > 0).sort((a, b) => cy(b) - cy(a))[0];
  return above ? partyHeading(above) : null;
}
/** "INDUSTRIESPRIVATE LIMITED": the reader drops spaces. */
export const spaceName = (s: string) => [/([A-Za-z.])(LIMITED|LTD)(?![a-z])/gi, /([A-Za-z.])(PRIVATE|PVT)(?![a-z])/gi]
  .reduce((t, re) => t.replace(re, (m, a, b) => (/[a-z]/.test(a) && b === b.toLowerCase() ? m : `${a} ${b}`)), s).replace(/\s+/g, " ").trim();
