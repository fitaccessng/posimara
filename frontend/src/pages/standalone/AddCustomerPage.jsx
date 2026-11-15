import { useState } from "react";
import { styles, useResource, usePost } from "../CatalogOperationsShared.jsx";

export function AddCustomerPage() {
  const { refresh } = useResource('/customers')
  const { busy, message, error, submit } = usePost('/customers', refresh)
  const [form, setForm] = useState({ name: '', phone: '', email: '', address: '' })
  const set = (key) => (event) => setForm((old) => ({ ...old, [key]: event.target.value }))
  async function save(event) { event.preventDefault(); if (await submit(form)) setForm({ name: '', phone: '', email: '', address: '' }) }
  return <main className="imara-page"><style>{styles}</style><header className="mast"><div><p className="kicker">Customers / New relationship</p><h1>Add a customer</h1><p className="lede">A light-touch profile that helps your team welcome people back.</p></div><span className="id-stamp">POST · /API/CUSTOMERS</span></header><div className="split"><form className="paper pad" onSubmit={save}><div className="form-grid"><label className="wide">Full name<input required minLength="2" value={form.name} onChange={set('name')} placeholder="Customer name" /></label><label>Phone<input value={form.phone} onChange={set('phone')} placeholder="+1 555 0100" /></label><label>Email<input type="email" value={form.email} onChange={set('email')} placeholder="name@example.com" /></label><label className="wide">Address<textarea rows="3" value={form.address} onChange={set('address')} placeholder="Optional delivery or billing address" /></label></div>{error && <div className="alert error">{error}</div>}{message && <div className="alert success">{message}</div>}<div className="form-actions"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Create customer ↗'}</button></div></form><aside className="banner"><p className="kicker">Good to know</p><h2>Less form.<br />More welcome.</h2><p>Only the name is required. The rest can be added when it is useful to the customer.</p></aside></div></main>
}

export default AddCustomerPage;
