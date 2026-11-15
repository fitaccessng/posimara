import { UnavailableNotice, PageStyles } from "../AnalyticsSettingsShared.jsx";
import "../settings-pages.css";

export function BillingHistoryPage() {
  return (
    <main className="im-page settings-page billing-history-page"><PageStyles /><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Account / Billing</div><h1>Billing history</h1><p className="im-lede">Invoices and charges should come directly from the billing system of record.</p></div><span className="im-tag tag-warn">Billing API unavailable</span></header>

      <div className="billing-summary">
        <article className="billing-summary-card">
          <div className="im-kicker">Current balance</div>
          <h2>Unavailable</h2>
          <span className="amount">0</span>
          <p className="im-muted">No billing balance endpoint is connected.</p>
        </article>
        <article className="billing-summary-card">
          <div className="im-kicker">Next invoice</div>
          <h2>Not available</h2>
          <span className="amount">0</span>
          <p className="im-muted">The billing provider has not supplied an invoice schedule.</p>
        </article>
        <article className="billing-summary-card">
          <div className="im-kicker">Payment method</div>
          <h2>Not available</h2>
          <span className="amount">0</span>
          <p className="im-muted">No billing payment method has been returned.</p>
        </article>
      </div>

      <section className="im-panel"><div className="im-panel-top"><div><div className="im-kicker">Invoice archive</div><h2>Most recent invoices</h2><p>Invoices will load from the billing system of record when connected.</p></div><span className="im-tag">Read-only</span></div>
        <div className="invoice-empty" role="status"><strong>Billing history is not connected</strong><span>Invoices will appear here when the billing service provides real records.</span></div>
      </section>
      <div className="im-note"><strong>Billing records are distinct from customer transactions.</strong> POS receipts and orders do not establish this workspace’s subscription billing history.</div>
      <UnavailableNotice detail="Invoice, charge, and billing profile APIs are not available. No sample transactions or payment data are displayed." />
    </div></main>
  );
}

export default BillingHistoryPage;
