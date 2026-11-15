import { useState } from 'react';
import { copyrightYear, PublicStyles, Brand } from "../../PublicPagesShared.jsx";
import { apiRequest } from '../../api.js';

export function Contact() {
  const [submitted, setSubmitted] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const handleContact = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    setBusy(true);
    setError('');
    setSubmitted('');
    try {
      const result = await apiRequest('/contact', {
        method: 'POST',
        body: JSON.stringify({
          name: formData.get('name'),
          email: formData.get('email'),
          topic: formData.get('topic'),
          message: formData.get('message'),
        }),
      });
      setSubmitted(result.message);
      form.reset();
    } catch (failure) {
      setError(failure.message || 'Unable to save your message.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="imara-public">
      <PublicStyles />
      <header className="imara-wrap imara-header"><Brand /><nav className="imara-nav" aria-label="Main navigation"><a href="/about">Our story</a><a href="/pricing">Pricing</a><a href="/contact" aria-current="page">Contact</a><a className="imara-nav-cta" href="/register">Get started <span aria-hidden="true">↗</span></a></nav></header>
      <main className="imara-wrap" style={{ display: 'grid', gridTemplateColumns: '.82fr 1fr', gap: 'clamp(45px, 9vw, 120px)', paddingBlock: 82 }}>
        <section><p className="imara-kicker">A real person, just a note away</p><h1 className="imara-display imara-serif">Let’s talk<br /><em>shop.</em></h1><p className="imara-copy" style={{ marginTop: 25 }}>A question about getting started, a thought about your setup, or simply want to say hello? We’d be glad to hear from you.</p>
          <div style={{ marginTop: 41, paddingTop: 24, borderTop: '1px solid var(--line)' }}><p style={{ margin: '0 0 7px', color: 'var(--muted)', fontSize: 10, fontWeight: 700, letterSpacing: '.15em', textTransform: 'uppercase' }}>Message handling</p><p style={{ margin: 0, color: 'var(--muted)', fontSize: 12 }}>Your message is saved for the business team. This form does not send email.</p></div>
          <div style={{ marginTop: 40, display: 'flex', gap: 14, alignItems: 'center' }}><span style={{ display: 'grid', width: 44, height: 44, placeItems: 'center', border: '1px solid var(--brass)', borderRadius: '50%', color: 'var(--forest)', fontSize: 17 }}>↗</span><span style={{ color: 'var(--muted)', fontSize: 12 }}>Good conversations<br />make better commerce.</span></div>
        </section>
        <section className="imara-panel" style={{ padding: 'clamp(24px, 4vw, 42px)' }}>
          <p className="imara-kicker">Send a note</p><h2 className="imara-serif" style={{ margin: '0 0 24px', color: 'var(--forest)', fontSize: 32, fontWeight: 400 }}>What’s on your mind?</h2>
          <form className="imara-form" onSubmit={handleContact}>
            <label className="imara-field">Your name<input required name="name" autoComplete="name" placeholder="How should we address you?" /></label>
            <label className="imara-field">Email address<input required type="email" name="email" autoComplete="email" placeholder="you@yourshop.com" /></label>
            <label className="imara-field">I’d like to talk about<input name="topic" list="imara-contact-topics" placeholder="Getting started, pricing, something else…" /><datalist id="imara-contact-topics"><option value="Getting started" /><option value="Pricing" /><option value="Support" /><option value="Something else" /></datalist></label>
            <label className="imara-field">Your message<textarea required name="message" placeholder="A little context helps us make the conversation useful." /></label>
            {error && <p className="imara-message imara-message-error" role="alert">{error}</p>}
            {submitted && <p className="imara-message" role="status">{submitted}</p>}
            <button type="submit" className="imara-button" style={{ justifySelf: 'start' }} disabled={busy}>{busy ? 'Sending…' : 'Send message'} <span aria-hidden="true">↗</span></button>
            <small style={{ color: 'var(--muted)', fontSize: 10 }}>The message is stored in POS.IMARA; no email is sent automatically.</small>
          </form>
        </section>
      </main>
      <footer className="imara-wrap imara-footer"><span>© {copyrightYear} POS.IMARA · We’re here to help.</span><div className="imara-footer-links"><a href="/about">About</a><a href="/pricing">Pricing</a><a href="/login">Sign in</a></div></footer>
      <style>{`@media(max-width:760px){.imara-public main{grid-template-columns:1fr!important;padding-block:55px!important;gap:43px!important}}`}</style>
    </div>
  );
}

export default Contact;
