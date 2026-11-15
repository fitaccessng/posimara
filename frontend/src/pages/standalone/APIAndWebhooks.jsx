import { useState } from 'react';
import { Link } from 'react-router-dom';
import { pageStyles } from '../IntegrationSupportShared.jsx';
import '../core-pages.css';
import { useApiCollection } from '../AnalyticsSettingsShared.jsx';
import { apiRequest } from '../../api.js';
import { useConfirm } from '../useConfirm.js';

const providerName = { woocommerce: 'WooCommerce', shopify: 'Shopify', custom: 'Custom REST API' };

export function APIAndWebhooks() {
  const { status, payload, message, retry } = useApiCollection('/api/integrations', 'integrations');
  const { status: keyStatus, payload: keyPayload, message: keyMessage, retry: retryKeys } = useApiCollection('/api/developer-keys', 'API keys');
  const confirm = useConfirm();
  const [copied, setCopied] = useState('');
  const [copyError, setCopyError] = useState('');
  const [keyName, setKeyName] = useState('');
  const [creatingKey, setCreatingKey] = useState(false);
  const [revokingKey, setRevokingKey] = useState('');
  const [keyActionError, setKeyActionError] = useState('');
  const [issuedSecret, setIssuedSecret] = useState('');
  const [secretCopied, setSecretCopied] = useState(false);
  const [secretCopyError, setSecretCopyError] = useState('');
  const integrations = payload?.integrations || [];
  const apiKeys = keyPayload?.keys || [];
  const activeIntegrations = integrations.filter((item) => item.configured && item.status !== 'disconnected');

  async function copyEndpoint(endpoint) {
    setCopied('');
    setCopyError('');
    try {
      await navigator.clipboard.writeText(endpoint);
      setCopied(endpoint);
    } catch {
      setCopyError('Clipboard access is unavailable in this browser. Select and copy the endpoint path manually.');
    }
  }

  async function createApiKey(event) {
    event.preventDefault();
    const name = keyName.trim();
    if (!name || !await confirm({
      title: 'Generate an API key?',
      message: 'The secret is shown once. Anyone holding it will receive the current permissions of your account.',
      confirmLabel: 'Generate key',
    })) return;

    setCreatingKey(true);
    setKeyActionError('');
    setIssuedSecret('');
    setSecretCopied(false);
    try {
      const result = await apiRequest('/api/developer-keys', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      setIssuedSecret(result.secret);
      setKeyName('');
      retryKeys();
    } catch (error) {
      setKeyActionError(error.message || 'The API key could not be generated.');
    } finally {
      setCreatingKey(false);
    }
  }

  async function revokeApiKey(apiKey) {
    if (!await confirm({
      title: 'Revoke this API key?',
      message: `${apiKey.name} will stop working immediately. This cannot be undone.`,
      confirmLabel: 'Revoke key',
      danger: true,
    })) return;

    setRevokingKey(apiKey.id);
    setKeyActionError('');
    try {
      await apiRequest(`/api/developer-keys/${encodeURIComponent(apiKey.id)}`, { method: 'DELETE' });
      retryKeys();
    } catch (error) {
      setKeyActionError(error.message || 'The API key could not be revoked.');
    } finally {
      setRevokingKey('');
    }
  }

  async function copyIssuedSecret() {
    setSecretCopyError('');
    try {
      await navigator.clipboard.writeText(issuedSecret);
      setSecretCopied(true);
    } catch {
      setSecretCopyError('Clipboard access is unavailable in this browser. Select and copy the key manually.');
    }
  }

  return (
    <main className="isp isp-api">
      <style>{pageStyles}</style>
      <style>{`
        .isp-api{font-family:'Poppins',sans-serif}
        .isp-api pre{white-space:pre-wrap;overflow-wrap:anywhere}
        .isp-api .isp-api-grid{align-items:start}
        .isp-api .isp-card{padding:24px}
        .isp-api .isp-api-feature{display:flex;justify-content:space-between;gap:12px;padding:13px 0;border-bottom:1px solid var(--line);font-size:.84rem}
        .isp-api .isp-api-feature:last-child{border-bottom:0}
        .isp-api .isp-webhook-row{padding:14px 0;border-bottom:1px solid var(--line)}
        .isp-api .isp-webhook-row:last-child{border-bottom:0}
        .isp-api .isp-webhook-row code{display:block;margin:8px 0;overflow-wrap:anywhere}
        .isp-api .isp-webhook-row .isp-button{min-height:36px;padding:0 12px;font-size:.76rem}
        .isp-api .isp-api-links{display:flex;gap:9px;flex-wrap:wrap;margin-top:18px}
        .isp-api .isp-key-form{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:end;margin:16px 0}
        .isp-api .isp-key-form label{grid-column:1/-1;color:var(--muted);font-size:.76rem;font-weight:700}
        .isp-api .isp-key-form input{min-width:0;padding:10px 11px;border:1px solid var(--line);border-radius:7px;background:#fff;font:inherit}
        .isp-api .isp-key-form .isp-button{min-height:40px}
        .isp-api .isp-key-list{margin-top:16px}
        .isp-api .isp-key-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:13px 0;border-top:1px solid var(--line)}
        .isp-api .isp-key-row>div{display:grid;gap:4px;min-width:0}
        .isp-api .isp-key-row code,.isp-api .isp-key-secret code{font: .78rem ui-monospace,monospace;overflow-wrap:anywhere}
        .isp-api .isp-key-row small{color:var(--muted);font-size:.72rem}
        .isp-api .isp-key-revoked{color:var(--muted);font-size:.75rem;font-weight:700;white-space:nowrap}
        .isp-api .isp-key-secret{display:grid;gap:10px;margin:16px 0;padding:14px;border:1px solid #d5e5c4;border-radius:8px;background:#f3f8ed}
        .isp-api .isp-key-secret code{padding:10px;background:#fff;border:1px solid var(--line);border-radius:5px}
        @media(max-width:640px){.isp-api .isp-key-form{grid-template-columns:1fr}.isp-api .isp-key-form label{grid-column:auto}.isp-api .isp-key-row{align-items:flex-start}}
      `}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA / DEVELOPERS</span><span>API &amp; Webhooks&nbsp; / &nbsp;Overview</span></header>
        <div className="isp-kicker">Verified integration surface</div><h1>Connect what’s<br />available today.</h1>
        <p className="isp-lede">This page reads your authenticated connector configuration. It documents only the integration and offline-sync endpoints implemented by this POS.IMARA deployment.</p>
        {copyError && <div className="isp-notice" role="alert" style={{ marginBottom: 16 }}><div>{copyError}</div></div>}
        {copied && <div className="isp-notice" role="status" style={{ marginBottom: 16 }}><div>Endpoint path copied.</div></div>}
        {status === 'loading' ? <p className="isp-lede" role="status">Loading connector details…</p>
          : status === 'error' ? <div className="isp-notice" role="alert"><div><strong>Connector details unavailable</strong><p>{message}</p><button className="isp-button" type="button" onClick={retry}>Try again</button></div></div>
            : <>
              <div className="isp-api-grid" style={{ marginTop: 24 }}>
                <section className="isp-card isp-api-panel">
                  <span className="isp-label">Authenticated application endpoints</span>
                  <div className="isp-api-feature"><b>Connector configuration</b><span>GET /api/integrations · settings.manage</span></div>
                  <div className="isp-api-feature"><b>Sync history</b><span>GET /api/integrations/sync-history · provider, status, limit filters</span></div>
                  <div className="isp-api-feature"><b>Queue / retry</b><span>POST /api/integrations/:provider/sync or /retry-failed</span></div>
                  <div className="isp-api-feature"><b>Offline sales upload</b><span>POST /api/offline/sync · orders.create · cash only</span></div>
                  <div className="isp-api-feature"><b>API key management</b><span>GET/POST /api/developer-keys · DELETE /api/developer-keys/:id</span></div>
                  <p style={{ marginTop: 14 }}>Send generated keys as <code>Authorization: Bearer &lt;key&gt;</code>. A key receives the current permissions and branch access of its creator.</p>
                </section>
                <section className="isp-card isp-api-panel isp-api-keys">
                  <span className="isp-label">Developer API keys</span>
                  <h2 style={{ margin: '10px 0' }}>Manage access credentials</h2>
                  <p>Keys inherit your account’s current permissions and branch access, and expire after 90 days. Treat them like passwords; the secret is shown only once.</p>
                  {keyActionError && <div className="isp-notice" role="alert" style={{ margin: '14px 0' }}><div>{keyActionError}</div></div>}
                  {keyStatus === 'loading' ? <p role="status">Loading API keys…</p>
                    : keyStatus === 'error' ? <div className="isp-notice" role="alert"><div><strong>API keys unavailable</strong><p>{keyMessage}</p><button className="isp-button" type="button" onClick={retryKeys}>Try again</button></div></div>
                      : <>
                        <form className="isp-key-form" onSubmit={createApiKey}>
                          <label htmlFor="developer-key-name">Key name</label>
                          <input id="developer-key-name" required minLength="2" maxLength="80" value={keyName} onChange={(event) => setKeyName(event.target.value)} placeholder="e.g. Warehouse reporting" />
                          <button className="isp-button" type="submit" disabled={creatingKey || !keyName.trim()}>{creatingKey ? 'Generating…' : 'Generate API key'}</button>
                        </form>
                        {issuedSecret && <div className="isp-key-secret" role="status">
                          <strong>Copy this key now. It cannot be shown again.</strong>
                          <code>{issuedSecret}</code>
                          <button className="isp-button isp-button--quiet" type="button" onClick={copyIssuedSecret}>{secretCopied ? 'Copied' : 'Copy secret'}</button>
                          {secretCopyError && <p role="alert">{secretCopyError}</p>}
                        </div>}
                        {apiKeys.length ? <div className="isp-key-list">{apiKeys.map((apiKey) => <div className="isp-key-row" key={apiKey.id}>
                          <div><strong>{apiKey.name}</strong><code>{apiKey.prefix}…</code><small>Created {apiKey.createdAt ? new Date(apiKey.createdAt).toLocaleString() : 'date unavailable'}{apiKey.lastUsedAt ? ` · Last used ${new Date(apiKey.lastUsedAt).toLocaleString()}` : ' · Not used yet'}</small></div>
                          {apiKey.revokedAt
                            ? <span className="isp-key-revoked">Revoked {new Date(apiKey.revokedAt).toLocaleString()}</span>
                            : <button className="isp-button isp-button--quiet" type="button" onClick={() => revokeApiKey(apiKey)} disabled={revokingKey === apiKey.id}>{revokingKey === apiKey.id ? 'Revoking…' : 'Revoke'}</button>}
                        </div>)}</div> : <p>No API keys have been created for this account.</p>}
                      </>}
                </section>
                <section className="isp-card isp-api-panel">
                  <div className="isp-api-code-label"><span>INBOUND WEBHOOKS</span><span>Provider signature required</span></div>
                  {activeIntegrations.length
                    ? activeIntegrations.map((item) => {
                      const endpoint = `/api/integrations/webhooks/${item.provider}/${encodeURIComponent(item.integrationId)}`;
                      return <div className="isp-webhook-row" key={item.integrationId}>
                        <b>{providerName[item.provider] || item.provider}</b>
                        <code>{endpoint}</code>
                        <button className="isp-button isp-button--quiet" type="button" onClick={() => copyEndpoint(endpoint)}>Copy endpoint path</button>
                        <p style={{ margin: '9px 0 0' }}>Add the public POS.IMARA API origin to this path when configuring your store. The deployment’s public API origin is not exposed by the connector-status API.</p>
                      </div>;
                    })
                    : <p>No active website connection. <Link to="/integrations/connect-store">Connect a store</Link> before configuring its webhook.</p>}
                  <div className="isp-api-links"><Link className="isp-button isp-button--quiet" to="/integrations/synchronization-history">View sync history</Link><Link className="isp-button isp-button--quiet" to="/integrations">Manage connections</Link></div>
                </section>
              </div>
              <div className="isp-api-grid" style={{ marginTop: 20 }}>
                <section className="isp-card isp-api-panel">
                  <span className="isp-label">Webhook verification implemented by this server</span>
                  <pre className="isp-code">{`WooCommerce:
X-WC-Webhook-Delivery-ID: stable delivery ID
X-WC-Webhook-Signature: base64 HMAC-SHA256 of the raw body

Shopify:
X-Shopify-Webhook-Id: stable webhook ID
X-Shopify-Hmac-Sha256: base64 HMAC-SHA256 of the raw body

Custom REST:
X-Posimara-Timestamp: 10-digit Unix timestamp
X-Posimara-Event-Id: stable event ID
X-Posimara-Signature: sha256=<hex HMAC>
HMAC input: timestamp + "." + exact raw body
Timestamp tolerance: 5 minutes`}</pre>
                </section>
                <section className="isp-card isp-api-panel">
                  <span className="isp-label">Accepted website order fields</span>
                  <pre className="isp-code">{`{
  "id": "external-order-id",
  "payment_status": "pending | paid | cancelled",
  "fulfillment_status": "pending | fulfilled | cancelled",
  "line_items": [
    { "product_id": "mapped-external-product-id", "quantity": 2 }
  ]
}

The server also accepts provider order payloads, maps external product IDs to POS products, and deduplicates deliveries/orders. Orders without a valid product mapping or available stock are rejected.`}</pre>
                  <div className="isp-notice"><span className="isp-notice-icon">ⓘ</span><div><strong>Provider webhook registration is external</strong><p>Configure provider webhooks in your store using the endpoint path above and the secret saved with the connector. Multi-location product allocations are not supported.</p></div></div>
                </section>
              </div>
            </>}
        <footer className="isp-footer"><span>Connector state is loaded from the authenticated backend</span><span>Secrets are never displayed</span></footer>
      </div>
    </main>
  );
}

export default APIAndWebhooks;
