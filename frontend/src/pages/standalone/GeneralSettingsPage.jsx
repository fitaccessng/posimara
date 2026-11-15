import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { PageStyles } from '../AnalyticsSettingsShared.jsx';
import '../settings-pages.css';

const defaultWorkspace = { defaultMinStock: 5 };
const settingsLinks = [
  ['Business profile & logo', '/settings/business', 'Name, contact details, currency, timezone, and business logo.'],
  ['Tax policy', '/settings/tax', 'Server-validated tax rate and calculation mode.'],
  ['Discount limits', '/settings/discounts', 'Maximum fixed and percentage discounts at checkout.'],
  ['Payment methods', '/settings/payments', 'Choose accepted tenders for new POS orders.'],
  ['Receipt design', '/receipts/settings', 'Receipt identity, header, footer, and tax display.'],
  ['Team permissions', '/staff/roles', 'Review the built-in staff roles and access.'],
  ['Security', '/settings/security', 'Review account protection and session controls.'],
  ['Notifications', '/settings/notifications', 'Choose which operational events create inbox alerts.'],
];

export function GeneralSettingsPage() {
  const [workspace, setWorkspace] = useState(defaultWorkspace);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    apiRequest('/api/settings/workspace', { signal: controller.signal })
      .then((saved) => setWorkspace(saved))
      .catch((cause) => { if (cause.name !== 'AbortError') setError(cause.message || 'Unable to load workspace preferences.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const saved = await apiRequest('/api/settings/workspace', {
        method: 'PUT',
        body: JSON.stringify(workspace),
      });
      setWorkspace(saved);
      setMessage('Workspace preferences saved. New products will use this stock threshold by default.');
    } catch (cause) {
      setError(cause.message || 'Unable to save workspace preferences.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="im-page settings-page general-settings-page">
      <PageStyles />
      <style>{`
        .general-settings .setting-links{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
        .general-settings .setting-link{display:block;padding:17px;border:1px solid var(--line);border-radius:11px;background:#fff;color:var(--ink);text-decoration:none}
        .general-settings .setting-link:hover{border-color:#9bb28c;transform:translateY(-1px)}
        .general-settings .setting-link strong{display:block;margin-bottom:6px;color:var(--green)}
        .general-settings .setting-link span{font-size:.82rem;color:var(--muted);line-height:1.5}
        .general-settings .default-stock{max-width:320px}
        @media(max-width:680px){.general-settings .setting-links{grid-template-columns:1fr}}
      `}</style>
      <div className="im-wrap im-flow general-settings">
        <header className="im-head">
          <div><div className="im-eyebrow">Account / Workspace</div><h1>General settings</h1><p className="im-lede">A single control room for business identity, checkout rules, team access, and store operations.</p></div>
          <span className="im-tag">SAVED PREFERENCES</span>
        </header>
        <form className="im-panel" onSubmit={save}>
          <div className="im-kicker">Product &amp; stock defaults</div>
          <h2>Starting reorder point</h2>
          <p className="im-muted">Applied only when a new product is created without its own low-stock threshold. Existing products are unchanged.</p>
          {loading ? <p className="im-muted" role="status">Loading saved workspace preferences…</p> : (
            <label className="default-stock">Default low-stock threshold
              <input type="number" min="0" max="1000000" step="1" required value={workspace.defaultMinStock}
                onChange={(event) => setWorkspace({ defaultMinStock: Number(event.target.value) })} />
            </label>
          )}
          {error && <p className="im-status im-status-error" role="alert">{error}</p>}
          {message && <p className="im-status im-note" role="status">{message}</p>}
          <div className="im-form-actions"><button className="im-button" type="submit" disabled={loading || saving}>{saving ? 'Saving…' : 'Save workspace preference'}</button></div>
        </form>
        <section className="im-panel">
          <div className="im-kicker">Settings register</div><h2>Configure the way your business runs</h2>
          <div className="setting-links">{settingsLinks.map(([label, href, detail]) => (
            <Link className="setting-link" to={href} key={href}><strong>{label}</strong><span>{detail}</span></Link>
          ))}</div>
        </section>
      </div>
    </main>
  );
}

export default GeneralSettingsPage;
