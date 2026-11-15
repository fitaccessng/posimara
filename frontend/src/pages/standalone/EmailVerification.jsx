import { PublicStyles, AuthBrandPanel } from "../../PublicPagesShared.jsx";

export function EmailVerification() {
  return (
    <div className="imara-public imara-auth">
      <PublicStyles />
      <AuthBrandPanel eyebrow="One step at a time" heading="We believe in a clearer way to run your shop." body="We’re glad you’re here. We’ll be ready when account verification is connected." caption="Your business deserves thoughtful tools." />
      <main className="imara-auth-content">
        <section className="imara-auth-form" aria-labelledby="verify-title">
          <a className="imara-auth-back" href="/">← &nbsp;Back to POS.IMARA</a><div aria-hidden="true" style={{ display: 'grid', width: 58, height: 58, placeItems: 'center', marginBottom: 26, border: '1px solid var(--brass)', borderRadius: '50%', color: 'var(--forest)', fontSize: 24 }}>✉</div>
          <p className="imara-kicker">Email verification</p><h1 id="verify-title" className="imara-serif">A note before you continue.</h1>
          <p className="imara-not-connected" role="status"><strong>Not connected yet.</strong> POS.IMARA does not currently have an email-verification service. No verification email has been sent, and this page cannot verify an address.</p>
          <p style={{ color: 'var(--muted)', fontSize: 13, lineHeight: 1.8 }}>If you need help with account access, please contact our team and we’ll point you in the right direction.</p>
          <a className="imara-button" href="/contact">Contact our team <span aria-hidden="true">↗</span></a><p className="imara-auth-switch"><a href="/login">Return to sign in</a></p>
        </section>
      </main>
    </div>
  );
}

export default EmailVerification;
