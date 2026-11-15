import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { styles, money, request } from '../CatalogOperationsShared.jsx';

export function CustomerPurchaseHistoryPage({ customerId }) {
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    request(`/customers/${encodeURIComponent(customerId)}/purchases`)
      .then((result) => {
        if (active) setOrders(result);
      })
      .catch((cause) => {
        if (active) setError(cause.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [customerId]);

  const paidOrders = useMemo(
    () => orders.filter((order) => ['paid', 'partially_refunded', 'refunded'].includes(order.payment_status)),
    [orders],
  );
  const lifetimeValue = paidOrders.reduce((total, order) => total + Number(order.net_total ?? order.total ?? 0), 0);
  const lastVisit = paidOrders[0]?.created_at;

  return (
    <main className="imara-page">
      <style>{styles}</style>
      <div className="backline"><span /> CUSTOMER REGISTER / PURCHASE HISTORY</div>
      <header className="mast">
        <div><p className="kicker">Customers / Relationship timeline</p><h1>Purchase history</h1><p className="lede">Orders attached to this customer from the business ledger.</p></div>
        <Link className="btn secondary" to={`/customers/${encodeURIComponent(customerId)}`}>Customer profile</Link>
      </header>
      <section className="stat-row">
        <div className="paper stat"><small>Orders</small><strong>{loading ? '—' : orders.length}</strong></div>
        <div className="paper stat"><small>Paid order value</small><strong>{loading ? '—' : money(lifetimeValue)}</strong></div>
        <div className="paper stat"><small>Last paid order</small><strong>{loading || !lastVisit ? '—' : new Date(lastVisit).toLocaleDateString()}</strong></div>
      </section>
      <section className="paper pad">
        {error && <div className="alert error" role="alert">{error}</div>}
        {loading ? <p className="quiet" role="status">Loading purchase history…</p> : orders.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Payment</th><th>Total</th><th /></tr></thead>
            <tbody>{orders.map((order) => (
              <tr key={order.id}>
                <td><Link to={`/orders/${encodeURIComponent(order.id)}`}><b>{order.order_number}</b></Link></td>
                <td>{new Date(order.created_at).toLocaleString()}</td>
                <td>{order.items?.reduce((count, item) => count + Number(item.quantity || 0), 0) || 0}</td>
                <td><span className={`pill ${order.payment_status === 'paid' ? '' : 'warn'}`}>{order.payment_status}</span></td>
                <td>{money(order.net_total ?? order.total)}{Number(order.approved_refunds) > 0 && <small className="quiet" style={{ display: 'block' }}>Refunded {money(order.approved_refunds)}</small>}</td>
                <td><Link to={`/orders/${encodeURIComponent(order.id)}`}>Open order →</Link></td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : !error ? <div className="empty">No orders are linked to this customer yet.</div> : null}
      </section>
    </main>
  );
}

export default function CustomerPurchaseHistoryRoute() {
  const { customerId } = useParams();
  return <CustomerPurchaseHistoryPage customerId={customerId} />;
}
