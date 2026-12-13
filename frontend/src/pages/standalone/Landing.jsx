import { useState } from 'react';
import {
  ArrowDownRight,
  ArrowRight,
  BarChart3,
  Boxes,
  Check,
  ChevronDown,
  CircleDollarSign,
  CreditCard,
  LayoutDashboard,
  Package,
  ReceiptText,
  ScanLine,
  ShoppingCart,
  Store,
  Users,
} from 'lucide-react';
import { PublicStyles } from '../../PublicPagesShared.jsx';
import { PublicSiteFooter, PublicSiteHeader } from '../../PublicSiteChrome.jsx';
import './public-home.css';

const previewViews = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'checkout', label: 'Point of sale', icon: ShoppingCart },
  { id: 'inventory', label: 'Inventory', icon: Boxes },
  { id: 'transactions', label: 'Transactions', icon: ReceiptText },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
];

const features = [
  {
    icon: ShoppingCart,
    title: 'Sales that stay organised',
    copy: 'Ring up a sale, keep a clear transaction record, and get on with serving the next customer.',
  },
  {
    icon: Package,
    title: 'Stock you can keep up with',
    copy: 'Keep your product list and stock levels together, with low-stock items easy to spot.',
  },
  {
    icon: BarChart3,
    title: 'A clearer view of business',
    copy: 'Turn everyday sales into straightforward reports that help you understand how business is going.',
  },
];

const steps = [
  {
    number: '01',
    icon: Store,
    title: 'Set up your shop',
    copy: 'Create your workspace and add the products you sell.',
  },
  {
    number: '02',
    icon: ScanLine,
    title: 'Start selling',
    copy: 'Record transactions and manage everyday sales.',
  },
  {
    number: '03',
    icon: BarChart3,
    title: 'Stay informed',
    copy: 'Monitor stock and review your business performance.',
  },
];

const benefits = [
  'Keep sales records in one place',
  'See which products need attention',
  'Spend less time on manual calculations',
  'Understand sales with clear reports',
  'Keep daily operations organised',
];

function ProductPreview({ activeView, onChange }) {
  const active = previewViews.find((view) => view.id === activeView) || previewViews[0];
  const ActiveIcon = active.icon;

  return (
    <div className="home-preview" aria-label="Illustrative POS.IMARA workspace preview">
      <div className="home-preview-chrome">
        <div className="home-window-controls" aria-hidden="true"><i /><i /><i /></div>
        <span>POS.IMARA <span aria-hidden="true">/</span> WORKSPACE PREVIEW</span>
        <span className="home-preview-status"><i /> Workspace</span>
      </div>
      <div className="home-preview-body">
        <aside className="home-preview-sidebar" aria-label="Preview sections">
          <div className="home-preview-brand"><span className="home-preview-mark">i.</span><span>POS.IMARA</span></div>
          <div className="home-preview-nav">
            {previewViews.map((view) => {
              const Icon = view.icon;
              return (
                <button
                  type="button"
                  key={view.id}
                  className={view.id === activeView ? 'is-active' : ''}
                  aria-pressed={view.id === activeView}
                  onClick={() => onChange(view.id)}
                >
                  <Icon size={15} strokeWidth={1.8} /><span>{view.label}</span>
                </button>
              );
            })}
          </div>
          <div className="home-preview-sidebar-foot"><Users size={14} /> Your team</div>
        </aside>
        <div className="home-preview-main">
          <div className="home-preview-topline">
            <span>Workspace <ChevronDown size={13} /></span>
            <span className="home-preview-avatar">IM</span>
          </div>
          <div className="home-preview-pagehead">
            <div><small>YOUR BUSINESS</small><h3><ActiveIcon size={18} /> {active.label}</h3></div>
            <span className="home-preview-date">Your workspace</span>
          </div>
          <div className={`home-preview-content home-preview-${activeView}`}>
            {activeView === 'overview' && (
              <>
                <div className="home-preview-metrics">
                  {[
                    ['Sales today', CircleDollarSign],
                    ['Transactions', ReceiptText],
                    ['Products in stock', Package],
                    ['Low stock', Boxes],
                  ].map(([label, Icon]) => (
                    <div className="home-preview-metric" key={label}>
                      <span><Icon size={14} /></span><small>{label}</small><strong>—</strong>
                    </div>
                  ))}
                </div>
                <div className="home-preview-panel home-preview-chart">
                  <div className="home-preview-panel-heading"><span>Sales overview</span><span>Activity appears here</span></div>
                  <div className="home-preview-chart-area" aria-hidden="true">
                    <i /><i /><i /><i />
                    <span className="home-preview-chart-placeholder">Your sales activity will appear here</span>
                  </div>
                  <div className="home-preview-chart-caption"><span>Sales trends from your records</span><span>View reports <ArrowRight size={12} /></span></div>
                </div>
              </>
            )}
            {activeView === 'checkout' && (
              <div className="home-preview-checkout">
                <div className="home-preview-panel">
                  <div className="home-preview-panel-heading"><span>Find a product</span><span><ScanLine size={13} /> Scan or search</span></div>
                  <div className="home-preview-search"><span /><i /></div>
                  <div className="home-preview-product-placeholder"><Package size={18} /><span>Your product catalogue appears here</span></div>
                </div>
                <div className="home-preview-panel home-preview-sale"><ShoppingCart size={18} /><strong>Current sale</strong><span>Add products to start a basket</span><div><span>Subtotal</span><b>—</b></div><i>Continue to checkout <ArrowRight size={12} /></i></div>
              </div>
            )}
            {activeView === 'inventory' && (
              <div className="home-preview-panel home-preview-table">
                <div className="home-preview-panel-heading"><span>Product stock</span><span><Package size={13} /> Your catalogue</span></div>
                <div className="home-preview-table-head"><span>Product</span><span>SKU</span><span>Price</span><span>Available</span></div>
                <div className="home-preview-table-empty"><Boxes size={18} /><span>Product details and stock levels in one view</span></div>
              </div>
            )}
            {activeView === 'transactions' && (
              <div className="home-preview-panel home-preview-table">
                <div className="home-preview-panel-heading"><span>Sales records</span><span><ReceiptText size={13} /> Your transactions</span></div>
                <div className="home-preview-table-head"><span>Transaction</span><span>Customer</span><span>Date</span><span>Status</span></div>
                <div className="home-preview-table-empty"><ReceiptText size={18} /><span>Completed sales stay easy to find</span></div>
              </div>
            )}
            {activeView === 'reports' && (
              <div className="home-preview-panel home-preview-chart home-preview-report">
                <div className="home-preview-panel-heading"><span>Sales performance</span><span><BarChart3 size={13} /> Business reports</span></div>
                <div className="home-preview-report-total"><small>SALES OVERVIEW</small><strong>Understand your numbers</strong></div>
                <div className="home-preview-chart-area" aria-hidden="true">
                  <i /><i /><i /><i />
                  <span className="home-preview-chart-placeholder">Your sales activity will appear here</span>
                </div>
                <div className="home-preview-chart-caption"><span>Clear reporting from recorded sales</span><span><CreditCard size={12} /> Transactions</span></div>
              </div>
            )}
          </div>
          <p className="home-preview-disclaimer">Illustrative interface. Your workspace shows your business data.</p>
        </div>
      </div>
    </div>
  );
}

export function Landing() {
  const [activeView, setActiveView] = useState('overview');

  return (
    <div className="imara-public public-home">
      <PublicStyles />
      <PublicSiteHeader />
      <main>
        <section className="home-hero">
          <div className="home-container home-hero-grid">
            <div className="home-hero-copy">
              <p className="home-eyebrow"><span /> SMARTER RETAIL. SIMPLER BUSINESS.</p>
              <h1>Your shop. Your sales. Your business, <em>under control.</em></h1>
              <p className="home-hero-description">Manage sales, track inventory and understand your business performance—all from one simple platform.</p>
              <div className="home-hero-actions">
                <a className="home-button home-button-primary" href="/register">Get started <ArrowRight size={16} /></a>
                <a className="home-button home-button-secondary" href="#features">Explore features <ArrowDownRight size={16} /></a>
              </div>
              <p className="home-hero-note"><Check size={15} /> Everything you need to keep your business organised.</p>
            </div>
            <ProductPreview activeView={activeView} onChange={setActiveView} />
          </div>
        </section>

        <section className="home-features home-section" id="features">
          <div className="home-container">
            <div className="home-section-heading">
              <p className="home-eyebrow"><span /> ONE CLEARER WAY TO WORK</p>
              <h2>Everything your shop needs.<br /><em>In one place.</em></h2>
              <p>Bring daily sales, stock and business records into one easy-to-follow workspace.</p>
            </div>
            <div className="home-feature-grid">
              {features.map(({ icon: Icon, title, copy }, index) => (
                <article className="home-feature-card" key={title}>
                  <div className="home-feature-top"><span className="home-feature-icon"><Icon size={19} strokeWidth={1.8} /></span><span>0{index + 1}</span></div>
                  <h3>{title}</h3><p>{copy}</p>
                  <a href="/register" aria-label={`Get started with ${title}`}>Bring it together <ArrowRight size={14} /></a>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="home-showcase home-section" aria-labelledby="home-showcase-title">
          <div className="home-container">
            <div className="home-showcase-heading">
              <div><p className="home-eyebrow"><span /> MADE FOR YOUR EVERYDAY</p><h2 id="home-showcase-title">See the whole business.<br /><em>Move through the day.</em></h2></div>
              <p>One workspace for the jobs you do every day—from the first sale to the end-of-day review.</p>
            </div>
            <div className="home-showcase-tabs" role="tablist" aria-label="Workspace previews">
              {previewViews.map(({ id, label, icon: Icon }) => (
                <button type="button" role="tab" id={`preview-tab-${id}`} aria-selected={activeView === id} aria-controls="workspace-preview" key={id} onClick={() => setActiveView(id)}>
                  <Icon size={15} />{label}
                </button>
              ))}
            </div>
            <div id="workspace-preview" role="tabpanel" aria-labelledby={`preview-tab-${activeView}`}>
              <ProductPreview activeView={activeView} onChange={setActiveView} />
            </div>
          </div>
        </section>

        <section className="home-how home-section" id="how-it-works">
          <div className="home-container">
            <div className="home-section-heading">
              <p className="home-eyebrow"><span /> SIMPLE FROM THE START</p>
              <h2>Up and running in<br /><em>three simple steps.</em></h2>
            </div>
            <div className="home-steps">
              {steps.map(({ number, icon: Icon, title, copy }) => (
                <article className="home-step" key={number}>
                  <div className="home-step-top"><span>{number}</span><Icon size={19} strokeWidth={1.8} /></div>
                  <h3>{title}</h3><p>{copy}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="home-benefits home-section">
          <div className="home-container home-benefits-grid">
            <div><p className="home-eyebrow"><span /> MORE TIME FOR YOUR BUSINESS</p><h2>Spend less time managing records. <em>More time growing your business.</em></h2><p>Keep the everyday details in order, so you can focus on the people and work that move your shop forward.</p></div>
            <ul>{benefits.map((benefit) => <li key={benefit}><Check size={16} />{benefit}</li>)}</ul>
          </div>
        </section>

        <section className="home-final">
          <div className="home-container home-final-inner">
            <div><p className="home-eyebrow"><span /> YOUR BUSINESS, IN FOCUS</p><h2>Ready to take better control of your business?</h2><p>Give your shop a simpler way to manage sales, inventory and everyday operations.</p></div>
            <a className="home-button home-button-primary" href="/register">Create your account <ArrowRight size={16} /></a>
          </div>
        </section>
      </main>
      <PublicSiteFooter />
    </div>
  );
}

export default Landing;
