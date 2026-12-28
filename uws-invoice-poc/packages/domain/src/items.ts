import { compact, parseQuantity, parseUnit, similarity } from "./formats";
import { Fields, Item, ItemList, OcrLine, OcrResult, WEIGHT_UNITS } from "./types";
import { compactNumber, empty, Read, vote } from "./vote";

/** Finds every item row of a printed bill. Works from the table's own header, never from a known layout. */

const HEADERS: Record<string, string[]> = {
  serial: ["Sl No", "S No", "Sr No", "SI No", "Serial No", "Item No", "Sl", "SI", "Sr"],
  material: ["Description of Goods", "Description", "Item Description", "Description of Goods and Services", "Particulars", "Material", "Product", "Product Name", "Item", "Item Name", "Name of Product"],
  hsn: ["HSN/SAC", "HSN/SAC Code", "HSN", "HSN Code"],
  quantity: ["Quantity", "Qty", "Quantity Kgs", "Qty Kgs", "Quantity MT", "Qty MT", "Net Quantity", "Billed Quantity"],
  unit: ["Unit", "Units", "UOM", "Per"],
  amount: ["Amount", "Taxable Amount", "Taxable Value", "Taxable", "Net Amount", "Amount Rs", "Value"],
  other: ["Rate", "Price", "Unit Price", "Total", "Discount", "Disc %", "GST", "Bags", "No of Bags", "Weight"],
};
const TAX = /^(ADD|LESS|OUTPUT|INPUT)?(CGST|SGST|IGST|UTGST|CESS|ROUND(ED)?(OFF|ING))/;
const CHARGE = /^(ADD|LESS)?(FREIGHT|PACKING|DISCOUNT|INSURANCE|TRANSPORT|LOADING)/;
const TOTALS = ["Total", "Sub Total", "Grand Total", "Total Quantity", "Total Qty", "Total Weight", "Total before tax", "Total Amount", "Total Taxable Value"];

const cx = (l: OcrLine) => (l.x0 + l.x1) / 2;
const cy = (l: OcrLine) => (l.y0 + l.y1) / 2;
const letters = (s: string) => /[A-Za-z]{3}/.test(s);
const BEFORE_TAX = ["Total before tax", "Total Amount before tax", "Taxable Amount", "Taxable Value", "Total Taxable Value", "Total Taxable Amount", "Sub Total", "Assessable Value"];
const isBeforeTax = (s: string) => BEFORE_TAX.some((t) => similarity(s, t, 0.8) >= 0.8);
const isTotal = (s: string) => TOTALS.some((t) => similarity(s, t, 0.75) >= 0.75) || isBeforeTax(s) || /^(SUB|GRAND)?TOTAL(QUANTITY|QTY|WEIGHT)?\d/.test(compact(s));
const median = (n: number[]) => [...n].sort((a, b) => a - b)[Math.floor(n.length / 2)] ?? 0;
const nearest = (n: number[], to: number) => n.reduce((best, v, i) => (Math.abs(v - to) < Math.abs(n[best] - to) ? i : best), 0);

const headerCache = new WeakMap<OcrLine, string | null>();
function headerOf(l: OcrLine): string | null {
  if (!headerCache.has(l)) headerCache.set(l, matchHeader(l));
  return headerCache.get(l)!;
}
function matchHeader(l: OcrLine): string | null {
  let best: string | null = null, score = 0.72;
  for (const [key, names] of Object.entries(HEADERS)) for (const n of names) { const s = similarity(l.text, n, score); if (s > score) { score = s; best = key; } }
  return best;
}

type Quantity = { quantity: string; unit: string };
/** "309 KGS (26 ROLL)" holds two quantities. Null unless the text is nothing but quantities. */
function quantitiesIn(text: string): Quantity[] | null {
  const parts = text.replace(/(\d)\s+(?=[A-Za-z])/g, "$1").split(/[()\/=]|(?<=[A-Za-z])\.?\s+(?=\d)/).map((s) => s.trim()).filter(Boolean);
  const found = parts.map(parseQuantity);
  return found.length && found.every((q) => q) ? (found as Quantity[]) : null;
}
const bareNumber = (text: string) => { const t = text.replace(/\s/g, ""); const n = Number(t.replace(/,/g, "")); return /^\d[\d,]*(\.\d+)?$/.test(t) && n > 0 ? String(n) : null; };

/** Rupees. The reader often sees the thousands comma as a point: 32.042.50 is 32042.50. */
export function parseAmount(text: string): number | null {
  const m = text.replace(/\s/g, "").match(/^(?:₹|RS\.?|INR)?(\d[\d.,]*)$/i);
  if (!m) return null;
  const [, whole, paise] = m[1].match(/^(.*?)(?:[.,](\d{2}))?$/)!;
  return Number(`${whole.replace(/[.,]/g, "")}.${paise ?? "00"}`);
}

const COUNT = /[\s,(]*\b(\d+)\s*(ROLLS?|ROUL|BAGS?|BOX(?:ES)?|NOS|PCS)\b[\s)]*$/i;
/** "Film (26 ROLL)" -> the name and the count. */
export function splitCount(text: string): { name: string; count?: string } {
  const m = text.match(COUNT) ?? text.match(/[\s,(]*(\d+)\s*(ROLLS?|ROUL|BAGS?|BOX(?:ES)?|NOS|PCS)[\s)]*$/i);
  return m ? { name: text.slice(0, m.index).trim(), count: `${m[1]} ${parseUnit(m[2].replace(/ROUL/i, "ROLL"))}` } : { name: text };
}

interface Row { y: number; serial?: number; material?: Read; hsn?: Read; quantity?: Read; unit?: Read; amount?: number; counts: Quantity[] }
interface Table {
  rows: Row[]; totals: { quantity: string; unit: string | null }[];
  /** Total before tax, only when the bill clearly says so. */
  beforeTax?: number;
  /** Freight, discount and the like: they may or may not be inside the total. */
  charges: boolean;
  /** Text between the header and the totals that is part of no row. */
  stray: boolean;
}

function readTable(lines: OcrLine[]): Table | null {
  const tagged = lines.map((line) => ({ line, key: headerOf(line) }));
  // The header is the line with a quantity label and the most other labels
  const headers = tagged.filter((t) => t.key === "quantity").map(({ line: q }) => {
    const h = q.y1 - q.y0;
    const known = tagged.filter((t) => t.key && Math.abs(cy(t.line) - cy(q)) < 1.6 * h);
    const pick = (key: string) => known.filter((t) => t.key === key).sort((a, b) => Math.abs(cy(a.line) - cy(q)) - Math.abs(cy(b.line) - cy(q)))[0]?.line;
    const cols = (["serial", "material", "hsn", "unit"] as const).flatMap((key) => { const line = pick(key); return line ? [{ key: key as string, line }] : []; });
    // With several amount columns only one marked taxable can be trusted
    const money = known.filter((t) => t.key === "amount"), taxable = money.filter((t) => similarity(t.line.text, "Taxable") >= 0.72 || isBeforeTax(t.line.text));
    const amount = taxable.length === 1 ? taxable[0] : money.length === 1 ? money[0] : undefined;
    cols.push({ key: "quantity", line: q }, ...known.filter((t) => t.key === "other" || t.key === "amount").map((t) => ({ key: t === amount ? "amount" : "other", line: t.line })));
    return { q, cols: cols.sort((a, b) => cx(a.line) - cx(b.line)) };
  }).filter((t) => t.cols.some((c) => c.key === "material" || c.key === "hsn")).sort((a, b) => b.cols.length - a.cols.length || cy(a.q) - cy(b.q));
  if (!headers.length) return null;
  const { q, cols } = headers[0];

  const gap = (l: OcrLine, c: OcrLine) => Math.max(0, l.x0 - c.x1, c.x0 - l.x1);
  const columnOf = (l: OcrLine) => [...cols].sort((a, b) => gap(l, a.line) - gap(l, b.line) || Math.abs(cx(l) - cx(a.line)) - Math.abs(cx(l) - cx(b.line)))[0].key;
  const at = cols.findIndex((c) => c.key === "material");
  const before = at > 0 && cols[at - 1].key !== "serial" ? cols[at - 1].line.x1 : -Infinity;
  const after = at >= 0 ? cols[at + 1]?.line.x0 ?? Infinity : Math.min(...cols.filter((c) => c.key !== "serial").map((c) => c.line.x0));
  const inDescription = (l: OcrLine) => cx(l) > before && cx(l) < after;

  // A bent or tilted page: follow the header's own line, but only if the rows below agree with it
  const curve = cols.filter((c) => c.key !== "other" && c.key !== "amount").map((c) => ({ x: cx(c.line), dy: cy(c.line) - cy(q) }));
  const bend = (x: number) => {
    if (curve.length < 2) return 0;
    let i = curve.findIndex((p) => p.x >= x);
    i = i < 0 ? curve.length - 1 : Math.max(1, i);
    const [a, b] = [curve[i - 1], curve[i]], slope = Math.max(-0.05, Math.min(0.05, (b.dy - a.dy) / Math.max(1, b.x - a.x)));
    return x < a.x ? a.dy + slope * (x - a.x) : b.dy + slope * (x - b.x);
  };
  const low = lines.filter((l) => cy(l) - bend(cx(l)) > cy(q) + 0.6 * (q.y1 - q.y0) && !(headerOf(l) && cy(l) - cy(q) < 1.6 * (q.y1 - q.y0)));
  const h = median(low.map((l) => l.y1 - l.y0)) || q.y1 - q.y0, near = 0.75 * h;
  const amount = (l: OcrLine): { all: Quantity[]; bare?: string } | null => {
    if (inDescription(l)) return null;
    const all = quantitiesIn(l.text);
    if (all) return { all };
    const bare = columnOf(l) === "quantity" ? bareNumber(l.text) : null;
    return bare ? { all: [], bare } : null;
  };
  const cells = low.filter(amount);
  const off = (y: (l: OcrLine) => number) => cells.reduce((s, c) => s + Math.min(3 * h, ...low.filter((l) => inDescription(l) || columnOf(l) === "hsn").map((l) => Math.abs(y(l) - y(c)))), 0);
  const curved = (l: OcrLine) => cy(l) - bend(cx(l));
  const y = off(curved) < off(cy) ? curved : cy;

  // Items end at the first tax or total line below the first row
  const first = Math.min(...cells.map(y));
  const level = (l: OcrLine, set: OcrLine[]) => set.some((c) => Math.abs(y(c) - y(l)) < near);
  const ends = low.filter((l) => y(l) > first - near && (TAX.test(compact(l.text)) || isTotal(l.text) || (CHARGE.test(compact(l.text)) && !level(l, cells))));
  const end = Math.min(Infinity, ...ends.map(y)) - 0.4 * h;
  const body = low.filter((l) => y(l) < end);

  // One anchor per row: a quantity, else an HSN, a serial number or a priced description
  const anchors: number[] = [];
  const add = (set: OcrLine[], apart: number) => { for (const l of set) if (!anchors.some((a) => Math.abs(a - y(l)) < apart)) anchors.push(y(l)); };
  const text = body.filter((l) => inDescription(l) && /[A-Za-z]/.test(l.text) && !/^\d{1,3}\.?$/.test(l.text.trim()));
  const hsns = body.filter((l) => columnOf(l) === "hsn" && /^\d{4,8}$/.test(compact(l.text)));
  const serials = body.filter((l) => /^\d{1,3}\s*[.)]?$/.test(l.text.trim()) && (columnOf(l) === "serial" || (inDescription(l) && at >= 0 && l.x1 <= cols[at].line.x0)));
  add(cells.filter((l) => y(l) < end), near); add(hsns, near); add(serials.filter((l) => level(l, text)), near);
  add(text.filter((l) => body.filter((o) => ["other", "amount"].includes(columnOf(o)) && !inDescription(o) && /\d/.test(o.text) && Math.abs(y(o) - y(l)) < near).length > 1), 1.2 * h);
  anchors.sort((a, b) => a - b);
  const rows: Row[] = anchors.map((v) => ({ y: v, counts: [] }));
  const rowAt = (l: OcrLine) => { const i = nearest(anchors, y(l)); return Math.abs(anchors[i] - y(l)) < near ? rows[i] : undefined; };
  if (!rows.length) return { rows, totals: [], charges: false, stray: false };

  for (const l of hsns) { const r = rowAt(l); if (r) r.hsn ??= { value: compact(l.text), conf: l.conf, line: l }; }
  for (const l of serials) { const r = rowAt(l); if (r) r.serial ??= parseInt(l.text); }
  for (const l of body) if (columnOf(l) === "amount" && !inDescription(l)) { const r = rowAt(l), v = parseAmount(l.text); if (r && v !== null) r.amount ??= v; }
  const headUnit = parseUnit(compact(q.text).replace(/^.*(QUANTITY|QTY)(IN)?/, ""));
  for (const row of rows) {
    const here = cells.filter((l) => rowAt(l) === row && y(l) < end);
    const all = here.flatMap((line) => amount(line)!.all.map((v) => ({ ...v, line })));
    const main = all.find((v) => WEIGHT_UNITS.includes(v.unit)) ?? all[0];
    if (main) {
      row.quantity = { value: main.quantity, conf: main.line.conf, line: main.line };
      row.unit = { value: main.unit, conf: main.line.conf, line: main.line };
      row.counts = all.filter((v) => v !== main && !WEIGHT_UNITS.includes(v.unit));
      if (all.some((v) => v !== main && WEIGHT_UNITS.includes(v.unit) && v.quantity + v.unit !== main.quantity + main.unit)) row.quantity.doubt = "More than one weight on this row";
      continue;
    }
    const line = here[0];
    if (line) row.quantity = { value: amount(line)!.bare!, conf: line.conf, line };
    const u = body.find((l) => ["unit", "quantity"].includes(columnOf(l)) && rowAt(l) === row && parseUnit(l.text)); // "20.00" and "KGS" can be two boxes
    if (u) row.unit = { value: parseUnit(u.text)!, conf: u.conf, line: u };
    else if (headUnit && line) row.unit = { value: headUnit, conf: q.conf, line: q };
  }

  // Description lines. The other cells are printed level with the first line, or centred on all of them: see which fits every row
  const sorted = [...text].sort((a, b) => y(a) - y(b) || a.x0 - b.x0);
  const layout = (owner: (v: number) => number, middle: (ls: OcrLine[]) => number) => {
    const owners = sorted.map((l) => owner(y(l)));
    const miss = anchors.map((a, i) => { const ls = sorted.filter((_, n) => owners[n] === i); return ls.length ? Math.abs(middle(ls) - a) : 0; });
    return { owners, worst: Math.max(...miss), error: miss.reduce((x, v) => x + v, 0) };
  };
  const top = layout((v) => Math.max(0, anchors.findLastIndex((a) => a <= v + 0.5 * h)), (ls) => y(ls[0]));
  const centred = layout((v) => nearest(anchors, v), (ls) => (y(ls[0]) + y(ls[ls.length - 1])) / 2);
  const [best, other] = top.error <= centred.error ? [top, centred] : [centred, top];
  const own = new Map<Row, { lines: OcrLine[]; doubt?: string }>(rows.map((r) => [r, { lines: [] }]));
  sorted.forEach((l, n) => {
    own.get(rows[best.owners[n]])!.lines.push(l);
    if (best.owners[n] !== other.owners[n] && (other.worst < 0.45 * h || best.worst >= 0.45 * h))
      for (const o of [best, other]) own.get(rows[o.owners[n]])!.doubt = "Hard to see where this description ends";
  });
  rows.forEach((row, i) => {
    const entry = own.get(row);
    if (!entry?.lines.length) return;
    const words = entry.lines.map((l) => { const m = l.text.trim().match(/^([A-Za-z]{8,12})\s*:?\s*(?=\S)/); return m && similarity(m[1], "Description") > 0.75 ? l.text.trim().slice(m[0].length) : l.text.trim(); });
    // A serial number stuck to the name, such as "1LDPE": only when it is the number this row should have
    const stuck = words[0].match(/^(\d{1,3})\s*[.)]?\s*(?=[A-Za-z]{3})/);
    if (stuck && row.serial === undefined && +stuck[1] === i + 1) { row.serial = +stuck[1]; words[0] = words[0].slice(stuck[0].length); }
    let value = words.join(" ").replace(/\s+/g, " ").trim();
    for (const c of row.counts) if (splitCount(value).count !== `${c.quantity} ${c.unit}`) value += ` (${c.quantity} ${c.unit})`;
    const box = entry.lines.reduce((b, l) => ({ ...b, x0: Math.min(b.x0, l.x0), x1: Math.max(b.x1, l.x1), y0: Math.min(b.y0, l.y0), y1: Math.max(b.y1, l.y1) }));
    if (value) row.material = { value, conf: Math.min(...entry.lines.map((l) => l.conf)), line: box, doubt: entry.doubt };
  });

  const found = low.filter((l) => y(l) >= end && isTotal(l.text)).sort((a, b) => y(a) - y(b)).map((l) => {
    const inside = l.text.match(/^\D*?(\d.*)$/)?.[1], level = cells.filter((c) => Math.abs(y(c) - y(l)) < near).map((c) => amount(c)!);
    return { units: [...(inside ? quantitiesIn(inside) ?? [] : []), ...level.flatMap((a) => a.all)], bare: level.flatMap((a) => a.bare ?? []) };
  });
  // A total without a unit counts only when none has one: tax tables lower down have totals too
  const units = found.flatMap((f) => f.units), bare = found.find((f) => f.bare.length)?.bare ?? [];
  const totals: Table["totals"] = units.length ? units : bare.map((quantity) => ({ quantity, unit: null }));

  const below = low.filter((l) => y(l) >= end);
  const money = below.flatMap((line) => { const v = parseAmount(line.text); return v === null ? [] : [{ line, v }]; });
  const beside = (l: OcrLine) => money.filter((m) => Math.abs(y(m.line) - y(l)) < near && m.line.x0 > l.x1 - 5).sort((a, b) => a.line.x0 - b.line.x0);
  const labelled = below.filter((l) => isBeforeTax(l.text)).flatMap((l) => { const m = beside(l); return m.length === 1 ? [m[0].v] : []; });
  // Many bills repeat the taxable value in a tax summary. Its total row must equal the rows above it
  for (const l of below.filter((x) => similarity(x.text, "Taxable") >= 0.85 || isBeforeTax(x.text))) {
    const column = money.filter((m) => y(m.line) > y(l) + 0.5 * h && gap(m.line, l) === 0).sort((a, b) => y(a.line) - y(b.line));
    const at = column.findIndex((m) => below.some((t) => similarity(t.text, "Total") >= 0.8 && Math.abs(y(t) - y(m.line)) < near && t.x1 < m.line.x0));
    if (at > 0 && Math.abs(column.slice(0, at).reduce((sum, m) => sum + m.v, 0) - column[at].v) < 0.02) labelled.push(column[at].v);
  }
  const beforeTax = new Set(labelled).size === 1 ? labelled[0] : undefined;
  const charges = low.some((l) => y(l) > anchors[anchors.length - 1] + near && CHARGE.test(compact(l.text)));

  const last = anchors[anchors.length - 1];
  const stray = body.some((l) => l.conf >= 0.5 && /[A-Za-z0-9]/.test(l.text) && !text.includes(l) && !rowAt(l)
    // A second line of the header, or a bare subtotal that agrees with the total before tax
    && !(!/\d/.test(l.text) && cy(l) - cy(q) < 1.6 * (q.y1 - q.y0))
    && !(y(l) > last && beforeTax !== undefined && parseAmount(l.text) === beforeTax));
  return { rows, totals, beforeTax, charges, stray };
}

/** Total before tax, from its label or the tax summary. */
export const beforeTaxOf = (lines: OcrLine[]) => readTable(lines)?.beforeTax;

/** The same row in each read sits at the same height on the page. */
function matchRows(passes: Row[][]): Row[][] {
  const groups: { rows: (Row | undefined)[]; y: number }[] = [];
  passes.forEach((rows, p) => rows.forEach((r) => {
    const g = groups.filter((x) => !x.rows[p]).sort((a, b) => Math.abs(a.y - r.y) - Math.abs(b.y - r.y))[0];
    if (g && Math.abs(g.y - r.y) < 12) g.rows[p] = r;
    else { const rowsOf: (Row | undefined)[] = []; rowsOf[p] = r; groups.push({ rows: rowsOf, y: r.y }); }
  }));
  return groups.sort((a, b) => a.y - b.y).map((g) => g.rows.filter((r) => !!r));
}

/** The most frequent value, or nothing on a tie or below `least`. */
function commonest(values: number[], least = 1): number | undefined {
  const times = new Map<number, number>();
  for (const v of values) times.set(v, (times.get(v) ?? 0) + 1);
  const [a, b] = [...times].sort((x, y) => y[1] - x[1]);
  return a && a[1] >= least && a[1] !== b?.[1] ? a[0] : undefined;
}
const plural = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;

/**
 * What the bill itself says about the list. Only two things prove it: the QR item count, or the item amounts adding up to
 * the total before tax. Serial numbers and weights can only disprove it: a missed last row leaves no gap, and a missed
 * item that is counted in pieces leaves the kg total right.
 */
function judge(rows: Item[], amounts: (number | undefined)[], serials: (number | undefined)[], tables: Table[], counted: Set<string>, ocr: OcrResult, pages: number): Pick<ItemList, "status" | "note"> {
  const problems: string[] = [];
  let proven = false;
  if (pages > 1) problems.push(`Only page 1 of ${pages} was read. Add the other items by hand.`);

  const seen = serials.filter((s) => s !== undefined);
  for (let n = 1, i = 0; i < seen.length; i++, n++) if (seen[i] !== n && serials.length === seen.length) { problems.push(seen[i]! > n ? `Item number ${n} is missing from the list.` : "The item numbers are not in order."); break; }
  if (serials.length !== seen.length && serials.some((s, i) => s !== undefined && s !== i + 1)) problems.push("The item numbers do not match the list.");

  const qr = Number(ocr.qr?.ItemCnt);
  if (qr > 0) { if (qr === rows.length) proven = true; else problems.push(`Found ${plural(rows.length)} but the QR code says ${qr}.`); }

  const sums = new Map<string, number>();
  for (const r of rows) sums.set(r.unit.value, (sums.get(r.unit.value) ?? 0) + Number(r.quantity.value));
  const printed = new Map<string, Set<number>>();
  for (const t of tables) for (const { quantity, unit } of t.totals) {
    const u = unit ?? (sums.size === 1 ? [...sums.keys()][0] : null);
    if (u) printed.set(u, (printed.get(u) ?? new Set()).add(Number(quantity)));
  }
  for (const [unit, values] of printed) {
    if (values.size > 1) problems.push("The printed total was hard to read.");
    else if (!sums.has(unit)) { if (!counted.has(unit)) problems.push(`The bill has a total in ${unit} but no item in ${unit} was found.`); }
    else if (Math.abs([...values][0] - sums.get(unit)!) > 0.0005) problems.push(`Found ${plural(rows.length)} but the total does not match.`);
  }
  if (tables.some((t) => t.stray)) problems.push("Some text in the item table is not part of any item.");

  // A total seen in one read only is too weak to prove anything
  const beforeTax = commonest(tables.flatMap((t) => t.beforeTax ?? []), 2);
  let money = "The amounts could not be checked against the total before tax.";
  if (tables.some((t) => t.charges)) money = "Freight, discount or similar lines make the total unclear.";
  else if (beforeTax !== undefined && amounts.every((a) => a !== undefined)) {
    if (Math.abs(amounts.reduce((a, b) => a + b!, 0) - beforeTax) <= 1.001) proven = true;
    else problems.push(`Found ${plural(rows.length)} but their amounts do not add up to the total before tax.`);
  }

  if (problems.length) return { status: "check", note: [...new Set(problems)].join(" ") };
  return proven ? { status: "ok" } : { status: "check", note: `Found ${plural(rows.length)}. ${money}` };
}

/** Every item on the bill. `fields` is the single-value read, used only when no table can be found. */
export function extractItems(ocr: OcrResult, fields: Fields, pages = 1): ItemList {
  const tables = ocr.passes.flatMap((p) => readTable(p) ?? []);
  const groups = matchRows(tables.map((t) => t.rows));
  if (!groups.length) {
    const more = pages > 1 ? ` Only page 1 of ${pages} was read. Add the other items by hand.` : "";
    const doubt = (k: "material" | "quantity" | "unit") => (fields[k].value ? { ...fields[k], status: "check" as const, note: fields[k].note ?? "The item table could not be read" } : fields[k]);
    const row = { line: 1, material: doubt("material"), hsn: empty(), quantity: doubt("quantity"), unit: doubt("unit") };
    return { rows: [row], status: "check", note: `The item table could not be read. Enter every item on the bill.${more}` };
  }
  const reads = (g: Row[], key: "material" | "hsn" | "quantity" | "unit") => g.flatMap((r) => r[key] ?? []);
  const rows = groups.map((g, i): Item => ({
    line: i + 1, material: vote(reads(g, "material"), ocr, compactNumber), hsn: vote(reads(g, "hsn"), ocr),
    quantity: vote(reads(g, "quantity"), ocr, compactNumber), unit: vote(reads(g, "unit"), ocr),
  }));
  const serials = groups.map((g) => { const s = g.flatMap((r) => r.serial ?? []); return s.sort((a, b) => s.filter((x) => x === b).length - s.filter((x) => x === a).length)[0]; });
  const counted = new Set(groups.flat().flatMap((r) => r.counts.map((c) => c.unit)));
  for (const r of rows) { const c = splitCount(r.material.value).count; if (c) counted.add(c.split(" ")[1]); }
  return { rows, ...judge(rows, groups.map((g) => commonest(g.flatMap((r) => r.amount ?? []))), serials, tables, counted, ocr, pages) };
}
