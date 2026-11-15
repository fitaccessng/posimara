import { useEffect, useState } from 'react';
import { apiRequest } from '../../api.js';
import { styles } from '../CatalogOperationsShared.jsx';

const emptySettings = {
  businessName: '',
  address: '',
  phone: '',
  email: '',
  header: '',
  footer: '',
  showTax: true,
};

export function ReceiptSettingsPage() {
  const [settings, setSettings] = useState(emptySettings);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    apiRequest('/settings/receipt')
      .then((result) => {
        if (!active) return;
        setSettings({
          businessName: result.business_name || '',
          address: result.address || '',
          phone: result.phone || '',
          email: result.email || '',
          header: result.header || '',
          footer: result.footer || '',
          showTax: Boolean(result.show_tax),
        });
      })
      .catch((failure) => {
        if (active) setError(failure.message || 'Unable to load receipt settings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  function update(field, value) {
    setSettings((current) => ({ ...current, [field]: value }));
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const saved = await apiRequest('/settings/receipt', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings({
        businessName: saved.business_name || '',
        address: saved.address || '',
        phone: saved.phone || '',
        email: saved.email || '',
        header: saved.header || '',
        footer: saved.footer || '',
        showTax: Boolean(saved.show_tax),
      });
      setMessage('Receipt settings saved.');
    } catch (failure) {
      setError(failure.message || 'Unable to save receipt settings.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="imara-page settings-page">
      <style>{styles}</style>
      <header className="mast"><div><p className="kicker">Receipts / Configuration</p><h1>Receipt settings</h1><p className="lede">Configure the business details and footer shown on receipts.</p></div><span className="id-stamp">BUSINESS SETTINGS</span></header>
      {loading ? <p className="quiet">Loading receipt settings...</p> : (
        <form className="paper pad" onSubmit={save}>
          <div className="form-grid">
            <label>Business name<input required minLength="2" maxLength="160" value={settings.businessName} onChange={(event) => update('businessName', event.target.value)} /></label>
            <label>Phone<input maxLength="40" value={settings.phone} onChange={(event) => update('phone', event.target.value)} /></label>
            <label>Email<input type="email" value={settings.email} onChange={(event) => update('email', event.target.value)} /></label>
            <label>Address<textarea maxLength="500" rows="2" value={settings.address} onChange={(event) => update('address', event.target.value)} /></label>
            <label className="wide">Receipt header<textarea maxLength="1000" rows="2" value={settings.header} onChange={(event) => update('header', event.target.value)} /></label>
            <label className="wide">Receipt footer<textarea maxLength="1000" rows="3" value={settings.footer} onChange={(event) => update('footer', event.target.value)} /></label>
            <label className="wide" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <input type="checkbox" checked={settings.showTax} onChange={(event) => update('showTax', event.target.checked)} />
              Show tax on receipts
            </label>
          </div>
          {error && <p className="alert error" role="alert">{error}</p>}
          {message && <p className="alert success" role="status">{message}</p>}
          <div className="form-actions"><button className="btn" disabled={busy}>{busy ? 'Saving...' : 'Save receipt settings'}</button></div>
        </form>
      )}
    </main>
  );
}

export default ReceiptSettingsPage;
