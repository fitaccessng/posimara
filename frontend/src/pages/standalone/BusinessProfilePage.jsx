import { useEffect, useState } from 'react';
import { apiRequest } from '../../api.js';
import { PageStyles } from '../AnalyticsSettingsShared.jsx';
import { currencyOptions } from '../currency-options.js';
import '../settings-pages.css';

const emptyProfile = { name: '', email: '', phone: '', address: '', currency: 'NGN', timezone: 'Africa/Lagos' };

export function BusinessProfilePage() {
  const [profile, setProfile] = useState(emptyProfile);
  const [logoDataUrl, setLogoDataUrl] = useState(null);
  const [pendingLogo, setPendingLogo] = useState(undefined);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [logoSaving, setLogoSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    apiRequest('/api/business', { signal: controller.signal })
      .then((business) => {
        setProfile({
          name: business.name || '',
          email: business.email || '',
          phone: business.phone || '',
          address: business.address || '',
          currency: business.currency || 'NGN',
          timezone: business.timezone || 'Africa/Lagos',
        });
        setLogoDataUrl(business.logoDataUrl || null);
      })
      .catch((cause) => { if (cause.name !== 'AbortError') setError(cause.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  const change = (key) => (event) => {
    setProfile((current) => ({ ...current, [key]: event.target.value }));
    setMessage('');
  };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const saved = await apiRequest('/api/business', {
        method: 'PATCH',
        body: JSON.stringify(profile),
      });
      setProfile({
        name: saved.name || '',
        email: saved.email || '',
        phone: saved.phone || '',
        address: saved.address || '',
        currency: saved.currency || 'NGN',
        timezone: saved.timezone || 'Africa/Lagos',
      });
      setMessage('Business profile saved.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSaving(false);
    }
  };

  function chooseLogo(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 512 * 1024) {
      setError('Choose a PNG, JPEG, or WebP logo no larger than 512 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setError('The selected logo could not be read.');
        return;
      }
      setPendingLogo(reader.result);
      setError('');
      setMessage('Logo selected. Save it to publish the business mark.');
    };
    reader.onerror = () => setError('The selected logo could not be read.');
    reader.readAsDataURL(file);
  }

  async function saveLogo() {
    setLogoSaving(true);
    setError('');
    setMessage('');
    try {
      const saved = await apiRequest('/api/business/logo', {
        method: 'PUT',
        body: JSON.stringify({ dataUrl: pendingLogo === undefined ? logoDataUrl : pendingLogo }),
      });
      setLogoDataUrl(saved.logoDataUrl || null);
      setPendingLogo(undefined);
      setMessage('Business logo saved.');
    } catch (cause) {
      setError(cause.message || 'Unable to save business logo.');
    } finally {
      setLogoSaving(false);
    }
  }

  async function removeLogo() {
    setPendingLogo(null);
    setLogoSaving(true);
    setError('');
    setMessage('');
    try {
      await apiRequest('/api/business/logo', { method: 'PUT', body: JSON.stringify({ dataUrl: null }) });
      setLogoDataUrl(null);
      setPendingLogo(undefined);
      setMessage('Business logo removed.');
    } catch (cause) {
      setError(cause.message || 'Unable to remove business logo.');
      setPendingLogo(undefined);
    } finally {
      setLogoSaving(false);
    }
  }

  return (
    <main className="im-page settings-page business-profile-page">
      <PageStyles />
      <div className="im-wrap im-flow">
        <header className="im-head">
          <div><div className="im-eyebrow">Account / Business</div><h1>Business profile</h1><p className="im-lede">Configure the business identity used by your standalone POS workspace.</p></div>
          <span className="im-tag">DATABASE-BACKED PROFILE</span>
        </header>
        {loading ? <div className="im-status im-status-loading" role="status"><span className="im-spinner" />Loading business profile…</div>
          : <form className="im-panel" onSubmit={save}>
            <div className="im-profile-banner">
              <div className="im-avatar" aria-hidden="true">{profile.name.trim().charAt(0).toUpperCase() || 'B'}</div>
              <div><h2>Business identity</h2><p>Changes are saved to this business account.</p></div>
            </div>
            <section className="im-slab" style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 18 }}>
              {((pendingLogo === undefined ? logoDataUrl : pendingLogo)) ? <img src={pendingLogo === undefined ? logoDataUrl : pendingLogo} alt="Business logo preview" style={{ width: 76, height: 76, objectFit: 'contain', borderRadius: 10, background: '#fff', border: '1px solid #e4e9e3' }} /> : <div className="im-avatar" aria-hidden="true">LOGO</div>}
              <div style={{ flex: 1 }}><strong>Business logo</strong><p className="im-muted">PNG, JPEG, or WebP. Maximum file size 512 KB.</p>
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={chooseLogo} aria-label="Choose a business logo" /></div>
              <button className="im-button" type="button" disabled={logoSaving || pendingLogo === undefined} onClick={saveLogo}>{logoSaving ? 'Saving…' : 'Save logo'}</button>
              {logoDataUrl && <button className="im-text-button" type="button" disabled={logoSaving} onClick={removeLogo}>Remove</button>}
            </section>
            <div className="im-form-grid">
              <label>Business / trading name<input required minLength={2} maxLength={160} value={profile.name} onChange={change('name')} /></label>
              <label>Business email<input type="email" maxLength={254} value={profile.email} onChange={change('email')} /></label>
              <label>Phone<input maxLength={40} value={profile.phone} onChange={change('phone')} /></label>
              <label>Business currency<select required value={profile.currency} onChange={change('currency')}>
                {!currencyOptions.some((option) => option.code === profile.currency) && <option value={profile.currency}>{profile.currency}</option>}
                {currencyOptions.map(({ code, name }) => <option key={code} value={code}>{name} ({code})</option>)}
              </select></label>
              <label className="wide">Business address<input maxLength={500} value={profile.address} onChange={change('address')} /></label>
              <label className="wide">Timezone<input required maxLength={80} value={profile.timezone} onChange={change('timezone')} placeholder="Africa/Lagos" /><small>Use an IANA timezone name such as Africa/Lagos or Europe/London.</small></label>
            </div>
            {error && <p className="im-status im-status-error" role="alert">{error}</p>}
            {message && <p className="im-status im-note" role="status">{message}</p>}
            <div className="im-form-actions"><button className="im-button" disabled={saving}>{saving ? 'Saving…' : 'Save business profile'}</button></div>
          </form>}
      </div>
    </main>
  );
}

export default BusinessProfilePage;
