import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { PublicStyles, AuthBrandPanel } from '../../PublicPagesShared.jsx';

export function ResetPassword() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await apiRequest('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, password }),
      });
      setPassword('');
      setNotice(result.message);
    } catch (failure) {
      setError(failure.message || 'Unable to reset the password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="imara-public imara-auth">
      <PublicStyles />
      <AuthBrandPanel eyebrow="Account security" heading="Your business is worth protecting." body="Choose a new password using your single-use recovery link." caption="Careful, clear account access." />
      <main className="imara-auth-content">
        <section className="imara-auth-form" aria-labelledby="reset-title">
          <a className="imara-auth-back" href="/login">← &nbsp;Back to sign in</a><p className="imara-kicker">Choose a new password</p><h1 id="reset-title" className="imara-serif">Password reset</h1>
          {!token ? <p className="imara-message imara-message-error" role="alert">This reset link is missing its token. <Link to="/forgot-password">Request another link</Link>.</p> : (
            <form className="imara-form" onSubmit={handleSubmit}>
              <label className="imara-field">New password<input required type="password" autoComplete="new-password" minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
              {error && <p className="imara-message imara-message-error" role="alert">{error}</p>}
              {notice && <p className="imara-message" role="status">{notice}</p>}
              <button className="imara-button" type="submit" disabled={busy}>{busy ? 'Updating…' : 'Update password'} <span aria-hidden="true">↗</span></button>
            </form>
          )}
          <p className="imara-auth-switch"><a href="/login">Return to sign in</a></p>
          <div className="imara-page-foot">Never share your password with anyone.</div>
        </section>
      </main>
    </div>
  );
}

export default ResetPassword;
