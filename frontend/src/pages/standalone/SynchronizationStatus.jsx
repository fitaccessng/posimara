import { useContext, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { SessionContext } from '../../session-context.js';
import { getOfflineSales, syncOfflineSales } from '../../offlineSales.js';
import { pageStyles } from '../IntegrationSupportShared.jsx';
import '../core-pages.css';

function formatTime(value) {
  if (!value) return null;
  const date = new Date(`${value.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function SynchronizationStatus() {
  const session = useContext(SessionContext);
  const accountId = session?.user?.id;
  const [server, setServer] = useState(null);
  const [queue, setQueue] = useState([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [serverError, setServerError] = useState('');
  const [localError, setLocalError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setLoading(true);
    const [remote, local] = await Promise.allSettled([
      apiRequest('/offline/status'),
      getOfflineSales(accountId),
    ]);
    if (remote.status === 'fulfilled') {
      setServer(remote.value);
      setServerError('');
    } else {
      setServerError(remote.reason?.message || 'Unable to load synchronization status.');
    }
    if (local.status === 'fulfilled') {
      setQueue(local.value);
      setLocalError('');
    } else {
      setLocalError(local.reason?.message || 'Unable to read the device queue.');
    }
    setLoading(false);
  }

  useEffect(() => {
    let active = true;
    const load = async () => {
      const [remote, local] = await Promise.allSettled([
        apiRequest('/offline/status'),
        getOfflineSales(accountId),
      ]);
      if (!active) return;
      if (remote.status === 'fulfilled') {
        setServer(remote.value);
        setServerError('');
      } else {
        setServerError(remote.reason?.message || 'Unable to load synchronization status.');
      }
      if (local.status === 'fulfilled') {
        setQueue(local.value);
        setLocalError('');
      } else {
        setLocalError(local.reason?.message || 'Unable to read the device queue.');
      }
      setLoading(false);
    };
    const handleOnline = () => {
      setOnline(true);
      load();
    };
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    load();
    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [accountId]);

  async function syncNow() {
    setBusy(true);
    try {
      await syncOfflineSales(accountId);
      await refresh();
    } catch (cause) {
      setLocalError(cause.message || 'Unable to synchronize pending sales.');
    } finally {
      setBusy(false);
    }
  }

  const pending = queue.filter((sale) => sale.status === 'pending').length;
  const failed = queue.filter((sale) => sale.status === 'failed').length;
  const synced = queue.filter((sale) => sale.status === 'synced').length;
  return (
    <main className="isp isp-sync">
      <style>{pageStyles}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA / DEVICE STATUS</span><span>Offline mode&nbsp; / &nbsp;Sync status</span></header>
        <div className="isp-sync-top"><div><div className="isp-kicker">Sync monitor</div><h1>Where things<br />stand.</h1><p className="isp-lede">Live server confirmations and the queue stored on this device.</p></div><span className="isp-pill">{online ? 'Connection available' : 'Offline'}</span></div>
        {serverError && <p className="isp-error" role="alert">Server status unavailable: {serverError}</p>}
        {localError && <p className="isp-error" role="alert">Device queue unavailable: {localError}</p>}
        {loading && <p role="status">Loading synchronization status…</p>}
        <section className="isp-card isp-sync-rail"><span className="isp-label">Synchronization pipeline</span>
          <div className="isp-sync-step"><span className="isp-sync-bullet">{pending}</span><div><strong>Local cash sales</strong><small>{pending} awaiting sync · {failed} require review · {synced} confirmed on this device</small></div><Link className="isp-pill" to="/offline/sales">View queue</Link></div>
          <div className="isp-sync-step"><span className="isp-sync-bullet">{online ? '✓' : '—'}</span><div><strong>Network connection</strong><small>{online ? 'Online; pending sales can be uploaded.' : 'Offline; local sales remain on this device.'}</small></div><span className="isp-pill">{online ? 'Available' : 'Waiting'}</span></div>
          <div className="isp-sync-step"><span className="isp-sync-bullet">{server ? server.successful_syncs : '—'}</span><div><strong>Server confirmations</strong><small>{server ? (formatTime(server.last_sync) ? `Last accepted ${formatTime(server.last_sync)}` : 'No accepted synchronization recorded yet') : 'Server count unavailable'}</small></div><span className="isp-pill">Server record</span></div>
          {server && <div className="isp-sync-step"><span className="isp-sync-bullet">{server.failed_syncs}</span><div><strong>Failed server attempts</strong><small>Audit records from rejected or failed offline uploads</small></div><Link className="isp-pill" to="/offline/sync-errors">Review errors</Link></div>}
        </section>
        <div className="isp-sync-actions">
          <button className="isp-button" type="button" onClick={syncNow} disabled={!online || busy || pending === 0}>{busy ? 'Synchronizing…' : 'Sync pending sales'}</button>
          <button className="isp-button isp-button--quiet" type="button" onClick={refresh} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh status'}</button>
          <Link className="isp-button isp-button--quiet" to="/offline/sync-errors">Review sync issues</Link>
        </div>
        <aside className="isp-sync-summary"><span className="isp-label" style={{ color: '#d5e8bc' }}>Payment safety</span><p>Only cash can be queued offline. Card, bank transfer, QR, and other payments remain unconfirmed until their online verification flow succeeds.</p></aside>
        <footer className="isp-footer"><span>Pending on this device: {pending + failed}</span><span>Successful sync events: {server ? server.successful_syncs : 'Unavailable'}</span></footer>
      </div>
    </main>
  );
}

export default SynchronizationStatus;
