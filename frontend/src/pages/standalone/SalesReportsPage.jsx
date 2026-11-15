import { apiPaths, useApiCollection, amountOf, formatNumber, ApiStatus, RecordTable, PageStyles } from "../AnalyticsSettingsShared.jsx";

export function SalesReportsPage() {
  const data = useApiCollection(apiPaths.sales, 'sales report data');
  const amounts = data.records.map(amountOf).filter((value) => value !== undefined);
  const gross = amounts.reduce((sum, value) => sum + value, 0);
  return (
    <main className="im-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Reports / Commerce</div><h1>Sales, in plain view.</h1><p className="im-lede">A live readout of the sales records currently available to your workspace.</p></div><div className="im-head-aside"><strong><i className="im-live-dot" /> Connected report</strong>Source · GET /api/reports/sales</div></header>
      <div className="im-grid im-grid-4">
        <article className="im-card im-card-dark"><div className="im-card-label">Returned sales records</div><p className="im-stat im-number">{data.status === 'ready' ? formatNumber(data.records.length) : '—'}</p><p className="im-stat-sub">Records in the API response</p></article>
        <article className="im-card"><div className="im-card-label">Summed reported amounts</div><p className="im-stat im-number">{amounts.length ? formatNumber(gross) : '—'}</p><p className="im-stat-sub">{amounts.length ? `${amounts.length} records with an amount field` : 'No recognizable amount fields yet'}</p></article>
        <article className="im-card im-card-lime"><div className="im-card-label">Report scope</div><p className="im-stat">Live</p><p className="im-stat-sub">No date filter applied by this screen</p></article>
        <article className="im-card im-card-rust"><div className="im-card-label">Currency</div><p className="im-stat">—</p><p className="im-stat-sub">Not inferred when the API does not provide it</p></article>
      </div>
      <section className="im-panel"><div className="im-panel-top"><div><div className="im-kicker"><i className="im-live-dot" /> Sales ledger</div><h2>Latest records</h2><p>Values are shown as returned; no totals are invented.</p></div><span className="im-tag">API · sales</span></div>
        {data.status !== 'ready' || !data.records.length ? <ApiStatus resource={data} emptyText="The sales endpoint returned no records. Check back after the first sale is recorded." /> : <RecordTable records={data.records} />}
      </section>
    </div></main>
  );
}

export default SalesReportsPage;
