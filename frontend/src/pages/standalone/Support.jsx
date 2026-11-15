import { useContext, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { SessionContext } from '../../session-context.js';
import { pageStyles } from '../IntegrationSupportShared.jsx';
import '../core-pages.css';

const EMPTY_TICKET = { subject: '', message: '' };
const CAN_MANAGE_SUPPORT = new Set(['Owner', 'Administrator', 'Manager']);

export function Support() {
  const session = useContext(SessionContext);
  const user = session?.user;
  const [tickets, setTickets] = useState([]);
  const [announcements, setAnnouncements] = useState([]);
  const [form, setForm] = useState(EMPTY_TICKET);
  const [announcementForm, setAnnouncementForm] = useState({ title: '', message: '', severity: 'info' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const canManage = CAN_MANAGE_SUPPORT.has(user?.role);

  async function loadSupport() {
    const [ticketRows, announcementRows] = await Promise.all([
      apiRequest('/support/tickets'),
      apiRequest('/announcements'),
    ]);
    setTickets(ticketRows);
    setAnnouncements(announcementRows);
  }

  useEffect(() => {
    if (session?.status !== 'authenticated') return;
    let active = true;
    const fetchWorkspaceSupport = async () => {
      try {
        const [ticketRows, announcementRows] = await Promise.all([
          apiRequest('/support/tickets'),
          apiRequest('/announcements'),
        ]);
        if (active) {
          setTickets(ticketRows);
          setAnnouncements(announcementRows);
        }
      } catch (cause) {
        if (active) setError(cause.message || 'Unable to load support information.');
      }
    };
    fetchWorkspaceSupport();
    return () => { active = false; };
  }, [session?.status]);

  async function submitTicket(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/support/tickets', { method: 'POST', body: JSON.stringify(form) });
      setForm(EMPTY_TICKET);
      setNotice('Your support ticket is saved and can be tracked below.');
      await loadSupport();
    } catch (cause) {
      setError(cause.message || 'Unable to create the support ticket.');
    } finally {
      setBusy(false);
    }
  }

  async function updateTicket(ticket, status) {
    const staffResponse = window.prompt('Add a response for the customer (optional):', ticket.staff_response || '');
    if (staffResponse === null) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/support/tickets/${encodeURIComponent(ticket.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, staffResponse }),
      });
      await loadSupport();
    } catch (cause) {
      setError(cause.message || 'Unable to update the support ticket.');
    } finally {
      setBusy(false);
    }
  }

  async function submitAnnouncement(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/announcements', { method: 'POST', body: JSON.stringify(announcementForm) });
      setAnnouncementForm({ title: '', message: '', severity: 'info' });
      setNotice('Announcement published to this business workspace.');
      await loadSupport();
    } catch (cause) {
      setError(cause.message || 'Unable to publish the announcement.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="isp isp-support">
      <style>{pageStyles}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA / CUSTOMER CARE</span><span>Support</span></header>
        <section className="isp-support-hero">
          <div className="isp-kicker">Here to help</div>
          <h1>Support that<br />keeps work moving.</h1>
          <p>Find practical guidance, track support requests, and check workspace announcements.</p>
        </section>
        {error && <p className="isp-error" role="alert">{error}</p>}
        {notice && <p className="isp-success" role="status">{notice}</p>}

        <section className="isp-support-section">
          <div className="isp-section-heading"><div><span className="isp-label">Workspace updates</span><h2>Announcements</h2></div></div>
          {announcements.length ? <div className="isp-support-stack">{announcements.map((item) => (
            <article className={`isp-card isp-announcement isp-announcement--${item.severity}`} key={item.id}>
              <span className="isp-label">{item.severity}</span><h3>{item.title}</h3><p>{item.message}</p>
              <time>{new Date(`${item.created_at.replace(' ', 'T')}Z`).toLocaleString()}</time>
            </article>
          ))}</div> : <p className="isp-support-empty">{user ? 'There are no current announcements for this workspace.' : 'Sign in to see business announcements.'}</p>}
        </section>

        <section className="isp-support-section isp-support-grid">
          <article className="isp-card isp-support-card">
            <span className="isp-label">Self-service</span><h3>Help centre</h3>
            <p>Step-by-step notes for checkout, offline sales, inventory, and connected stores.</p>
            <Link to="/help">Browse help articles →</Link>
          </article>
          <article className="isp-card isp-support-card">
            <span className="isp-label">Quick answers</span><h3>Frequently asked questions</h3>
            <p>Clear answers about payments, synchronization, receipts, and support.</p>
            <Link to="/faq">Read frequently asked questions →</Link>
          </article>
          <article className="isp-card isp-support-card">
            <span className="isp-label">Public contact</span><h3>Contact support</h3>
            <p>Send a general request if you cannot sign in to your business account.</p>
            <Link to="/support/contact">Open contact form →</Link>
          </article>
          <article className="isp-card isp-support-card">
            <span className="isp-label">Support requests</span><h3>Track a ticket</h3>
            <p>Signed-in users can create requests and follow their status here.</p>
            {!user && <Link to="/login">Sign in to create a ticket →</Link>}
          </article>
        </section>

        {user && <section className="isp-support-section isp-ticket-layout">
          <form className="isp-card isp-contact-form" onSubmit={submitTicket}>
            <span className="isp-label">New request</span><h2>Submit a support ticket</h2>
            <label>Subject<input required minLength="3" maxLength="160" value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value })} /></label>
            <label>What happened?<textarea required minLength="10" maxLength="5000" value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })} /></label>
            <button className="isp-button" disabled={busy}>{busy ? 'Saving…' : 'Submit ticket'}</button>
            <small>Ticket details are visible only to you and authorized workspace managers.</small>
          </form>
          <div className="isp-ticket-list">
            <div className="isp-section-heading"><div><span className="isp-label">Request history</span><h2>Your support tickets</h2></div></div>
            {tickets.length ? tickets.map((ticket) => (
              <article className="isp-card isp-ticket" key={ticket.id}>
                <div className="isp-ticket-title"><h3>{ticket.subject}</h3><span className={`isp-ticket-status isp-ticket-status--${ticket.status}`}>{ticket.status.replace('_', ' ')}</span></div>
                <p>{ticket.message}</p>
                {ticket.staff_response && <blockquote>{ticket.staff_response}</blockquote>}
                <time>Updated {new Date(`${ticket.updated_at.replace(' ', 'T')}Z`).toLocaleString()}</time>
                {canManage && ticket.status !== 'resolved' && <div className="isp-ticket-actions">
                  {ticket.status === 'open' && <button className="isp-button isp-button--quiet" type="button" disabled={busy} onClick={() => updateTicket(ticket, 'in_progress')}>Start review</button>}
                  <button className="isp-button isp-button--quiet" type="button" disabled={busy} onClick={() => updateTicket(ticket, 'resolved')}>Resolve ticket</button>
                </div>}
              </article>
            )) : <p className="isp-support-empty">No tickets yet. Submit a request and its status will appear here.</p>}
          </div>
        </section>}

        {canManage && <section className="isp-support-section">
          <form className="isp-card isp-contact-form isp-announcement-form" onSubmit={submitAnnouncement}>
            <span className="isp-label">Workspace managers</span><h2>Publish an announcement</h2>
            <label>Title<input required minLength="3" maxLength="160" value={announcementForm.title} onChange={(event) => setAnnouncementForm({ ...announcementForm, title: event.target.value })} /></label>
            <label>Message<textarea required minLength="5" maxLength="5000" value={announcementForm.message} onChange={(event) => setAnnouncementForm({ ...announcementForm, message: event.target.value })} /></label>
            <label>Priority<select value={announcementForm.severity} onChange={(event) => setAnnouncementForm({ ...announcementForm, severity: event.target.value })}><option value="info">Information</option><option value="warning">Warning</option><option value="critical">Critical</option></select></label>
            <button className="isp-button" disabled={busy}>{busy ? 'Publishing…' : 'Publish announcement'}</button>
          </form>
        </section>}
      </div>
    </main>
  );
}

export default Support;
