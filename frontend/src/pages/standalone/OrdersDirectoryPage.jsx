import "../core-pages.css";
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { money, request } from "../CoreBusinessShared.jsx";

export function OrdersDirectoryPage() {
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => { request('/orders').then(setOrders).catch((cause) => setError(cause.message)); }, []);
  const filtered = orders.filter((order) => `${order.order_number} ${order.customer_name || order.external_customer_name || ''} ${order.external_customer_email || ''} ${order.external_order_id || ''} ${order.sales_channel || order.source || ''} ${order.payment_status} ${order.fulfilment_status}`.toLowerCase().includes(search.toLowerCase()));
  return (
    <main className="solo-page orders-solo"><header className="orders-toolbar"><Link to="/" className="solo-brand">IMARA<span> / LEDGER</span></Link><Link className="solo-button compact-button text-white" to="/pos">＋ New sale</Link></header><section className="orders-intro"><div><p className="solo-kicker">Business records / Orders</p><h1>Every sale,<br /><em>accounted for.</em></h1></div><label>Search records<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Order, customer, channel, status…" /></label></section>{error ? <p className="solo-alert">{error}</p> : <div className="orders-table-wrap"><table className="orders-table"><thead><tr><th>ORDER / CHANNEL</th><th>CUSTOMER</th><th>DATE</th><th>PAYMENT</th><th>TOTAL</th><th /></tr></thead><tbody>{filtered.map((order) => <tr key={order.id}><td><strong>{order.order_number}</strong><small>{order.sales_channel || order.source || 'pos'} · {order.items?.length || 0} line items</small></td><td>{order.customer_name || order.external_customer_name || (order.external_customer_id ? `Website customer ${order.external_customer_id}` : 'Walk-in')}</td><td>{new Date(order.created_at).toLocaleDateString('en-NG')}</td><td><span className={`status-tag ${order.payment_status}`}>{order.payment_status}</span></td><td>{money(order.total)}</td><td><Link to={`/orders/${order.id}`}>Open →</Link></td></tr>)}</tbody></table>{!filtered.length && <p className="orders-empty">No orders match this search.</p>}</div>}</main>
  );
}

export default OrdersDirectoryPage;
