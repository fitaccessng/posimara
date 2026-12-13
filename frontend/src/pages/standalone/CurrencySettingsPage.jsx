import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { PageStyles } from '../AnalyticsSettingsShared.jsx';
import { currencyOptions } from '../currency-options.js';
import '../settings-pages.css';

export function CurrencySettingsPage() {
  const [currency, setCurrency] = useState('NGN');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    apiRequest('/api/business', { signal: controller.signal })
      .then((business) => setCurrency(business.currency || 'NGN'))
      .catch((cause) => { if (cause.name !== 'AbortError') setError(cause.message || 'Unable to load business currency.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const business = await apiRequest('/api/business', {
        method: 'PATCH',
        body: JSON.stringify({ currency }),
      });
      setCurrency(business.currency);
      setMessage('Business currency saved.');
    } catch (cause) {
      setError(cause.message || 'Unable to save business currency.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="im-page settings-page currency-settings-page">
      <PageStyles />
      <div className="im-wrap im-flow">
        <header className="im-head">
          <div><div className="im-eyebrow">Account / Locale</div><h1>Currency settings</h1><p className="im-lede">Choose the currency for your business.</p></div>
          <span className="im-tag">BUSINESS PROFILE</span>
        </header>
        <form className="im-panel" onSubmit={save}>
          <div className="im-kicker">Workspace currency</div><h2>One currency for the business</h2>
          <p className="im-muted">Changing currency does not convert prices or update past sales.</p>
          {loading ? <p className="im-muted" role="status">Loading saved currency…</p> : (
            <label style={{ maxWidth: 380 }}>Business currency
              <select required value={currency} onChange={(event) => setCurrency(event.target.value)}>
                {!currencyOptions.some((option) => option.code === currency) && <option value={currency}>{currency}</option>}
                {currencyOptions.map(({ code, name }) => <option key={code} value={code}>{name} ({code})</option>)}
              </select>
            </label>
          )}
          {error && <p className="im-status im-status-error" role="alert">{error}</p>}
          {message && <p className="im-status im-note" role="status">{message}</p>}
          <div className="im-form-actions"><button className="im-button" type="submit" disabled={loading || saving}>{saving ? 'Saving…' : 'Save currency'}</button></div>
        </form>
        <Link to="/settings/business" className="solo-text-link">Business profile and contact details →</Link>
      </div>
    </main>
  );
}

export default CurrencySettingsPage;
