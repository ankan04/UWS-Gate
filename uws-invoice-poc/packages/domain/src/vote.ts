import { compact } from "./formats";
import { Field, OcrLine, OcrResult } from "./types";

/** One value from one read of the page. */
export interface Read { value: string; conf: number; line: OcrLine; doubt?: string; /** Other values the same read offers. */ others?: string[] }

export const empty = (): Field => ({ value: "", status: "missing", source: "none", alternatives: [] });

/** Like compact, but keeps decimal points: 9.155 and 9155 are not the same quantity. */
export const compactNumber = (s: string) => s.toUpperCase().replace(/[^A-Z0-9.]|\.(?!\d)|(?<!\d)\./g, "");

const longestNumber = (s: string) => (s.match(/\d+/g) ?? []).sort((a, b) => b.length - a.length)[0] ?? "";
/** A pass that gave no value may still show other digits in the same place, for example when only the label was misread. */
function contradicted(line: OcrLine, reads: Read[], ocr: OcrResult): boolean {
  const number = longestNumber(line.text);
  if (number.length < 4) return false;
  return ocr.passes.some((pass) => {
    if (pass.some((l) => reads.some((r) => r.line === l))) return false;
    const there = pass.filter((l) => Math.min(l.x1, line.x1) - Math.max(l.x0, line.x0) > 0.5 * (line.x1 - line.x0) && Math.min(l.y1, line.y1) - Math.max(l.y0, line.y0) > 0.5 * (line.y1 - line.y0));
    return there.length > 0 && !there.some((l) => l.text.replace(/\D/g, "").includes(number));
  });
}

/** Combine the reads from each pass. A field is "ok" only when every read agrees. */
export function vote(reads: Read[], ocr: OcrResult, same: (s: string) => string = compact): Field {
  if (!reads.length) return empty();
  const groups = new Map<string, Read[]>();
  for (const r of reads) groups.set(same(r.value), [...(groups.get(same(r.value)) ?? []), r]);
  const weight = (g: Read[]) => g.reduce((s, r) => s + r.conf, 0);
  const ranked = [...groups.values()].sort((a, b) => weight(b) - weight(a));
  // Same characters, but one read kept the spaces between words
  const show = (g: Read[]) => g.map((r) => r.value).sort((a, b) => b.length - a.length)[0];
  const doubt = ranked[0].every((r) => r.doubt) ? ranked[0][0].doubt : undefined;
  const note = doubt ?? (ranked.length > 1 ? "Read differently each time" : reads.length < 2 ? "Read only once" : contradicted(ranked[0][0].line, reads, ocr) ? "One of the reads shows something else" : undefined);
  const { x0, y0, x1, y1 } = ranked[0][0].line;
  const box = { x: x0 / ocr.width, y: y0 / ocr.height, w: (x1 - x0) / ocr.width, h: (y1 - y0) / ocr.height };
  const value = show(ranked[0]);
  const alternatives = [...new Set([...ranked.slice(1).map(show), ...reads.flatMap((r) => r.others ?? [])])].filter((a) => a !== value);
  return { box, value: show(ranked[0]), status: note ? "check" : "ok", source: "ocr", note, alternatives };
}
