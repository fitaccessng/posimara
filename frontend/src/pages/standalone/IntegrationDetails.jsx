import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { pageStyles } from '../IntegrationSupportShared.jsx';
import '../core-pages.css';
import { useApiCollection } from '../AnalyticsSettingsShared.jsx';
import { useConfirm } from '../useConfirm.js';

const providerNames = { woocommerce: 'WooCommerce', shopify: 'Shopify', custom: 'Custom REST API' };

export function IntegrationDetails() {
  const confirm = useConfirm();
  const { integrationId } = useParams();
  const { status, payload, message, retry } = useApiCollection('/api/integrations', 'integrations');
  const integration = payload?.integrations?.find((item) => item.integrationId === integrationId);
  const { payload: syncHistory, status: historyStatus, retry: refreshHistory } = useApiCollection('/api/integrations/sync-history?limit=100', 'synchronization history');
  const { records: products, status: productsStatus, message: productsMessage } = useApiCollection('/api/products', 'products');
  const [testing, setTesting] = useState(false);
  const [action, setAction] = useState('');
  const [mappingProductId, setMappingProductId] = useState('');
  const [externalProductId, setExternalProductId] = useState('');
  const [savingMapping, setSavingMapping] = useState(false);
  const [mappingMessage, setMappingMessage] = useState('');
  const [mappingError, setMappingError] = useState('');
  const { payload: mappingPayload, retry: refreshMappings } = useApiCollection(
    `/api/integrations/${integration?.provider || 'woocommerce'}/mappings`,
    'product mappings'
  );
  const [resultMessage, setResultMessage] = useState('');
  const [error, setError] = useState('');
  const events = (syncHistory?.events || []).filter((event) => event.integrationId === integrationId);
  const productMappings = (mappingPayload?.mappings || []).filter((mapping) => mapping.objectType === 'product');
  const mappedLocalIds = new Set(productMappings.map((mapping) => mapping.localId));
  const unmappedProducts = products.filter((product) => !mappedLocalIds.has(product.id));

  const testConnection = async () => {
    if (!integration) return;
    setTesting(true);
    setError('');
    setResultMessage('');
    try {
      const result = await apiRequest(`/api/integrations/${integration.provider}/test`, { method: 'POST', body: JSON.stringify({}) });
      setResultMessage(`Provider access verified successfully (HTTP ${result.statusCode}).`);
      retry();
    } catch (cause) {
      setError(cause.message || 'The connection test failed.');
      retry();
    } finally {
      setTesting(false);
    }
  };

  const saveProductMapping = async (event) => {
    event.preventDefault();
    if (!integration || !mappingProductId || !externalProductId.trim()) return;
    setSavingMapping(true);
    setMappingError('');
    setMappingMessage('');
    try {
      await apiRequest(`/api/integrations/${integration.provider}/mappings`, {
        method: 'PUT',
        body: JSON.stringify({
          objectType: 'product',
          localId: mappingProductId,
          externalId: externalProductId.trim(),
        }),
      });
      setExternalProductId('');
      setMappingMessage('Existing storefront product mapped to the POS catalogue.');
      refreshMappings();
    } catch (cause) {
      setMappingError(cause.message || 'The product mapping could not be saved.');
    } finally {
      setSavingMapping(false);
    }
  };

  const runAction = async (actionName) => {
    if (!integration) return;
    if (actionName === 'disconnect') {
      const accepted = await confirm({
        title: `Disconnect ${providerNames[integration.provider] || integration.provider}?`,
        message: 'Pending sync jobs will be cancelled and webhook deliveries rejected.',
        confirmLabel: 'Disconnect',
        danger: true,
      });
      if (!accepted) return;
    }
    setAction(actionName);
    setError('');
    setResultMessage('');
    try {
      const result = await apiRequest(`/api/integrations/${integration.provider}/${actionName}`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setResultMessage(actionName === 'sync'
        ? `Catalog sync queued for ${result.queued} product${result.queued === 1 ? '' : 's'}.`
        : actionName === 'retry-failed'
          ? `${result.retried} failed event${result.retried === 1 ? '' : 's'} queued for retry.`
          : 'Connection disconnected. Pending sync work was cancelled.');
      retry();
      refreshHistory();
    } catch (cause) {
      setError(cause.message || 'The integration action could not be completed.');
    } finally {
      setAction('');
    }
  };

  return (
    <main className="isp isp-details">
      <style>{pageStyles}</style>
      <style>{`.isp-details{font-family:'Poppins',sans-serif}.isp-details .isp-detail-side a{display:inline-flex;margin-top:12px}.isp-details .isp-events{margin:26px 0 0;padding:0;list-style:none}.isp-details .isp-events li{display:flex;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid var(--line);font-size:.82rem}.isp-details .isp-mapping-form{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:10px;align-items:end;margin:18px 0}.isp-details .isp-mapping-form label{display:grid;gap:6px;font-size:.8rem;font-weight:600}.isp-details .isp-mapping-form input,.isp-details .isp-mapping-form select{min-width:0;padding:10px;border:1px solid var(--line);border-radius:7px;background:#fafbf8;font:inherit}.isp-details .isp-map-row{display:flex;justify-content:space-between;gap:12px;padding:11px 0;border-bottom:1px solid var(--line);font-size:.82rem}@media(max-width:700px){.isp-details .isp-mapping-form{grid-template-columns:1fr}}`}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA</span><span><Link to="/integrations">Integrations</Link>&nbsp; / &nbsp;Details</span></header>
        {status === 'loading' ? <p className="isp-lede" role="status">Loading integration details…</p>
          : status === 'error' ? <div className="isp-notice" role="alert"><div><strong>Integration details unavailable</strong><p>{message}</p><button className="isp-button" type="button" onClick={retry}>Try again</button></div></div>
            : !integration ? <div className="isp-notice" role="alert"><div><strong>Connection not found</strong><p>This connection may have been removed or belongs to a different business.</p><Link className="isp-button" to="/integrations">Back to integrations</Link></div></div>
              : <>
                <div className="isp-detail-title"><div className="isp-app-icon">{integration.provider.slice(0, 1).toUpperCase()}</div><div><div className="isp-kicker">Connection record</div><h1 style={{ fontSize: 'clamp(2rem, 4vw, 3.35rem)', marginBottom: 8 }}>{providerNames[integration.provider] || integration.provider}</h1><span className="isp-pill">{integration.status}</span></div></div>
                {error && <div className="isp-notice" role="alert" style={{ marginBottom: 18 }}><div>{error}</div></div>}
                {resultMessage && <div className="isp-notice" role="status" style={{ marginBottom: 18 }}><div>{resultMessage}</div></div>}
                <div className="isp-detail-grid">
                  <section className="isp-card isp-detail-main">
                    <span className="isp-label">Connection details</span>
                    <div className="isp-detail-row"><span>Provider</span><strong>{providerNames[integration.provider] || integration.provider}</strong></div>
                    <div className="isp-detail-row"><span>Connection state</span><strong>{integration.status}</strong></div>
                    <div className="isp-detail-row"><span>Store URL</span><strong>{integration.baseUrl || 'Not provided'}</strong></div>
                    <div className="isp-detail-row"><span>Credentials</span><strong>{integration.configured ? 'Encrypted and saved' : 'Not configured'}</strong></div>
                    <div className="isp-detail-row"><span>Sync queue</span><strong>{integration.pendingSyncCount || 0} pending · {integration.failedSyncCount || 0} failed</strong></div>
                    <div className="isp-detail-row" style={{ border: 0 }}><span>Last configuration</span><strong>{integration.updatedAt ? new Date(integration.updatedAt).toLocaleString() : 'Not available'}</strong></div>
                    <button className="isp-button" type="button" disabled={testing || !integration.configured} onClick={testConnection}>{testing ? 'Testing provider access…' : 'Test connection'}</button>
                    {['configured', 'connected'].includes(integration.status) && <button className="isp-button isp-button--quiet" type="button" disabled={Boolean(action)} onClick={() => runAction('sync')}>{action === 'sync' ? 'Queueing catalog…' : 'Sync catalog now'}</button>}
                    {['configured', 'connected'].includes(integration.status) && integration.failedSyncCount > 0 && <button className="isp-button isp-button--quiet" type="button" disabled={Boolean(action)} onClick={() => runAction('retry-failed')}>{action === 'retry-failed' ? 'Queueing retries…' : 'Retry failed syncs'}</button>}
                    {integration.status !== 'disconnected' && <button className="isp-button isp-button--quiet" type="button" disabled={Boolean(action)} onClick={() => runAction('disconnect')}>{action === 'disconnect' ? 'Disconnecting…' : 'Disconnect store'}</button>}
                    <Link className="isp-button isp-button--quiet" to={`/integrations/connect-store?provider=${encodeURIComponent(integration.provider)}`}>Update credentials</Link>
                  </section>
                  <aside className="isp-detail-side">
                    <span className="isp-label">Data synchronization</span><h2 style={{ marginTop: 14 }}>POS owns stock.</h2>
                    <p>Products, price, images, and available inventory sync outward. Signed website order webhooks create online sales and reserve or deduct stock. Variations and multi-location allocation are not supported yet.</p>
                    <Link to="/integrations/api-webhooks">Review webhook contract →</Link>
                  </aside>
                </div>
                <section className="isp-card isp-detail-main" style={{ marginTop: 18 }}>
                  <span className="isp-label">Existing catalogue mappings</span>
                  <p style={{ marginTop: 10 }}>Map existing website product IDs before publishing the catalogue. Unmapped products are created as new listings on the connected store.</p>
                  {productsStatus === 'error' && <p role="alert" style={{ color: '#923f32' }}>{productsMessage}</p>}
                  {mappingError && <p role="alert" style={{ color: '#923f32' }}>{mappingError}</p>}
                  {mappingMessage && <p role="status">{mappingMessage}</p>}
                  <form className="isp-mapping-form" onSubmit={saveProductMapping}>
                    <label>POS product<select required value={mappingProductId} onChange={(event) => setMappingProductId(event.target.value)} disabled={productsStatus !== 'ready' || !unmappedProducts.length}><option value="">{productsStatus === 'loading' ? 'Loading products…' : productsStatus === 'error' ? 'Products unavailable' : unmappedProducts.length ? 'Select an unmapped product' : 'All products are mapped'}</option>{unmappedProducts.map((product) => <option value={product.id} key={product.id}>{product.name} · {product.sku || product.id}</option>)}</select></label>
                    <label>Website product ID<input required maxLength={200} value={externalProductId} onChange={(event) => setExternalProductId(event.target.value)} placeholder="ID from your store" /></label>
                    <button className="isp-button" type="submit" disabled={savingMapping || !mappingProductId}>{savingMapping ? 'Saving…' : 'Save mapping'}</button>
                  </form>
                  {productMappings.length ? productMappings.map((mapping) => <div className="isp-map-row" key={`${mapping.localId}:${mapping.externalId}`}><span>{products.find((product) => product.id === mapping.localId)?.name || mapping.localId}</span><strong>{mapping.externalId}</strong></div>) : <p>No existing product IDs have been mapped yet.</p>}
                </section>
                <section className="isp-card isp-detail-main" style={{ marginTop: 18 }}>
                  <span className="isp-label">Recent connection events</span>
                  {historyStatus === 'loading' ? <p role="status">Loading activity…</p>
                    : events.length ? <ul className="isp-events">{events.slice(0, 12).map((event) => <li key={event.id}><span>{event.eventType.replaceAll('.', ' ')} · {event.status}{event.lastError ? ` · ${event.lastError}` : ''}</span><time>{new Date(`${event.updatedAt.replace(' ', 'T')}Z`).toLocaleString()}</time></li>)}</ul>
                      : <p style={{ marginTop: 12 }}>No outbound sync jobs have been recorded.</p>}
                </section>
              </>}
        <footer className="isp-footer"><span>Encrypted connector configuration</span><span>Sync is not active</span></footer>
      </div>
    </main>
  );
}

export default IntegrationDetails;
