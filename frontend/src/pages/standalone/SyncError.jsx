import { useCallback, useContext, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { SessionContext } from '../../session-context.js';
import { getOfflineSales, retryFailedOfflineSales } from '../../offlineSales.js';
import { pageStyles } from '../IntegrationSupportShared.jsx';
import '../core-pages.css';

function formatTime(value) {
  if (!value) return 'Time unavailable';
  const timestamp = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function SyncError() {
  const session = useContext(SessionContext);
  const accountId = session?.user?.id;
  const [serverErrors, setServerErrors] = useState([]);
  const [localSales, setLocalSales] = useState([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const [remote, local] = await Promise.allSettled([
      apiRequest('/offline/errors'),
      getOfflineSales(accountId),
    ]);
    if (remote.status === 'fulfilled') {
      setServerErrors(Array.isArray(remote.value) ? remote.value : []);
      setError('');
    } else {
      setError(remote.reason?.message || 'Unable to load server synchronization issues.');
    }
    if (local.status === 'fulfilled') {
      setLocalSales(local.value);
    } else {
      setError((current) => [current, local.reason?.message || 'Unable to read the device queue.'].filter(Boolean).join(' '));
    }
    setLoading(false);
  }, [accountId]);

  async function refresh() {
    setLoading(true);
    await load();
  }

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    const initialLoad = window.setTimeout(load, 0);
    return () => {
      window.clearTimeout(initialLoad);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [load]);

  const localErrors = localSales.filter((sale) => sale.status === 'failed');

  async function retryFailed() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const attempted = localErrors.length;
      await retryFailedOfflineSales(accountId);
      await refresh();
      setNotice(`${attempted} local sale${attempted === 1 ? '' : 's'} retried. Review the refreshed queue for each current status.`);
    } catch (cause) {
      setError(cause.message || 'Unable to retry failed offline sales.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="isp isp-error">
      <style>{pageStyles}</style>
      <style>{`.isp-error .isp-error-toolbar{display:flex;gap:10px;align-items:end;flex-wrap:wrap;margin:18px 0}.isp-error .isp-error-toolbar label{display:grid;gap:5px;color:var(--muted);font-size:.75rem;font-weight:700}.isp-error .isp-error-toolbar select{padding:9px 11px;border:1px solid var(--line);border-radius:7px;background:#fff;font:inherit}.isp-error .isp-server-errors a,.isp-error .isp-error-diagnostic a{display:inline-block;margin-top:8px;font-size:.82rem;font-weight:700}`}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA / SYNC DIAGNOSTICS</span><span>Offline mode&nbsp; / &nbsp;Issues</span></header>
        <div className="isp-kicker">Synchronization issues</div><h1>Review and retry.</h1><p className="isp-lede">Device queue failures and server audit records are loaded from their respective live sources.</p>
        <span className="isp-pill">{online ? 'Connection available' : 'Device is offline'}</span>
        {error && <p className="isp-error" role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <div className="isp-error-toolbar">
          <label>Show
            <select value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="all">All issue sources</option><option value="device">This device</option><option value="server">Server audit</option>
            </select>
          </label>
          <button className="isp-button isp-button--quiet" type="button" onClick={refresh} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh issues'}</button>
          <button className="isp-button" type="button" onClick={retryFailed} disabled={!online || busy || localErrors.length === 0}>{busy ? 'Retrying…' : `Retry failed local sales (${localErrors.length})`}</button>
          <Link className="isp-button isp-button--quiet" to="/offline/sales">Open offline queue</Link>
        </div>
        {loading && <p role="status">Loading synchronization issues…</p>}
        {(filter === 'all' || filter === 'device') && <section className="isp-error-diagnostic"><span className="isp-label">This device · {localErrors.length} failed</span>
          {localErrors.length ? localErrors.map((sale) => <article key={sale.clientId}><p><strong>{sale.clientId}</strong> · {sale.error || 'The server rejected this offline sale.'}</p><small>{formatTime(sale.createdAt)}</small><br /><Link to={`/offline/sales?clientId=${encodeURIComponent(sale.clientId)}`}>Open local sale</Link></article>) : <p>No failed local sales.</p>}
        </section>}
        {(filter === 'all' || filter === 'server') && <section className="isp-card isp-server-errors"><span className="isp-label">Server sync attempts · {serverErrors.length} audit records</span>
          {serverErrors.length ? serverErrors.map((item) => {
            const clientId = item.details?.clientId;
            const localSale = localSales.find((sale) => sale.clientId === clientId);
            return <article key={item.id}>
              <strong>{clientId || 'Sync attempt'}</strong>
              <p>{item.details?.message || 'The server rejected the synchronization request.'}</p>
              <small>{formatTime(item.created_at)}</small>
              {localSale ? <><br /><Link to={`/offline/sales?clientId=${encodeURIComponent(clientId)}`}>Open matching local sale</Link></> : clientId ? <p>This client record is not stored in this device’s local queue.</p> : null}
            </article>;
          }) : <p>No recorded failed sync attempts.</p>}
        </section>}
        <div className="isp-notice"><span className="isp-notice-icon">ⓘ</span><div><strong>Retry safety and scope</strong><p>Only failed sales still present in this device’s queue can be retried here. Retries reuse their client IDs for server idempotency. Server audit records are historical and do not have a retry endpoint.</p></div></div>
      </div>
    </main>
  );
}

export default SyncError;
