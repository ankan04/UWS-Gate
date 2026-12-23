import type { Field, FieldKey } from "@uws/domain";
import { useState } from "react";
import * as api from "./api";
import { LABELS } from "./labels";

const ORDER = Object.keys(LABELS) as FieldKey[];
const OPTIONAL = new Set<FieldKey>(["poNo", "ewayBillNo", "supplierGstin"]);

export function Review({ scan, onRetake, onSaved }: { scan: api.ScanResponse; onRetake: () => void; onSaved: (i: api.Invoice) => void }) {
  const [values, setValues] = useState(() => Object.fromEntries(ORDER.map((k) => [k, scan.fields[k].value])) as Record<FieldKey, string>);
  const [checked, setChecked] = useState<Set<FieldKey>>(new Set());
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const waiting = (k: FieldKey) => {
    const s = scan.fields[k].status;
    return s === "check" ? !checked.has(k) : s === "missing" && !OPTIONAL.has(k) && !values[k].trim();
  };
  const left = ORDER.filter(waiting);
  const accept = (k: FieldKey) => setChecked((c) => new Set(c).add(k));
  const change = (k: FieldKey, v: string) => { setValues((x) => ({ ...x, [k]: v })); setErrors((x) => ({ ...x, [k]: undefined })); accept(k); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (left.length) return document.getElementById(left[0])?.focus();
    setBusy(true); setMessage("");
    try { onSaved(await api.save({ scanId: scan.scanId, ...values })); }
    catch (err) {
      const x = err as api.ApiError;
      setErrors(x.fields ?? {}); setMessage(x.message); setBusy(false);
      const first = ORDER.find((k) => x.fields?.[k]);
      if (first) document.getElementById(first)?.focus();
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <h1>Check the bill</h1>
      {scan.retake && <div className="alert" role="alert">{scan.retake} <button type="button" onClick={onRetake}>Take it again</button></div>}
      {scan.pages > 1 && <p className="notice">This PDF has {scan.pages} pages. Only page 1 was read.</p>}
      <p className="lead">{left.length ? `${left.length} ${left.length === 1 ? "detail needs" : "details need"} your check. Compare with the strip from the photo.` : "All details checked. Save when you are ready."}</p>
      {ORDER.map((k) => {
        const f = scan.fields[k], need = waiting(k), problem = errors[k];
        const common = { id: k, value: values[k], "aria-invalid": !!problem, "aria-describedby": `${k}-note` };
        return (
          <div className={`field ${need ? "need" : ""} ${problem ? "bad" : ""}`} key={k}>
            <label htmlFor={k}>{LABELS[k]}{OPTIONAL.has(k) && <span> (optional)</span>}</label>
            {f.status !== "ok" && f.box && <Strip box={f.box} scan={scan} />}
            {k === "buyerGstin" ? (
              <select {...common} onChange={(e) => change(k, e.target.value)}>
                <option value="">Choose company</option>
                {scan.companies.map((c) => <option key={c.gstin} value={c.gstin}>{c.name}</option>)}
              </select>
            ) : k === "unit" ? (
              <select {...common} onChange={(e) => change(k, e.target.value)}>
                <option value="">Choose unit</option><option value="KG">Kilograms</option><option value="MT">Tonnes (MT)</option><option value="QTL">Quintals</option>
              </select>
            ) : (
              <input {...common} type={k === "invoiceDate" ? "date" : "text"} inputMode={k === "quantity" ? "decimal" : ["poNo", "ewayBillNo"].includes(k) ? "numeric" : undefined}
                autoComplete="off" autoCapitalize={["supplier", "material"].includes(k) ? "words" : "characters"} spellCheck={false} onChange={(e) => change(k, e.target.value)} />
            )}
            <div id={`${k}-note`} className="note">{problem ?? (need ? f.note ?? "Not found on the bill. Type it in." : f.status === "ok" ? source(f, values[k]) : "")}</div>
            {need && f.status === "check" && (
              <div className="chips">
                <button type="button" className="right" onClick={() => accept(k)}>Looks right</button>
                {f.alternatives.slice(0, 3).map((a) => <button type="button" key={a} onClick={() => change(k, a)}>Use {a}</button>)}
              </div>
            )}
          </div>
        );
      })}
      {message && <p className="alert" role="alert">{message}</p>}
      <div className="save">
        <button className="primary" disabled={busy}>{busy ? "Saving…" : left.length ? `Go to next check (${left.length} left)` : "Save bill"}</button>
        <button type="button" onClick={onRetake}>Take it again</button>
      </div>
    </form>
  );
}

const source = (f: Field, value: string) => value !== f.value ? "" : f.source === "qr" ? "From the QR code" : f.source === "po-list" ? "Matches the PO list" : "";

/** The part of the photo this value came from, enlarged. */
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
