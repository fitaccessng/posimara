import { useMemo } from 'react';
import { apiPaths, useApiCollection, valueFor, numberFor, amountOf, formatNumber, ApiStatus, RecordTable, PageStyles } from "../AnalyticsSettingsShared.jsx";

export function BranchPerformancePage() {
  const data = useApiCollection(apiPaths.branches, 'branch performance data');
  const branches = useMemo(() => {
    const groups = new Map();
    data.records.forEach((record) => {
      const branch = valueFor(record, ['branch_name', 'branch', 'location_name', 'store_name', 'name']);
      if (!branch) return;
      const name = String(branch);
      const group = groups.get(name) || { name, orders: 0, amount: 0, amountRows: 0 };
      group.orders += numberFor(valueFor(record, ['order_count', 'count'])) ?? 1;
      const amount = amountOf(record);
      if (amount !== undefined) { group.amount += amount; group.amountRows += 1; }
      groups.set(name, group);
    });
    return [...groups.values()].sort((a, b) => b.orders - a.orders);
  }, [data.records]);
  return (
    <main className="im-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Reports / Locations</div><h1>Branch performance</h1><p className="im-lede">Compare recorded paid sales and order counts across your branches.</p></div><span className="im-tag"><i className="im-live-dot" /> GET /api/reports/branch-performance</span></header>
      <div className="im-billboard"><div className="im-kicker">Coverage first</div><h2>{branches.length ? `${branches.length} named ${branches.length === 1 ? 'branch' : 'branches'}` : 'Branch-level data not identified'}</h2><p className="im-muted" style={{ marginBottom: 0 }}>{branches.length ? 'This breakdown reflects explicit branch fields in returned order records.' : 'The source records do not currently identify branches, so a comparison would be misleading.'}</p></div>
      <div className="im-grid im-grid-3"><article className="im-card im-card-dark"><div className="im-card-label">Orders in response</div><p className="im-stat">{data.status === 'ready' ? formatNumber(data.records.length) : '—'}</p><p className="im-stat-sub">GET /api/orders</p></article><article className="im-card"><div className="im-card-label">Branch groups</div><p className="im-stat">{data.status === 'ready' ? formatNumber(branches.length) : '—'}</p><p className="im-stat-sub">Distinct branch labels found</p></article><article className="im-card im-card-rust"><div className="im-card-label">Comparative ranking</div><p className="im-stat">{branches.length ? 'Available' : 'Unavailable'}</p><p className="im-stat-sub">No branch identifier, no ranking</p></article></div>
      <section className="im-panel"><div className="im-panel-top"><div><h2>Branch comparison</h2><p>Sorted by number of returned orders.</p></div><span className="im-tag">Data-driven</span></div>{data.status !== 'ready' ? <ApiStatus resource={data} emptyText="" /> : branches.length ? <ul className="im-list">{branches.map((branch) => <li key={branch.name}><span><strong>{branch.name}</strong><br /><small className="im-muted">{branch.amountRows ? `Reported amount ${formatNumber(branch.amount)}` : 'No amount fields available'}</small></span><strong>{formatNumber(branch.orders)} orders</strong></li>)}</ul> : <ApiStatus resource={data} emptyText="No branch fields were returned on orders." />}</section>
      <section className="im-panel"><h2>Orders input</h2>{data.status !== 'ready' || !data.records.length ? <ApiStatus resource={data} emptyText="No orders returned." /> : <RecordTable records={data.records} />}</section>
    </div></main>
  );
}

export default BranchPerformancePage;
