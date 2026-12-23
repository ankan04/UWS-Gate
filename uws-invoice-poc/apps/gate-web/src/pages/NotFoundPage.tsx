import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <div className="page empty">
      <h1>There is no page here</h1>
      <p>The address may be mistyped.</p>
      <Link className="button primary" to="/">Scan a bill</Link>
    </div>
  );
}
