import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { pageStyles } from '../IntegrationSupportShared.jsx';
import '../core-pages.css';

const ARTICLES = [
  {
    id: 'getting-started',
    title: 'Set up your workspace',
    topic: 'Getting started',
    body: 'Add your business contact details, create branches, configure tax and payment methods, then add categories and products. Active products are available in the POS catalogue. Use staff roles and branch assignments to limit access.',
  },
  {
    id: 'checkout',
    title: 'Complete an in-store sale',
    topic: 'Point of sale',
    body: 'Search or scan a barcode, add products to the basket, and continue to checkout. The server validates current prices, tax, stock, and discounts. Cash sales complete immediately; card, transfer, and QR orders remain pending until confirmed by an authorized workflow or verified provider event.',
  },
  {
    id: 'offline',
    title: 'Continue checkout when offline',
    topic: 'Offline operations',
    body: 'Open POS.IMARA while connected so this device can cache the catalogue and checkout rules. If the connection drops, choose cash only and queue the sale on this device. The queue contains product IDs and quantities, not customer or payment credentials. Queued sales are not synchronized or reflected in other branches until the connection returns.',
  },
  {
    id: 'sync',
    title: 'Understand offline synchronization',
    topic: 'Synchronization',
    body: 'When online, pending cash sales upload using a unique device-generated idempotency key. The server recalculates totals from current prices and checks current product availability before creating a paid cash order and receipt. If a price changed while the device was offline, the server total may differ from the cash collected; reconcile that difference using your business process. A failed sale stays visible in the queue; check stock or branch assignment before retrying. Do not retry an online checkout with an unknown result until you check Orders.',
  },
  {
    id: 'payments',
    title: 'Check payment status',
    topic: 'Payments',
    body: 'Use Transactions to find a payment by reference, method, or status. A customer return page is not proof of payment. QR/card payments become paid only after a verified provider webhook; manual transfer confirmation is an audited staff action and must follow your bank verification process.',
  },
  {
    id: 'integrations',
    title: 'Connect an online store',
    topic: 'Integrations',
    body: 'Website connections are optional. An owner or authorized manager can connect supported WooCommerce, Shopify, or custom REST stores in Integrations. POS.IMARA remains the catalogue and inventory source. Review sync history and errors after publishing or receiving webhooks.',
  },
  {
    id: 'customers',
    title: 'Attach a customer and issue a receipt',
    topic: 'Customers and receipts',
    body: 'Choose a saved customer during connected checkout. Successful sales create receipts that can be printed, downloaded, or shared from the receipt details page. For local offline sales, customer details are not placed in the device queue.',
  },
  {
    id: 'refunds',
    title: 'Request and review a refund',
    topic: 'Refunds',
    body: 'Find the original transaction, select eligible items and quantity, and provide a reason. Refund permissions are required. Returned inventory is restored only when the return is approved as resalable; provider-side refund settlement may require a separate provider workflow.',
  },
];

export function HelpCentre() {
  const [query, setQuery] = useState('');
  const articles = useMemo(() => {
    const term = query.trim().toLowerCase();
    return ARTICLES.filter((article) => !term || `${article.title} ${article.topic} ${article.body}`.toLowerCase().includes(term));
  }, [query]);

  return (
    <main className="isp isp-help">
      <style>{pageStyles}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA / HELP</span><span>Support&nbsp; / &nbsp;Help centre</span></header>
        <section className="isp-help-hero">
          <div><div className="isp-kicker">A little help goes a long way</div><h1>Find your next<br />clear answer.</h1><p className="isp-lede">Practical guides for running your store and understanding each transaction state.</p></div>
          <aside className="isp-help-aside"><b>{ARTICLES.length.toString().padStart(2, '0')}</b><span className="isp-label">Field guides</span></aside>
        </section>
        <label className="isp-help-search"><span aria-hidden="true">⌕</span><input aria-label="Search help articles" placeholder="Search setup, offline sales, payments…" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <div className="isp-help-results" aria-live="polite">{articles.length} {articles.length === 1 ? 'guide' : 'guides'}</div>
        {articles.length ? <div className="isp-help-articles">{articles.map((article) => (
          <details className="isp-card isp-help-article" id={article.id} key={article.id}>
            <summary><span><small>{article.topic}</small><strong>{article.title}</strong></span></summary>
            <p>{article.body}</p>
          </details>
        ))}</div> : <p className="isp-support-empty">No guides match that search. Try another term or <Link to="/support">contact workspace support</Link>.</p>}
        <div className="isp-help-contact"><div><h3>Need help with your workspace?</h3><p>Submit a support ticket and check announcements from your business support page.</p></div><Link className="isp-button isp-button--quiet" to="/support">Go to support →</Link></div>
        <footer className="isp-footer"><span>POS.IMARA · Help centre</span><span>Guidance reflects current application behavior</span></footer>
      </div>
    </main>
  );
}

export default HelpCentre;
