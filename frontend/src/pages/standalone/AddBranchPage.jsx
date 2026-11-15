import { useState } from 'react';
import { Link } from 'react-router-dom';
import { styles, useResource, usePost } from '../CatalogOperationsShared.jsx';

const EMPTY_BRANCH = { name: '', address: '', contactName: '', phone: '', email: '' };

export function AddBranchPage() {
  const { refresh } = useResource('/branches');
  const { busy, message, error, submit } = usePost('/branches', refresh);
  const [form, setForm] = useState(EMPTY_BRANCH);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  async function save(event) {
    event.preventDefault();
    if (await submit(form)) setForm(EMPTY_BRANCH);
  }

  return <main className="imara-page">
    <style>{styles}</style>
    <div className="toolbar"><Link to="/branches">← Branch network</Link></div>
    <header className="mast"><div><p className="kicker">Locations / New location</p><h1>Add a branch</h1><p className="lede">Create a location with its own team assignments, stock, sales and contact details.</p></div><span className="id-stamp">POST · /API/BRANCHES</span></header>
    <div className="split">
      <form className="paper pad" onSubmit={save}>
        <div className="form-grid">
          <label className="wide">Branch name<input required minLength="2" maxLength="120" value={form.name} onChange={set('name')} placeholder="Downtown · Market Street" /></label>
          <label className="wide">Street address<textarea rows="3" maxLength="500" value={form.address} onChange={set('address')} placeholder="Street, city, postal code" /></label>
          <label>Contact person<input maxLength="160" value={form.contactName} onChange={set('contactName')} placeholder="Branch manager" /></label>
          <label>Phone<input type="tel" maxLength="40" value={form.phone} onChange={set('phone')} placeholder="+234…" /></label>
          <label className="wide">Email<input type="email" maxLength="254" value={form.email} onChange={set('email')} placeholder="branch@business.com" /></label>
        </div>
        {error && <div className="alert error" role="alert">{error}</div>}
        {message && <div className="alert success" role="status">{message}</div>}
        <div className="form-actions"><button className="btn" disabled={busy}>{busy ? 'Creating…' : 'Create branch ↗'}</button></div>
      </form>
      <aside className="banner"><p className="kicker">Your next place</p><h2>One business. Every location.</h2><p>Each branch keeps its own inventory, transactions, staff access and performance while staying part of the central business account.</p></aside>
    </div>
  </main>;
}

export default AddBranchPage;
