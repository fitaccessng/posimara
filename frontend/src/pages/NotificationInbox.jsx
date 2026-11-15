import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Check, X } from 'lucide-react';
import { apiRequest } from '../api.js';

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
  const { notifications, unreadCount, error, refresh } = useNotifications(8);
  const [open, setOpen] = useState(false);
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

  return (
    <div className="notification-bell-wrap">
      <style>{`
        .notification-bell-wrap{position:relative}.notification-bell{position:relative;display:grid;place-items:center;width:38px;height:38px;border:1px solid #e4e9e3;border-radius:50%;background:#fff;color:#355347;cursor:pointer}.notification-bell:hover{border-color:#9bb28c}.notification-badge{position:absolute;top:-4px;right:-5px;min-width:17px;height:17px;padding:0 4px;display:grid;place-items:center;border-radius:9px;background:#b54c38;color:#fff;font-size:10px;font-weight:800}.notification-popover{position:absolute;z-index:60;right:0;top:calc(100% + 10px);width:min(420px,calc(100vw - 28px));max-height:min(70vh,620px);overflow:auto;background:#fff;border:1px solid #dfe6dc;border-radius:13px;box-shadow:0 16px 46px #17231f24;color:#17231f}.notification-popover>header{display:flex;justify-content:space-between;align-items:center;padding:15px 16px;border-bottom:1px solid #edf0ec}.notification-popover>header strong,.notification-popover>header small{display:block}.notification-popover>header small{color:#75817b;margin-top:3px;font-size:.73rem}.notification-close{display:grid;place-items:center;width:32px;height:32px;border:1px solid #e4e9e3;border-radius:50%;background:#fff;color:#53635a;cursor:pointer}.notification-popover .notification-list{max-height:440px;overflow:auto}.notification-popover .notification-item{padding:14px 12px}.notification-popover .notification-title{font-size:.84rem}.notification-popover .notification-item-copy p{font-size:.78rem}.notification-popover .notification-item-actions button{width:30px;height:30px}.notification-popover .notification-empty{padding:22px 15px;font-size:.82rem}.notification-all-link{display:block;padding:13px 16px;border-top:1px solid #edf0ec;color:#245c49;text-decoration:none;font-size:.82rem;font-weight:800}.notification-all-link:hover{background:#f7faf4}.notification-popover .notification-error{padding:14px;font-size:.82rem}.notification-action-error{margin:0;padding:9px 14px;background:#fff0ed;color:#913e33;font-size:.78rem}
      `}</style>
      <button className="notification-bell" type="button" aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
        aria-expanded={open} aria-controls="notification-popover" onClick={() => setOpen((value) => !value)}>
        <Bell size={17} />
        {unreadCount > 0 && <span className="notification-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}
      </button>
      {open && <section id="notification-popover" className="notification-popover" aria-label="Recent notifications">
        <header><div><strong>Business alerts</strong><small>{unreadCount} unread</small></div><button type="button" className="notification-close" aria-label="Close notifications" onClick={() => setOpen(false)}><X size={16} /></button></header>
        {actionError && <p className="notification-action-error" role="alert">{actionError}</p>}
        {error ? <div className="notification-error" role="alert">{error}<button type="button" onClick={refresh}>Retry</button></div>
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
      <style>{`
        .notifications-page{--ink:#17231f;--muted:#75817b;--line:#e4e9e3;max-width:1120px;margin:0 auto;padding:clamp(20px,4vw,48px);color:var(--ink)}
        .notifications-page *{box-sizing:border-box}.notifications-page h1{font-size:clamp(2rem,4vw,3.4rem);letter-spacing:-.06em;margin:8px 0}.notifications-page .notification-heading{display:flex;justify-content:space-between;align-items:end;gap:16px;margin-bottom:24px}.notifications-page .notification-heading p{color:var(--muted);margin:0}.notifications-page .notification-kicker{color:#527060;text-transform:uppercase;letter-spacing:.14em;font-size:.72rem;font-weight:800}
        .notifications-page .notification-feed{background:#fff;border:1px solid var(--line);border-radius:14px;overflow:hidden}.notifications-page .notification-feed-head{padding:18px 22px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--line)}.notifications-page .notification-feed-head button{border:0;background:#edf3e8;border-radius:20px;padding:8px 12px;color:#245c49;font:inherit;font-weight:700;cursor:pointer}
        .notification-list{display:grid}.notification-item{display:flex;gap:16px;justify-content:space-between;padding:18px 20px;border-bottom:1px solid #edf0ec}.notification-item:last-child{border-bottom:0}.notification-item.is-unread{background:#f7faf4}.notification-item-copy{min-width:0}.notification-category{display:block;color:#6b7c71;text-transform:uppercase;letter-spacing:.09em;font-size:.65rem;font-weight:800}.notification-title{display:inline-block;margin:4px 0;color:#1b3329;text-decoration:none;font-weight:800}.notification-title:hover{text-decoration:underline}.notification-item-copy p{margin:0 0 7px;color:#53635a;font-size:.86rem;line-height:1.5}.notification-item-copy time{color:#859088;font-size:.72rem}.notification-item-actions{display:flex;gap:5px;align-items:center;flex:none}.notification-item-actions button,.notification-close{display:grid;place-items:center;width:34px;height:34px;border:1px solid var(--line);border-radius:50%;background:#fff;color:#57675d;cursor:pointer}.notification-item-actions button:hover,.notification-close:hover{color:#245c49;border-color:#94af87}.notification-empty{padding:30px;text-align:center;color:var(--muted)}.notification-error{padding:20px;color:#963f36}.notification-error button{margin-left:10px}.notifications-page .notification-status{margin:12px 0;padding:12px;border-radius:8px;background:#fff0ed;color:#913e33}
        @media(max-width:600px){.notifications-page .notification-heading{align-items:flex-start;flex-direction:column}.notification-item{padding:15px 12px}.notification-item-copy p{font-size:.8rem}}
      `}</style>
      <header className="notification-heading">
        <div><p className="notification-kicker">Business activity / Inbox</p><h1>Notification centre</h1><p>Alerts stay here until you dismiss them. Viewed state is saved to your account.</p></div>
        {unreadCount > 0 && <button className="btn secondary" type="button" onClick={markAllRead}>Mark all viewed</button>}
      </header>
      {actionError && <p className="notification-status" role="alert">{actionError}</p>}
      <section className="notification-feed">
        <div className="notification-feed-head"><div><strong>Recent alerts</strong><span style={{ color: '#75817b', marginLeft: 10 }}>{unreadCount} unread</span></div><button type="button" onClick={refresh}>Refresh</button></div>
        {loading ? <p className="notification-empty" role="status">Loading your saved alerts…</p>
          : error ? <div className="notification-error" role="alert">{error}<button type="button" onClick={refresh}>Retry</button></div>
            : <NotificationList notifications={notifications} onAction={onAction} busyId={busyId} />}
      </section>
    </main>
  );
}

export default NotificationsPage;
