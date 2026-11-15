import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { PageStyles } from '../AnalyticsSettingsShared.jsx';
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
          <div><div className="im-eyebrow">Account / Locale</div><h1>Currency settings</h1><p className="im-lede">Choose the ISO currency code used to format new business activity.</p></div>
          <span className="im-tag">BUSINESS PROFILE</span>
        </header>
        <form className="im-panel" onSubmit={save}>
          <div className="im-kicker">Workspace currency</div><h2>One currency for the business</h2>
          <p className="im-muted">Use a three-letter ISO 4217 code such as NGN, USD, GBP, or EUR. Changing currency does not convert prices or rewrite historical transactions.</p>
          {loading ? <p className="im-muted" role="status">Loading saved currency…</p> : (
            <label style={{ maxWidth: 320 }}>Currency code
              <input required minLength="3" maxLength="3" pattern="[A-Z]{3}" title="Enter a three-letter uppercase ISO currency code."
                value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} />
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
