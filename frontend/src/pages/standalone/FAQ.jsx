import { pageStyles } from "../IntegrationSupportShared.jsx";
import "../core-pages.css";

export function FAQ() {
  return (
    <main className="isp isp-faq">
      <style>{pageStyles}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA / ANSWERS</span><span>Support&nbsp; / &nbsp;FAQ</span></header>
        <div className="isp-faq-head"><div><div className="isp-kicker">Frequently asked questions</div><h1>Good to know.</h1><p className="isp-lede">Straight answers about checkout, offline sales, payments, and support.</p></div><span className="isp-faq-number">07</span></div>
        <div className="isp-faq-list">
          <details><summary>Can I use POS.IMARA without an online store?</summary><p>Yes. POS.IMARA is designed to operate independently for products, inventory, in-person sales, customers, and receipts. A website is optional.</p></details>
          <details><summary>Can I record sales while offline?</summary><p>Yes, on a device that has loaded and cached the catalogue and checkout rules while online. Offline checkout is cash-only and queued locally; the queue is not shared with other devices until synchronization completes.</p></details>
          <details><summary>What happens when an offline sale synchronizes?</summary><p>The server checks the current branch, active products, and stock, then calculates authoritative totals and creates the cash order and receipt. Sales that fail validation remain visible in the device queue for review.</p></details>
          <details><summary>Can I mark card, transfer, or QR as paid offline?</summary><p>No. Payment methods that require online verification cannot be completed by the offline queue. A return page or customer confirmation is not proof of settlement.</p></details>
          <details><summary>Can I connect WooCommerce, Shopify, or a custom store?</summary><p>Authorized users can configure supported connectors. POS.IMARA remains the catalogue and inventory source; use integration history and diagnostics to review synchronization results.</p></details>
          <details><summary>How do I track a support request?</summary><p>Sign in and open Support to submit a ticket and follow its status. The public contact form can also save a general request, but it does not provide an authenticated ticket timeline.</p></details>
          <details><summary>Where do I see announcements?</summary><p>Sign in and open Support to see current announcements for your business workspace. Authorized managers can publish updates there.</p></details>
        </div>
        <div className="isp-notice"><span className="isp-notice-icon">ⓘ</span><div><strong>Need a walkthrough?</strong><p><a href="/help">Search the help centre</a> for step-by-step guidance, or <a href="/support">open workspace support</a>.</p></div></div>
        <footer className="isp-footer"><span>FAQ · Support</span><span>POS.IMARA workspace guidance</span></footer>
      </div>
    </main>
  );
}

export default FAQ;
