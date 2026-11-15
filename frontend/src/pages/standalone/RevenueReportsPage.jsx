import { apiPaths, useApiCollection, valueFor, amountOf, formatNumber, ApiStatus, RecordTable, PageStyles } from "../AnalyticsSettingsShared.jsx";

export function RevenueReportsPage() {
  const data = useApiCollection(apiPaths.revenue, 'revenue report data');
  const amounts = data.records.map(amountOf).filter((value) => value !== undefined);
  const total = amounts.reduce((sum, value) => sum + value, 0);
  const dated = data.records.filter((row) => valueFor(row, ['date', 'created_at', 'sale_date', 'issued_at']));
  return (
    <main className="im-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Reports / Revenue</div><h1>Revenue, without guesswork.</h1><p className="im-lede">Revenue and approved refunds from the business reporting ledger.</p></div><span className="im-tag"><i className="im-live-dot" /> Live · GET /api/reports/revenue</span></header>
      <section className="im-hero-band"><div className="im-hero-copy"><div className="im-kicker" style={{ color: '#cfdf9a' }}>Reported revenue total</div><h2>{amounts.length ? formatNumber(total) : 'Not available'}</h2><p>{amounts.length ? `Summed from ${formatNumber(amounts.length)} records containing a recognizable amount. Currency is not assumed.` : 'The response has no recognizable amount fields, so no revenue figure is shown.'}</p></div><div className="im-hero-mark" aria-hidden="true">R</div></section>
      <div className="im-split"><section className="im-panel"><div className="im-panel-top"><div><div className="im-kicker">Revenue source</div><h2>Sales report rows</h2><p>{dated.length ? `${formatNumber(dated.length)} rows include a date field.` : 'No date field was found for a time series.'}</p></div><span className="im-tag">Unfiltered response</span></div>{data.status !== 'ready' || !data.records.length ? <ApiStatus resource={data} emptyText="No revenue records were returned from the sales report." /> : <RecordTable records={data.records} />}</section>
        <aside className="im-aside"><article className="im-card"><div className="im-card-label">Amount coverage</div><p className="im-stat">{data.status === 'ready' ? `${amounts.length} / ${data.records.length}` : '—'}</p><p className="im-stat-sub">Sales rows with an amount we can read</p></article><div className="im-note"><strong>Reporting note</strong><br />This view does not apply date ranges, tax treatment, refunds, or accounting adjustments.</div></aside></div>
    </div></main>
  );
}

export default RevenueReportsPage;
