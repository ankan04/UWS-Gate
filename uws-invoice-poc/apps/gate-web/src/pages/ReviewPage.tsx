import type { Field, FieldKey } from "@uws/domain";
import { useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import * as api from "../api";
import { Alert } from "../components/Alert";
import { BillViewer } from "../components/BillViewer";
import { Icon } from "../components/Icon";
import { Strip } from "../components/Strip";
import { LABELS } from "../labels";
import { DetailsDraft, detailId, detailsDraft, DetailsEditor } from "./DetailsEditor";
import { cellId, countId, DraftItem, itemsDraft, ItemsDraft, ItemsEditor, itemsWaiting, mustConfirm, rowId } from "./ItemsEditor";

const GROUPS: { title: string; keys: FieldKey[] }[] = [
  { title: "Who it is from and for", keys: ["supplier", "supplierGstin", "buyerGstin"] },
  { title: "Invoice", keys: ["invoiceNo", "invoiceDate", "poNo"] },
  { title: "Vehicle", keys: ["vehicleNo", "ewayBillNo"] },
];
const ORDER = GROUPS.flatMap((g) => g.keys);
const OPTIONAL = new Set<FieldKey>(["poNo", "ewayBillNo", "supplierGstin", "vehicleNo", "buyerGstin"]);
const NUMERIC = new Set<FieldKey>(["poNo", "ewayBillNo"]);

type Values = Record<FieldKey, string>;
interface Draft { scanId: string; values: Values; checked: FieldKey[]; items: ItemsDraft | null; details: DetailsDraft }
const DRAFT = "uws-draft-details";

/** Work in progress survives a refresh or a look at another screen. Only the latest scan is kept. */
function loadDraft(scan: api.ScanResponse): Draft {
  try {
    const d = JSON.parse(sessionStorage.getItem(DRAFT) ?? "null") as Draft | null;
    if (d?.scanId === scan.scanId) return d;
  } catch { /* storage blocked or unreadable: start fresh */ }
  return { scanId: scan.scanId, values: Object.fromEntries(ORDER.map((k) => [k, scan.fields[k].value])) as Values, checked: [], items: scan.items && itemsDraft(scan.items), details: detailsDraft(scan.details) };
}
function storeDraft(d: Draft | null) {
  try { d ? sessionStorage.setItem(DRAFT, JSON.stringify(d)) : sessionStorage.removeItem(DRAFT); } catch { /* storage blocked */ }
}

export function ReviewPage() {
  const scan = useLocation().state as api.ScanResponse | null;
  return scan?.scanId && scan.details ? <Review key={scan.scanId} scan={scan} /> : <Navigate to="/" replace />;
}

function Review({ scan }: { scan: api.ScanResponse }) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState(() => loadDraft(scan));
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const { values, checked } = draft;
  useEffect(() => storeDraft(draft), [draft]);

  const waiting = (k: FieldKey) => {
    const s = scan.fields[k].status;
    return s === "check" ? !checked.includes(k) : s === "missing" && !OPTIONAL.has(k) && !values[k].trim();
  };
  /** Element ids of everything still to check, in screen order. */
  const left: string[] = [...ORDER.filter(waiting), ...(draft.items && scan.items ? itemsWaiting(draft.items, scan.items) : [])];
  /** Allowed, but said out loud: a truck bill should have both. */
  const blank = [!values.vehicleNo.trim() && "vehicle number", !values.buyerGstin && "company"].filter(Boolean).join(" or ");
  const spots = spotsOf(scan, draft.items);
  const [active, setActive] = useState<string | undefined>(left[0]);
  const accept = (k: FieldKey, v?: string) => {
    setDraft((d) => ({ ...d, values: v === undefined ? d.values : { ...d.values, [k]: v }, checked: d.checked.includes(k) ? d.checked : [...d.checked, k] }));
    if (v !== undefined) setErrors((x) => ({ ...x, [k]: undefined }));
  };
  /** "Looks right" or "Use …": the buttons vanish, so take the guard to the next check without opening the keyboard. */
  const settle = (k: FieldKey, v?: string) => { accept(k, v); goOn(k); };
  const goOn = (done: string) => {
    const next = left.find((x) => x !== done);
    if (next) setActive(next);
    const target = document.getElementById(next ? `${next}-row` : "save") ?? document.getElementById(next ?? "");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  };
  const setItems = (items: ItemsDraft) => {
    setDraft((d) => ({ ...d, items }));
    setErrors((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !k.startsWith("items"))));
  };
  const retake = () => { storeDraft(null); navigate("/"); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (left.length) { const el = document.getElementById(left[0]); setActive(left[0]); el?.focus(); return el?.scrollIntoView({ block: "center" }); }
    setBusy(true); setMessage("");
    try {
      const saved = await api.save({
        scanId: scan.scanId, ...Object.fromEntries(ORDER.map((k) => [k, values[k]])),
        ...(draft.items && scan.items && {
          items: draft.items.rows.map(({ line, material, hsn, quantity, unit }) => ({ line, material, hsn, quantity, unit })),
          confirmedCount: mustConfirm(draft.items, scan.items) ? draft.items.confirmed : null,
        }),
        details: draft.details.values.map((value, index) => ({ index, value, checked: draft.details.checked.includes(index) })),
      });
      storeDraft(null);
      navigate("/bills", { replace: true, state: { saved: { id: saved.id, invoiceNo: saved.invoiceNo } } });
    } catch (err) {
      const x = err as api.ApiError;
      setErrors(x.fields ?? {}); setMessage(x.message); setBusy(false);
      const first = Object.keys(x.fields ?? {})[0], [, row, cell] = (first ?? "").match(/^items\.(\d+)\.(\w+)$/) ?? [];
      const id = row && draft.items ? cellId(draft.items.rows[+row], cell as keyof DraftItem) : first;
      if (id) document.getElementById(id)?.focus();
    }
  };

  const control = (k: FieldKey) => {
    const common = { id: k, value: values[k], "aria-invalid": !!errors[k], "aria-describedby": `${k}-note`, onFocus: () => setActive(k) };
    const onChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => accept(k, e.target.value);
    if (k === "buyerGstin") return (
      <select {...common} onChange={onChange}>
        <option value="">None of our companies</option>
        {scan.companies.map((c) => <option key={c.gstin} value={c.gstin}>{c.name}</option>)}
      </select>
    );
    return <input {...common} onChange={onChange} type={k === "invoiceDate" ? "date" : "text"} autoComplete="off" spellCheck={false}
      inputMode={NUMERIC.has(k) ? "numeric" : undefined}
      autoCapitalize={k === "supplier" ? "words" : "characters"} />;
  };

  const row = (k: FieldKey) => {
    const f = scan.fields[k], need = waiting(k), problem = errors[k];
    const note = problem ?? (need ? f.note ?? "Not found on the bill. Type it in." : f.status === "ok" ? source(f, values[k]) : "");
    return (
      <div className={`field ${need ? "need" : ""} ${problem ? "bad" : ""}`} key={k} id={`${k}-row`} tabIndex={-1}>
        <label htmlFor={k}>{LABELS[k]}{OPTIONAL.has(k) && <span> (optional)</span>}</label>
        <div className="field-body">
          {f.status !== "ok" && f.box && <Strip box={f.box} page={f.page} scan={scan} />}
          {control(k)}
          <div id={`${k}-note`} className="note">{note}</div>
          {need && f.status === "check" && (
            <div className="chips">
              <button type="button" className="primary" onClick={() => settle(k)}><Icon name="check" />Looks right</button>
              {f.alternatives.slice(0, 3).map((a) => <button type="button" key={a} onClick={() => settle(k, a)}>Use {a}</button>)}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <form className="page review" onSubmit={submit} noValidate>
      <div className="review-head">
        <h1>Check the bill</h1>
        <p className="lead" role="status">{left.length ? `${left.length} ${left.length === 1 ? "thing needs" : "things need"} your check. Compare with the bill.` : "The main details are ready. Look over the rest, then save."}</p>
        {scan.retake && <Alert>{scan.retake} <button type="button" onClick={retake}>Scan again</button></Alert>}
        {scan.pages > scan.pageSizes.length && <Alert tone="notice">Only the first {scan.pageSizes.length} of {scan.pages} pages were read.</Alert>}
        {scan.items && scan.pages > 1 && <Alert tone="notice">Items were read from page 1 only. Add the other items by hand.</Alert>}
      </div>
      <BillViewer url={scan.photoUrl} sizes={scan.pageSizes} page={active ? spots[active]?.page : undefined} box={active ? spots[active]?.box : undefined} label={active ? spots[active]?.label ?? "" : ""} />
      <div className="review-fields">
        {GROUPS.map((g) => <fieldset key={g.title}><legend>{g.title}</legend>{g.keys.map(row)}</fieldset>)}
        {draft.items && scan.items && <ItemsEditor scan={scan} list={scan.items} draft={draft.items} errors={errors} onChange={setItems} onFocus={setActive} onSettled={goOn} />}
        <DetailsEditor scan={scan} draft={draft.details} onChange={(details) => setDraft((d) => ({ ...d, details }))} onFocus={setActive} />
        {blank && <Alert tone="notice">This bill has no {blank}. If it came on a truck, fill it in above before you save.</Alert>}
        {message && <Alert>{message}</Alert>}
        <div className="save">
          <button type="button" onClick={retake}>Scan again</button>
          <button id="save" className="primary" disabled={busy}>{busy ? "Saving…" : left.length ? `Go to next check (${left.length} left)` : blank ? `Save without ${blank}` : "Save bill"}</button>
        </div>
      </div>
    </form>
  );
}

const source = (f: Field, value: string) => value !== f.value ? "" : f.source === "qr" ? "From the QR code" : f.source === "po-list" ? "Matches the PO list" : "";

/** Where each input's value is on the bill, so the viewer can zoom to it. */
function spotsOf(scan: api.ScanResponse, draft: ItemsDraft | null) {
  const spots: Record<string, { box?: Field["box"]; page?: number; label: string }> = {};
  for (const k of ORDER) spots[k] = { box: scan.fields[k].box, page: scan.fields[k].page, label: LABELS[k] };
  scan.details.forEach((d, i) => { spots[detailId(i)] = { box: d.box, page: d.page, label: d.label }; });
  draft?.rows.forEach((r, n) => {
    const read = scan.items?.rows.find((x) => x.line === r.line);
    for (const k of ["material", "hsn", "quantity", "unit"] as const) spots[cellId(r, k)] = { box: read?.[k].box, label: `Item ${n + 1}, ${LABELS[k].toLowerCase()}` };
    const flagged = read && (["material", "quantity", "unit", "hsn"] as const).find((k) => read[k].status === "check");
    spots[rowId(r)] = { box: read?.[flagged ?? "material"].box ?? read?.quantity.box, label: `Item ${n + 1}` };
  });
  spots[countId] = { label: "Items" };
  return spots;
}
