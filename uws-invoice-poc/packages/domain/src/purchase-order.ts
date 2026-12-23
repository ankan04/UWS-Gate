import { compact, similarity } from "./formats";
import { Fields, PurchaseOrder } from "./types";

/** Every PO number the OCR came up with, best first. Look these up before calling applyPurchaseOrder. */
export const poCandidates = (f: Fields) => [f.poNo.value, ...f.poNo.alternatives].filter(Boolean);

/** Names on bills are often cut off by a stamp or the photo edge, so also compare just the start. */
const nameMatches = (read: string, expected: string) =>
  compact(read).length >= 6 && Math.max(similarity(read, expected), similarity(read, compact(expected).slice(0, compact(read).length))) >= 0.6;

/** Use the PO list to settle the PO number, and to tidy the supplier and material names. */
export function applyPurchaseOrder(fields: Fields, found: PurchaseOrder[]): Fields {
  const out = { ...fields };
  if (!fields.poNo.value) return out;
  const all = poCandidates(fields);
  const matches = all.flatMap((no) => found.filter((p) => p.poNo === no));
  if (matches.length !== 1) {
    out.poNo = { ...fields.poNo, status: "check", note: matches.length ? "More than one possible PO" : "Not in the PO list" };
    return out;
  }
  const po = matches[0];
  out.poNo = { box: fields.poNo.box, value: po.poNo, status: "ok", source: "po-list", alternatives: all.filter((x) => x !== po.poNo) };

  if (fields.buyerGstin.value && fields.buyerGstin.value !== po.companyGstin)
    out.poNo = { ...out.poNo, status: "check", note: "This PO belongs to a different company" };

  for (const key of ["supplier", "material"] as const) {
    const read = fields[key], expected = po[key];
    const close = read.value !== "" && nameMatches(read.value, expected);
    out[key] = close
      ? { box: read.box, value: expected, status: "ok", source: "po-list", alternatives: [] }
      : read.value
        ? { ...read, status: "check", note: `PO says ${expected}`, alternatives: [expected, ...read.alternatives] }
        : { value: expected, status: "check", source: "po-list", note: "Taken from the PO, not read from the bill", alternatives: [] };
  }
  return out;
}
