import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { money, request, styles } from '../CatalogOperationsShared.jsx';
import { useSession } from '../../useSession.js';

const editableRoles = new Set(['Owner', 'Administrator', 'Manager']);

export function BranchDetailsPage({ branchId }) {
  const { user } = useSession();
  const [branch, setBranch] = useState(null);
  const [form, setForm] = useState({ name: '', address: '', contactName: '', phone: '', email: '' });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const canManage = editableRoles.has(user?.role);

  useEffect(() => {
    let active = true;
    request(`/branches/${encodeURIComponent(branchId)}`)
      .then((result) => {
        if (!active) return;
        setBranch(result);
        setForm({
          name: result.name || '',
          address: result.address || '',
          contactName: result.contact_name || '',
          phone: result.phone || '',
          email: result.email || '',
        });
        setError('');
      })
      .catch((cause) => { if (active) setError(cause.message || 'Unable to load this branch.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [branchId, revision]);

  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const updated = await request(`/branches/${encodeURIComponent(branchId)}`, {
        method: 'PATCH',
        body: JSON.stringify(form),
      });
      setBranch((current) => ({ ...current, ...updated }));
      setMessage('Branch contact details saved.');
    } catch (cause) {
      setError(cause.message || 'Unable to save branch details.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive() {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await request(`/branches/${encodeURIComponent(branchId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !branch.is_active }),
      });
      setMessage(`Branch ${branch.is_active ? 'deactivated' : 'reactivated'}.`);
      setLoading(true);
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(cause.message || 'Unable to change branch status.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="imara-page">
      <style>{`${styles}\n.imara-page .branch-details-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.imara-page .branch-status-row{display:flex;justify-content:space-between;align-items:center;gap:12px}.imara-page .branch-details-form label{margin-bottom:13px}@media(max-width:760px){.imara-page .branch-details-grid{grid-template-columns:1fr}}`}</style>
      <div className="toolbar"><Link to="/branches">← Branch network</Link><Link to="/reports/branch-performance">Compare branches →</Link></div>
      {error && !branch && <div className="alert error" role="alert">{error}</div>}
      {loading ? <p className="quiet">Loading branch…</p> : branch && <>
        <header className="mast">
          <div><p className="kicker">Locations / Branch profile</p><h1>{branch.name}</h1><p className="lede">{branch.address || 'Location address not recorded'}</p></div>
          <div className="actions"><span className={`pill ${branch.is_active ? '' : 'warn'}`}>{branch.is_active ? 'Active' : 'Inactive'}</span><Link className="btn secondary" to={`/branches/${encodeURIComponent(branchId)}/inventory`}>View inventory</Link><Link className="btn secondary" to={`/branches/${encodeURIComponent(branchId)}/sales`}>View sales</Link></div>
        </header>
        {error && <div className="alert error" role="alert">{error}</div>}
        {message && <div className="alert success" role="status">{message}</div>}
        <section className="stat-row">
          <article className="paper stat"><small>Net sales</small><strong>{money(branch.net_sales ?? branch.sales)}</strong></article>
          <article className="paper stat"><small>Paid orders</small><strong>{Number(branch.order_count || 0).toLocaleString()}</strong></article>
          <article className="paper stat"><small>Stock value</small><strong>{money(branch.inventory_value || 0)}</strong><span className="metric-caption">{Number(branch.stock_quantity || 0).toLocaleString()} units · {Number(branch.product_count || 0)} stocked products</span></article>
        </section>
        <section className="branch-details-grid">
          <form className="paper pad branch-details-form" onSubmit={save}>
            <p className="kicker">Location profile</p><h2>Contact details</h2>
            <label>Branch name<input required minLength="2" maxLength="120" value={form.name} onChange={set('name')} disabled={!canManage} /></label>
            <label>Address<textarea rows="3" maxLength="500" value={form.address} onChange={set('address')} disabled={!canManage} /></label>
            <label>Contact person<input maxLength="160" value={form.contactName} onChange={set('contactName')} disabled={!canManage} /></label>
            <label>Phone<input type="tel" maxLength="40" value={form.phone} onChange={set('phone')} disabled={!canManage} /></label>
            <label>Email<input type="email" maxLength="254" value={form.email} onChange={set('email')} disabled={!canManage} /></label>
            {canManage && <button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save branch details'}</button>}
          </form>
          <section className="paper pad">
            <p className="kicker">Branch operations</p><h2>Location controls</h2>
            <ul className="compact-list">
              <li><span>Gross sales</span><b>{money(branch.gross_sales ?? branch.sales)}</b></li>
              <li><span>Approved refunds</span><b>{money(branch.approved_refunds || 0)}</b></li>
              <li><span>Inventory units</span><b>{Number(branch.stock_quantity || 0).toLocaleString()}</b></li>
              <li><span>Stocked product lines</span><b>{Number(branch.product_count || 0).toLocaleString()}</b></li>
            </ul>
            <div className="branch-status-row" style={{ marginTop: 22 }}>
              <div><b>{branch.is_active ? 'Branch is accepting operations' : 'Branch is inactive'}</b><p className="quiet" style={{ margin: '5px 0 0' }}>{branch.is_active ? 'Deactivation is blocked while pending orders or fulfilments remain.' : 'Historical records are preserved; the branch can be reactivated.'}</p></div>
              {canManage && <button className={`btn ${branch.is_active ? 'secondary' : ''}`} type="button" onClick={toggleActive} disabled={saving}>{branch.is_active ? 'Deactivate' : 'Reactivate'}</button>}
            </div>
            <div className="actions" style={{ marginTop: 20 }}>
              <Link className="btn secondary" to={`/branches/${encodeURIComponent(branchId)}/inventory`}>Branch inventory</Link>
              <Link className="btn secondary" to={`/branches/${encodeURIComponent(branchId)}/sales`}>Branch sales</Link>
              <Link className="btn secondary" to="/inventory/transfers">Stock transfers</Link>
            </div>
          </section>
        </section>
      </>}
    </main>
  );
}

export default function BranchDetailsRoute() {
  const { branchId } = useParams();
  return <BranchDetailsPage key={branchId} branchId={branchId} />;
}
