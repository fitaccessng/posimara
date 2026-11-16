import { useMemo, useState } from 'react';
import { styles, useResource } from '../CatalogOperationsShared.jsx';

const filters = [
  { id: 'all', label: 'All movements' },
  { id: 'received', label: 'Received', matches: (reason) => /receive|purchase|initial_stock/.test(reason) },
  { id: 'adjusted', label: 'Adjusted', matches: (reason) => /adjust|damage|return/.test(reason) },
  { id: 'sale', label: 'Sale / return', matches: (reason) => /sale|reservation|refund|return/.test(reason) },
];

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString();
}

export function StockHistoryPage() {
  const { data, error, loading } = useResource('/inventory/history?limit=200');
  const [filter, setFilter] = useState('all');
  const selectedFilter = filters.find((item) => item.id === filter);
  const rows = useMemo(() => data.filter((movement) => (
    !selectedFilter?.matches || selectedFilter.matches(String(movement.reason || '').toLowerCase())
  )), [data, selectedFilter]);

  return (
    <main className="imara-page">
      <style>{styles}</style>
      <header className="mast">
        <div><p className="kicker">Inventory / Audit</p><h1>Stock history</h1><p className="lede">Follow every count change back to its source.</p></div>
        <div className="id-stamp">LAST 200 MOVEMENTS</div>
      </header>
      <section className="paper pad">
        <div className="tabline" aria-label="Filter stock movements">
          {filters.map((item) => <button
            type="button"
            key={item.id}
            aria-pressed={filter === item.id}
            onClick={() => setFilter(item.id)}
            style={{ border: 0, borderBottom: filter === item.id ? '2px solid #246344' : '2px solid transparent', background: 'transparent', color: '#172820', cursor: 'pointer', fontWeight: 700, padding: '0 0 12px', textTransform: 'uppercase', whiteSpace: 'nowrap' }}
          >{item.label}</button>)}
        </div>
        {error && <div className="alert error" role="alert">{error}</div>}
        {loading ? <p className="quiet" role="status">Loading stock movements…</p> : rows.length ? <div className="table-wrap">
          <table>
            <thead><tr><th>Product</th><th>Movement</th><th>Change</th><th>Branch</th><th>Recorded by</th><th>Date</th></tr></thead>
            <tbody>{rows.map((movement) => <tr key={movement.id}>
              <td><b>{movement.product_name || 'Product'}</b></td>
              <td>{String(movement.reason || 'adjustment').replaceAll('_', ' ')}</td>
              <td><b style={{ color: Number(movement.change) < 0 ? '#a34032' : '#246344' }}>
                {Number(movement.change) > 0 ? '+' : ''}{movement.change}
              </b></td>
              <td>{movement.branch_name || '—'}</td>
              <td>{movement.actor_name || 'System'}</td>
              <td>{formatDate(movement.created_at)}</td>
            </tr>)}</tbody>
          </table>
        </div> : <div className="empty">No stock movements match this filter.</div>}
      </section>
    </main>
  );
}

export default StockHistoryPage;
