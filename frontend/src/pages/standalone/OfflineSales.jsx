import { useContext, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { pageStyles } from '../IntegrationSupportShared.jsx';
import '../core-pages.css';
import { SessionContext } from '../../session-context.js';
import {
  getOfflineSales,
  offlineQueueChangedEvent,
  retryFailedOfflineSales,
  syncOfflineSales,
} from '../../offlineSales.js';

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function OfflineSales() {
  const session = useContext(SessionContext);
  const accountId = session?.user?.id;
  const [sales, setSales] = useState([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchParams, setSearchParams] = useSearchParams();
  const focusedClientId = searchParams.get('clientId') || '';
  const [clientQuery, setClientQuery] = useState(focusedClientId);

  async function refresh() {
    setLoading(true);
    try {
      setSales(await getOfflineSales(accountId));
      setError('');
    } catch (cause) {
      setError(cause.message || 'Unable to read the device queue.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const rows = await getOfflineSales(accountId);
        if (active) {
          setSales(rows);
          setError('');
        }
      } catch (cause) {
        if (active) setError(cause.message || 'Unable to read the device queue.');
      } finally {
        if (active) setLoading(false);
      }
    };
    const handleOnline = () => {
      setOnline(true);
      load();
    };
    const handleOffline = () => setOnline(false);
    const handleQueueChanged = () => load();
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener(offlineQueueChangedEvent(), handleQueueChanged);
    load();
    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener(offlineQueueChangedEvent(), handleQueueChanged);
    };
  }, [accountId]);

  async function syncNow(retryFailed = false) {
    setBusy(true);
    setError('');
    try {
      if (retryFailed) await retryFailedOfflineSales(accountId);
      else await syncOfflineSales(accountId);
      await refresh();
    } catch (cause) {
      setError(cause.message || 'Unable to synchronize the local queue.');
    } finally {
      setBusy(false);
    }
  }

  const pendingCount = sales.filter((sale) => sale.status === 'pending').length;
  const failedCount = sales.filter((sale) => sale.status === 'failed').length;
  const visibleSales = sales.filter((sale) => (
    (statusFilter === 'all' || sale.status === statusFilter)
    && (!focusedClientId || sale.clientId === focusedClientId)
  ));
  return (
    <main className="isp isp-offline">
      <style>{pageStyles}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA / POINT OF SALE</span><span>Offline mode&nbsp; / &nbsp;Sales</span></header>
        <section className="isp-offline-hero"><div>
          <div className="isp-kicker">Device sales queue</div><h1>Keep selling.<br />Sync when ready.</h1>
          <p className="isp-lede">Cash sales created offline stay on this device until the server confirms synchronization.</p>
          <span className="isp-pill">{online ? 'Connection available' : 'Device is offline'}</span>
        </div></section>
        {!online && <div className="isp-notice"><span className="isp-notice-icon">ⓘ</span><div><strong>Offline checkout is cash-only</strong><p>Card, transfer, QR, and other payments that need online verification cannot be completed in offline mode.</p></div></div>}
        {error && <p className="isp-error" role="alert">{error}</p>}
        <section className="isp-offline-summary">
          <div><span className="isp-label">Waiting to sync</span><strong>{pendingCount}</strong></div>
          <div><span className="isp-label">Needs review</span><strong>{failedCount}</strong></div>
          <div><span className="isp-label">On this device</span><strong>{sales.length}</strong></div>
        </section>
        <section className="isp-offline-queue">
          <div className="isp-section-heading"><div><span className="isp-label">Local records</span><h2>Offline sales</h2></div>
            <div className="isp-queue-controls">
              <button className="isp-button isp-button--quiet" type="button" onClick={refresh} disabled={loading}>Refresh list</button>
              <button className="isp-button" type="button" onClick={() => syncNow()} disabled={!online || busy || pendingCount === 0}>{busy ? 'Synchronizing…' : 'Sync pending sales'}</button>
            </div>
          </div>
          <div className="isp-history-filters" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end', margin: '14px 0' }}>
            <label style={{ display: 'grid', gap: 5, color: 'var(--muted)', fontSize: '.75rem', fontWeight: 700 }}>Status
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} style={{ padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 7, background: '#fff', font: 'inherit' }}>
                <option value="all">All sales</option><option value="pending">Waiting to sync</option><option value="failed">Needs review</option><option value="synced">Synced</option>
              </select>
            </label>
            <form onSubmit={(event) => { event.preventDefault(); const value = clientQuery.trim(); setSearchParams(value ? { clientId: value } : {}); }} style={{ display: 'flex', gap: 7, alignItems: 'end' }}>
              <label style={{ display: 'grid', gap: 5, color: 'var(--muted)', fontSize: '.75rem', fontWeight: 700 }}>Client record ID
                <input value={clientQuery} onChange={(event) => setClientQuery(event.target.value)} placeholder="Find an offline sale" style={{ width: 'min(290px, 55vw)', padding: '9px 11px', border: '1px solid var(--line)', borderRadius: 7, font: 'inherit' }} />
              </label>
              <button className="isp-button isp-button--quiet" type="submit">Find</button>
            </form>
            {focusedClientId && <button className="isp-button isp-button--quiet" type="button" onClick={() => { setSearchParams({}); setClientQuery(''); }}>Clear focused record</button>}
          </div>
          {loading ? <p role="status">Loading this device’s queue…</p> : visibleSales.length ? <div className="isp-support-stack">{visibleSales.map((sale) => (
            <article className="isp-card isp-offline-sale" key={sale.clientId}>
              <div className="isp-ticket-title"><div><span className="isp-label">{sale.clientId}</span><h3>{sale.displayItems.map((item) => `${item.name} × ${item.quantity}`).join(', ')}</h3></div>
                <span className={`isp-ticket-status isp-ticket-status--${sale.status === 'pending' ? 'open' : sale.status === 'failed' ? 'in_progress' : 'resolved'}`}>{sale.status === 'synced' ? 'synced' : sale.status === 'failed' ? 'needs review' : 'awaiting sync'}</span>
              </div>
              <div className="isp-offline-sale-meta"><span>Cached estimate {new Intl.NumberFormat(undefined, { style: 'currency', currency: 'NGN' }).format(sale.estimatedTotal)}</span><time>{formatTime(sale.createdAt)}</time></div>
              {sale.error && <p className="isp-error" role="alert">{sale.error}</p>}
              {sale.status === 'synced' && sale.result && <p className="isp-offline-result">Server confirmed {sale.result.orderNumber} · {sale.result.total} {sale.result.orderId && <Link to={`/orders/${encodeURIComponent(sale.result.orderId)}`}>Open order</Link>}{sale.result.receiptId && <Link to={`/receipts/${encodeURIComponent(sale.result.receiptId)}`}>View receipt</Link>}</p>}
            </article>
          ))}</div> : <p className="isp-support-empty">{focusedClientId ? `No offline sale with ID ${focusedClientId} is stored on this device.` : sales.length ? 'No offline sales match these filters.' : 'No offline sales are stored on this device. Start checkout from the POS terminal to create one.'}</p>}
          {failedCount > 0 && <button className="isp-button isp-button--quiet" type="button" onClick={() => syncNow(true)} disabled={!online || busy}>Retry failed sales</button>}
        </section>
        <div className="isp-notice"><span className="isp-notice-icon">ⓘ</span><div><strong>Local queue details</strong><p>Only product IDs, quantities, branch, and a display estimate are stored here. Customer information and payment credentials are not. The server rechecks current prices and stock; unsynced or rejected records remain visible above.</p></div></div>
      </div>
    </main>
  );
}

export default OfflineSales;
