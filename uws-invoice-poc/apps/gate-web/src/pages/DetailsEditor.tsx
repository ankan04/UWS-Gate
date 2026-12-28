import type { Detail, DetailGroup } from "@uws/domain";
import type { ScanResponse } from "../api";
import { Icon } from "../components/Icon";
import { Strip } from "../components/Strip";
import { DETAIL_GROUPS } from "../labels";

export interface DetailsDraft { values: string[]; checked: number[] }
export const detailsDraft = (details: Detail[]): DetailsDraft => ({ values: details.map((d) => d.value), checked: [] });
export const detailId = (i: number) => `detail-${i}`;
export const unchecked = (d: DetailsDraft, details: Detail[]) => details.filter((x, i) => x.status === "check" && !d.checked.includes(i) && d.values[i].trim()).length;

interface Props { scan: ScanResponse; draft: DetailsDraft; onChange: (d: DetailsDraft) => void; onFocus: (id: string) => void }

/** Everything else on the bill. Nothing here stops the bill being saved. */
export function DetailsEditor({ scan, draft, onChange, onFocus }: Props) {
  const { details, otherText } = scan, open = unchecked(draft, details);
  const set = (i: number, value = draft.values[i]) => onChange({ values: draft.values.map((v, n) => (n === i ? value : v)), checked: [...new Set([...draft.checked, i])] });
  const row = (d: Detail, i: number) => {
    const value = draft.values[i], need = d.status === "check" && !draft.checked.includes(i) && !!value.trim();
    const props = { id: detailId(i), value, onFocus: () => onFocus(detailId(i)), "aria-describedby": `${detailId(i)}-note` };
    return (
      <div className={`field ${need ? "need" : ""}`} key={i}>
        <label htmlFor={detailId(i)}>{d.label}</label>
        <div className="field-body">
          {need && d.box && <Strip box={d.box} page={d.page} scan={scan} />}
          {d.value.length > 38
            ? <textarea {...props} rows={Math.min(5, Math.ceil(d.value.length / 38))} onChange={(e) => set(i, e.target.value.replace(/\n/g, " "))} />
            : <input {...props} type="text" autoComplete="off" spellCheck={false} onChange={(e) => set(i, e.target.value)} />}
          <div id={`${detailId(i)}-note`} className="note">{need ? d.note : value.trim() ? "" : "Blank, so it will not be saved"}</div>
          {need && (
            <div className="chips">
              <button type="button" onClick={() => set(i)}><Icon name="check" />Looks right</button>
              {d.alternatives.slice(0, 3).map((a) => <button type="button" key={a} onClick={() => set(i, a)}>Use {a}</button>)}
            </div>
          )}
        </div>
      </div>
    );
  };
  return (
    <section className="details" aria-labelledby="details">
      <h2 id="details">Also on this bill</h2>
      <p>{!details.length ? "No other details were found." : open ? `${open} not checked yet. You can save without checking them, and the saved bill will say so.` : "Change anything that is wrong."}</p>
      {(Object.keys(DETAIL_GROUPS) as DetailGroup[]).map((g) => {
        const rows = details.map((d, i) => [d, i] as const).filter(([d]) => d.group === g);
        return rows.length > 0 && <fieldset key={g}><legend>{DETAIL_GROUPS[g]}</legend>{rows.map(([d, i]) => row(d, i))}</fieldset>;
      })}
      {otherText.length > 0 && <OtherText lines={otherText} />}
    </section>
  );
}

export function OtherText({ lines }: { lines: string[] }) {
  return <details className="other-text"><summary>Other text on the bill ({lines.length} {lines.length === 1 ? "line" : "lines"})</summary><ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul></details>;
}
