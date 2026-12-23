import { useState } from "react";
import { Link, useLocation } from "react-router";
import * as api from "../api";
import { Alert } from "../components/Alert";
import { Icon } from "../components/Icon";
import { Plate } from "../components/Plate";
import { dayTime, items, weight } from "../format";
import { useLoad } from "../useLoad";

const LIST_LIMIT = 100; // the API returns at most this many
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const matches = (b: api.Invoice, q: string) => [b.supplier, b.invoiceNo, b.vehicleNo, b.company, b.poNo ?? "", ...b.items.map((i) => i.material)].some((v) => squash(v).includes(q));

export function BillsPage() {
  const saved = (useLocation().state as { saved?: { id: string; invoiceNo: string } } | null)?.saved;
  const { data, error, retry } = useLoad(api.list);
  const [query, setQuery] = useState("");
  const rows = data?.filter((b) => matches(b, squash(query)));

  return (
    <div className="page bills">
      <div className="bills-head">
        <h1>Saved bills</h1>
        {!!data?.length && (
          <label className="search"><Icon name="search" /><span className="sr">Search saved bills</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Supplier, vehicle or material" /></label>
        )}
      </div>
      {saved && <Alert tone="success">Bill {saved.invoiceNo} saved. <Link to={`/bills/${saved.id}`}>Open it</Link></Alert>}
      {error && <Alert>{error} <button type="button" onClick={retry}>Try again</button></Alert>}
      {!data && !error && <div className="skeleton tall" role="status" aria-label="Loading saved bills" />}
      {data?.length === 0 && <div className="empty"><h2>No bills saved yet</h2><p>Scan a bill, check the details and save it.</p><Link className="button primary" to="/">Scan a bill</Link></div>}
      {!!data?.length && !rows?.length && <div className="empty"><h2>No bill matches “{query}”</h2><button type="button" onClick={() => setQuery("")}>Clear search</button></div>}
      {!!rows?.length && (
        <table>
          <thead><tr><th>Supplier</th><th>Vehicle</th><th>Items</th><th className="num">Weight</th><th>For</th><th>Saved</th></tr></thead>
          <tbody>{rows.map((b) => (
            <tr key={b.id}>
              <td className="who"><Link to={`/bills/${b.id}`}>{b.supplier}</Link><small>{b.invoiceNo}</small></td>
              <td className="vehicle"><Plate number={b.vehicleNo} /></td>
              <td className="material">{b.items[0].material}{b.items.length > 1 && <small>and {items(b.items.length - 1)} more</small>}</td>
              <td className="num">{weight(b)}</td>
              <td className="for">{b.company}</td>
              <td className="when">{dayTime(b.createdAt)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {data && data.length >= LIST_LIMIT && <p className="lead">Showing the latest {LIST_LIMIT} bills. Search looks only in these.</p>}
    </div>
  );
}
