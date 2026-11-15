import { useMemo } from 'react';
import { apiPaths, useApiCollection, valueFor, formatNumber, ApiStatus, RecordTable, PageStyles } from "../AnalyticsSettingsShared.jsx";

export function PaymentReportsPage() {
  const data = useApiCollection(apiPaths.payments, 'payment report data');
  const modes = useMemo(() => {
    const counts = new Map();
    data.records.forEach((record) => {
      const method = valueFor(record, ['payment_method', 'method', 'payment_type', 'provider']);
      if (method) counts.set(String(method), (counts.get(String(method)) || 0) + Number(valueFor(record, ['count']) || 0));
    });
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [data.records]);
  return (
    <main className="im-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Reports / Tender</div><h1>Payment reports</h1><p className="im-lede">Payment methods and statuses from your business payment ledger.</p></div><span className="im-tag"><i className="im-live-dot" /> GET /api/reports/payments</span></header>
      <div className="im-grid im-grid-3"><article className="im-card im-card-dark"><div className="im-card-label">Receipt records</div><p className="im-stat">{data.status === 'ready' ? formatNumber(data.records.length) : '—'}</p><p className="im-stat-sub">Returned by the receipts endpoint</p></article><article className="im-card"><div className="im-card-label">Payment methods found</div><p className="im-stat">{data.status === 'ready' ? formatNumber(modes.length) : '—'}</p><p className="im-stat-sub">Only explicit method fields counted</p></article><article className="im-card im-card-lime"><div className="im-card-label">Settlement status</div><p className="im-stat">—</p><p className="im-stat-sub">Not inferred from receipts</p></article></div>
      <div className="im-split"><section className="im-panel"><div className="im-panel-top"><div><div className="im-kicker">Tender mix</div><h2>Method counts</h2><p>Distribution of returned receipts by named method.</p></div></div>{data.status !== 'ready' ? <ApiStatus resource={data} emptyText="" /> : modes.length ? <ul className="im-list">{modes.map(([name, count]) => <li key={name}><span>{name}</span><strong>{formatNumber(count)} receipts</strong></li>)}</ul> : <div className="im-empty-slot">No payment-method field was present in the receipt response.</div>}</section>
        <section className="im-panel"><div className="im-kicker">Payment summary</div><h2>Payment records</h2><p className="im-muted">The report groups real payment rows by method, provider and payment status.</p><span className="im-tag">Business-scoped ledger</span></section></div>
      <section className="im-panel"><div className="im-panel-top"><div><h2>Payment breakdown</h2><p>Transactions and amounts by tender and status.</p></div></div>{data.status !== 'ready' || !data.records.length ? <ApiStatus resource={data} emptyText="No payment records were returned." /> : <RecordTable records={data.records} />}</section>
    </div></main>
  );
}

export default PaymentReportsPage;
