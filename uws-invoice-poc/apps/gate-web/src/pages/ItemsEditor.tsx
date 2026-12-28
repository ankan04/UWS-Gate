import type { ItemKey, ItemList } from "@uws/domain";
import { useState } from "react";
import type { ScanResponse } from "../api";
import { Alert } from "../components/Alert";
import { Icon } from "../components/Icon";
import { Strip } from "../components/Strip";
import { items as nItems } from "../format";
import { LABELS } from "../labels";

const CELLS: ItemKey[] = ["material", "hsn", "quantity", "unit"];
const UNITS = { "Weighed": { KG: "Kilograms", MT: "Tonnes", QTL: "Quintals" }, "Counted, no weight": { NOS: "Numbers", PCS: "Pieces", ROLL: "Rolls", BAG: "Bags", BOX: "Boxes" } };

/** `line` is the row on the scan, or null for a row the guard added. `checked` are the uncertain cells the guard has settled. */
export interface DraftItem extends Record<ItemKey, string> { key: number; line: number | null; checked: ItemKey[] }
/** `confirmed` is the item count the guard agreed to. Any later change clears it. */
export interface ItemsDraft { rows: DraftItem[]; confirmed: number | null; nextKey: number }

export const itemsDraft = (list: ItemList): ItemsDraft => ({
  rows: list.rows.map((r) => ({ key: r.line, line: r.line, material: r.material.value, hsn: r.hsn.value, quantity: r.quantity.value, unit: r.unit.value, checked: [] })),
  confirmed: null, nextKey: list.rows.length + 1,
});
export const rowId = (r: DraftItem) => `item-${r.key}`;
export const cellId = (r: DraftItem, k: keyof DraftItem) => `item-${r.key}-${k}`;
export const countId = "item-count";

const cellWaiting = (r: DraftItem, list: ItemList, k: ItemKey) => {
  if (k !== "hsn" && !r[k].trim()) return true;
  return list.rows.find((x) => x.line === r.line)?.[k].status === "check" && !r.checked.includes(k);
};
const rowsChanged = (d: ItemsDraft, list: ItemList) => d.rows.length !== list.rows.length || d.rows.some((r) => r.line === null);
/** Same rule as the API: an uncertain list, or rows added or removed. */
export const mustConfirm = (d: ItemsDraft, list: ItemList) => list.status !== "ok" || rowsChanged(d, list);
export const itemsWaiting = (d: ItemsDraft, list: ItemList) => [
  ...d.rows.filter((r) => CELLS.some((k) => cellWaiting(r, list, k))).map(rowId),
  ...(!d.rows.length || (mustConfirm(d, list) && d.confirmed !== d.rows.length) ? [countId] : []),
];

interface Props {
  scan: ScanResponse; list: ItemList; draft: ItemsDraft; errors: Record<string, string | undefined>;
  onChange: (d: ItemsDraft) => void; onFocus: (id: string) => void; onSettled: (id: string) => void;
}

export function ItemsEditor({ scan, list, draft, errors, onChange, onFocus, onSettled }: Props) {
  const n = draft.rows.length;
  const [removed, setRemoved] = useState<{ row: DraftItem; at: number } | null>(null);
  const change = (rows: DraftItem[], nextKey = draft.nextKey) => onChange({ rows, nextKey, confirmed: null });
  const edit = (r: DraftItem, k: ItemKey, value: string) => change(draft.rows.map((x) => (x === r ? { ...x, [k]: value, checked: [...new Set([...x.checked, k])] } : x)));
  const settle = (r: DraftItem) => {
    // Agreeing with what was read changes nothing, so a confirmed count stays
    onChange({ ...draft, rows: draft.rows.map((x) => (x === r ? { ...x, checked: CELLS } : x)) });
    onSettled(rowId(r));
  };
  const add = () => {
    const row: DraftItem = { key: draft.nextKey, line: null, material: "", hsn: "", quantity: "", unit: "", checked: [] };
    change([...draft.rows, row], draft.nextKey + 1);
    requestAnimationFrame(() => document.getElementById(cellId(row, "material"))?.focus());
  };
  const remove = (r: DraftItem) => { setRemoved({ row: r, at: draft.rows.indexOf(r) }); change(draft.rows.filter((x) => x !== r)); };
  const undo = () => { if (removed) change(draft.rows.toSpliced(removed.at, 0, removed.row)); setRemoved(null); };

  const item = (r: DraftItem, index: number) => {
    const read = list.rows.find((x) => x.line === r.line);
    const waiting = CELLS.filter((k) => cellWaiting(r, list, k));
    const problem = (k: ItemKey) => errors[`items.${index}.${k}`];
    const props = (k: ItemKey) => ({ id: cellId(r, k), value: r[k], "aria-label": `${LABELS[k]}, item ${index + 1}`, "aria-invalid": !!problem(k), className: waiting.includes(k) ? "unsure" : "", onFocus: () => onFocus(cellId(r, k)) });
    const notes = CELLS.flatMap((k) => { const text = problem(k) ?? (waiting.includes(k) ? (r[k].trim() ? read?.[k].note : "needs to be filled in") : undefined); return text ? [[k, text] as const] : []; });
    const flagged = read && waiting.find((k) => read[k].box);
    return (
      <li key={r.key} id={rowId(r)} tabIndex={-1} className={`item ${waiting.length ? "need" : ""} ${CELLS.some(problem) ? "bad" : ""}`}>
        <span className="item-no">{index + 1}</span>
        <textarea {...props("material")} rows={r.material.length > 38 ? 2 : 1} onChange={(e) => edit(r, "material", e.target.value.replace(/\n/g, " "))} placeholder="Material" />
        <button type="button" className="quiet remove" onClick={() => remove(r)} aria-label={`Remove item ${index + 1}`}><Icon name="close" /></button>
        <div className="item-cells">
          <label>Quantity<input {...props("quantity")} inputMode="decimal" autoComplete="off" onChange={(e) => edit(r, "quantity", e.target.value)} /></label>
          <label>Unit<select {...props("unit")} onChange={(e) => edit(r, "unit", e.target.value)}>
            <option value="">Choose</option>
            {Object.entries(UNITS).map(([group, units]) => <optgroup key={group} label={group}>{Object.entries(units).map(([v, name]) => <option key={v} value={v}>{name}</option>)}</optgroup>)}
          </select></label>
          <label>HSN<input {...props("hsn")} inputMode="numeric" autoComplete="off" onChange={(e) => edit(r, "hsn", e.target.value)} /></label>
        </div>
        {(notes.length > 0 || waiting.length > 0) && (
          <div className="item-check">
            {flagged && <Strip box={read[flagged].box!} scan={scan} />}
            {notes.map(([k, text]) => <p key={k} className="note">{LABELS[k]}: {text[0].toLowerCase() + text.slice(1)}</p>)}
            <div className="chips">
              {waiting.length > 0 && CELLS.every((k) => k === "hsn" || r[k].trim()) && <button type="button" className="primary" onClick={() => settle(r)}><Icon name="check" />Looks right</button>}
              {waiting.flatMap((k) => (read?.[k].alternatives ?? []).slice(0, 3).map((a) => <button type="button" key={k + a} onClick={() => edit(r, k, a)}>Use {a}</button>))}
            </div>
          </div>
        )}
      </li>
    );
  };

  const confirm = mustConfirm(draft, list), done = n > 0 && draft.confirmed === n;
  return (
    <fieldset className="items">
      <legend>{nItems(list.rows.length)} found{rowsChanged(draft, list) && <span>, {n} after your changes</span>}</legend>
      <ol>{draft.rows.map(item)}</ol>
      {removed && <Alert tone="notice">Item removed. <button type="button" onClick={undo}>Put it back</button></Alert>}
      <button type="button" className="add" onClick={add}>Add an item</button>
      {errors.items && <Alert>{errors.items}</Alert>}
      {n === 0 ? <div id={countId} tabIndex={-1}><Alert>Add at least one item.</Alert></div> : confirm && (
        <div id={countId} tabIndex={-1} className={`count ${done ? "done" : ""}`}>
          {done ? <p role="status"><Icon name="check" />You confirmed that the bill has {nItems(n)}.</p> : <>
            <p>{list.status !== "ok" ? list.note : "You added or removed an item."}</p>
            <p><b>Count the items on the bill. Are there {n}?</b></p>
            <button type="button" className="primary" onClick={() => { onChange({ ...draft, confirmed: n }); onSettled(countId); }}>Yes, the bill has {nItems(n)}</button>
          </>}
        </div>
      )}
    </fieldset>
  );
}
