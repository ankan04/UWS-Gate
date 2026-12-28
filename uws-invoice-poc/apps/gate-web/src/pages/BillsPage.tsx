import { useState } from "react";
import { Link, useLocation } from "react-router";
import * as api from "../api";
import { Alert } from "../components/Alert";
import { Icon } from "../components/Icon";
import { Plate } from "../components/Plate";
import { dayTime } from "../format";
import { useLoad } from "../useLoad";

const LIST_LIMIT = 100; // the API returns at most this many
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const matches = (b: api.Invoice, q: string) => [b.supplier, b.invoiceNo, b.vehicleNo ?? "", b.company ?? "", b.poNo ?? "", ...b.items.map((i) => i.material), ...b.details.map((d) => d.value)].some((v) => squash(v).includes(q));

const total = (b: api.Invoice) => b.details.find((d) => d.label === "Grand total");

export function BillsPage() {
  const saved = (useLocation().state as { saved?: { id: string; invoiceNo: string } } | null)?.saved;
  const { data, error, retry } = useLoad(api.list);
  const [query, setQuery] = useState("");
  const rows = data?.filter((b) => matches(b, squash(query)));
  const totals = !!data?.some(total); // only read when the API is set to read everything

  return (
    <div className="page bills">
      <div className="bills-head">
        <h1>Saved bills</h1>
        {!!data?.length && (
          <label className="search"><Icon name="search" /><span className="sr">Search saved bills</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Supplier, vehicle or any detail" /></label>
        )}
      </div>
      {saved && <Alert tone="success">Bill {saved.invoiceNo} saved. <Link to={`/bills/${saved.id}`}>Open it</Link></Alert>}
      {error && <Alert>{error} <button type="button" onClick={retry}>Try again</button></Alert>}
      {!data && !error && <div className="skeleton tall" role="status" aria-label="Loading saved bills" />}
      {data?.length === 0 && <div className="empty"><h2>No bills saved yet</h2><p>Scan a bill, check the details and save it.</p><Link className="button primary" to="/">Scan a bill</Link></div>}
      {!!data?.length && !rows?.length && <div className="empty"><h2>No bill matches “{query}”</h2><button type="button" onClick={() => setQuery("")}>Clear search</button></div>}
      {!!rows?.length && (
        <table>
          <thead><tr><th>Supplier</th><th>Vehicle</th>{totals && <th className="num">Grand total</th>}<th>For</th><th>Saved</th></tr></thead>
          <tbody>{rows.map((b) => (
            <tr key={b.id}>
              <td className="who"><Link to={`/bills/${b.id}`}>{b.supplier}</Link><small>{b.invoiceNo}</small></td>
              <td className="vehicle"><Plate number={b.vehicleNo} /></td>
              {totals && <td className="num total">{total(b)?.value ?? "Not read"}{total(b)?.status === "check" && <small className="unconfirmed">Not checked</small>}</td>}
              <td className="for">{b.company ?? "None of ours"}</td>
              <td className="when">{dayTime(b.createdAt)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {data && data.length >= LIST_LIMIT && <p className="lead">Showing the latest {LIST_LIMIT} bills. Search looks only in these.</p>}
    </div>
  );
}
