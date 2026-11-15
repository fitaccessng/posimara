import { useMemo } from 'react';
import { apiPaths, useApiCollection, valueFor, numberFor, amountOf, formatNumber, ApiStatus, RecordTable, PageStyles } from "../AnalyticsSettingsShared.jsx";

export function CashierPerformancePage() {
  const data = useApiCollection(apiPaths.cashiers, 'cashier performance data');
  const groups = useMemo(() => {
    const totals = new Map();
    for (const record of data.records) {
      const cashier = valueFor(record, ['cashier_name', 'cashier', 'staff_name', 'user_name', 'created_by']);
      if (!cashier) continue;
      const key = String(cashier);
      const current = totals.get(key) || { name: key, orders: 0, amount: 0, amountCount: 0 };
      current.orders += numberFor(valueFor(record, ['order_count', 'count'])) ?? 1;
      const amount = amountOf(record);
      if (amount !== undefined) { current.amount += amount; current.amountCount += 1; }
      totals.set(key, current);
    }
    return [...totals.values()].sort((a, b) => b.orders - a.orders);
  }, [data.records]);
  return (
    <main className="im-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Reports / Team</div><h1>Cashier performance</h1><p className="im-lede">Recorded order counts and sales by staff member.</p></div><span className="im-tag"><i className="im-live-dot" /> GET /api/reports/cashier-performance</span></header>
      <div className="im-grid im-grid-3"><article className="im-card im-card-dark"><div className="im-card-label">Orders returned</div><p className="im-stat">{data.status === 'ready' ? formatNumber(data.records.length) : '—'}</p><p className="im-stat-sub">Not a productivity score</p></article><article className="im-card im-card-lime"><div className="im-card-label">Identified cashiers</div><p className="im-stat">{data.status === 'ready' ? formatNumber(groups.length) : '—'}</p><p className="im-stat-sub">Based on explicit cashier/user fields</p></article><article className="im-card"><div className="im-card-label">Shift / attendance</div><p className="im-stat">Unavailable</p><p className="im-stat-sub">No workforce endpoint connected</p></article></div>
      <div className="im-split"><section className="im-panel"><div className="im-panel-top"><div><div className="im-kicker">Order count</div><h2>Cashier breakdown</h2></div></div>{data.status !== 'ready' ? <ApiStatus resource={data} emptyText="" /> : groups.length ? <div>{groups.map((item, index) => <div className="im-rank" key={item.name}><span className="im-rank-no">{String(index + 1).padStart(2, '0')}</span><div><div className="im-rank-name">{item.name}</div><div className="im-rank-detail">{item.amountCount ? `Reported amount ${formatNumber(item.amount)}` : 'No amount field available'}</div></div><strong className="im-rank-value">{formatNumber(item.orders)} orders</strong></div>)}</div> : <div className="im-empty-slot">Cashier identity fields were not present; no employee ranking is inferred.</div>}</section>
        <aside className="im-aside"><div className="im-note"><strong>Fair-use note</strong><br />This view reports recorded order counts only. It does not evaluate staff quality, hours, or individual performance.</div><div className="im-card"><div className="im-card-label">Source</div><p className="im-muted">Orders response. No filtering by shift, branch, or date is available from this screen.</p></div></aside></div>
      <section className="im-panel"><h2>Order source rows</h2>{data.status !== 'ready' || !data.records.length ? <ApiStatus resource={data} emptyText="No orders returned." /> : <RecordTable records={data.records} />}</section>
    </div></main>
  );
}

export default CashierPerformancePage;
