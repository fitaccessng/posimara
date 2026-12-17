import { useState } from 'react';
import { PublicStyles, AuthBrandPanel, postAuth } from "../../PublicPagesShared.jsx";

export function Registration({ onAuth }) {
  const [form, setForm] = useState({ businessName: '', name: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleChange = (event) =>
    setForm((previous) => ({ ...previous, [event.target.name]: event.target.value }));

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      const result = await postAuth('register', form);
      if (typeof onAuth === 'function') onAuth(result, { newSignup: true });
    } catch (requestError) {
      setError(requestError.message || 'We could not create your account. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="imara-public imara-auth imara-reg-shell">
      <PublicStyles />
      <style>{`
        .imara-reg-shell {
          min-height: 100dvh;
          display: grid;
          grid-template-columns: minmax(380px, 44%) 1fr;
          background: var(--bg, #faf9f6);
        }

        /* Hide the brand panel aside on mobile & tablet portrait */
        .imara-reg-aside {
          display: contents;
        }

        .imara-reg-main {
          display: flex;
          flex-direction: column;
          justify-content: center;
          align-items: center;
          padding: clamp(2rem, 5vw, 4rem) clamp(1.25rem, 4vw, 3rem);
        }

        .imara-reg-card {
          width: 100%;
          max-width: 460px;
        }

        .imara-reg-topbar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 2.25rem;
        }

        .imara-reg-mobile-wordmark {
          display: none;
          font-weight: 700;
          letter-spacing: 0.14em;
          font-size: 0.75rem;
          text-transform: uppercase;
          color: var(--ink, #141413);
        }

        .imara-reg-header {
          margin-bottom: 2rem;
        }

        .imara-reg-header h1 {
          font-size: clamp(1.85rem, 3.2vw, 2.35rem);
          line-height: 1.15;
          margin: 0.35rem 0 0.65rem;
          letter-spacing: -0.02em;
        }

        .imara-reg-subtitle {
          color: var(--muted, #5c5b57);
          font-size: 0.95rem;
          line-height: 1.55;
          margin: 0;
        }

        .imara-reg-form {
          display: flex;
          flex-direction: column;
          gap: 1.15rem;
        }

        .imara-reg-row {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 1rem;
        }

        .imara-reg-field {
          display: flex;
          flex-direction: column;
          gap: 0.45rem;
          font-size: 0.82rem;
          font-weight: 500;
          color: var(--ink, #141413);
        }

        .imara-reg-field input {
          width: 100%;
          box-sizing: border-box;
          height: 46px;
          padding: 0 0.95rem;
          font-size: 0.95rem;
          border-radius: 10px;
          border: 1px solid var(--line, rgba(20, 20, 19, 0.15));
          background: var(--surface, #ffffff);
          color: var(--ink, #141413);
          transition: border-color 0.18s ease, box-shadow 0.18s ease;
        }

        .imara-reg-field input:focus {
          outline: none;
          border-color: var(--ink, #141413);
          box-shadow: 0 0 0 3px rgba(20, 20, 19, 0.08);
        }

        .imara-reg-password-wrap {
          position: relative;
          display: flex;
          align-items: center;
        }

        .imara-reg-password-wrap input {
          padding-right: 4.25rem;
        }

        .imara-reg-toggle {
          position: absolute;
          right: 0.75rem;
          background: none;
          border: none;
          padding: 0.25rem 0.4rem;
          font-size: 0.75rem;
          font-weight: 600;
          letter-spacing: 0.03em;
          text-transform: uppercase;
          color: var(--muted, #5c5b57);
          cursor: pointer;
        }

        .imara-reg-toggle:hover {
          color: var(--ink, #141413);
        }

        .imara-reg-submit {
          width: 100%;
          height: 48px;
          margin-top: 0.35rem;
          border-radius: 10px;
          font-size: 0.95rem;
          font-weight: 500;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 0.5rem;
          cursor: pointer;
        }

        .imara-reg-terms {
          display: block;
          text-align: center;
          color: var(--muted, #6b6a65);
          font-size: 0.72rem;
          line-height: 1.55;
          margin-top: 0.15rem;
        }

        .imara-reg-footer {
          margin-top: 2rem;
          padding-top: 1.5rem;
          border-top: 1px solid var(--line, rgba(20, 20, 19, 0.1));
          text-align: center;
          font-size: 0.9rem;
          color: var(--muted, #5c5b57);
        }

        .imara-reg-footer a {
          color: var(--ink, #141413);
          font-weight: 600;
          text-decoration: underline;
          text-underline-offset: 3px;
        }

        /* Mobile & Tablet Breakpoint */
        @media (max-width: 900px) {
          .imara-reg-shell {
            grid-template-columns: 1fr;
            background: linear-gradient(180deg, #f4f1ea 0%, var(--bg, #faf9f6) 240px);
          }

          /* Completely remove the aside on mobile */
          .imara-reg-aside,
          .imara-reg-shell > aside {
            display: none !important;
          }

          .imara-reg-mobile-wordmark {
            display: inline-block;
          }

          .imara-reg-main {
            justify-content: flex-start;
            padding: 1.5rem 1rem 3rem;
          }

          .imara-reg-topbar {
            margin-bottom: 1.5rem;
          }

          .imara-reg-card {
            background: var(--surface, #ffffff);
            border: 1px solid var(--line, rgba(20, 20, 19, 0.09));
            border-radius: 18px;
            padding: 1.75rem 1.35rem;
            box-shadow: 0 12px 32px -12px rgba(20, 20, 19, 0.08);
          }

          .imara-reg-row {
            grid-template-columns: 1fr;
            gap: 1.15rem;
          }
        }
      `}</style>

      <div className="imara-reg-aside">
        <AuthBrandPanel
          eyebrow="A good place to begin"
          heading="Make space for the business you’re building."
          body="Bring the moving parts together and get back to what you do best."
          caption="A considered beginning for a business going places."
        />
      </div>

      <main className="imara-reg-main">
        <section className="imara-auth-form imara-reg-card" aria-labelledby="registration-title">
          <div className="imara-reg-topbar">
            <a className="imara-auth-back" href="/">
              ← &nbsp;Back to POS.IMARA
            </a>
            <span className="imara-reg-mobile-wordmark">POS.IMARA</span>
          </div>

          <header className="imara-reg-header">
            <p className="imara-kicker">Your next chapter</p>
            <h1 id="registration-title" className="imara-serif">
              Create your account
            </h1>
            <p className="imara-reg-subtitle">
              Tell us a little about you and your shop. We’ll take it from there.
            </p>
          </header>

          <form className="imara-form imara-reg-form" onSubmit={handleSubmit}>
            <div className="imara-reg-row">
              <label className="imara-field imara-reg-field">
                Business name
                <input
                  required
                  minLength={2}
                  name="businessName"
                  autoComplete="organization"
                  value={form.businessName}
                  onChange={handleChange}
                  placeholder="Shopfront name"
                />
              </label>

              <label className="imara-field imara-reg-field">
                Your name
                <input
                  required
                  minLength={2}
                  name="name"
                  autoComplete="name"
                  value={form.name}
                  onChange={handleChange}
                  placeholder="Full name"
                />
              </label>
            </div>

            <label className="imara-field imara-reg-field">
              Email address
              <input
                required
                type="email"
                name="email"
                autoComplete="email"
                value={form.email}
                onChange={handleChange}
                placeholder="you@yourshop.com"
              />
            </label>

            <label className="imara-field imara-reg-field">
              Create a password
              <div className="imara-reg-password-wrap">
                <input
                  required
                  type={showPassword ? 'text' : 'password'}
                  name="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={form.password}
                  onChange={handleChange}
                  placeholder="At least 8 characters"
                />
                <button
                  type="button"
                  className="imara-reg-toggle"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>

            {error && (
              <p className="imara-message imara-message-error" role="alert">
                {error}
              </p>
            )}

            <button className="imara-button imara-reg-submit" type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Creating account…' : 'Create my account'}{' '}
              <span aria-hidden="true">↗</span>
            </button>

            <small className="imara-reg-terms">
              By continuing, you agree to use POS.IMARA in accordance with our service terms.
            </small>
          </form>

          <p className="imara-auth-switch imara-reg-footer">
            Already have an account? <a href="/login">Sign in</a>
          </p>
        </section>
      </main>
    </div>
  );
}

export default Registration;