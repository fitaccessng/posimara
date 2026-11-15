import { apiPaths, useApiCollection, valueFor, numberFor, formatNumber, ApiStatus, RecordTable, PageStyles } from "../AnalyticsSettingsShared.jsx";

export function ProfitAndLossPage() {
  const data = useApiCollection(apiPaths.profitAndLoss, 'profit and loss data');
  const report = data.records[0];
  const revenue = numberFor(valueFor(report, ['netRevenue', 'net_revenue', 'revenue'])) ?? 0;
  const refunds = numberFor(valueFor(report, ['refunds', 'approved_refunds'])) ?? 0;
  const costOfGoods = numberFor(valueFor(report, ['costOfGoods', 'cost_of_goods'])) ?? 0;
  const expenses = numberFor(valueFor(report, ['expenses'])) ?? 0;
  const grossProfit = numberFor(valueFor(report, ['grossProfit', 'gross_profit'])) ?? revenue - costOfGoods;
  const netProfit = numberFor(valueFor(report, ['netProfit', 'net_profit'])) ?? grossProfit - expenses;
  return (
    <main className="im-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Reports / Finance</div><h1>Profit &amp; loss</h1><p className="im-lede">Business-scoped revenue, cost of goods, refunds and recorded expenses.</p></div><span className="im-tag"><i className="im-live-dot" /> GET /api/reports/profit-and-loss</span></header>
      <div className="im-grid im-grid-3"><article className="im-card im-card-dark"><div className="im-card-label">Net revenue</div><p className="im-stat im-number">{report ? formatNumber(revenue) : '—'}</p><p className="im-stat-sub">Revenue after approved refunds</p></article><article className="im-card"><div className="im-card-label">Cost of goods · expenses</div><p className="im-stat im-number">{report ? formatNumber(costOfGoods + expenses) : '—'}</p><p className="im-stat-sub">{report ? `${formatNumber(costOfGoods)} COGS · ${formatNumber(expenses)} expenses` : 'Live ledger totals'}</p></article><article className="im-card im-card-lime"><div className="im-card-label">Net profit</div><p className="im-stat im-number">{report ? formatNumber(netProfit) : '—'}</p><p className="im-stat-sub">Net revenue less cost of goods and expenses</p></article></div>
      <div className="im-split"><section className="im-panel"><div className="im-panel-top"><div><div className="im-kicker">Financial bridge</div><h2>Recorded totals</h2></div></div>{data.status !== 'ready' ? <ApiStatus resource={data} emptyText="" /> : report ? <ul className="im-list"><li><span>Revenue</span><strong>{formatNumber(numberFor(valueFor(report, ['revenue'])) ?? revenue)}</strong></li><li><span>Approved refunds</span><strong>−{formatNumber(refunds)}</strong></li><li><span>Net revenue</span><strong>{formatNumber(revenue)}</strong></li><li><span>Cost of goods sold</span><strong>−{formatNumber(costOfGoods)}</strong></li><li><span>Gross profit</span><strong>{formatNumber(grossProfit)}</strong></li><li><span>Expenses</span><strong>−{formatNumber(expenses)}</strong></li><li><span>Net profit</span><strong>{formatNumber(netProfit)}</strong></li></ul> : <ApiStatus resource={data} emptyText="No profit and loss data has been returned." />}</section>
        <section className="im-panel"><div className="im-kicker">Source</div><h2>Business ledger</h2><p className="im-muted">Values are calculated by the authenticated business-scoped reporting endpoint. They include all recorded periods.</p><span className="im-tag">Live API data</span></section></div>
      {report && <section className="im-panel"><div className="im-panel-top"><div><h2>API response</h2><p>Returned totals used in this statement.</p></div></div><RecordTable records={data.records} /> </section>}
    </div></main>
  );
}

export default ProfitAndLossPage;
