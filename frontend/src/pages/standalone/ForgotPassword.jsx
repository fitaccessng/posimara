import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { PublicStyles, AuthBrandPanel } from '../../PublicPagesShared.jsx';

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [notice, setNotice] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    setResetToken('');
    try {
      const result = await apiRequest('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setNotice(result.message);
      setResetToken(result.developmentResetToken || '');
    } catch (failure) {
      setError(failure.message || 'Unable to request password recovery.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="imara-public imara-auth">
      <PublicStyles />
      <AuthBrandPanel eyebrow="Account access" heading="A small pause. We’ll help you find your way back." body="There’s no rush. Your shop will be here when you’re ready." caption="Good systems make the next step clear." />
      <main className="imara-auth-content">
        <section className="imara-auth-form" aria-labelledby="forgot-title">
          <a className="imara-auth-back" href="/login">← &nbsp;Back to sign in</a><p className="imara-kicker">A fresh start</p><h1 id="forgot-title" className="imara-serif">Forgot your password?</h1><p>Request a password recovery link.</p>
          <form className="imara-form" onSubmit={handleSubmit}>
            <label className="imara-field">Email address<input required type="email" name="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@yourshop.com" /></label>
            {error && <p className="imara-message imara-message-error" role="alert">{error}</p>}
            {notice && <p className="imara-message" role="status">{notice}</p>}
            {resetToken && <p className="imara-message" role="status">Development reset link: <Link to={`/reset-password?token=${encodeURIComponent(resetToken)}`}>set a new password</Link></p>}
            <button className="imara-button" type="submit" disabled={busy}>{busy ? 'Requesting…' : 'Request recovery'} <span aria-hidden="true">↗</span></button>
          </form>
          <p className="imara-auth-switch">Need a hand? <a href="/contact">Contact our team</a></p>
        </section>
      </main>
    </div>
  );
}

export default ForgotPassword;
