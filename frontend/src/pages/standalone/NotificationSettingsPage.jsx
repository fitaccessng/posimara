import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { PageStyles } from '../AnalyticsSettingsShared.jsx';

const defaults = { sales: true, lowStock: true, refunds: true, pendingPayments: true, system: true };
const preferences = [
  ['sales', 'Successful sales', 'Paid POS and website orders, including digital receipt availability.'],
  ['lowStock', 'Low-stock alerts', 'A product crosses its recorded reorder threshold at a branch.'],
  ['refunds', 'Refund activity', 'Refund requests, approvals, and declined requests.'],
  ['pendingPayments', 'Pending payments', 'POS or website orders awaiting payment confirmation.'],
  ['system', 'Important account activity', 'Security, integration, and other operational notices.'],
];

export function NotificationSettingsPage() {
  const [values, setValues] = useState(defaults);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    apiRequest('/api/settings/notifications', { signal: controller.signal })
      .then((saved) => setValues(saved))
      .catch((cause) => { if (cause.name !== 'AbortError') setError(cause.message || 'Unable to load notification preferences.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      setValues(await apiRequest('/api/settings/notifications', {
        method: 'PUT',
        body: JSON.stringify(values),
      }));
      setMessage('Notification preferences saved.');
    } catch (cause) {
      setError(cause.message || 'Unable to save notification preferences.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="im-page settings-page">
      <PageStyles />
      <div className="im-wrap im-flow">
        <header className="im-head">
          <div><div className="im-eyebrow">Account / Alerts</div><h1>Notification settings</h1><p className="im-lede">Choose which operational events create an in-app alert for your team.</p></div>
          <Link className="im-tag" to="/notifications">OPEN NOTIFICATION CENTRE ↗</Link>
        </header>
        <form className="im-panel" onSubmit={save}>
          <div className="im-kicker">Business alert rules</div><h2>Keep the right activity in view</h2>
          <p className="im-muted">Alerts are saved once in the notification centre. Viewing or dismissing an alert is remembered across refreshes and sign-ins.</p>
          {loading ? <p className="im-muted" role="status">Loading saved preferences…</p> : (
            <div className="im-card-stack">
              {preferences.map(([key, title, description]) => (
                <label className="im-slab" key={key} style={{ display: 'flex', alignItems: 'flex-start', gap: 14, cursor: 'pointer' }}>
                  <input type="checkbox" checked={values[key]} onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.checked }))} />
                  <span><strong>{title}</strong><br /><span className="im-muted">{description}</span></span>
                </label>
              ))}
            </div>
          )}
          {error && <p className="im-status im-status-error" role="alert">{error}</p>}
          {message && <p className="im-status im-note" role="status">{message}</p>}
          <div className="im-form-actions"><button className="im-button" type="submit" disabled={loading || saving}>{saving ? 'Saving…' : 'Save alert preferences'}</button></div>
        </form>
      </div>
    </main>
  );
}

export default NotificationSettingsPage;
