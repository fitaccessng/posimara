import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useSession } from '../../useSession.js';
import { money, request, styles } from '../CatalogOperationsShared.jsx';

const editableRoles = new Set(['Owner', 'Administrator', 'Manager', 'Cashier']);

export function CustomerDetailsPage({ customerId }) {
  const { user } = useSession();
  const canEdit = editableRoles.has(user?.role);
  const [customer, setCustomer] = useState(null);
  const [form, setForm] = useState({ name: '', phone: '', email: '', address: '', notes: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    request(`/customers/${encodeURIComponent(customerId)}`)
      .then((result) => {
        if (!active) return;
        setCustomer(result);
        setForm({
          name: result.name || '',
          phone: result.phone || '',
          email: result.email || '',
          address: result.address || '',
          notes: result.notes || '',
        });
      })
      .catch((cause) => {
        if (active) setError(cause.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [customerId]);

  const updateField = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
  };

  const save = async (event) => {
    event.preventDefault();
    setError('');
    setMessage('');
    setSaving(true);
    try {
      const updated = await request(`/customers/${encodeURIComponent(customerId)}`, {
        method: 'PATCH',
        body: JSON.stringify(form),
      });
      setCustomer((current) => ({ ...current, ...updated }));
      setForm({
        name: updated.name || '',
        phone: updated.phone || '',
        email: updated.email || '',
        address: updated.address || '',
        notes: updated.notes || '',
      });
      setMessage('Customer details saved.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="imara-page">
      <style>{styles}</style>
      <style>{`
        .customer-profile-form{display:grid;gap:15px}
        .customer-profile-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px}
        .customer-profile-form label{display:grid;gap:7px;color:#47574b;font-size:.82rem;font-weight:700}
        .customer-profile-form input,.customer-profile-form textarea{width:100%;padding:11px 12px;border:1px solid #dfe6df;border-radius:6px;background:#fff;color:#17211b;font:inherit}
        .customer-profile-form textarea{resize:vertical}
        .customer-profile-actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
        .customer-profile-save{min-height:40px;padding:0 15px;border:0;border-radius:5px;background:#16803c;color:#fff;font:inherit;font-weight:700}
        .customer-profile-save:disabled{opacity:.6;cursor:not-allowed}
        @media(max-width:640px){.customer-profile-grid{grid-template-columns:1fr}}
      `}</style>
      <div className="backline"><span /> CUSTOMER REGISTER / PROFILE</div>
      {loading ? <p className="quiet" role="status">Loading customer…</p> : error && !customer
        ? <div className="alert error" role="alert">{error}</div>
        : customer && <>
          <header className="mast">
            <div><p className="kicker">Customers / Profile</p><h1>{customer.name}</h1><p className="lede">Customer record and purchase relationship for this business.</p></div>
            <Link className="btn secondary" to={`/customers/${encodeURIComponent(customerId)}/history`}>Purchase history ↗</Link>
          </header>
          <section className="stat-row">
            <div className="paper stat"><small>Paid orders</small><strong>{customer.order_count}</strong></div>
            <div className="paper stat"><small>Net lifetime spend</small><strong>{money(customer.total_spend)}</strong></div>
            <div className="paper stat"><small>{customer.frequent_customer ? 'Repeat customer · last purchase' : 'Last purchase'}</small><strong>{customer.last_purchase_at ? new Date(customer.last_purchase_at).toLocaleDateString() : 'No purchases yet'}</strong></div>
          </section>
          <section className="paper pad">
            <div className="toolbar"><div><p className="kicker">Contact profile</p><h2>Customer details</h2></div><span className="quiet">{canEdit ? 'Editable' : 'Read only for your role'}</span></div>
            <form className="customer-profile-form" onSubmit={save}>
              <div className="customer-profile-grid">
                <label>Name<input required minLength={2} maxLength={160} value={form.name} onChange={updateField('name')} readOnly={!canEdit} /></label>
                <label>Phone<input maxLength={40} value={form.phone} onChange={updateField('phone')} readOnly={!canEdit} /></label>
                <label>Email<input type="email" value={form.email} onChange={updateField('email')} readOnly={!canEdit} /></label>
                <label>Address<input maxLength={500} value={form.address} onChange={updateField('address')} readOnly={!canEdit} /></label>
                <label className="wide">Notes<textarea rows={4} maxLength={2000} value={form.notes} onChange={updateField('notes')} readOnly={!canEdit} /></label>
              </div>
              {error && <div className="alert error" role="alert">{error}</div>}
              {message && <div className="alert success" role="status">{message}</div>}
              {canEdit && <div className="customer-profile-actions"><button className="customer-profile-save" disabled={saving}>{saving ? 'Saving…' : 'Save customer'}</button></div>}
            </form>
          </section>
        </>}
    </main>
  );
}

export default function CustomerDetailsRoute() {
  const { customerId } = useParams();
  return <CustomerDetailsPage customerId={customerId} />;
}
