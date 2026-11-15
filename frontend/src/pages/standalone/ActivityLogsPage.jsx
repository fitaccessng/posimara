import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { request, styles } from '../CatalogOperationsShared.jsx';

export function ActivityLogsPage() {
  const [entries, setEntries] = useState([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    request('/staff/activity?limit=200')
      .then((result) => { if (active) setEntries(Array.isArray(result) ? result : []); })
      .catch((cause) => { if (active) setError(cause.message || 'Unable to load activity.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const filtered = useMemo(() => entries.filter((entry) => {
    const text = `${entry.actor_name || ''} ${entry.action || ''} ${JSON.stringify(entry.details || {})}`.toLowerCase();
    return text.includes(query.toLowerCase());
  }), [entries, query]);
  const staffCount = new Set(entries.map((entry) => entry.actor_id).filter(Boolean)).size;

  return <main className="imara-page">
    <style>{`${styles}\n.imara-page .activity-meta{display:flex;gap:12px;align-items:center;color:var(--muted);font-size:.8rem}.imara-page .activity-entry{display:grid;grid-template-columns:145px 1fr;gap:16px;padding:17px 0;border-bottom:1px solid var(--line)}.imara-page .activity-time{color:var(--muted);font-size:.78rem}.imara-page .activity-detail{margin:8px 0 0;padding:9px 11px;background:#f4f6f1;border-radius:4px;overflow-wrap:anywhere;font: .76rem/1.5 ui-monospace,monospace;color:#47574b}.imara-page .activity-entry:last-child{border-bottom:0}@media(max-width:600px){.imara-page .activity-entry{grid-template-columns:1fr;gap:5px}}`}</style>
    <header className="mast"><div><p className="kicker">People / Accountability</p><h1>Activity logs</h1><p className="lede">Review recent staff actions recorded for this business.</p></div><Link className="btn secondary" to="/staff">Staff directory</Link></header>
    <section className="stat-row"><div className="paper stat"><small>Loaded events</small><strong>{loading ? '—' : entries.length}</strong></div><div className="paper stat"><small>Staff represented</small><strong>{loading ? '—' : staffCount}</strong></div><div className="paper stat"><small>Matching events</small><strong>{loading ? '—' : filtered.length}</strong></div></section>
    <section className="paper pad">
      <div className="toolbar"><input className="search" aria-label="Search activity" placeholder="Search staff, action or event details…" value={query} onChange={(event) => setQuery(event.target.value)} /><span className="activity-meta">Newest first · up to 200 events</span></div>
      {error && <div className="alert error" role="alert">{error}</div>}
      {loading ? <p className="quiet">Loading activity…</p> : filtered.length ? filtered.map((entry) => <article className="activity-entry" key={entry.id}>
        <time className="activity-time">{entry.created_at ? new Date(entry.created_at).toLocaleString() : '—'}</time>
        <div><b>{entry.action?.replaceAll('.', ' ') || 'Recorded action'}</b><div className="quiet">{entry.actor_name || 'System'}{entry.actor_id ? ` · ${entry.actor_id}` : ''}</div>{Object.keys(entry.details || {}).length > 0 && <pre className="activity-detail">{JSON.stringify(entry.details, null, 2)}</pre>}</div>
      </article>) : <div className="empty">{entries.length ? 'No activity matches your search.' : 'No activity events have been recorded yet.'}</div>}
    </section>
  </main>;
}

export default ActivityLogsPage;
