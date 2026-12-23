import type { OcrLine, OcrResult } from "../src/index";

export interface TestItem { material: string | string[]; hsn?: string; quantity?: string; unit?: string; serial?: string; extra?: string; amount?: number }
export interface TestBill { items: TestItem[]; total?: string | string[]; serials?: boolean; qr?: OcrResult["qr"]; unitColumn?: boolean; quantityHeader?: string; centred?: boolean; tilt?: number;
  /** Printed "Total before tax". Left out: the true sum. Null: not printed. */
  taxable?: number | null; charge?: string }

export const amountOf = (it: TestItem, i: number) => it.amount ?? 1000 + i * 137.5;
const rupees = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const GAP = 24;
/** One read of a made-up bill: the same boxes RapidOCR would give for a printed table. */
export function readOf(b: TestBill): OcrLine[] {
  const lines: OcrLine[] = [];
  const put = (text: string, x0: number, y: number) => {
    const x1 = x0 + text.length * 9, dy = (b.tilt ?? 0) * x0;
    lines.push({ text, conf: 0.97, x0, x1, y0: Math.round(y + dy), y1: Math.round(y + dy + 18) });
  };
  put("Invoice No", 560, 40); put("TST/26-27/0042", 720, 40);
  if (b.serials !== false) put("Sl No", 20, 200);
  put("Description of Goods", 100, 200); put("HSN/SAC", 430, 200); put(b.quantityHeader ?? "Quantity", 540, 200);
  if (b.unitColumn) put("Unit", 650, 200);
  put("Rate", 720, 200); put("Amount", 850, 200);
  let y = 235;
  b.items.forEach((it, i) => {
    const text = [it.material].flat(), mid = b.centred ? y + ((text.length - 1) * GAP) / 2 : y;
    if (b.serials !== false) put(it.serial ?? String(i + 1), 28, mid);
    text.forEach((t, n) => put(t, 100, y + n * GAP));
    put(it.hsn ?? "39219099", 430, mid);
    if (it.quantity) put(it.quantity, 540, mid);
    if (it.unit) put(it.unit, 650, mid);
    if (it.extra) put(it.extra, 640, mid);
    put("100.00", 720, mid); put(rupees(amountOf(it, i)), 850, mid);
    y += text.length * GAP + 8;
  });
  if (b.charge) { put(b.charge, 300, y + 10); put("250.00", 850, y + 10); y += 26; }
  if (b.taxable !== null) { put("Total before tax", 640, y + 10); put(rupees(b.taxable ?? b.items.reduce((s, it, i) => s + amountOf(it, i), 0)), 850, y + 10); y += 26; }
  put("CGST", 300, y + 10); put("90.00", 860, y + 10);
  put("Round Off", 300, y + 36); put("0.38", 870, y + 36);
  [b.total ?? []].flat().forEach((t, i) => { put("Total", 300, y + 70 + i * 26); put(t, 540, y + 70 + i * 26); });
  return lines;
}
/** Three reads, moved a pixel or two like the real ones. `change` damages one read. */
export function scanOf(b: TestBill, change: (read: number, lines: OcrLine[]) => OcrLine[] = (_, l) => l): OcrResult {
  const passes = [0, 1, 2].map((n) => change(n, readOf(b)).map((l) => ({ ...l, y0: l.y0 + n - 1, y1: l.y1 + n - 1 })));
  return { rotated: 0, sharpness: 200, width: 963, height: 1280, passes, qr: b.qr ?? null };
}
