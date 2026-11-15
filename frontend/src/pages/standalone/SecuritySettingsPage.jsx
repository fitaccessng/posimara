import { UnavailableNotice, PageStyles } from "../AnalyticsSettingsShared.jsx";
import "../settings-pages.css";

export function SecuritySettingsPage() {
  return (
    <main className="im-page settings-page security-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Account / Protection</div><h1>Security settings</h1><p className="im-lede">Authentication controls belong on a protected, server-verified surface.</p></div><span className="im-tag tag-warn">Security API unavailable</span></header>

      <div className="security-grid">
        <article className="security-card">
          <div className="im-kicker"><span className="status-bullet" /> MFA</div>
          <h2>Not available</h2>
          <p className="im-muted">No multi-factor status endpoint is connected for this workspace.</p>
        </article>
        <article className="security-card">
          <div className="im-kicker"><span className="status-bullet warn" /> Sessions</div>
          <h2>Not available</h2>
          <p className="im-muted">No session list or remote sign-out endpoint is connected.</p>
        </article>
        <article className="security-card">
          <div className="im-kicker"><span className="status-bullet" /> Password</div>
          <h2>Not available</h2>
          <p className="im-muted">No verified password reset action is connected on this page.</p>
        </article>
      </div>

      <div className="im-callout-dark"><strong>Safety by omission.</strong><p>Security state is never guessed from the local token. No credential fields, destructive controls, or simulated security toggles are shown.</p></div>
      <UnavailableNotice detail="Security settings, session management, and authentication-factor APIs were not provided. Use the existing authenticated account flow for any real security changes." />
    </div></main>
  );
}

export default SecuritySettingsPage;
