import { pageStyles } from "../IntegrationSupportShared.jsx";
import "../core-pages.css";
import { useState } from 'react';
import { apiRequest } from '../../api.js';
import { Link } from 'react-router-dom';

export function ContactSupport() {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await apiRequest('/support/contact', {
        method: 'POST',
        body: JSON.stringify({
          name: formData.get('name'),
          email: formData.get('email'),
          topic: formData.get('topic'),
          message: formData.get('message'),
        }),
      });
      setMessage(result.message);
      form.reset();
    } catch (failure) {
      setError(failure.message || 'Unable to save your support request.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="isp isp-contact">
      <style>{pageStyles}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA / CONTACT</span><span>Support&nbsp; / &nbsp;Contact</span></header>
        <div className="isp-kicker">Get in touch</div><h1>Tell us what<br />you need help with.</h1><p className="isp-lede">Send a general request, or <Link to="/support">sign in to create and track a workspace ticket</Link>.</p>
        <div className="isp-contact-layout"><aside className="isp-contact-brief"><span className="isp-label">Support channel</span><h2 style={{ marginTop: 16 }}>Support requests</h2><p>Your request is saved for the business team. Email delivery is not configured.</p></aside><form className="isp-card isp-contact-form" onSubmit={submit}><label>Your name<input type="text" name="name" required minLength="2" maxLength="160" placeholder="Name" /></label><label>Email address<input type="email" name="email" required maxLength="254" placeholder="you@example.com" /></label><label>What do you need help with?<input type="text" name="topic" maxLength="120" placeholder="Account, sales, inventory..." /></label><label>Details<textarea name="message" required minLength="5" maxLength="5000" placeholder="Describe the issue" /></label>{error && <p className="isp-error" role="alert">{error}</p>}{message && <p className="isp-success" role="status">{message}</p>}<button className="isp-button" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button></form></div>
        <div className="isp-notice"><span className="isp-notice-icon">ⓘ</span><div><strong>Requests are stored</strong><p>No email is sent automatically.</p></div></div>
      </div>
    </main>
  );
}

export default ContactSupport;
