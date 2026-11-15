import { useState } from 'react';
import { apiPaths, useApiCollection, valueFor, readable, ApiStatus, RecordTable, PageStyles } from "../AnalyticsSettingsShared.jsx";

export function RefundDetailsPage() {
  const data = useApiCollection(apiPaths.refunds, 'refund details');
  const initialId = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('id') || '' : '';
  const [query, setQuery] = useState(initialId);
  const match = data.records.find((row) => String(valueFor(row, ['id', 'refund_id', 'reference', 'refund_number']) ?? '') === query.trim());
  return (
    <main className="im-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Payments / Return detail</div><h1>Refund details</h1><p className="im-lede">Inspect one refund record from the live refund response.</p></div><span className="im-tag">GET /api/refunds</span></header>
      <section className="im-panel"><div className="im-panel-top"><div><div className="im-kicker">Find by refund ID</div><h2>Refund reference</h2><p>Exact match against identifiers present in the collection.</p></div><span className="im-tag tag-warn">Read-only</span></div><input className="im-search" aria-label="Refund identifier" placeholder="Enter refund ID or reference" value={query} onChange={(event) => setQuery(event.target.value)} /></section>
      {data.status !== 'ready' ? <ApiStatus resource={data} emptyText="" /> : query.trim() && match ? <div className="im-split"><section className="im-panel"><div className="im-kicker">Selected record</div><h2>{readable(valueFor(match, ['id', 'refund_id', 'reference', 'refund_number']))}</h2><RecordTable records={[match]} /></section><aside className="im-card im-card-rust"><div className="im-card-label">Status</div><p className="im-stat">{readable(valueFor(match, ['status', 'state']))}</p><p className="im-stat-sub">Shown only if the refund response supplies a status.</p></aside></div> : query.trim() ? <div className="im-status im-status-empty"><strong>No matching refund</strong><span>Review the identifier or open the refunds list.</span></div> : <div className="im-status im-status-empty"><strong>Choose a refund</strong><span>Add ?id=REFUND_ID to the URL to open a record directly.</span></div>}
    </div></main>
  );
}

export default RefundDetailsPage;
