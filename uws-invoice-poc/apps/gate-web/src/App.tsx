import { useEffect, useState } from "react";
import * as api from "./api";
import { LABELS } from "./labels";
import { Review } from "./Review";

type View = { name: "scan" } | { name: "review"; scan: api.ScanResponse } | { name: "list"; saved?: string } | { name: "detail"; id: string };

export function App() {
  const [view, setView] = useState<View>({ name: "scan" });
  useEffect(() => { window.scrollTo(0, 0); }, [view]);
  return (
    <>
      <header>
        <strong>UWS Gate</strong>
        <nav>
          <button aria-current={view.name === "scan" || view.name === "review"} onClick={() => setView({ name: "scan" })}>Scan</button>
          <button aria-current={view.name === "list" || view.name === "detail"} onClick={() => setView({ name: "list" })}>Saved bills</button>
        </nav>
      </header>
      <main>
        {view.name === "scan" && <Scan onDone={(scan) => setView({ name: "review", scan })} />}
        {view.name === "review" && <Review scan={view.scan} onRetake={() => setView({ name: "scan" })} onSaved={(i) => setView({ name: "list", saved: i.invoiceNo })} />}
        {view.name === "list" && <List saved={view.saved} onOpen={(id) => setView({ name: "detail", id })} />}
        {view.name === "detail" && <Detail id={view.id} />}
      </main>
    </>
  );
}

const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

function Scan({ onDone }: { onDone: (s: api.ScanResponse) => void }) {
  const [photo, setPhoto] = useState<File | null>(null);
  const [qr, setQr] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!photo || isPdf(photo)) return setPreview("");
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const read = async () => {
    setBusy(true); setError("");
    try { onDone(await api.scan(photo!, qr)); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  const pick = (set: (f: File) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) { set(f); setError(""); }
    e.target.value = "";
  };

  return (
    <section className="scan">
      <h1>Scan a supplier bill</h1>
      {photo && isPdf(photo) ? <p className="file">{photo.name}</p> : preview
        ? <img className={busy ? "preview busy" : "preview"} src={preview} alt="Bill you are about to read" />
        : <p className="lead">Lay the bill flat and fill the screen with it. Any direction is fine.</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      {busy ? <p className="working" role="status">Reading the bill. This takes about 15 seconds.</p> : (
        <div className="actions">
          {photo && <button className="primary" onClick={read}>Read this bill</button>}
          <label className={photo ? "button" : "button primary"}>{photo && !isPdf(photo) ? "Take it again" : "Take photo"}
            <input type="file" accept="image/*" capture="environment" onChange={pick(setPhoto)} /></label>
          <label className="button">Upload photo or PDF<input type="file" accept="image/*,application/pdf,.pdf" onChange={pick(setPhoto)} /></label>
          {photo && <label className="button">{qr ? "QR close-up added" : "Add QR close-up (optional)"}
            <input type="file" accept="image/*" capture="environment" onChange={pick(setQr)} /></label>}
        </div>
      )}
    </section>
  );
}

const day = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const kg = (n: number) => `${n.toLocaleString("en-IN")} kg`;

function List({ saved, onOpen }: { saved?: string; onOpen: (id: string) => void }) {
  const [rows, setRows] = useState<api.Invoice[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api.list().then(setRows, (e) => setError(e.message)); }, []);
  return (
    <section>
      <h1>Saved bills</h1>
      {saved && <p className="success" role="status">Bill {saved} saved</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      {rows?.length === 0 && <p className="lead">Nothing saved yet. Scan a bill to see it here.</p>}
      <ul className="list">{rows?.map((r) => (
        <li key={r.id}><button onClick={() => onOpen(r.id)}>
          <span><b>{r.supplier}</b><small>{r.invoiceNo}</small></span>
          <span className="end"><b>{kg(r.quantityKg)}</b><small>{r.vehicleNo}</small></span>
        </button></li>))}
      </ul>
    </section>
  );
}

function Detail({ id }: { id: string }) {
  const [v, setV] = useState<api.Invoice | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api.get(id).then(setV, (e) => setError(e.message)); }, [id]);
  if (error) return <p className="alert" role="alert">{error}</p>;
  if (!v) return <p className="lead">Loading…</p>;
  const rows: [string, string][] = [
    ["Company", v.company], ["Invoice date", day(v.invoiceDate)], ["PO number", v.poNo ? `${v.poNo} (${v.poMatched ? "in PO list" : "not matched"})` : "None"],
    ["Vehicle", v.vehicleNo], ["E-way bill", v.ewayBillNo ?? "None"], ["Material", v.material],
    ["Quantity", v.unit === "KG" ? kg(v.quantity) : `${v.quantity} ${v.unit} (${kg(v.quantityKg)})`], ["Supplier GSTIN", v.supplierGstin ?? "None"],
  ];
  return (
    <section>
      <h1>{v.supplier}</h1>
      <p className="lead">Invoice {v.invoiceNo}</p>
      <dl>{rows.map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>
      <h2>Changed by the guard</h2>
      {v.edits.length ? <ul className="edits">{v.edits.map((e) => <li key={e.field}>{LABELS[e.field]}: <s>{e.read || "blank"}</s> to <b>{e.saved || "blank"}</b></li>)}</ul> : <p>Nothing. Every field was saved as read.</p>}
      <img className="preview full" src={v.photoUrl} alt={`Photo of invoice ${v.invoiceNo}`} />
    </section>
  );
}
