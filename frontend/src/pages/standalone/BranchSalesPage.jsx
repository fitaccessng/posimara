import { useParams } from 'react-router-dom';
import { money, styles, useResource } from '../CatalogOperationsShared.jsx';

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : date.toLocaleString();
}

export function BranchSalesPage({ branchId }) {
  const { data: orders, error, loading, refresh } = useResource(`/branches/${branchId}/sales`);
  const paidOrders = orders.filter((order) => ['paid', 'partially_refunded', 'refunded'].includes(order.payment_status));
  const totalSales = paidOrders.reduce((total, order) => total + Number(order.total || 0), 0);
  return (
    <main className="imara-page">
      <style>{styles}</style>
      <header className="mast"><div><p className="kicker">Branches / Performance</p><h1>Branch sales</h1><p className="lede">Completed and pending orders recorded for this location.</p></div><span className="id-stamp">LOCATION · {branchId || 'ALL'}</span></header>
      {error && <p className="alert error" role="alert">{error}</p>}
      <section className="stat-row">
        <article className="paper pad"><small>Recorded sales</small><strong>{money(totalSales)}</strong></article>
        <article className="paper pad"><small>Orders</small><strong>{orders.length}</strong></article>
      </section>
      <section className="paper pad">
        <div className="toolbar"><h2 style={{ margin: 0 }}>Orders</h2><button className="btn secondary" type="button" onClick={refresh}>Refresh</button></div>
        {loading ? <p className="quiet">Loading branch sales...</p> : orders.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Order</th><th>Date</th><th>Payment</th><th>Total</th></tr></thead>
              <tbody>{orders.map((order) => (
                <tr key={order.id}><td>{order.order_number}</td><td>{formatDate(order.created_at)}</td><td>{order.payment_status}</td><td>{money(order.total)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="empty">No orders are recorded for this branch yet.</p>}
      </section>
    </main>
  );
}

export default function BranchSalesRoute() {
  const { branchId } = useParams();
  return <BranchSalesPage key={branchId} branchId={branchId} />;
}
