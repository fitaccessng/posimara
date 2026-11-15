import { UnavailableNotice, PageStyles } from "../AnalyticsSettingsShared.jsx";
import "../settings-pages.css";

export function SubscriptionPage() {
  return (
    <main className="im-page settings-page subscription-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Account / Plan</div><h1>Subscription</h1><p className="im-lede">Review the plan tiers for your workspace.</p></div><span className="im-tag tag-warn">Billing integration unavailable</span></header>

      <section className="settings-hero">
        <article className="settings-hero-card">
          <div className="im-kicker">Current plan</div>
          <h2>Basic</h2>
          <p className="im-muted">Basic is marked as the active workspace tier. Renewal timing and payment status are unavailable because billing is not connected.</p>
        </article>
        <article className="settings-hero-card">
          <div className="im-kicker">Plan comparison</div>
          <h2>Free · Basic · Business</h2>
          <p className="im-muted">Plan features, pricing, and billing actions will be shown from the subscription provider when connected.</p>
        </article>
      </section>

      <div className="plan-grid">
        <article className="plan-card plan-card-free">
          <span className="plan-badge">Free</span>
          <h2>Free</h2>
          <p className="plan-meta">Plan details and price are not available from the billing service.</p>
        </article>
        <article className="plan-card plan-card-basic active" aria-current="true">
          <span className="plan-badge">Active plan</span>
          <h2>Basic</h2>
          <p className="plan-meta">Plan details and price are not available from the billing service.</p>
        </article>
        <article className="plan-card plan-card-business">
          <span className="plan-badge">Business</span>
          <h2>Business</h2>
          <p className="plan-meta">Plan details and price are not available from the billing service.</p>
        </article>
      </div>

      <UnavailableNotice detail="The active tier is displayed as Basic as specified. Prices, features, renewal dates, and billing actions are not shown because no subscription service supplies verified values." />
    </div></main>
  );
}

export default SubscriptionPage;
