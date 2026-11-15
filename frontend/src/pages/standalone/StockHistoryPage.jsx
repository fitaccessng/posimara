import { styles } from "../CatalogOperationsShared.jsx";

export function StockHistoryPage() {
  return <main className="imara-page"><style>{styles}</style><header className="mast"><div><p className="kicker">Inventory / Audit</p><h1>Stock history</h1><p className="lede">Follow every count change back to its source.</p></div><div className="id-stamp">MOVEMENT LOG · OFF</div></header><section className="paper pad"><div className="tabline"><b>ALL MOVEMENTS</b><b>RECEIVED</b><b>ADJUSTED</b><b>SALE / RETURN</b></div><div className="empty"><div className="notice-icon" style={{ margin: '0 auto 14px' }}>!</div><b>No stock history endpoint is connected.</b><p>Inventory adjustments can be posted, but movement history cannot be queried yet.</p><code>Expected: GET /api/inventory/history</code></div></section></main>
}

export default StockHistoryPage;
