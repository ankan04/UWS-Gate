import { useCallback } from "react";
import { Link, useParams } from "react-router";
import * as api from "../api";
import { Alert } from "../components/Alert";
import { Icon } from "../components/Icon";
import { Plate } from "../components/Plate";
import { day, dayTime, kg } from "../format";
import { LABELS } from "../labels";
import { useLoad } from "../useLoad";

export function BillPage() {
  const { id = "" } = useParams();
  const { data, error, retry } = useLoad(useCallback(() => api.get(id), [id]));
  return (
    <div className="page bill">
      <Link className="back" to="/bills"><Icon name="back" />Saved bills</Link>
      {error && <Alert>{error} <button type="button" onClick={retry}>Try again</button></Alert>}
      {!data && !error && <div className="skeleton tall" role="status" aria-label="Loading the bill" />}
      {data && <Bill v={data} />}
    </div>
  );
}

function Bill({ v }: { v: api.Invoice }) {
  const rows: [string, string][] = [
    ["Company", v.company], ["Invoice date", day(v.invoiceDate)], ["PO number", v.poNo ? `${v.poNo} (${v.poMatched ? "in PO list" : "not matched"})` : "None"],
    ["E-way bill", v.ewayBillNo ?? "None"], ["Material", v.material],
    ["Quantity", v.unit === "KG" ? kg(v.quantity) : `${v.quantity} ${v.unit} (${kg(v.quantityKg)})`], ["Supplier GSTIN", v.supplierGstin ?? "None"], ["Saved", dayTime(v.createdAt)],
  ];
  return (
    <div className="bill-grid">
      <div>
        <h1>{v.supplier}</h1>
        <p className="lead">Invoice {v.invoiceNo}</p>
        <Plate number={v.vehicleNo} />
        <dl>{rows.map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>
        <h2>Changed by the guard</h2>
        {v.edits.length
          ? <ul className="edits">{v.edits.map((e) => <li key={e.field}>{LABELS[e.field]}: <s>{e.read || "blank"}</s> to <b>{e.saved || "blank"}</b></li>)}</ul>
          : <p>Nothing. Every field was saved as read.</p>}
      </div>
      <a href={v.photoUrl} target="_blank" rel="noreferrer" title="Open full size"><img src={v.photoUrl} alt={`Invoice ${v.invoiceNo}`} /></a>
    </div>
  );
}
