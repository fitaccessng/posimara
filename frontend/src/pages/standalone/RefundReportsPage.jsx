import { apiPaths, useApiCollection, valueFor, amountOf, formatNumber, ApiStatus, RecordTable, PageStyles } from "../AnalyticsSettingsShared.jsx";

export function RefundReportsPage() {
  const data = useApiCollection(apiPaths.refundReport, 'refund report data');
  const refundCount = data.records.reduce((sum, record) => sum + (Number(valueFor(record, ['count'])) || 0), 0);
  const total = data.records.reduce((sum, record) => sum + (amountOf(record) || 0), 0);
  return (
    <main className="im-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Reports / Exceptions</div><h1>Refund reports</h1><p className="im-lede">Refund activity from the refund ledger, without assuming settlement or cause.</p></div><span className="im-tag"><i className="im-live-dot" /> GET /api/refunds</span></header>
      <div className="im-grid im-grid-3"><article className="im-card im-card-rust"><div className="im-card-label">Refund records</div><p className="im-stat">{data.status === 'ready' ? formatNumber(refundCount) : '—'}</p><p className="im-stat-sub">Across all refund statuses</p></article><article className="im-card"><div className="im-card-label">Refund amount</div><p className="im-stat im-number">{data.status === 'ready' ? formatNumber(total) : '—'}</p><p className="im-stat-sub">Sum of amounts by status</p></article><article className="im-card im-card-lime"><div className="im-card-label">Statuses</div><p className="im-stat">{data.status === 'ready' ? formatNumber(data.records.length) : '—'}</p><p className="im-stat-sub">Pending, approved or rejected</p></article></div>
      <section className="im-panel"><div className="im-panel-top"><div><div className="im-kicker">Refund ledger</div><h2>Refunds by status</h2><p>Counts and amounts returned by the business-scoped report endpoint.</p></div><span className="im-tag">GET /api/reports/refunds</span></div>{data.status !== 'ready' || !data.records.length ? <ApiStatus resource={data} emptyText="No refund activity has been recorded." /> : <RecordTable records={data.records} />}</section>
      <div className="im-note"><strong>Scope:</strong> This report does not determine whether refunds have settled or reconcile them against payment providers.</div>
    </div></main>
  );
}

export default RefundReportsPage;
