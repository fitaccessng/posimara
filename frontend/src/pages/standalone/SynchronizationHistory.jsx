import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { pageStyles } from '../IntegrationSupportShared.jsx';
import '../core-pages.css';
import { useApiCollection } from '../AnalyticsSettingsShared.jsx';

const providerName = { woocommerce: 'WooCommerce', shopify: 'Shopify', custom: 'Custom REST' };

function readableEvent(event) {
  return `${event.entityType || 'Record'} · ${(event.eventType || 'sync').replaceAll('.', ' ')}`;
}

function recordPath(event) {
  if (!event.entityId) return null;
  if (event.entityType === 'product') return `/products/${encodeURIComponent(event.entityId)}`;
  if (event.entityType === 'order') return `/orders/${encodeURIComponent(event.entityId)}`;
  return null;
}

export function SynchronizationHistory() {
  const [provider, setProvider] = useState('');
  const [eventStatus, setEventStatus] = useState('');
  const [notice, setNotice] = useState('');
  const [action, setAction] = useState('');
  const query = new URLSearchParams({ limit: '100' });
  if (provider) query.set('provider', provider);
  if (eventStatus) query.set('status', eventStatus);
  const { status, payload, message, retry } = useApiCollection(`/api/integrations/sync-history?${query}`, 'synchronization history');
  const { records: integrations, retry: refreshIntegrations } = useApiCollection('/api/integrations', 'integrations');
  const [error, setError] = useState('');
  const events = payload?.events || [];
  const succeeded = events.filter((event) => event.status === 'succeeded').length;
  const failed = events.filter((event) => event.status === 'failed').length;
  const active = events.filter((event) => ['pending', 'processing'].includes(event.status)).length;

  const retryFailed = async (provider) => {
    setAction(provider);
    setError('');
    setNotice('');
    try {
      const result = await apiRequest(`/api/integrations/${provider}/retry-failed`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotice(`${result.retried} failed event${result.retried === 1 ? '' : 's'} queued for retry.`);
      retry();
      refreshIntegrations();
    } catch (cause) {
      setError(cause.message || 'Failed events could not be queued for retry.');
    } finally {
      setAction('');
    }
  };

  return (
    <main className="isp isp-history">
      <style>{pageStyles}</style>
      <style>{`.isp-history{font-family:'Poppins',sans-serif}.isp-history .isp-events-table{overflow:auto}.isp-history .isp-events-table table{min-width:930px}.isp-history .isp-event-error{color:#923f32;font-size:.78rem}.isp-history .isp-history-actions,.isp-history .isp-history-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.isp-history .isp-pill{white-space:nowrap}.isp-history .isp-history-filters label{display:grid;gap:4px;color:var(--muted);font-size:.72rem;font-weight:700}.isp-history .isp-history-filters select{min-width:150px;padding:9px 11px;border:1px solid var(--line);border-radius:7px;background:#fff;color:var(--ink);font:inherit}`}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA / ACTIVITY</span><span><Link to="/integrations">Integrations</Link>&nbsp; / &nbsp;Synchronization</span></header>
        <div className="isp-history-heading"><div><div className="isp-kicker">Operations log</div><h1>Synchronization<br />history.</h1><p className="isp-lede">Outbound attempts, retries, and inbound website-order receipts for this business.</p></div><Link className="isp-button isp-button--quiet" to="/integrations">Manage connections</Link></div>
        {error && <div className="isp-notice" role="alert"><div>{error}</div></div>}
        {notice && <div className="isp-notice" role="status"><div>{notice}</div></div>}
        <div className="isp-history-summary">
          <div className="isp-card isp-history-stat"><span className="isp-label">In progress</span><strong>{active}</strong><span className="isp-label">Queued or processing</span></div>
          <div className="isp-card isp-history-stat"><span className="isp-label">Completed</span><strong>{succeeded}</strong><span className="isp-label">Successful outbound syncs</span></div>
          <div className="isp-card isp-history-stat"><span className="isp-label">Needs attention</span><strong>{failed}</strong><span className="isp-label">Failed after automatic retries</span></div>
        </div>
        <div className="isp-history-actions" style={{ margin: '18px 0' }}>
          {integrations.filter((item) => (!provider || item.provider === provider) && item.configured && item.status !== 'disconnected' && item.failedSyncCount > 0).map((item) => <button key={item.integrationId} className="isp-button isp-button--quiet" type="button" disabled={Boolean(action)} onClick={() => retryFailed(item.provider)}>{action === item.provider ? 'Queueing retries…' : `Retry ${item.failedSyncCount} ${providerName[item.provider] || item.provider} failures`}</button>)}
          <button className="isp-button isp-button--quiet" type="button" onClick={() => { retry(); refreshIntegrations(); }} disabled={status === 'loading'}>Refresh history</button>
        </div>
        <div className="isp-history-filters" style={{ marginBottom: 16 }}>
          <label>Connection
            <select value={provider} onChange={(event) => setProvider(event.target.value)}>
              <option value="">All connections</option>
              {integrations.map((item) => <option value={item.provider} key={item.integrationId}>{providerName[item.provider] || item.provider}</option>)}
            </select>
          </label>
          <label>State
            <select value={eventStatus} onChange={(event) => setEventStatus(event.target.value)}>
              <option value="">All states</option>
              {['pending', 'processing', 'succeeded', 'failed', 'cancelled'].map((value) => <option value={value} key={value}>{value}</option>)}
            </select>
          </label>
          <span className="isp-label">{events.length} matching records · newest 100</span>
        </div>
        {status === 'loading' ? <p className="isp-lede" role="status">Loading synchronization events…</p>
          : status === 'error' ? <div className="isp-notice" role="alert"><div><strong>History unavailable</strong><p>{message}</p><button className="isp-button" type="button" onClick={retry}>Try again</button></div></div>
            : <section className="isp-card isp-history-table isp-events-table">
              <table><thead><tr><th>Updated</th><th>Connection</th><th>Operation</th><th>State</th><th>Attempts</th><th>Last error</th><th>Record</th></tr></thead>
                <tbody>{events.length ? events.map((event) => <tr key={event.id}>
                  <td>{event.updatedAt ? new Date(`${event.updatedAt.replace(' ', 'T')}Z`).toLocaleString() : '—'}</td>
                  <td>{providerName[event.provider] || event.provider}</td><td>{readableEvent(event)}</td>
                  <td><span className="isp-pill">{event.status}</span></td><td>{event.attemptCount}</td>
                  <td className="isp-event-error">{event.lastError || '—'}{event.attemptHistory?.length > 0 && <small style={{ display: 'block' }}>{event.attemptHistory.map((attempt) => `${attempt.result}${attempt.errorCode ? ` (${attempt.errorCode})` : ''}`).join(' · ')}</small>}</td>
                  <td>{recordPath(event) ? <Link to={recordPath(event)}>Open</Link> : '—'}</td>
                </tr>) : <tr><td colSpan="7"><div className="isp-history-empty"><strong>No synchronization records match</strong><p style={{ margin: '6px 0 0' }}>Adjust the filters or connect a store and queue its catalogue to begin recording sync activity.</p><Link className="isp-button isp-button--quiet" to="/integrations">Connect a store</Link></div></td></tr>}</tbody>
              </table>
            </section>}
        <footer className="isp-footer"><span>History is business-scoped</span><span>Secrets and upstream response bodies are never shown</span></footer>
      </div>
    </main>
  );
}

export default SynchronizationHistory;
