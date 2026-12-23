import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import * as api from "../api";
import { Alert } from "../components/Alert";
import { Icon } from "../components/Icon";
import { Plate } from "../components/Plate";
import { dayTime, fileSize } from "../format";
import { useLoad } from "../useLoad";

const MAX_MB = 15; // same limit as the API
const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

export function ScanPage() {
  const navigate = useNavigate();
  const [bill, setBill] = useState<File | null>(null);
  const [qr, setQr] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!bill || isPdf(bill)) return setPreview("");
    const url = URL.createObjectURL(bill);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [bill]);

  const accept = (file: File | undefined, set: (f: File) => void) => {
    if (!file) return;
    if (file.size > MAX_MB * 1024 * 1024) return setError(`${file.name} is ${fileSize(file.size)}. The limit is ${MAX_MB} MB.`);
    setError(""); set(file);
  };
  const chooseBill = (f: File) => { setBill(f); setQr(null); }; // a QR close-up belongs to one bill
  const input = (set: (f: File) => void, camera: boolean) => (
    <input type="file" accept={camera ? "image/*" : "image/*,application/pdf,.pdf"} capture={camera ? "environment" : undefined}
      onChange={(e) => { accept(e.target.files?.[0], set); e.target.value = ""; }} />
  );

  const read = async () => {
    const controller = request.current = new AbortController();
    setBusy(true); setError("");
    try { navigate("/review", { state: await api.scan(bill!, qr, controller.signal) }); }
    catch (e) { if (!controller.signal.aborted) setError((e as Error).message); }
    finally { if (request.current === controller) setBusy(false); }
  };

  return (
    <div className="page scan">
      <section className="scan-main">
        <h1>Scan a supplier bill</h1>
        <p className="lead">Fill the frame with the whole bill. Any direction is fine.</p>
        {error && <Alert>{error}</Alert>}
        <div className={`frame ${over ? "over" : ""} ${busy ? "busy" : ""} ${preview ? "filled" : ""}`}
          onDragOver={(e) => { e.preventDefault(); if (!busy) setOver(true); }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
          onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy) accept(e.dataTransfer.files[0], chooseBill); }}>
          {preview ? <img src={preview} alt="Bill you are about to read" />
            : bill ? <div className="file"><Icon name="file" /><b>{bill.name}</b><span>PDF, {fileSize(bill.size)}</span></div>
            : <label className="invite">
                <svg viewBox="0 0 120 160" aria-hidden="true"><path className="sheet" d="M4 4h112v152H4z" /><path d="M18 22h40M18 34h26M78 22h24v24H78zM18 64h84M18 80h84M18 96h84M18 112h84M52 64v48M82 64v48M66 138h36" /></svg>
                <b className="only-mouse">Drop a photo or PDF here, or click to choose</b>
                <b className="only-touch">The bill will show here</b>
                <span>JPG, PNG or PDF, up to {MAX_MB} MB</span>
                {input(chooseBill, false)}
              </label>}
        </div>
        {busy ? (
          <div className="actions">
            <Working />
            <button type="button" onClick={() => request.current?.abort()}>Cancel</button>
          </div>
        ) : (
          <div className="actions">
            {bill && <button type="button" className="primary" onClick={read}>Read this bill</button>}
            <label className={`button only-touch ${bill ? "" : "primary"}`}><Icon name="camera" />{preview ? "Take it again" : "Take photo"}{input(chooseBill, true)}</label>
            <label className={`button upload ${bill ? "" : "first"}`}><Icon name="upload" />{bill ? "Choose another file" : "Upload photo or PDF"}{input(chooseBill, false)}</label>
            {bill && <label className="button">{qr ? <><Icon name="check" />QR close-up added</> : "Add QR close-up (optional)"}{input(setQr, true)}</label>}
          </div>
        )}
      </section>
      <Recent />
    </div>
  );
}

function Working() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => { const t = setInterval(() => setSeconds((s) => s + 1), 1000); return () => clearInterval(t); }, []);
  return (
    <p className="working">
      <b role="status">Reading the bill</b>
      <span>{seconds < 30 ? `${seconds} s. It usually takes about 15.` : `${seconds} s. This one is taking longer than usual.`}</span>
    </p>
  );
}

function Recent() {
  const { data, error, retry } = useLoad(api.list);
  return (
    <section className="recent" aria-labelledby="recent">
      <div className="recent-head"><h2 id="recent">Last saved</h2>{!!data?.length && <Link to="/bills">All saved bills</Link>}</div>
      {error && <Alert>{error} <button type="button" onClick={retry}>Try again</button></Alert>}
      {!data && !error && <div className="skeleton" role="status" aria-label="Loading saved bills" />}
      {data?.length === 0 && <p className="lead">Bills appear here once you save them.</p>}
      {!!data?.length && <ul>{data.slice(0, 5).map((b) => (
        <li key={b.id}><Link to={`/bills/${b.id}`}><span><b>{b.supplier}</b><small>{dayTime(b.createdAt)}</small></span><Plate number={b.vehicleNo} /></Link></li>
      ))}</ul>}
    </section>
  );
}
