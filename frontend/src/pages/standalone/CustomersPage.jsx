import { useState } from "react";
import { Link } from 'react-router-dom';
import { styles, useResource } from "../CatalogOperationsShared.jsx";
import { money } from "../CatalogOperationsShared.jsx";

export function CustomersPage() {
  const { data, error, loading } = useResource('/customers')
  const [query, setQuery] = useState('')
  const rows = data.filter((row) => `${row.name} ${row.phone} ${row.email}`.toLowerCase().includes(query.toLowerCase()))
  const totalSpend = data.reduce((sum, customer) => sum + Number(customer.total_spend || 0), 0)
  const frequentCount = data.filter((customer) => customer.frequent_customer).length
  return <main className="imara-page"><style>{styles}</style><header className="mast"><div><p className="kicker">Customers / Directory</p><h1>Customers</h1><p className="lede">Recognize regulars, review net lifetime spend and keep customer histories close to checkout.</p></div><div className="actions"><Link className="btn" to="/customers/new">Add customer</Link><div className="mast-meta"><b>CONTACT REGISTER</b>{loading ? 'Syncing…' : `${data.length} records`}</div></div></header><section className="stat-row"><div className="paper stat"><small>Customer records</small><strong>{loading ? '—' : data.length}</strong></div><div className="paper stat"><small>Repeat customers · 3+ paid orders</small><strong>{loading ? '—' : frequentCount}</strong></div><div className="paper stat"><small>Net customer spend</small><strong>{loading ? '—' : money(totalSpend)}</strong></div></section><section className="paper pad"><div className="toolbar"><input className="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name, phone or email…" aria-label="Search customers" /><span className="quiet">{rows.length} matching records</span></div>{error && <div className="alert error" role="alert">{error}</div>}{loading ? <p className="quiet">Loading customers…</p> : rows.length ? <div className="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Paid orders</th><th>Net spend</th><th>Last purchase</th><th>Joined</th></tr></thead><tbody>{rows.map((customer) => <tr key={customer.id}><td><Link to={`/customers/${encodeURIComponent(customer.id)}`}><b>{customer.name}</b></Link>{customer.frequent_customer && <span className="pill" style={{ marginLeft: 8 }}>Regular</span>}</td><td>{customer.phone || '—'}</td><td>{customer.email || '—'}</td><td>{customer.order_count || 0}</td><td>{money(customer.total_spend || 0)}</td><td>{customer.last_purchase_at ? new Date(customer.last_purchase_at).toLocaleDateString() : '—'}</td><td>{customer.created_at ? new Date(customer.created_at).toLocaleDateString() : '—'}</td></tr>)}</tbody></table></div> : <div className="empty">No customers match this search.</div>}</section></main>
}

export default CustomersPage;
