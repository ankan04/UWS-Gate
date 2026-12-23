import type { Field, FieldKey } from "@uws/domain";
import { useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import * as api from "../api";
import { Alert } from "../components/Alert";
import { BillViewer } from "../components/BillViewer";
import { Icon } from "../components/Icon";
import { LABELS } from "../labels";

const GROUPS: { title: string; keys: FieldKey[] }[] = [
  { title: "Who it is from and for", keys: ["supplier", "supplierGstin", "buyerGstin"] },
  { title: "Invoice", keys: ["invoiceNo", "invoiceDate", "poNo"] },
  { title: "Vehicle", keys: ["vehicleNo", "ewayBillNo"] },
  { title: "Goods", keys: ["material", "quantity", "unit"] },
];
const ORDER = GROUPS.flatMap((g) => g.keys);
const OPTIONAL = new Set<FieldKey>(["poNo", "ewayBillNo", "supplierGstin"]);
const NUMERIC = new Set<FieldKey>(["poNo", "ewayBillNo"]);

type Values = Record<FieldKey, string>;
interface Draft { scanId: string; values: Values; checked: FieldKey[] }
const DRAFT = "uws-draft";

/** Work in progress survives a refresh or a look at another screen. Only the latest scan is kept. */
function loadDraft(scan: api.ScanResponse): Draft {
  try {
    const d = JSON.parse(sessionStorage.getItem(DRAFT) ?? "null") as Draft | null;
    if (d?.scanId === scan.scanId) return d;
  } catch { /* storage blocked or unreadable: start fresh */ }
  return { scanId: scan.scanId, values: Object.fromEntries(ORDER.map((k) => [k, scan.fields[k].value])) as Values, checked: [] };
}
function storeDraft(d: Draft | null) {
  try { d ? sessionStorage.setItem(DRAFT, JSON.stringify(d)) : sessionStorage.removeItem(DRAFT); } catch { /* storage blocked */ }
}

export function ReviewPage() {
  const scan = useLocation().state as api.ScanResponse | null;
  return scan?.scanId ? <Review key={scan.scanId} scan={scan} /> : <Navigate to="/" replace />;
}

function Review({ scan }: { scan: api.ScanResponse }) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState(() => loadDraft(scan));
  const [errors, setErrors] = useState<Partial<Values>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const { values, checked } = draft;
  useEffect(() => storeDraft(draft), [draft]);

  const waiting = (k: FieldKey) => {
    const s = scan.fields[k].status;
    return s === "check" ? !checked.includes(k) : s === "missing" && !OPTIONAL.has(k) && !values[k].trim();
  };
  const left = ORDER.filter(waiting);
  const [active, setActive] = useState<FieldKey | undefined>(left[0]);
  const accept = (k: FieldKey, v?: string) => {
    setDraft((d) => ({ ...d, values: v === undefined ? d.values : { ...d.values, [k]: v }, checked: d.checked.includes(k) ? d.checked : [...d.checked, k] }));
    if (v !== undefined) setErrors((x) => ({ ...x, [k]: undefined }));
  };
  /** "Looks right" or "Use …": the buttons vanish, so take the guard to the next check without opening the keyboard. */
  const settle = (k: FieldKey, v?: string) => {
    accept(k, v);
    const next = left.find((x) => x !== k);
    if (next) setActive(next);
    const target = document.getElementById(next ? `${next}-row` : "save");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  };
  const retake = () => { storeDraft(null); navigate("/"); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (left.length) return document.getElementById(left[0])?.focus();
    setBusy(true); setMessage("");
    try {
      const saved = await api.save({ scanId: scan.scanId, ...values });
      storeDraft(null);
      navigate("/bills", { replace: true, state: { saved: { id: saved.id, invoiceNo: saved.invoiceNo } } });
    } catch (err) {
      const x = err as api.ApiError;
      setErrors(x.fields ?? {}); setMessage(x.message); setBusy(false);
      const first = ORDER.find((k) => x.fields?.[k]);
      if (first) document.getElementById(first)?.focus();
    }
  };

  const control = (k: FieldKey) => {
    const common = { id: k, value: values[k], "aria-invalid": !!errors[k], "aria-describedby": `${k}-note`, onFocus: () => setActive(k) };
    const onChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => accept(k, e.target.value);
    if (k === "buyerGstin") return (
      <select {...common} onChange={onChange}>
        <option value="">Choose company</option>
        {scan.companies.map((c) => <option key={c.gstin} value={c.gstin}>{c.name}</option>)}
      </select>
    );
    if (k === "unit") return (
      <select {...common} onChange={onChange}>
        <option value="">Choose unit</option><option value="KG">Kilograms</option><option value="MT">Tonnes (MT)</option><option value="QTL">Quintals</option>
      </select>
    );
    return <input {...common} onChange={onChange} type={k === "invoiceDate" ? "date" : "text"} autoComplete="off" spellCheck={false}
      inputMode={k === "quantity" ? "decimal" : NUMERIC.has(k) ? "numeric" : undefined}
      autoCapitalize={k === "supplier" || k === "material" ? "words" : "characters"} />;
  };

  const row = (k: FieldKey) => {
    const f = scan.fields[k], need = waiting(k), problem = errors[k];
    const note = problem ?? (need ? f.note ?? "Not found on the bill. Type it in." : f.status === "ok" ? source(f, values[k]) : "");
    return (
      <div className={`field ${need ? "need" : ""} ${problem ? "bad" : ""}`} key={k} id={`${k}-row`} tabIndex={-1}>
        <label htmlFor={k}>{LABELS[k]}{OPTIONAL.has(k) && <span> (optional)</span>}</label>
        <div className="field-body">
          {f.status !== "ok" && f.box && <Strip box={f.box} scan={scan} />}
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
        <p className="lead" role="status">{left.length ? `${left.length} ${left.length === 1 ? "detail needs" : "details need"} your check. Compare with the bill.` : "All details checked. Save when you are ready."}</p>
        {scan.retake && <Alert>{scan.retake} <button type="button" onClick={retake}>Scan again</button></Alert>}
        {scan.pages > 1 && <Alert tone="notice">This PDF has {scan.pages} pages. Only page 1 was read.</Alert>}
      </div>
      <BillViewer url={scan.photoUrl} size={scan.photoSize} box={active && scan.fields[active].box} label={active ? LABELS[active] : ""} />
      <div className="review-fields">
        {GROUPS.map((g) => <fieldset key={g.title}><legend>{g.title}</legend>{g.keys.map(row)}</fieldset>)}
        {message && <Alert>{message}</Alert>}
        <div className="save">
          <button type="button" onClick={retake}>Scan again</button>
          <button id="save" className="primary" disabled={busy}>{busy ? "Saving…" : left.length ? `Go to next check (${left.length} left)` : "Save bill"}</button>
        </div>
      </div>
    </form>
  );
}

const source = (f: Field, value: string) => value !== f.value ? "" : f.source === "qr" ? "From the QR code" : f.source === "po-list" ? "Matches the PO list" : "";

/** The part of the photo this value came from, enlarged. For phones, where the whole bill does not fit beside the form. */
function Strip({ box, scan }: { box: NonNullable<Field["box"]>; scan: api.ScanResponse }) {
  const { width, height } = scan.photoSize;
  const pad = 0.6 * box.h * height;
  const x = Math.max(0, box.x * width - pad * 2), y = Math.max(0, box.y * height - pad);
  const w = Math.min(width - x, box.w * width + pad * 4), h = Math.min(height - y, box.h * height + pad * 2);
  return (
    <svg className="strip" viewBox={`${x} ${y} ${w} ${h}`} role="img" aria-label="This detail on the bill">
      <image href={scan.photoUrl} width={width} height={height} />
    </svg>
  );
}
