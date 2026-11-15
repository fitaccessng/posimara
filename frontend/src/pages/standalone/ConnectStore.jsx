import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { pageStyles } from '../IntegrationSupportShared.jsx';
import '../core-pages.css';

const providerDetails = {
  woocommerce: {
    title: 'WooCommerce',
    description: 'Connect a WooCommerce store with its public store URL and read/write REST API keys.',
    firstSecret: 'Consumer key',
    firstSecretKey: 'consumerKey',
    secondSecret: 'Consumer secret',
    secondSecretKey: 'consumerSecret',
    thirdSecret: 'Webhook signing secret',
    thirdSecretKey: 'webhookSecret',
    urlPlaceholder: 'https://your-store.com',
    setup: 'Create a WooCommerce REST API key with read/write access. Use the same webhook secret in WooCommerce and POS.IMARA, then subscribe to order.created and order.updated.',
  },
  shopify: {
    title: 'Shopify',
    description: 'Connect a Shopify store using its .myshopify.com address and a custom app Admin API token.',
    firstSecret: 'Admin API access token',
    firstSecretKey: 'accessToken',
    secondSecret: '',
    secondSecretKey: '',
    thirdSecret: 'Webhook signing secret',
    thirdSecretKey: 'webhookSecret',
    urlPlaceholder: 'https://your-store.myshopify.com',
    setup: 'Create a custom app with product and inventory write access, order read/write access, and location read access. Configure orders/create, orders/updated, orders/paid, orders/fulfilled, and orders/cancelled webhooks to the POS.IMARA endpoint shown after saving.',
  },
  custom: {
    title: 'Custom REST API',
    description: 'Connect a custom website API that exposes an authenticated health endpoint.',
    firstSecret: 'Bearer token',
    firstSecretKey: 'token',
    secondSecret: '',
    secondSecretKey: '',
    thirdSecret: 'Webhook signing secret',
    thirdSecretKey: 'webhookSecret',
    urlPlaceholder: 'https://api.your-store.com',
    setup: 'The connection test calls GET /health with a Bearer token. Webhook events use the POS.IMARA timestamped HMAC contract documented on API & Webhooks.',
  },
};

const allowedProviders = Object.keys(providerDetails);

function getErrorMessage(error) {
  if (error?.message === 'Failed to fetch') {
    return 'Could not reach the POS.IMARA API. Check that the backend is running and try again.';
  }
  return error?.message || 'The request could not be completed.';
}

export function ConnectStore({ initialProvider } = {}) {
  const [searchParams] = useSearchParams();
  const requestedProvider = initialProvider || searchParams.get('provider');
  const [provider, setProvider] = useState(allowedProviders.includes(requestedProvider) ? requestedProvider : 'woocommerce');
  const [baseUrl, setBaseUrl] = useState('');
  const [credentials, setCredentials] = useState({});
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [configured, setConfigured] = useState(false);
  const [integrationId, setIntegrationId] = useState('');
  const details = providerDetails[provider];

  useEffect(() => {
    let active = true;
    apiRequest('/api/integrations')
      .then((result) => {
        if (!active) return;
        const existing = result.integrations?.find((item) => item.provider === provider && item.configured);
        setConfigured(Boolean(existing));
        setIntegrationId(existing?.integrationId || '');
        if (existing?.baseUrl) setBaseUrl(existing.baseUrl);
      })
      .catch((cause) => {
        if (active) setError(getErrorMessage(cause));
      });
    return () => { active = false; };
  }, [provider]);

  const changeProvider = (event) => {
    setProvider(event.target.value);
    setBaseUrl('');
    setCredentials({});
    setConfigured(false);
    setIntegrationId('');
    setError('');
    setNotice('');
  };

  const updateCredential = (key) => (event) => setCredentials((current) => ({ ...current, [key]: event.target.value }));

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await apiRequest(`/api/integrations/${provider}`, {
        method: 'PUT',
        body: JSON.stringify({ baseUrl, credentials }),
      });
      setCredentials({});
      setConfigured(true);
      setIntegrationId(saved.integrationId);
      setNotice(`${details.title} credentials were encrypted and saved. Test provider access before relying on live synchronization.`);
    } catch (cause) {
      setError(getErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setError('');
    setNotice('');
    try {
      const result = await apiRequest(`/api/integrations/${provider}/test`, { method: 'POST', body: JSON.stringify({}) });
      setConfigured(true);
      setNotice(`${details.title} connection verified successfully (HTTP ${result.statusCode}).`);
    } catch (cause) {
      setError(getErrorMessage(cause));
    } finally {
      setTesting(false);
    }
  };

  return (
    <main className="isp isp-connect">
      <style>{pageStyles}</style>
      <style>{`
        .isp-connect{font-family:'Poppins',sans-serif}
        .isp-connect .isp-connect-form label{display:block;color:var(--ink);font-size:.82rem;font-weight:700}
        .isp-connect .isp-connect-form input,.isp-connect .isp-connect-form select{display:block;width:100%;margin:7px 0 17px;padding:12px 13px;border:1px solid var(--line);border-radius:7px;color:var(--ink);background:#fafbf8;font:inherit;font-size:.88rem}
        .isp-connect .isp-connect-form input:focus,.isp-connect .isp-connect-form select:focus{outline:2px solid #245c4930;border-color:var(--green)}
        .isp-connect .isp-connect-form button{width:100%;margin-top:5px}
        .isp-connect .isp-status{margin:18px 0;padding:13px 15px;border:1px solid #cfe0c6;border-radius:8px;color:#245c49;background:#f1f7ed;font-size:.86rem}
        .isp-connect .isp-status.is-error{border-color:#e4c0b9;color:#923f32;background:#fff2ef}
      `}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA</span><span><Link to="/integrations">Integrations</Link>&nbsp; / &nbsp;Connect a store</span></header>
        <div className="isp-connect-header">
          <div><div className="isp-kicker">Optional website connection</div><h1>Connect your store.</h1><p className="isp-lede">POS.IMARA works as a complete point of sale without a website. Connect a store only if your business already sells online.</p></div>
          <span className="isp-pill">{configured ? 'Credentials saved' : 'No website required'}</span>
        </div>
        <div className="isp-connect-layout">
          <aside className="isp-connect-guide">
            <span className="isp-label" style={{ color: '#cde59a' }}>Secure connection</span>
            <h2>{details.title}</h2><p>{details.description}</p>
            <div className="isp-step"><b>1</b><span>Choose your provider and enter its public HTTPS store URL.</span></div>
            <div className="isp-step"><b>2</b><span>Provide API credentials from your provider dashboard.</span></div>
            <div className="isp-step"><b>3</b><span>Save encrypted credentials, then test access.</span></div>
            <p style={{ marginTop: 18, fontSize: '.8rem' }}>{details.setup}</p>
          </aside>
          <section className="isp-card isp-connect-form">
            <label htmlFor="isp-provider">Website platform</label>
            <select id="isp-provider" value={provider} onChange={changeProvider}>
              <option value="woocommerce">WooCommerce</option>
              <option value="shopify">Shopify</option>
              <option value="custom">Custom REST API</option>
            </select>
            <form onSubmit={save}>
              <label htmlFor="isp-store-url">Store URL</label>
              <input id="isp-store-url" type="url" required autoComplete="url" placeholder={details.urlPlaceholder} value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} />
              <label htmlFor="isp-secret-one">{details.firstSecret}</label>
              <input id="isp-secret-one" type="password" required autoComplete="new-password" value={credentials[details.firstSecretKey] || ''} onChange={updateCredential(details.firstSecretKey)} />
              {details.secondSecret && <>
                <label htmlFor="isp-secret-two">{details.secondSecret}</label>
                <input id="isp-secret-two" type="password" required autoComplete="new-password" value={credentials[details.secondSecretKey] || ''} onChange={updateCredential(details.secondSecretKey)} />
              </>}
              <label htmlFor="isp-webhook-secret">{details.thirdSecret} <span className="isp-label">(16+ characters)</span></label>
              <input id="isp-webhook-secret" type="password" required minLength={16} autoComplete="new-password" value={credentials[details.thirdSecretKey] || ''} onChange={updateCredential(details.thirdSecretKey)} />
              <button className="isp-button" type="submit" disabled={busy}>{busy ? 'Saving securely…' : 'Save encrypted credentials'}</button>
            </form>
            {configured && <button className="isp-button isp-button--quiet" type="button" onClick={testConnection} disabled={testing}>{testing ? 'Testing provider access…' : 'Test saved connection'}</button>}
            {error && <div className="isp-status is-error" role="alert">{error}</div>}
            {notice && <div className="isp-status" role="status">{notice}</div>}
            {configured && integrationId && <div className="isp-notice" style={{ marginTop: 16 }}>
              <div><strong>Order webhook endpoint</strong><p>Register this public POS.IMARA backend URL with your store. Delivery must use the provider-native signature headers documented in API &amp; Webhooks.</p><code style={{ overflowWrap: 'anywhere' }}>{`${window.location.origin}/api/integrations/webhooks/${provider}/${integrationId}`}</code></div>
            </div>}
            <p style={{ marginTop: 16, fontSize: '.78rem' }}>Credentials are sent only to the POS.IMARA backend and are never shown again after saving. Configure <code>INTEGRATION_ENCRYPTION_KEY</code> on the backend before connecting a provider.</p>
          </section>
        </div>
      </div>
    </main>
  );
}

export default ConnectStore;
