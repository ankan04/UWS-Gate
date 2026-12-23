import { compact, similarity } from "./formats";
import { splitCount } from "./items";
import { Field, Fields, ItemList, PurchaseOrder } from "./types";

/** Every PO number the OCR came up with, best first. Look these up before calling applyPurchaseOrder. */
export const poCandidates = (f: Fields) => [f.poNo.value, ...f.poNo.alternatives].filter(Boolean);

/** Names on bills are often cut off by a stamp or the photo edge, so also compare just the start. */
const nameMatches = (read: string, expected: string) =>
  compact(read).length >= 6 && Math.max(similarity(read, expected), similarity(read, compact(expected).slice(0, compact(read).length))) >= 0.6;

/** Use the PO list to settle the PO number, and to tidy the supplier name. */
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

  const read = fields.supplier, expected = po.supplier;
  out.supplier = nameMatches(read.value, expected)
    ? { box: read.box, value: expected, status: "ok", source: "po-list", alternatives: [] }
    : read.value
      ? { ...read, status: "check", note: `PO says ${expected}`, alternatives: [expected, ...read.alternatives] }
      : { value: expected, status: "check", source: "po-list", note: "Taken from the PO, not read from the bill", alternatives: [] };
  return out;
}

/** Sizes tell materials apart (300 mm or 400 mm film), so every number must be on both sides. */
function sameNumbers(read: string, expected: string): boolean {
  const raw = compact(read), want = compact(expected);
  const digits = (s: string) => s.replace(/[OQD]/g, "0").replace(/[IL]/g, "1").replace(/S/g, "5");
  const inRead = digits(raw);
  // Found, and not as part of a longer number
  const has = (n: string) => { for (let i = inRead.indexOf(n); i >= 0; i = inRead.indexOf(n, i + 1)) if (!/\d/.test(raw[i - 1] ?? "") && !/\d/.test(raw[i + n.length] ?? "")) return true; return false; };
  return (want.match(/\d+/g) ?? []).every(has) && (raw.match(/\d+/g) ?? []).every((n) => digits(want).includes(n));
}

/** Use the PO's materials to tidy each item's name. A roll or bag count read from the bill is kept. */
export function applyPurchaseOrderItems(list: ItemList, po: PurchaseOrder): ItemList {
  const settle = (read: Field): Field => {
    const parts = [read.value, ...read.alternatives].map(splitCount);
    const count = parts.find((p) => p.count)?.count, keep = (m: string) => (count ? `${m} (${count})` : m);
    const { name } = parts[0];
    const ranked = po.materials.map((m) => ({ m, score: nameMatches(name, m) ? similarity(name, m) : 0 })).sort((a, b) => b.score - a.score);
    const fits = ranked.filter((r) => r.score > 0 && sameNumbers(name, r.m));
    // Two materials about equally close: the guard decides
    const clear = fits.length > 0 && (fits.length === 1 || fits[0].score - fits[1].score >= 0.15 || compact(name) === compact(fits[0].m));
    const others = [...new Set([...ranked.map((r) => keep(r.m)), ...read.alternatives])];
    if (!read.value) return { ...read, note: "Not read. Choose from the PO or type it in", status: "check", alternatives: others };
    if (!clear) return { ...read, status: "check", note: fits.length ? "Could be more than one material on the PO" : "Not matched to a material on the PO", alternatives: others };
    const value = keep(fits[0].m);
    // A count the reads disagree on still needs the guard
    if (count && read.status !== "ok") return { ...read, value, note: "Check the count", alternatives: others.filter((x) => x !== value) };
    return { box: read.box, value, status: "ok", source: "po-list", alternatives: [] };
  };
  return { ...list, rows: list.rows.map((r) => ({ ...r, material: settle(r.material) })) };
}
