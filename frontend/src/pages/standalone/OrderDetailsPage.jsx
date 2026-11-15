import "../core-pages.css";
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { money, request } from "../CoreBusinessShared.jsx";

export function OrderDetailsPage() {
  const { orderId } = useParams();
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState('');
  const [fulfilmentSelection, setFulfilmentSelection] = useState({ orderId: null, status: null });
  const [savingStatus, setSavingStatus] = useState(false);
  useEffect(() => { request('/orders').then(setOrders).catch((cause) => setError(cause.message)); }, []);
  const order = orders.find((item) => item.id === orderId);
  const fulfilmentStatus = fulfilmentSelection.orderId === orderId
    ? fulfilmentSelection.status
    : order?.fulfilment_status || '';
  const saveFulfilment = async () => {
    setSavingStatus(true);
    setError('');
    try {
      const saved = await request(`/orders/${encodeURIComponent(order.id)}/fulfilment`, {
        method: 'PATCH',
        body: JSON.stringify({ status: fulfilmentStatus }),
      });
      setOrders((current) => current.map((item) => item.id === saved.id ? saved : item));
      setFulfilmentSelection({ orderId: saved.id, status: saved.fulfilment_status });
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSavingStatus(false);
    }
  };
  return (
    <main className="solo-page order-detail-solo"><header><Link to="/orders">← All orders</Link><span>SALES RECORD / DETAIL</span><Link to="/">IMARA</Link></header>{error && <p className="solo-alert" role="alert">{error}</p>}{!order ? <p className="solo-muted">Loading order details…</p> : <><section className="detail-banner"><div><p className="solo-kicker">{order.sales_channel || order.source || 'pos'} sale</p><h1>{order.order_number}</h1><p>{new Date(order.created_at).toLocaleString('en-NG', { dateStyle: 'long', timeStyle: 'short' })}{order.external_order_id ? ` · Website order ${order.external_order_id}` : ''}</p></div><span className={`status-tag ${order.payment_status}`}>{order.payment_status}</span></section><div className="detail-columns"><section className="detail-items"><h2>Items purchased</h2>{order.items?.map((item) => <article key={item.id}><span>{item.quantity} ×</span><strong>{item.product_name}</strong><small>{money(item.unit_price)}</small><b>{money(item.total)}</b></article>)}</section><aside className="detail-meta"><p className="solo-kicker">Sale summary</p><div><span>Customer</span><strong>{order.customer_name || order.external_customer_name || (order.external_customer_id ? `Website customer ${order.external_customer_id}` : 'Walk-in customer')}</strong></div>{order.external_customer_email && <div><span>Customer email</span><strong>{order.external_customer_email}</strong></div>}<div><span>Sales channel</span><strong>{order.sales_channel || order.source || 'pos'}</strong></div><div><span>Cashier</span><strong>{order.cashier_name || '—'}</strong></div><div><span>Payment status</span><strong>{order.payment_status}</strong></div><div><span>Fulfilment</span><strong>{order.fulfilment_status}</strong></div><label>Update fulfilment<select value={fulfilmentStatus} onChange={(event) => setFulfilmentSelection({ orderId, status: event.target.value })} disabled={['completed', 'cancelled'].includes(order.fulfilment_status)}><option value="pending">Pending</option><option value="processing">Processing</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></label><button className="solo-button" type="button" disabled={savingStatus || fulfilmentStatus === order.fulfilment_status || ['completed', 'cancelled'].includes(order.fulfilment_status)} onClick={saveFulfilment}>{savingStatus ? 'Saving…' : 'Save fulfilment status'}</button><footer><span>Order total</span><strong>{money(order.total)}</strong></footer></aside></div></>}</main>
  );
}

export default OrderDetailsPage;
