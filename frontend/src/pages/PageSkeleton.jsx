import { useLocation } from 'react-router-dom';
import './page-skeleton.css';

const pageDefinitions = [
  { pattern: /^\/$/, title: 'Home', variant: 'marketing' },
  { pattern: /^\/about$/, title: 'Our story', variant: 'article' },
  { pattern: /^\/pricing$/, title: 'Pricing', variant: 'pricing' },
  { pattern: /^\/contact$/, title: 'Contact', variant: 'contact' },
  { pattern: /^\/login$/, title: 'Sign in', variant: 'auth' },
  { pattern: /^\/register$/, title: 'Create account', variant: 'auth' },
  { pattern: /^\/forgot-password$/, title: 'Password recovery', variant: 'auth' },
  { pattern: /^\/reset-password$/, title: 'Password reset', variant: 'auth' },
  { pattern: /^\/(?:verify-email|email-verification)$/, title: 'Email verification', variant: 'auth' },
  { pattern: /^\/dashboard$/, title: 'Dashboard', variant: 'dashboard' },
  { pattern: /^\/pos$/, title: 'Point of sale', variant: 'pos' },
  { pattern: /^\/checkout$/, title: 'Checkout', variant: 'checkout' },
  { pattern: /^\/(?:payment|qr-payment|payment-confirmation)$/, title: 'Payment', variant: 'payment' },
  { pattern: /^\/orders\/[^/]+$/, title: 'Order details', variant: 'detail' },
  { pattern: /^\/orders$/, title: 'Orders', variant: 'table' },
  { pattern: /^\/products\/new$/, title: 'Add product', variant: 'form' },
  { pattern: /^\/products\/import$/, title: 'Import products', variant: 'form' },
  { pattern: /^\/products\/[^/]+\/edit$/, title: 'Edit product', variant: 'form' },
  { pattern: /^\/products\/[^/]+$/, title: 'Product details', variant: 'detail' },
  { pattern: /^\/(?:products|categories|product-variations|barcodes)$/, title: 'Product catalogue', variant: 'table' },
  { pattern: /^\/inventory\/adjustment$/, title: 'Stock adjustment', variant: 'form' },
  { pattern: /^\/inventory\/damaged$/, title: 'Damaged products', variant: 'exception' },
  { pattern: /^\/inventory\/returns$/, title: 'Returns', variant: 'return' },
  { pattern: /^\/inventory\/transfers$/, title: 'Stock transfers', variant: 'transfer' },
  { pattern: /^\/inventory(?:\/(?:history|low-stock))?$/, title: 'Inventory', variant: 'table' },
  { pattern: /^\/customers\/new$/, title: 'Add customer', variant: 'form' },
  { pattern: /^\/customers\/[^/]+\/history$/, title: 'Customer purchase history', variant: 'table' },
  { pattern: /^\/customers\/[^/]+$/, title: 'Customer details', variant: 'detail' },
  { pattern: /^\/customers$/, title: 'Customers', variant: 'table' },
  { pattern: /^\/suppliers$/, title: 'Suppliers', variant: 'table' },
  { pattern: /^\/purchases\/new$/, title: 'Create purchase order', variant: 'form' },
  { pattern: /^\/purchases\/[^/]+$/, title: 'Purchase order details', variant: 'detail' },
  { pattern: /^\/purchases$/, title: 'Purchases', variant: 'table' },
  { pattern: /^\/receipts\/settings$/, title: 'Receipt settings', variant: 'settings' },
  { pattern: /^\/receipts\/[^/]+\/preview$/, title: 'Receipt preview', variant: 'receipt' },
  { pattern: /^\/receipts\/[^/]+$/, title: 'Receipt details', variant: 'detail' },
  { pattern: /^\/receipts$/, title: 'Receipts', variant: 'table' },
  { pattern: /^\/staff\/new$/, title: 'Add staff member', variant: 'form' },
  { pattern: /^\/staff\/roles$/, title: 'Roles and permissions', variant: 'settings' },
  { pattern: /^\/staff\/activity$/, title: 'Activity log', variant: 'table' },
  { pattern: /^\/staff\/[^/]+$/, title: 'Staff details', variant: 'detail' },
  { pattern: /^\/staff$/, title: 'Staff', variant: 'table' },
  { pattern: /^\/branches\/new$/, title: 'Add branch', variant: 'form' },
  { pattern: /^\/branches\/[^/]+\/(?:sales|inventory)$/, title: 'Branch operations', variant: 'report' },
  { pattern: /^\/branches\/[^/]+$/, title: 'Branch details', variant: 'detail' },
  { pattern: /^\/branches$/, title: 'Branches', variant: 'table' },
  { pattern: /^\/reports(?:\/.*)?$/, title: 'Business report', variant: 'report' },
  { pattern: /^\/transactions\/details$/, title: 'Transaction details', variant: 'detail' },
  { pattern: /^\/transactions\/[^/]+$/, title: 'Transaction', variant: 'detail' },
  { pattern: /^\/transactions$/, title: 'Transactions', variant: 'table' },
  { pattern: /^\/refunds\/details$/, title: 'Refund details', variant: 'detail' },
  { pattern: /^\/refunds\/[^/]+$/, title: 'Refund', variant: 'detail' },
  { pattern: /^\/refunds$/, title: 'Refunds', variant: 'table' },
  { pattern: /^\/settings\/payments$/, title: 'Payment settings', variant: 'settings' },
  { pattern: /^\/settings\/(?:business|profile)$/, title: 'Profile settings', variant: 'settings' },
  { pattern: /^\/settings(?:\/(?:tax|discounts|currency|notifications|security))?$/, title: 'Workspace settings', variant: 'settings' },
  { pattern: /^\/(?:subscription|billing\/history)$/, title: 'Subscription and billing', variant: 'settings' },
  { pattern: /^\/integrations\/(?:connect-store|woocommerce|api-webhooks|synchronization-history|[^/]+)$/, title: 'Integration', variant: 'integration' },
  { pattern: /^\/integrations$/, title: 'Integrations', variant: 'integration' },
  { pattern: /^\/offline\/(?:sales|synchronization|sync-errors)$/, title: 'Offline operations', variant: 'table' },
  { pattern: /^\/help$/, title: 'Help centre', variant: 'help' },
  { pattern: /^\/support\/contact$/, title: 'Contact support', variant: 'contact' },
  { pattern: /^\/support$/, title: 'Support', variant: 'help' },
  { pattern: /^\/faq$/, title: 'Frequently asked questions', variant: 'article' },
  { pattern: /^\/(?:privacy|terms)$/, title: 'Information', variant: 'article' },
];

function getPageDefinition(pathname) {
  return pageDefinitions.find(({ pattern }) => pattern.test(pathname))
    || { title: 'Page', variant: 'article' };
}

function Bar({ className = '' }) {
  return <i className={`page-skeleton-bar ${className}`} aria-hidden="true" />;
}

function HeaderSkeleton({ publicPage = false }) {
  return (
    <header className={publicPage ? 'page-skeleton-public-header' : 'page-skeleton-topbar'}>
      {publicPage
        ? <><div className="page-skeleton-public-brand"><i /><Bar className="brand-word" /></div><div className="page-skeleton-public-nav"><Bar /><Bar /><Bar /><Bar className="nav-action" /></div></>
        : <><Bar className="crumb" /><span><Bar className="help" /><Bar className="avatar" /></span></>}
    </header>
  );
}

function PublicSkeleton({ variant }) {
  if (variant === 'auth') {
    return (
      <div className="page-skeleton page-skeleton--auth" aria-hidden="true">
        <aside className="page-skeleton-auth-art">
          <div className="page-skeleton-public-brand"><i /><Bar className="brand-word" /></div>
          <div className="page-skeleton-auth-message"><Bar className="eyebrow" /><Bar className="display-line" /><Bar className="display-line short" /><Bar className="description" /><Bar className="description medium" /></div>
          <div className="page-skeleton-auth-ledger"><Bar /><Bar /><Bar /><Bar /></div>
        </aside>
        <main className="page-skeleton-auth-form">
          <Bar className="back-link" /><Bar className="eyebrow" /><Bar className="form-title" /><Bar className="description medium" />
          <div className="page-skeleton-auth-fields"><Bar /><Bar />{variant === 'auth' && <Bar className="field-short" />}<Bar className="submit" /></div>
          <Bar className="form-foot" />
        </main>
      </div>
    );
  }

  return (
    <div className={`page-skeleton page-skeleton--public page-skeleton--${variant}`} aria-hidden="true">
      <HeaderSkeleton publicPage />
      {variant === 'pricing' ? (
        <main className="page-skeleton-public-content pricing">
          <section className="page-skeleton-public-heading"><Bar className="eyebrow" /><Bar className="display-line" /><Bar className="display-line short" /><Bar className="description" /></section>
          <section className="page-skeleton-plan-grid">{[0, 1, 2].map((item) => <article key={item}><Bar className="eyebrow" /><Bar className="plan-title" /><Bar className="description" /><Bar className="price" /><Bar className="description medium" /><div>{[0, 1, 2, 3].map((line) => <Bar key={line} />)}</div><Bar className="submit" /></article>)}</section>
        </main>
      ) : variant === 'contact' ? (
        <main className="page-skeleton-public-content contact">
          <section className="page-skeleton-public-heading"><Bar className="eyebrow" /><Bar className="display-line" /><Bar className="display-line short" /><Bar className="description" /><Bar className="contact-address" /></section>
          <section className="page-skeleton-contact-form"><Bar className="eyebrow" /><Bar className="form-title" />{[0, 1, 2, 3].map((item) => <Bar className={item === 3 ? 'input textarea' : 'input'} key={item} />)}<Bar className="submit" /></section>
        </main>
      ) : variant === 'article' ? (
        <main className="page-skeleton-public-content article">
          <section className="page-skeleton-public-heading"><Bar className="eyebrow" /><Bar className="display-line" /><Bar className="display-line short" /><Bar className="description" /></section>
          <section className="page-skeleton-article-grid"><div>{[0, 1, 2, 3, 4].map((item) => <article key={item}><Bar className="article-heading" /><Bar /><Bar /><Bar className="medium" /></article>)}</div><aside><Bar /><Bar /><Bar className="medium" /></aside></section>
        </main>
      ) : variant === 'help' ? (
        <main className="page-skeleton-public-content help">
          <section className="page-skeleton-public-heading"><Bar className="eyebrow" /><Bar className="display-line" /><Bar className="display-line short" /><Bar className="description" /></section>
          <section className="page-skeleton-help-grid">{[0, 1, 2, 3, 4, 5].map((item) => <article key={item}><Bar className="help-icon" /><Bar className="plan-title" /><Bar className="description" /><Bar className="description medium" /></article>)}</section>
        </main>
      ) : (
        <main className="page-skeleton-public-content marketing">
          <section className="page-skeleton-marketing-hero"><div><Bar className="eyebrow" /><Bar className="display-line" /><Bar className="display-line" /><Bar className="display-line short" /><Bar className="description" /><Bar className="description medium" /><Bar className="submit" /></div><div className="page-skeleton-marketing-preview"><Bar className="preview-head" /><Bar className="preview-total" /><div>{[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((item) => <i key={item} />)}</div><Bar className="preview-foot" /></div></section>
          <section className="page-skeleton-feature-strip">{[0, 1, 2].map((item) => <article key={item}><Bar className="eyebrow" /><Bar className="plan-title" /><Bar className="description" /></article>)}</section>
        </main>
      )}
    </div>
  );
}

function WorkspaceSkeleton({ variant }) {
  return (
    <div className={`page-skeleton page-skeleton--workspace page-skeleton--${variant}`} aria-hidden="true">
      <aside className="page-skeleton-sidebar">
        <div className="page-skeleton-brand"><i /><span><Bar /><Bar className="brand-sub" /></span></div>
        <div className="page-skeleton-quick" />
        <div className="page-skeleton-navigation">{[0, 1, 2, 3, 4, 5, 6, 7].map((item) => <Bar key={item} />)}</div>
        <div className="page-skeleton-sidebar-foot"><Bar /><Bar /></div>
      </aside>
      <div className="page-skeleton-main">
        <HeaderSkeleton />
        <main className="page-skeleton-content">
          <div className="page-skeleton-heading"><span><Bar className="eyebrow" /><Bar className="page-title" /><Bar className="description" /></span><Bar className="heading-action" /></div>
          {variant === 'dashboard' && <DashboardBody />}
          {variant === 'pos' && <PosBody />}
          {variant === 'checkout' && <CheckoutBody />}
          {variant === 'payment' && <PaymentBody />}
          {variant === 'table' && <TableBody />}
          {variant === 'report' && <ReportBody />}
          {variant === 'form' && <FormBody />}
          {variant === 'detail' && <DetailBody />}
          {variant === 'receipt' && <ReceiptBody />}
          {variant === 'settings' && <SettingsBody />}
          {variant === 'integration' && <IntegrationBody />}
          {variant === 'exception' && <ExceptionBody />}
          {variant === 'return' && <ReturnBody />}
          {variant === 'transfer' && <TransferBody />}
        </main>
      </div>
    </div>
  );
}

function DashboardBody() {
  return <>
    <section className="page-skeleton-metrics">{[0, 1, 2, 3].map((item) => <article key={item}><Bar /><Bar className="metric-value" /><Bar className="description" /></article>)}</section>
    <section className="page-skeleton-dashboard-grid"><article><PanelHeading /><div className="page-skeleton-chart">{[0, 1, 2, 3, 4, 5, 6].map((item) => <i key={item} />)}</div></article><article><PanelHeading /><ListRows count={5} /></article></section>
    <section className="page-skeleton-two-column"><article><PanelHeading /><ListRows count={3} /></article><article><PanelHeading /><ListRows count={3} /></article></section>
  </>;
}

function PosBody() {
  return <section className="page-skeleton-pos"><div className="page-skeleton-pos-catalog"><div className="page-skeleton-toolbar"><Bar className="search" /><Bar className="filter" /><Bar className="filter" /><Bar className="filter" /></div><div className="page-skeleton-product-grid">{[0, 1, 2, 3, 4, 5, 6, 7].map((item) => <article key={item}><Bar className="product-tile-icon" /><Bar /><Bar className="description" /><Bar className="price" /></article>)}</div></div><aside className="page-skeleton-cart"><PanelHeading /><ListRows count={4} /><div className="page-skeleton-cart-total"><Bar /><Bar /></div><Bar className="submit" /></aside></section>;
}

function CheckoutBody() {
  return <section className="page-skeleton-checkout"><article><PanelHeading /><ListRows count={4} /><Bar className="input" /><Bar className="input" /><Bar className="input" /></article><aside><PanelHeading /><ListRows count={3} /><div className="page-skeleton-cart-total"><Bar /><Bar /></div><Bar className="submit" /></aside></section>;
}

function PaymentBody() {
  return <section className="page-skeleton-payment"><div className="page-skeleton-payment-symbol" /><Bar className="eyebrow" /><Bar className="payment-title" /><Bar className="description" /><Bar className="payment-amount" /><Bar className="payment-reference" /><Bar className="submit" /><Bar className="form-foot" /></section>;
}

function TableBody() {
  return <><section className="page-skeleton-table-tools"><Bar className="search" /><Bar className="filter" /><Bar className="heading-action" /></section><section className="page-skeleton-table"><div className="page-skeleton-table-head">{[0, 1, 2, 3, 4, 5].map((item) => <Bar key={item} />)}</div>{[0, 1, 2, 3, 4, 5, 6].map((row) => <div className="page-skeleton-table-row" key={row}>{[0, 1, 2, 3, 4, 5].map((item) => <Bar key={item} />)}</div>)}</section></>;
}

function ReportBody() {
  return <><section className="page-skeleton-metrics report-metrics">{[0, 1, 2, 3].map((item) => <article key={item}><Bar /><Bar className="metric-value" /><Bar className="description" /></article>)}</section><section className="page-skeleton-report-grid"><article><PanelHeading /><div className="page-skeleton-chart">{[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((item) => <i key={item} />)}</div></article><article><PanelHeading /><div className="page-skeleton-donut" /></article><article><PanelHeading /><ListRows count={4} /></article></section></>;
}

function FormBody() {
  return <section className="page-skeleton-form-layout"><article><div className="page-skeleton-form-grid">{[0, 1, 2, 3, 4, 5].map((item) => <div key={item}><Bar className="field-label" /><Bar className="input" /></div>)}<div className="wide"><Bar className="field-label" /><Bar className="textarea" /></div></div><div className="page-skeleton-form-actions"><Bar className="filter" /><Bar className="submit" /></div></article><aside><PanelHeading /><Bar /><Bar /><Bar className="description" /></aside></section>;
}

function DetailBody() {
  return <><section className="page-skeleton-detail-summary"><article><Bar className="eyebrow" /><Bar className="metric-value" /><Bar className="description" /></article><article><Bar className="eyebrow" /><Bar className="metric-value" /><Bar className="description" /></article><article><Bar className="eyebrow" /><Bar className="metric-value" /><Bar className="description" /></article></section><section className="page-skeleton-detail-grid"><article><PanelHeading /><ListRows count={5} /></article><aside><PanelHeading /><ListRows count={4} /></aside></section></>;
}

function ReceiptBody() {
  return <section className="page-skeleton-receipt"><div className="page-skeleton-receipt-paper"><Bar className="receipt-brand" /><Bar className="receipt-meta" /><div className="page-skeleton-receipt-rule" /><ListRows count={5} /><div className="page-skeleton-receipt-rule" /><Bar className="receipt-total" /><Bar className="receipt-foot" /></div><aside><PanelHeading /><Bar className="filter" /><Bar className="filter" /><Bar className="submit" /></aside></section>;
}

function SettingsBody() {
  return <section className="page-skeleton-settings"><nav>{[0, 1, 2, 3, 4].map((item) => <Bar key={item} />)}</nav><article><PanelHeading /><div className="page-skeleton-settings-grid">{[0, 1, 2, 3].map((item) => <div key={item}><Bar className="field-label" /><Bar className="input" /></div>)}</div><div className="page-skeleton-settings-row"><Bar /><Bar /><Bar className="medium" /></div><div className="page-skeleton-form-actions"><Bar className="submit" /></div></article></section>;
}

function IntegrationBody() {
  return <><section className="page-skeleton-integration-intro"><div><Bar className="integration-mark" /><Bar className="description" /><Bar className="description medium" /></div><Bar className="heading-action" /></section><section className="page-skeleton-integration-grid">{[0, 1, 2].map((item) => <article key={item}><Bar className="integration-mark" /><Bar className="plan-title" /><Bar /><Bar className="description medium" /><Bar className="filter" /></article>)}</section><section className="page-skeleton-table"><div className="page-skeleton-table-head">{[0, 1, 2, 3].map((item) => <Bar key={item} />)}</div>{[0, 1, 2].map((item) => <div className="page-skeleton-table-row" key={item}>{[0, 1, 2, 3].map((cell) => <Bar key={cell} />)}</div>)}</section></>;
}

function ExceptionBody() {
  return <section className="page-skeleton-notice-split"><article><Bar className="eyebrow" /><Bar className="notice-value" /><Bar className="panel-title" /><Bar className="description" /><Bar className="description medium" /></article><aside><Bar className="notice-icon" /><Bar className="panel-title" /><Bar className="description" /><Bar className="description medium" /><Bar className="notice-reference" /></aside></section>;
}

function ReturnBody() {
  return <><section className="page-skeleton-return-banner"><Bar className="eyebrow" /><Bar className="page-title" /><Bar className="description" /><Bar className="description medium" /></section><section className="page-skeleton-return-tiles">{[0, 1, 2].map((item) => <article key={item}><Bar className="eyebrow" /><Bar className="panel-title" /><Bar className="description" /></article>)}</section></>;
}

function TransferBody() {
  return <section className="page-skeleton-notice-split"><article><Bar className="panel-title" /><Bar className="empty-state" /><div className="page-skeleton-transfer-tabs"><Bar /><Bar /><Bar /></div></article><aside><Bar className="notice-icon" /><Bar className="panel-title" /><Bar className="description" /><Bar className="description medium" /><Bar className="notice-reference" /></aside></section>;
}

function PanelHeading() {
  return <header className="page-skeleton-panel-heading"><Bar className="eyebrow" /><Bar className="panel-title" /><Bar className="description" /></header>;
}

function ListRows({ count }) {
  return <div className="page-skeleton-rows">{Array.from({ length: count }, (_, index) => <div key={index}><Bar /><Bar className="row-detail" /><Bar className="row-value" /></div>)}</div>;
}

export default function PageSkeleton() {
  const { pathname } = useLocation();
  const page = getPageDefinition(pathname);
  const isPublic = ['marketing', 'article', 'pricing', 'contact', 'help', 'auth'].includes(page.variant);

  return (
    <div role="status">
      <span className="page-skeleton-announcement">Loading {page.title}…</span>
      {isPublic ? <PublicSkeleton variant={page.variant} /> : <WorkspaceSkeleton variant={page.variant} />}
    </div>
  );
}
