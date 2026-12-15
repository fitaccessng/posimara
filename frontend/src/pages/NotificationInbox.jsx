import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Check, X } from 'lucide-react';
import { apiRequest } from '../api.js';
import './notification-inbox.css';

function useNotifications(limit) {
  const [data, setData] = useState({ notifications: [], unreadCount: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const result = await apiRequest(`/api/notifications?limit=${limit}`);
        if (!active) return;
        setData(result);
        setError('');
      } catch (cause) {
        if (active) setError(cause.message || 'Notifications are unavailable.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    const timer = window.setInterval(load, 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [limit, refreshKey]);

  return { ...data, loading, error, refresh: () => setRefreshKey((value) => value + 1) };
}

function targetFor(notification) {
  if (notification.resource_type === 'order') return `/orders/${encodeURIComponent(notification.resource_id)}`;
  if (notification.resource_type === 'refund') return `/refunds/${encodeURIComponent(notification.resource_id)}`;
  if (notification.resource_type === 'product') return `/products/${encodeURIComponent(notification.resource_id)}`;
  return '/notifications';
}

function formatTime(value) {
  const date = new Date(`${String(value).replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function NotificationList({ notifications, onAction, busyId }) {
  if (!notifications.length) return <p className="notification-empty">You’re all caught up. New business alerts will appear here.</p>;
  return <div className="notification-list">
    {notifications.map((item) => (
      <article className={`notification-item${item.read_at ? '' : ' is-unread'}`} key={item.id}>
        <span className="notification-item-marker" aria-hidden="true" />
        <div className="notification-item-copy">
          <span className="notification-category">{item.category.replaceAll('_', ' ')}</span>
          <Link className="notification-title" to={targetFor(item)} onClick={() => !item.read_at && onAction(item.id, 'read')}>{item.title}</Link>
          <p>{item.message}</p>
          <time dateTime={item.created_at}>{formatTime(item.created_at)}</time>
        </div>
        <div className="notification-item-actions">
          {!item.read_at && <button type="button" aria-label="Mark notification viewed" title="Mark viewed" disabled={busyId === item.id} onClick={() => onAction(item.id, 'read')}><Check size={15} /></button>}
          <button type="button" aria-label="Dismiss notification" title="Dismiss" disabled={busyId === item.id} onClick={() => onAction(item.id, 'dismiss')}><X size={15} /></button>
        </div>
      </article>
    ))}
  </div>;
}

export function NotificationBell() {
  const { notifications, unreadCount, error, loading, refresh } = useNotifications(8);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [actionError, setActionError] = useState('');
  const containerRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    function dismiss(event) {
      if (event.key === 'Escape' || !containerRef.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('keydown', dismiss);
    document.addEventListener('pointerdown', dismiss);
    return () => {
      document.removeEventListener('keydown', dismiss);
      document.removeEventListener('pointerdown', dismiss);
    };
  }, [open]);

  async function onAction(id, action) {
    setBusyId(id);
    setActionError('');
    try {
      await apiRequest(`/api/notifications/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      });
      refresh();
    } catch (cause) {
      setActionError(cause.message || 'Unable to update this notification.');
    } finally {
      setBusyId('');
    }
  }

  return (
    <div className="notification-bell-wrap" ref={containerRef}>
      <button className="notification-bell" type="button" aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
        aria-expanded={open} aria-controls="notification-popover" onClick={() => setOpen((value) => !value)}>
        <Bell size={17} />
        {loading && <span className="notification-loading-dot" aria-hidden="true" />}
        {unreadCount > 0 && <span className="notification-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}
      </button>
      {open && <section id="notification-popover" className="notification-popover" aria-label="Recent notifications">
        <header><div><p className="notification-popover-kicker">Activity feed</p><strong>Business alerts</strong><small>{unreadCount} unread</small></div><button type="button" className="notification-close" aria-label="Close notifications" onClick={() => setOpen(false)}><X size={16} /></button></header>
        {actionError && <p className="notification-action-error" role="alert">{actionError}</p>}
        {error ? <div className="notification-error" role="alert"><p>{error}</p><button type="button" onClick={refresh}>Try again</button></div>
          : loading && !notifications.length ? <p className="notification-empty" role="status">Loading your latest alerts…</p>
            : <NotificationList notifications={notifications} onAction={onAction} busyId={busyId} />}
        <Link className="notification-all-link" to="/notifications" onClick={() => setOpen(false)}>Open notification centre</Link>
      </section>}
    </div>
  );
}

export function NotificationsPage() {
  const { notifications, unreadCount, loading, error, refresh } = useNotifications(100);
  const [busyId, setBusyId] = useState('');
  const [actionError, setActionError] = useState('');

  async function onAction(id, action) {
    setBusyId(id);
    setActionError('');
    try {
      await apiRequest(`/api/notifications/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      });
      refresh();
    } catch (cause) {
      setActionError(cause.message || 'Unable to update this notification.');
    } finally {
      setBusyId('');
    }
  }

  async function markAllRead() {
    setActionError('');
    try {
      await apiRequest('/api/notifications/read-all', { method: 'POST' });
      refresh();
    } catch (cause) {
      setActionError(cause.message || 'Unable to mark notifications as viewed.');
    }
  }

  return (
    <main className="notifications-page">
      <header className="notification-heading">
        <div className="notification-heading-copy"><p className="notification-kicker">Business activity / Inbox</p><h1>Notification centre</h1><p>Stay on top of order, stock, and account updates.</p></div>
        <div className="notification-heading-actions">
          <span className="notification-unread-count"><strong>{unreadCount}</strong> unread</span>
          {unreadCount > 0 && <button className="notification-mark-all" type="button" onClick={markAllRead}><Check size={15} /> Mark all as read</button>}
        </div>
      </header>
      {actionError && <p className="notification-status" role="alert">{actionError}</p>}
      <section className="notification-feed">
        <div className="notification-feed-head"><div><p className="notification-kicker">Your workspace</p><h2>Recent activity</h2></div><button type="button" onClick={refresh}><Bell size={14} /> Refresh</button></div>
        {loading ? <p className="notification-empty" role="status">Loading your saved alerts…</p>
          : error ? <div className="notification-error" role="alert">{error}<button type="button" onClick={refresh}>Retry</button></div>
            : <NotificationList notifications={notifications} onAction={onAction} busyId={busyId} />}
      </section>
    </main>
  );
}

export default NotificationsPage;
