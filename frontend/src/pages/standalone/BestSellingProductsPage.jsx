import { useMemo } from 'react';
import { apiPaths, useApiCollection, valueFor, numberFor, amountOf, formatNumber, ApiStatus, RecordTable, PageStyles } from "../AnalyticsSettingsShared.jsx";

export function BestSellingProductsPage() {
  const data = useApiCollection(apiPaths.products, 'best-selling product data');
  const ranking = useMemo(() => {
    const totals = new Map();
    for (const record of data.records) {
      const name = valueFor(record, ['product_name', 'product', 'name', 'item_name', 'title']);
      if (!name) continue;
      const key = String(name);
      const quantity = numberFor(valueFor(record, ['quantity', 'qty', 'units', 'quantity_sold', 'sold_count'])) ?? 0;
      const existing = totals.get(key) || { name: key, quantity: 0, amount: 0, amountRows: 0 };
      existing.quantity += quantity;
      const amount = amountOf(record);
      if (amount !== undefined) { existing.amount += amount; existing.amountRows += 1; }
      totals.set(key, existing);
    }
    return [...totals.values()].sort((a, b) => b.quantity - a.quantity || b.amount - a.amount);
  }, [data.records]);
  return (
    <main className="im-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Reports / Product mix</div><h1>What’s moving?</h1><p className="im-lede">Product units sold and revenue from paid orders in your business.</p></div><div className="im-head-aside"><strong>Catalogue performance · live</strong>GET /api/reports/best-selling-products</div></header>
      <div className="im-split"><section className="im-panel"><div className="im-panel-top"><div><div className="im-kicker">Ranked by units</div><h2>Best-selling products</h2><p>Aggregated from recognizable product and quantity fields.</p></div><span className="im-tag">No catalog assumptions</span></div>
        {data.status !== 'ready' ? <ApiStatus resource={data} emptyText="" /> : ranking.length ? <ol className="im-list">{ranking.slice(0, 10).map((item, index) => <li key={item.name}><span><b style={{ color: '#a4b186', marginRight: 13 }}>{String(index + 1).padStart(2, '0')}</b>{item.name}</span><strong>{formatNumber(item.quantity)} units</strong></li>)}</ol> : <ApiStatus resource={data} emptyText="The endpoint has records, but no product names and quantities were recognized. No ranking is inferred." />}
      </section><aside className="im-aside"><article className="im-card im-card-lime"><div className="im-card-label">Rankable products</div><p className="im-stat">{data.status === 'ready' ? formatNumber(ranking.length) : '—'}</p><p className="im-stat-sub">Distinct product names with returned sales</p></article><div className="im-card"><div className="im-card-label">Coverage</div><p className="im-muted">Records without product or quantity details are intentionally excluded from the ranking.</p></div></aside></div>
      <section className="im-panel"><div className="im-panel-top"><div><h2>Underlying sales response</h2><p>Inspect available fields when the API schema differs.</p></div></div>{data.status !== 'ready' || !data.records.length ? <ApiStatus resource={data} emptyText="No source sales rows returned." /> : <RecordTable records={data.records} />}</section>
    </div></main>
  );
}

export default BestSellingProductsPage;
