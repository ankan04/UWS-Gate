import { compact, similarity } from "./formats";

/** Labels printed in the same text box as their value, such as "Invoice No. 1213 Dated 18-Dec-26". */
const NAMES: Record<string, string[]> = {
  invoiceNo: ["Invoice No", "Invoice Number", "Tax Invoice No", "Tax Invoice Number", "Bill No", "Bill Number", "Inv No"],
  invoiceDate: ["Invoice Date", "Bill Date", "Inv Date", "Date of Invoice"],
  dated: ["Dated", "Date", "Dt"],
  poNo: ["PO No", "PO Number", "Purchase Order No", "Purchase Order Number", "Buyers Order No", "Buyer Order No", "Buyers Order Number", "PO Number & Date", "PO No & Date", "Cust Ord No", "Customer Order No", "Customer PO No"],
  vehicleNo: ["Vehicle No", "Vehicle Number", "Motor Vehicle No", "Motor Vehicle Number", "Lorry No", "Truck No"],
  ewayBillNo: ["E Way Bill No", "E Way Bill Number", "E Way Bill"],
  // Known, so that they are not taken for one of the above
  other: ["OC Number", "OC No", "OC Date", "SO No", "SO Number", "IRN", "IRN Number", "Ack No", "Ack Date", "PO Date", "Cust Ord Date", "Customer Order Date", "Delivery Number & Date", "LR No", "LR Dt", "Order Date", "Order No", "Due Date", "Payment Date",
    "Delivery Note", "Delivery Note No", "Delivery Note Date", "Dispatch Doc No", "Reference No", "E Way Bill Date", "Challan No", "Challan Date"],
};
export interface LabelledValue { key: string; value: string }

const plain = (s: string) => compact(s).replace(/0/g, "O").replace(/[1L]/g, "I");
const ALL = Object.entries(NAMES).flatMap(([key, names]) => names.map((n) => ({ key, name: plain(n) })));

/** The label `text` starts with, and where it ends. Short labels must match exactly: "SO No" is not "PO No". */
export function labelAt(text: string): { key: string; end: number; size: number } | null {
  let best: { key: string; end: number; size: number; score: number } | null = null;
  for (const { key, name } of ALL)
    for (let end = 1, size = 0; end <= text.length && size <= name.length; end++) {
      if (!/[A-Za-z0-9]/.test(text[end - 1])) continue;
      size++;
      // "Invoice Note" is not "Invoice No"
      if (size < name.length - 1 || (/[A-Za-z]/.test(text[end] ?? "") && /[A-Za-z]/.test(text[end - 1]))) continue;
      const start = plain(text.slice(0, end)), score = start === name ? 1 : name.length > 9 ? similarity(start, name, 0.9) : 0;
      if (score >= 0.9 && (!best || score > best.score || (score === best.score && size > best.size))) best = { key, end, size, score };
    }
  return best;
}

/** Splits a box into labels and their values. Empty if the box does not start with a known label. */
export function readLabels(text: string): LabelledValue[] {
  const out: LabelledValue[] = [];
  let rest = text.trim(), label = labelAt(rest);
  while (label) {
    rest = rest.slice(label.end).replace(/^[\s:.,#=\-–]+/, "");
    let next: ReturnType<typeof labelAt> = null, at = 0;
    for (; at < rest.length && !next; at++) {
      const glued = at > 0 && /[A-Za-z0-9]/.test(rest[at - 1]), before = rest.slice(0, at);
      if (!/[A-Za-z]/.test(rest[at]) || (glued && !/\d/.test(rest[at - 1]))) continue;
      // After a value, not after another word: in "1213 Removal Date" the date is not ours
      if (at > 0 && (!/\d/.test(before) || /(^|[^A-Za-z0-9])[A-Za-z]{2,}[^A-Za-z0-9]*$/.test(before))) continue;
      const found = labelAt(rest.slice(at));
      if (found && (!glued || found.size >= 5)) { next = found; break; }
    }
    out.push({ key: label.key, value: (next ? rest.slice(0, at) : rest).replace(/[\s:.,\-–]+$/, "") });
    rest = next ? rest.slice(at) : "";
    label = next;
  }
  return out;
}
