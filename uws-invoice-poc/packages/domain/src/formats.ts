/** Format rules for Indian invoice fields. Pure functions, no I/O. */

const TO_DIGIT: Record<string, string> = { O: "0", Q: "0", D: "0", I: "1", L: "1", T: "1", Z: "2", S: "5", G: "6", B: "8" };
const TO_LETTER: Record<string, string> = { "0": "O", "1": "I", "2": "Z", "4": "A", "5": "S", "6": "G", "8": "B" };
const STATES = new Set("AN AP AR AS BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TG TN TR TS UK UP WB".split(" "));

export const compact = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Force text into a shape such as "LLDDLDDDD" (L letter, D digit, * any). Null if a character can't fit. */
function fit(text: string, shape: string): { value: string; changes: number } | null {
  let value = "", changes = 0;
  for (let i = 0; i < shape.length; i++) {
    const c = text[i], want = shape[i];
    const good = want === "*" || (want === "D" ? /\d/ : /[A-Z]/).test(c);
    const out = good ? c : (want === "D" ? TO_DIGIT : TO_LETTER)[c];
    if (!out) return null;
    if (!good) changes++;
    value += out;
  }
  return { value, changes };
}

const GST_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export function gstinValid(g: string): boolean {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = GST_CHARS.indexOf(g[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GST_CHARS[(36 - (sum % 36)) % 36] === g[14];
}

/** The 13th character is a letter or digit, but I and O are nearly always a misread 1 and 0. */
const GST_FIX: Record<string, string> = { I: "1", O: "0" };
/** Find a GSTIN anywhere in a line. The checksum must pass, so repairs like 2 -> Z are safe. */
export function findGstin(line: string): string | null {
  const t = compact(line);
  let best: { value: string; changes: number } | null = null;
  for (let i = 0; i + 15 <= t.length; i++) {
    const f = fit(t.slice(i, i + 15), "DDLLLLLDDDDL*L*");
    if (!f || f.changes > 3) continue;
    const state = Number(f.value.slice(0, 2));
    for (const [c, extra] of [[f.value[12], 0], [GST_FIX[f.value[12]], 1]] as const) {
      const value = c && f.value.slice(0, 12) + c + "Z" + f.value[14], changes = f.changes + extra;
      if (value && state >= 1 && state <= 38 && gstinValid(value) && (!best || changes < best.changes)) best = { value, changes };
    }
  }
  return best?.value ?? null;
}

export function parseVehicle(line: string): string | null {
  const t = compact(line);
  for (const shape of ["LLDDLDDDD", "LLDDLLDDDD", "LLDDLLLDDDD"]) {
    if (t.length !== shape.length) continue;
    const f = fit(t, shape);
    if (f && f.changes <= 2 && STATES.has(f.value.slice(0, 2))) return f.value;
  }
  return null;
}

const MONTHS = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
/** 1 to 12, or 0. Accepts "Jan", "Sept", "January" and misreads such as "0CT". */
function monthOf(text: string): number {
  const t = text.replace(/0/g, "O").replace(/5/g, "S");
  const i = MONTHS.findIndex((m) => m.startsWith(t.slice(0, 3)));
  return i >= 0 && similarity(t, MONTHS[i].slice(0, t.length)) >= 0.6 ? i + 1 : 0;
}
/** Returns YYYY-MM-DD. Dates in numbers only are day/month/year, except year-first ones. */
export function parseDate(line: string): string | null {
  const t = line.toUpperCase().replace(/\s/g, "");
  let d: number, m: number, y: number;
  const num = t.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})$/);
  const iso = t.match(/^(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})$/);
  const dayFirst = t.match(/^(\d{1,2})(?:ST|ND|RD|TH)?[\/.,\-]*([A-Z05]{3}[A-Z]*)[\/.,'\-]*(\d{4}|\d{2})$/);
  const monthFirst = t.match(/^([A-Z05]{3}[A-Z]*)[\/.\-]*(\d{1,2})(?:ST|ND|RD|TH)?[\/.,\-]*(\d{4})$/);
  if (num) [d, m, y] = [+num[1], +num[2], +num[3]];
  else if (iso) [d, m, y] = [+iso[3], +iso[2], +iso[1]];
  else if (dayFirst) [d, m, y] = [+dayFirst[1], monthOf(dayFirst[2]), +dayFirst[3]];
  else if (monthFirst) [d, m, y] = [+monthFirst[2], monthOf(monthFirst[1]), +monthFirst[3]];
  else return null;
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (m < 1 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d || y < 2015 || y > 2099) return null;
  return date.toISOString().slice(0, 10);
}

const UNITS: [RegExp, string, number | null][] = [
  [/^KGS?$/, "KG", 1], [/^(MT|MTS|TON|TONS|TONNES?)$/, "MT", 1000], [/^(QTLS?|QUINTALS?)$/, "QTL", 100],
  // Counted, not weighed: no kg
  [/^(NOS?|NUMBERS?)$/, "NOS", null], [/^(PCS?|PIECES?)$/, "PCS", null], [/^ROLLS?$/, "ROLL", null], [/^BAGS?$/, "BAG", null], [/^BOX(ES)?$/, "BOX", null],
];
export const parseUnit = (text: string): string | null => UNITS.find(([re]) => re.test(compact(text)))?.[1] ?? null;

export function parseQuantity(line: string): { quantity: string; unit: string } | null {
  const m = line.toUpperCase().replace(/\s/g, "").match(/^(\d[\d,]*(?:\.\d+)?)([A-Z]+)\.?$/);
  const unit = m && UNITS.find(([re]) => re.test(m[2]));
  if (!m || !unit) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return n > 0 ? { quantity: String(n), unit: unit[1] } : null;
}

/** Null for units that are counted: a guess would be worse than a blank. */
export function toKg(quantity: number, unit: string): number | null {
  const u = UNITS.find(([, code]) => code === unit);
  if (!u) throw new Error(`Unknown unit ${unit}`);
  return u[2] === null ? null : Math.round(quantity * u[2] * 1000) / 1000;
}
/** `partial` means some items have no weight, so `kg` is not the whole load. */
export function totalWeight(items: { quantityKg: number | null }[]): { kg: number | null; partial: boolean } {
  const known = items.flatMap((i) => (i.quantityKg === null ? [] : [i.quantityKg]));
  return { kg: known.length ? Math.round(known.reduce((a, b) => a + b, 0) * 1000) / 1000 : null, partial: known.length < items.length };
}

/** Invoice numbers have no fixed format, so any repair here must be shown to the guard. */
export function parseInvoiceNo(line: string): { value: string; repaired: boolean; suspicious: boolean } | null {
  const t = line.toUpperCase().replace(/\s/g, "").replace(/^[:.\-]+/, "");
  if (!/^[A-Z0-9][A-Z0-9#\/\-]{2,24}$/.test(t) || !/\d/.test(t) || parseDate(line)) return null;
  const parts = t.split("/");
  // A prefix like 5IMC0/ is letters that were read as digits
  const letters = parts[0].replace(/[^A-Z]/g, "").length;
  if (parts.length > 1 && letters >= 3 && letters < parts[0].length) {
    const fixed = fit(parts[0], "L".repeat(parts[0].length));
    if (fixed) parts[0] = fixed.value;
  }
  const value = parts.join("/");
  // 26-27 is a financial year; 26-23 cannot be
  const suspicious = parts.some((p) => { const y = p.match(/^(\d\d)-(\d\d)$/); return !!y && (+y[1] + 1) % 100 !== +y[2]; });
  return { value, repaired: value !== t, suspicious };
}

/** 0..1, where 1 is identical (ignores case, spaces and punctuation). Gives 0 early when it cannot reach `atLeast`. */
export function similarity(a: string, b: string, atLeast = 0): number {
  const s = compact(a), t = compact(b);
  if (!s || !t || Math.min(s.length, t.length) / Math.max(s.length, t.length) < atLeast) return 0;
  let row = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i++) {
    const next = [i];
    for (let j = 1; j <= t.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1));
    row = next;
  }
  return 1 - row[t.length] / Math.max(s.length, t.length);
}
