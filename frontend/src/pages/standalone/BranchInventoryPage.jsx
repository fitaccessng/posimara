import { useParams } from 'react-router-dom';
import { money, styles, useResource } from '../CatalogOperationsShared.jsx';

export function BranchInventoryPage({ branchId }) {
  const { data: inventory, error, loading, refresh } = useResource(`/branches/${branchId}/inventory`);
  return (
    <main className="imara-page">
      <style>{styles}</style>
      <header className="mast"><div><p className="kicker">Branches / Stock</p><h1>Branch inventory</h1><p className="lede">Stock quantities assigned to this location.</p></div><span className="id-stamp">BRANCH · {branchId || 'UNRESOLVED'}</span></header>
      {error && <p className="alert error" role="alert">{error}</p>}
      <section className="paper pad">
        <div className="toolbar"><h2 style={{ margin: 0 }}>Stock records</h2><button className="btn secondary" type="button" onClick={refresh}>Refresh</button></div>
        {loading ? <p className="quiet">Loading branch inventory...</p> : inventory.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Product</th><th>SKU</th><th>Quantity</th><th>Minimum</th><th>Unit price</th></tr></thead>
              <tbody>{inventory.map((item) => (
                <tr key={item.id}><td>{item.product_name}</td><td>{item.sku || '—'}</td><td>{item.quantity}</td><td>{item.min_stock}</td><td>{money(item.selling_price)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="empty">No inventory records are assigned to this branch.</p>}
      </section>
    </main>
  );
}

export default function BranchInventoryRoute() {
  const { branchId } = useParams();
  return <BranchInventoryPage key={branchId} branchId={branchId} />;
}
