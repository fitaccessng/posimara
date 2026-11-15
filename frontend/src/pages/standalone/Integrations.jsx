import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { pageStyles } from '../IntegrationSupportShared.jsx';
import '../core-pages.css';
import { useApiCollection } from '../AnalyticsSettingsShared.jsx';
import { useConfirm } from '../useConfirm.js';

const providerNames = {
  woocommerce: 'WooCommerce',
  shopify: 'Shopify',
  custom: 'Custom REST API',
};

function providerInitial(provider) {
  return provider === 'woocommerce' ? 'W' : provider === 'shopify' ? 'S' : 'API';
}

export function Integrations() {
  const confirm = useConfirm();
  const { status, payload, message, retry } = useApiCollection('/api/integrations', 'integrations');
  const providers = payload?.providers || [];
  const integrations = payload?.integrations || [];
  const [testing, setTesting] = useState('');
  const [action, setAction] = useState('');
  const [testResult, setTestResult] = useState(null);

  const testConnection = async (provider) => {
    setTesting(provider);
    setTestResult(null);
    try {
      const result = await apiRequest(`/api/integrations/${provider}/test`, { method: 'POST', body: JSON.stringify({}) });
      setTestResult({
        provider,
        message: `${providerNames[provider] || provider} access verified${result.statusCode ? ` (HTTP ${result.statusCode})` : ''}.`,
        error: false,
      });
      retry();
    } catch (error) {
      setTestResult({ provider, message: error.message || 'The connection test failed.', error: true });
      retry();
    } finally {
      setTesting('');
    }
  };

  const runAction = async (provider, actionName) => {
    if (actionName === 'disconnect') {
      const accepted = await confirm({
        title: `Disconnect ${providerNames[provider] || provider}?`,
        message: 'Pending sync jobs will be cancelled and webhook deliveries rejected.',
        confirmLabel: 'Disconnect',
        danger: true,
      });
      if (!accepted) return;
    }
    setAction(`${provider}:${actionName}`);
    setTestResult(null);
    try {
      const result = await apiRequest(`/api/integrations/${provider}/${actionName}`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setTestResult({
        provider,
        message: actionName === 'sync'
          ? `Catalog sync queued for ${result.queued} product${result.queued === 1 ? '' : 's'}.`
          : `${providerNames[provider] || provider} disconnected. Pending work was cancelled.`,
        error: false,
      });
      retry();
    } catch (error) {
      setTestResult({ provider, message: error.message || 'The integration action failed.', error: true });
    } finally {
      setAction('');
    }
  };

  return (
    <main className="isp isp-integrations">
      <style>{pageStyles}</style>
      <style>{`
        .isp-integrations{font-family:'Poppins',sans-serif}
        .isp-integration-card .isp-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:18px}
        .isp-integration-card .isp-actions .isp-button{min-height:38px;padding-inline:12px;font-size:.78rem}
        .isp-integration-card .isp-app-icon{font-size:.83rem}
        .isp .isp-status{margin:18px 0;padding:13px 15px;border:1px solid #cfe0c6;border-radius:8px;color:#245c49;background:#f1f7ed;font-size:.86rem}
        .isp .isp-status.is-error{border-color:#e4c0b9;color:#923f32;background:#fff2ef}
      `}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA / COMMERCE</span><span>Workspace settings&nbsp; / &nbsp;Integrations</span></header>
        <section className="isp-integrations-hero">
          <div><div className="isp-kicker">Independent point of sale</div><h1>Your store,<br />with or without a website.</h1><p className="isp-lede">Run products, stock, in-person sales, customers, and receipts directly in POS.IMARA. Connect WooCommerce, Shopify, or a custom REST store only when you already sell online.</p></div>
          <div className="isp-integrations-count"><span className="isp-label">Website connectors</span><b>{String(providers.length).padStart(2, '0')}</b><span className="isp-label">Configured connections: {integrations.filter((item) => item.configured).length}</span></div>
        </section>
        {status === 'loading' ? <p className="isp-lede" role="status">Loading integration status…</p>
          : status === 'error' ? <div className="isp-notice" role="alert"><div><strong>Integration status unavailable</strong><p>{message}</p><button className="isp-button" type="button" onClick={retry}>Try again</button></div></div>
            : <>
              {testResult && <div className={`isp-status${testResult.error ? ' is-error' : ''}`} role={testResult.error ? 'alert' : 'status'}>{testResult.message}</div>}
              <div className="isp-integrations-grid">{providers.map((provider) => {
                const connection = integrations.find((item) => item.provider === provider);
                const title = providerNames[provider] || provider;
                const editUrl = `/integrations/connect-store?provider=${encodeURIComponent(provider)}`;
                return (
                  <article className="isp-card isp-integration-card" key={provider}>
                    <span className="isp-pill">{connection?.status || 'Not connected'}</span>
                    <div className="isp-app-icon">{providerInitial(provider)}</div>
                    <h3>{title}</h3>
                    <p>{connection?.configured ? `Saved connection · ${connection.baseUrl}` : 'Optional connector. Your POS works without linking a website.'}</p>
                    {connection?.configured && <p className="isp-label">{connection.pendingSyncCount || 0} queued · {connection.failedSyncCount || 0} failed</p>}
                    <div className="isp-actions">
                      <Link className="isp-button" to={editUrl}>{connection?.configured ? 'Update credentials' : 'Configure'}</Link>
                      {connection?.configured && <button className="isp-button isp-button--quiet" type="button" onClick={() => testConnection(provider)} disabled={testing === provider}>{testing === provider ? 'Testing…' : 'Test connection'}</button>}
                      {connection?.configured && ['configured', 'connected'].includes(connection.status) && <button className="isp-button isp-button--quiet" type="button" onClick={() => runAction(provider, 'sync')} disabled={action === `${provider}:sync`}>{action === `${provider}:sync` ? 'Queueing…' : 'Sync catalog'}</button>}
                      {connection?.configured && ['configured', 'connected'].includes(connection.status) && <button className="isp-button isp-button--quiet" type="button" onClick={() => runAction(provider, 'disconnect')} disabled={action === `${provider}:disconnect`}>{action === `${provider}:disconnect` ? 'Disconnecting…' : 'Disconnect'}</button>}
                      {connection && <Link className="isp-button isp-button--quiet" to={`/integrations/${encodeURIComponent(connection.integrationId)}`}>Details</Link>}
                    </div>
                  </article>
                );
              })}</div>
            </>}
        <div className="isp-notice" style={{ marginTop: 24 }}><span className="isp-notice-icon">ⓘ</span><div><strong>POS.IMARA owns products and stock</strong><p>Connected stores receive product, availability, inventory, order, and payment-state updates through a retryable sync queue. Website order webhooks are signature-verified and reserve or deduct POS stock. Product variations and multi-location stock mapping are not supported yet.</p></div></div>
        <div className="isp-integrations-foot"><span className="isp-label">Synchronization history and developer contract</span><Link className="isp-button isp-button--quiet" to="/integrations/synchronization-history">Sync history</Link><Link className="isp-button isp-button--quiet" to="/integrations/api-webhooks">API &amp; Webhooks</Link><button className="isp-button isp-button--quiet" type="button" onClick={retry} disabled={status === 'loading'}>Refresh status</button></div>
        <footer className="isp-footer"><span>IMARA · Store operations</span><span>Provider status is read from the backend</span></footer>
      </div>
    </main>
  );
}

export default Integrations;
