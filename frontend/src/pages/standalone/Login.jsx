import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { PublicStyles, AuthBrandPanel, postAuth } from "../../PublicPagesShared.jsx";

export function Login({ onAuth }) {
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      const result = await postAuth('login', { email, password });
      if (typeof onAuth === 'function') onAuth({ ...result, remember });
    } catch (requestError) {
      setError(requestError.message || 'We could not sign you in. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };
  return (
    <div className="imara-public imara-auth">
      <PublicStyles />
      <AuthBrandPanel eyebrow="Welcome back" heading="The shop is yours. Let’s get to work." body="Your sales, stock and next good decision—all in one considered place." caption="A clear view of your business, from the first sale." />
      <main className="imara-auth-content">
        <section className="imara-auth-form" aria-labelledby="login-title">
          <a className="imara-auth-back" href="/">← &nbsp;Back to POS.IMARA</a><p className="imara-kicker">Your business, in focus</p><h1 id="login-title" className="imara-serif">Sign in</h1><p>Pick up right where you left off.</p>
          {location.state?.message && <p className="imara-message" role="status">{location.state.message}</p>}
          <form className="imara-form" onSubmit={handleSubmit}>
            <label className="imara-field">Email address<input required type="email" name="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@yourshop.com" /></label>
            <label className="imara-field">Password<input required type="password" name="password" autoComplete="current-password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Your password" /></label>
            <div className="imara-auth-options"><label style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><input type="checkbox" name="remember" checked={remember} onChange={(event) => setRemember(event.target.checked)} /> Remember me</label><a href="/forgot-password">Forgot password?</a></div>
            {error && <p className="imara-message imara-message-error" role="alert">{error}</p>}
            <button className="imara-button" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Signing in…' : 'Sign in'} <span aria-hidden="true">↗</span></button>
          </form>
          <p className="imara-auth-switch">New to POS.IMARA? <a href="/register">Create an account</a></p>
          <div className="imara-page-foot">Secure access to your business workspace.</div>
        </section>
      </main>
    </div>
  );
}

export default Login;
