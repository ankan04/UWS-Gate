import { useCallback } from "react";
import { Link, useParams } from "react-router";
import * as api from "../api";
import { Alert } from "../components/Alert";
import { Icon } from "../components/Icon";
import { Plate } from "../components/Plate";
import { day, dayTime, items, kg, weight } from "../format";
import { DETAIL_GROUPS, LABELS } from "../labels";
import { OtherText } from "./DetailsEditor";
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
    ["Company", v.company ?? "None of ours"], ["Invoice date", day(v.invoiceDate)], ["PO number", v.poNo ? `${v.poNo} (${v.poMatched ? "in PO list" : "not matched"})` : "None"],
    ["E-way bill", v.ewayBillNo ?? "None"], ...(v.items.length ? [["Total weight", weight(v)] as [string, string]] : []), ["Supplier GSTIN", v.supplierGstin ?? "None"], ["Saved", dayTime(v.createdAt)],
  ];
  return (
    <div className="bill-grid">
      <div>
        <h1>{v.supplier}</h1>
        <p className="lead">Invoice {v.invoiceNo}</p>
        <Plate number={v.vehicleNo} />
        <dl>{rows.map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>
        {(Object.keys(DETAIL_GROUPS) as (keyof typeof DETAIL_GROUPS)[]).map((g) => {
          const some = v.details.filter((d) => d.group === g);
          return some.length > 0 && <section key={g}><h2>{DETAIL_GROUPS[g]}</h2><dl>{some.map((d, n) => <div key={n}><dt>{d.label}</dt><dd>{d.value}{d.status === "check" && <small className="unconfirmed">Not checked</small>}</dd></div>)}</dl></section>;
        })}
        {v.otherText.length > 0 && <OtherText lines={v.otherText} />}
        {v.items.length > 0 && <><h2>{items(v.items.length)}</h2>
        <ol className="saved-items">{v.items.map((i) => (
          <li key={i.line}><span>{i.material}{i.hsn && <small>HSN {i.hsn}</small>}</span>
            <span className="num">{i.quantity.toLocaleString("en-IN")} {i.unit}{i.unit !== "KG" && <small>{i.quantityKg === null ? "Weight not known" : kg(i.quantityKg)}</small>}</span></li>
        ))}</ol></>}
        <h2>Changed by the guard</h2>
        {v.edits.length
          ? <ul className="edits">{v.edits.map((e, n) => <li key={n}><Edit e={e} /></li>)}</ul>
          : <p>Nothing. Every field was saved as read.</p>}
      </div>
      <div>{Array.from({ length: v.pageCount }, (_, n) => `${v.photoUrl}?page=${n + 1}`).map((url, n) => <a key={url} href={url} target="_blank" rel="noreferrer" title="Open full size"><img src={url} alt={`Invoice ${v.invoiceNo}, page ${n + 1}`} /></a>)}</div>
    </div>
  );
}

function Edit({ e }: { e: api.Invoice["edits"][number] }) {
  if (e.field === "itemCount") return <>Confirmed the bill has <b>{items(+e.saved)}</b>{e.read !== e.saved && ` (${e.read} read)`}</>;
  if (e.field === "item") return e.saved ? <>Added item {e.item}: <b>{e.saved}</b></> : <>Removed item {e.item}: <s>{e.read || "blank"}</s></>;
  return <>{e.item && `Item ${e.item}, `}{e.label ?? LABELS[e.field]}: <s>{e.read || "blank"}</s> to <b>{e.saved || "blank"}</b></>;
}
