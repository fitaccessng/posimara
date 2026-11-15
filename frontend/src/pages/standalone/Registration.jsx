import { useState } from 'react';
import { PublicStyles, AuthBrandPanel, postAuth } from "../../PublicPagesShared.jsx";

export function Registration({ onAuth }) {
  const [form, setForm] = useState({ businessName: '', name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const handleChange = (event) => setForm((previous) => ({ ...previous, [event.target.name]: event.target.value }));
  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      const result = await postAuth('register', form);
      if (typeof onAuth === 'function') onAuth(result);
    } catch (requestError) {
      setError(requestError.message || 'We could not create your account. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };
  return (
    <div className="imara-public imara-auth">
      <PublicStyles />
      <AuthBrandPanel eyebrow="A good place to begin" heading="Make space for the business you’re building." body="Bring the moving parts together and get back to what you do best." caption="A considered beginning for a business going places." />
      <main className="imara-auth-content">
        <section className="imara-auth-form" aria-labelledby="registration-title">
          <a className="imara-auth-back" href="/">← &nbsp;Back to POS.IMARA</a><p className="imara-kicker">Your next chapter</p><h1 id="registration-title" className="imara-serif">Create your account</h1><p>Tell us a little about you and your shop. We’ll take it from there.</p>
          <form className="imara-form" onSubmit={handleSubmit}>
            <label className="imara-field">Business name<input required minLength={2} name="businessName" autoComplete="organization" value={form.businessName} onChange={handleChange} placeholder="The name on your shopfront" /></label>
            <label className="imara-field">Your name<input required minLength={2} name="name" autoComplete="name" value={form.name} onChange={handleChange} placeholder="What should we call you?" /></label>
            <label className="imara-field">Email address<input required type="email" name="email" autoComplete="email" value={form.email} onChange={handleChange} placeholder="you@yourshop.com" /></label>
            <label className="imara-field">Create a password<input required type="password" name="password" autoComplete="new-password" minLength={8} value={form.password} onChange={handleChange} placeholder="At least 8 characters" /></label>
            {error && <p className="imara-message imara-message-error" role="alert">{error}</p>}
            <button className="imara-button" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Creating account…' : 'Create my account'} <span aria-hidden="true">↗</span></button>
            <small style={{ color: 'var(--muted)', fontSize: 10, lineHeight: 1.6 }}>By continuing, you agree to use POS.IMARA in accordance with our service terms.</small>
          </form>
          <p className="imara-auth-switch">Already have an account? <a href="/login">Sign in</a></p>
        </section>
      </main>
    </div>
  );
}

export default Registration;
