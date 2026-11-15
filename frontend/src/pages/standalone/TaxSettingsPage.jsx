import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageStyles } from "../AnalyticsSettingsShared.jsx";
import { request } from "../CoreBusinessShared.jsx";

const initialPolicy = { enabled: false, rate: 0, mode: 'exclusive', label: 'Tax' };

export function TaxSettingsPage() {
  const [policy, setPolicy] = useState(initialPolicy);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    request('/settings/tax')
      .then(({ value }) => {
        if (value) setPolicy(value);
      })
      .catch((cause) => setError(cause.message))
      .finally(() => setLoading(false));
  }, []);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const { value } = await request('/settings/tax', {
        method: 'PUT',
        body: JSON.stringify({ value: policy }),
      });
      setPolicy(value);
      setMessage('Tax policy saved. New orders will use this server-side rule.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="im-page settings-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head">
        <div><div className="im-eyebrow">Account / Tax</div><h1>Tax settings</h1><p className="im-lede">Configure the explicit tax policy used by the server when creating new orders.</p></div>
        <span className="im-tag">CHECKOUT POLICY</span>
      </header>
      <form className="im-panel checkout-policy-form" onSubmit={save}>
        <div className="im-kicker">Tax profile</div>
        <h2>Tax calculation</h2>
        {loading ? <p className="im-muted">Loading saved tax policy…</p> : <>
          <label className="checkout-policy-toggle">
            <input type="checkbox" checked={policy.enabled} onChange={(event) => setPolicy((current) => ({ ...current, enabled: event.target.checked }))} />
            Apply tax to new POS orders
          </label>
          <div className="checkout-policy-fields">
            <label>Tax label<input maxLength={40} required value={policy.label} onChange={(event) => setPolicy((current) => ({ ...current, label: event.target.value }))} /></label>
            <label>Rate (%)<input type="number" min="0" max="100" step="0.01" required value={policy.rate} onChange={(event) => setPolicy((current) => ({ ...current, rate: Number(event.target.value) }))} /></label>
            <label>Price treatment<select value={policy.mode} onChange={(event) => setPolicy((current) => ({ ...current, mode: event.target.value }))}><option value="exclusive">Add tax to subtotal</option><option value="inclusive">Tax is included in listed prices</option></select></label>
          </div>
          <p className="im-muted">No jurisdiction or rate is assumed. Confirm the applicable tax treatment for your business before enabling this setting. The server stores and calculates money in minor currency units.</p>
        </>}
        {error && <p className="solo-alert" role="alert">{error}</p>}
        {message && <p className="im-success" role="status">{message}</p>}
        <button className="im-button" type="submit" disabled={loading || saving}>{saving ? 'Saving…' : 'Save tax policy'}</button>
      </form>
      <Link to="/pos" className="solo-text-link">Return to the POS terminal →</Link>
    </div></main>
  );
}

export default TaxSettingsPage;
