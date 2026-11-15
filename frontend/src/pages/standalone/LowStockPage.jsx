import { styles, useResource, valueOf } from "../CatalogOperationsShared.jsx";

export function LowStockPage() {
  const { data, error, loading } = useResource('/inventory')
  const low = data.filter((row) => Number(valueOf(row, 'quantity') || 0) <= Number(valueOf(row, 'min_stock', 'minStock') || 0))
  return <main className="imara-page"><style>{styles}</style><header className="mast"><div><p className="kicker">Inventory / Replenishment</p><h1>Low stock</h1><p className="lede">A practical shortlist of products at or below their reorder point.</p></div><div className="mast-meta"><b>LIVE THRESHOLDS</b>{loading ? '—' : `${low.length} products flagged`}</div></header><div className="paper pad"><div className="toolbar"><h2 style={{ margin: 0 }}>Reorder queue</h2><span className="pill warn">Attention</span></div>{error && <div className="alert error">{error}</div>}{loading ? <p className="quiet">Evaluating live stock…</p> : low.length ? <div className="table-wrap"><table><thead><tr><th>Product</th><th>SKU</th><th>Available</th><th>Threshold</th><th>Signal</th></tr></thead><tbody>{low.map((row) => <tr key={row.id || row.product_id}><td><b>{valueOf(row, 'product_name', 'name') || 'Unnamed product'}</b></td><td className="mono">{row.sku || '—'}</td><td>{row.quantity}</td><td>{valueOf(row, 'min_stock', 'minStock') || 0}</td><td><span className="pill warn">Reorder soon</span></td></tr>)}</tbody></table></div> : <div className="empty">Nothing is below its recorded threshold.</div>}</div></main>
}

export default LowStockPage;
