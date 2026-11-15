import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity, ArrowDownRight, ArrowRight, Boxes, Building2, Check,
  ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Command, CreditCard,
  FileClock, Gauge, LayoutDashboard, LifeBuoy, LoaderCircle, LockKeyhole,
  LogOut, MapPinned, Menu, Package, Search, Settings2, Shield, ShieldCheck,
  TicketCheck, Users, WalletCards, X,
} from 'lucide-react';
import './admin.css';

const TOKEN_KEY = 'posimara-platform-admin-token';
const API = '/api/platform-admin';
const TODAY = new Date();
const DASHBOARD_DATE = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(TODAY).toUpperCase();
const SHORT_DATE = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'short', day: 'numeric' }).format(TODAY).toUpperCase();

const navigation = [
  {
    label: 'Overview',
    links: [
      { title: 'Platform overview', path: '/admin', icon: LayoutDashboard, kind: 'overview' },
      { title: 'Sales overview', path: '/admin/sales', icon: Gauge, endpoint: '/operations/summary', kind: 'summary' },
    ],
  },
  {
    label: 'Customers',
    links: [
      { title: 'Businesses', path: '/admin/businesses', icon: Building2, endpoint: '/businesses', kind: 'businesses' },
      { title: 'All users', path: '/admin/users', icon: Users, endpoint: '/users', kind: 'users' },
      { title: 'Locations & branches', path: '/admin/locations', icon: MapPinned, endpoint: '/branches', kind: 'branches' },
    ],
  },
  {
    label: 'Operations',
    links: [
      { title: 'Orders', path: '/admin/orders', icon: FileClock, endpoint: '/operations/orders', kind: 'orders' },
      { title: 'Transactions', path: '/admin/transactions', icon: CreditCard, endpoint: '/operations/payments', kind: 'payments' },
      { title: 'Refunds', path: '/admin/refunds', icon: ArrowDownRight, endpoint: '/operations/refunds', kind: 'refunds' },
      { title: 'Products', path: '/admin/products', icon: Package, endpoint: '/operations/products', kind: 'products' },
      { title: 'Inventory', path: '/admin/inventory', icon: Boxes, endpoint: '/operations/inventory', kind: 'inventory' },
      { title: 'Customers', path: '/admin/customers', icon: Users, unsupported: 'The current database API has no global customer directory.' },
      { title: 'Stock transfers', path: '/admin/transfers', icon: ArrowRight, unsupported: 'Global stock-transfer monitoring is not available in the platform API yet.' },
      { title: 'QR payments', path: '/admin/qr-payments', icon: WalletCards, endpoint: '/operations/payments', kind: 'payments', filters: { q: 'qr' } },
    ],
  },
  {
    label: 'Platform control',
    links: [
      { title: 'Feature access', path: '/admin/features', icon: ShieldCheck, kind: 'features' },
      { title: 'Subscription plans', path: '/admin/plans', icon: WalletCards, unsupported: 'Plan data is unavailable because no subscription-plan schema exists.' },
      { title: 'Business subscriptions', path: '/admin/subscriptions', icon: CreditCard, unsupported: 'Subscription data is unavailable because no subscription schema exists.' },
      { title: 'Revenue & billing', path: '/admin/revenue', icon: WalletCards, unsupported: 'Subscription revenue and invoices are not stored in the current database.' },
    ],
  },
  {
    label: 'Security & system',
    links: [
      { title: 'Admin roles', path: '/admin/roles', icon: Shield, unsupported: 'Platform-admin role management is not available; platform admins are provisioned out-of-band.' },
      { title: 'Activity & audit', path: '/admin/audit', icon: FileClock, endpoint: '/audit', kind: 'audit' },
      { title: 'Security & sessions', path: '/admin/security', icon: LockKeyhole, unsupported: 'Tenant login history and device sessions are not available in the current schema.' },
      { title: 'API & integrations', path: '/admin/integrations', icon: Command, unsupported: 'Global integration credentials and webhooks are not available in the platform API.' },
      { title: 'System health', path: '/admin/health', icon: Activity, kind: 'health' },
      { title: 'Offline sync', path: '/admin/offline', icon: Activity, unsupported: 'Cross-business offline-sync monitoring is not available in the platform API.' },
    ],
  },
  {
    label: 'Support & configuration',
    links: [
      { title: 'Support tickets', path: '/admin/support', icon: LifeBuoy, endpoint: '/support/tickets', kind: 'support' },
      { title: 'Announcements', path: '/admin/announcements', icon: TicketCheck, endpoint: '/announcements', kind: 'announcements' },
      { title: 'Platform settings', path: '/admin/settings', icon: Settings2, unsupported: 'Global settings are not available; current settings are tenant-scoped.' },
    ],
  },
];

const allLinks = navigation.flatMap((section) => section.links);

const columns = {
  businesses: [
    { key: 'name', label: 'Business', primary: true },
    { key: 'email', label: 'Contact' },
    { key: 'user_count', label: 'Users', numeric: true },
    { key: 'branch_count', label: 'Locations', numeric: true },
    { key: 'order_count', label: 'Orders', numeric: true },
    { key: 'created_at', label: 'Registered', date: true },
  ],
  users: [
    { key: 'name', label: 'User', primary: true },
    { key: 'email', label: 'Email' },
    { key: 'business_name', label: 'Business' },
    { key: 'role', label: 'Role' },
    { key: 'status', label: 'Status', badge: true },
    { key: 'created_at', label: 'Joined', date: true },
  ],
  branches: [
    { key: 'name', label: 'Location', primary: true },
    { key: 'business_name', label: 'Business' },
    { key: 'address', label: 'Address' },
    { key: 'order_count', label: 'Orders', numeric: true },
    { key: 'product_count', label: 'Products', numeric: true },
    { key: 'is_active', label: 'Status', active: true },
  ],
  orders: [
    { key: 'order_number', label: 'Order', primary: true },
    { key: 'business_name', label: 'Business' },
    { key: 'branch_name', label: 'Location' },
    { key: 'total', label: 'Total', money: true, numeric: true },
    { key: 'payment_status', label: 'Payment', badge: true },
    { key: 'fulfilment_status', label: 'Fulfilment', badge: true },
    { key: 'created_at', label: 'Date', date: true },
  ],
  payments: [
    { key: 'reference', label: 'Reference', primary: true },
    { key: 'business_name', label: 'Business' },
    { key: 'order_number', label: 'Order' },
    { key: 'provider', label: 'Provider' },
    { key: 'method', label: 'Method' },
    { key: 'amount', label: 'Amount', money: true, numeric: true },
    { key: 'status', label: 'Status', badge: true },
    { key: 'created_at', label: 'Date', date: true },
  ],
  refunds: [
    { key: 'order_number', label: 'Order', primary: true },
    { key: 'business_name', label: 'Business' },
    { key: 'reason', label: 'Reason' },
    { key: 'amount', label: 'Amount', money: true, numeric: true },
    { key: 'status', label: 'Status', badge: true },
    { key: 'created_at', label: 'Requested', date: true },
  ],
  products: [
    { key: 'name', label: 'Product', primary: true },
    { key: 'sku', label: 'SKU' },
    { key: 'business_name', label: 'Business' },
    { key: 'branch_name', label: 'Location' },
    { key: 'selling_price', label: 'Price', money: true, numeric: true },
    { key: 'quantity', label: 'Stock', numeric: true },
    { key: 'status', label: 'Status', badge: true },
  ],
  inventory: [
    { key: 'product_name', label: 'Product', primary: true },
    { key: 'sku', label: 'SKU' },
    { key: 'business_name', label: 'Business' },
    { key: 'branch_name', label: 'Location' },
    { key: 'quantity', label: 'On hand', numeric: true },
    { key: 'reserved', label: 'Reserved', numeric: true },
    { key: 'available_quantity', label: 'Available', numeric: true },
    { key: 'updated_at', label: 'Updated', date: true },
  ],
  audit: [
    { key: 'action', label: 'Action', primary: true },
    { key: 'admin_email', label: 'Administrator' },
    { key: 'target_type', label: 'Target' },
    { key: 'target_id', label: 'Target ID' },
    { key: 'created_at', label: 'Time', date: true },
  ],
  announcements: [
    { key: 'title', label: 'Announcement', primary: true },
    { key: 'business_name', label: 'Business' },
    { key: 'created_at', label: 'Created', date: true },
  ],
  support: [
    { key: 'subject', label: 'Ticket', primary: true },
    { key: 'business_name', label: 'Business' },
    { key: 'user_name', label: 'From' },
    { key: 'status', label: 'Status', badge: true },
    { key: 'updated_at', label: 'Updated', date: true },
  ],
};

const copy = {
  overview: { title: 'Platform overview', eyebrow: 'Control room', description: 'A clear view of the businesses, people and transactions moving through IMARA.' },
  summary: { title: 'Sales overview', eyebrow: 'Operations', description: 'Platform-wide volume and payment activity, sourced from recorded business transactions.' },
  businesses: { title: 'Businesses', eyebrow: 'Customer directory', description: 'Every business registered on the platform, with its current footprint.' },
  users: { title: 'All users', eyebrow: 'Customer directory', description: 'People and account roles across the businesses on IMARA.' },
  branches: { title: 'Locations & branches', eyebrow: 'Customer directory', description: 'Physical locations linked to registered businesses.' },
  orders: { title: 'Sales & orders', eyebrow: 'Operations', description: 'Orders and fulfillment activity across every business.' },
  payments: { title: 'Transactions', eyebrow: 'Operations', description: 'Recorded payment references, methods and statuses.' },
  refunds: { title: 'Refunds', eyebrow: 'Operations', description: 'Refund activity and status across the platform.' },
  products: { title: 'Products & catalogues', eyebrow: 'Operations', description: 'Products registered across businesses and their locations.' },
  inventory: { title: 'Inventory monitoring', eyebrow: 'Operations', description: 'On-hand, reserved and available stock recorded by branch.' },
  features: { title: 'Feature access', eyebrow: 'Platform control', description: 'Manage backend-enforced entitlements with scope, expiry and an audit reason.' },
  audit: { title: 'Activity & audit', eyebrow: 'Security & system', description: 'A record of internal platform-admin actions.' },
  support: { title: 'Support tickets', eyebrow: 'Support', description: 'Review and respond to customer support requests.' },
  announcements: { title: 'Announcements', eyebrow: 'Support', description: 'View current tenant announcements. Publishing is not available here.' },
  health: { title: 'System health', eyebrow: 'Security & system', description: 'Backend database connectivity and service availability.' },
};

const formatNumber = (value) => new Intl.NumberFormat('en').format(Number(value) || 0);
const formatMoney = (value) => new Intl.NumberFormat('en-NG', {
  style: 'currency', currency: 'NGN', maximumFractionDigits: 2,
}).format((Number(value) || 0) / 100);
const formatDate = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en', {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(date);
};
const initials = (value = '') => value.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || 'IA';

async function request(path, token, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(payload?.message || `Request failed (${response.status})`);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

function AdminLogin({ onLogin }) {
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(location.state?.logoutError || '');

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const session = await request('/auth/login', null, {
        method: 'POST', body: JSON.stringify({ email, password }),
      });
      onLogin(session);
    } catch (loginError) {
      setError(loginError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="ia-login">
      <div className="ia-login-art" aria-hidden="true">
        <div className="ia-art-ring ia-ring-one" />
        <div className="ia-art-ring ia-ring-two" />
        <span className="ia-art-word">IMARA</span>
        <span className="ia-art-index">PLATFORM / 01</span>
      </div>
      <section className="ia-login-card">
        <a className="ia-brand" href="/" aria-label="IMARA home">
          <span className="ia-brand-mark">i.</span>
          <span><strong>IMARA</strong><small>PLATFORM ADMIN</small></span>
        </a>
        <p className="ia-eyebrow">PRIVATE WORKSPACE</p>
        <h1>Good to have<br />you <em>back.</em></h1>
        <p className="ia-login-copy">Sign in with your internal administrator account. Merchant accounts cannot access this workspace.</p>
        <form className="ia-login-form" onSubmit={submit}>
          <label>Email address<input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          {error && <p className="ia-form-error" role="alert">{error}</p>}
          <button className="ia-button ia-button-primary ia-login-submit" type="submit" disabled={busy}>
            {busy ? <LoaderCircle size={17} className="ia-spin" /> : <ShieldCheck size={17} />}
            {busy ? 'Checking credentials…' : 'Enter admin workspace'}
          </button>
        </form>
        <p className="ia-login-foot"><LockKeyhole size={14} /> 8-hour secure session · Platform admins only</p>
      </section>
    </main>
  );
}

function StatusBadge({ value }) {
  const normalized = String(value ?? 'unknown').toLowerCase().replace(/[\s-]+/g, '_');
  const positive = ['active', 'paid', 'approved', 'resolved', 'completed', 'true', '1'].includes(normalized);
  const negative = ['suspended', 'disabled', 'failed', 'rejected', 'false', '0'].includes(normalized);
  return <span className={`ia-status ${positive ? 'is-good' : negative ? 'is-bad' : 'is-neutral'}`}><i />{String(value ?? 'Unknown').replaceAll('_', ' ')}</span>;
}

function MetricCard({ label, value, note, icon: Icon, tone = 'leaf' }) {
  return (
    <article className={`ia-metric ia-tone-${tone}`}>
      <div className="ia-metric-top"><span>{label}</span><Icon size={18} strokeWidth={1.7} /></div>
      <strong>{value}</strong>
      <small>{note}</small>
    </article>
  );
}

function Overview({ token, onOpenBusinesses }) {
  const [overview, setOverview] = useState(null);
  const [recent, setRecent] = useState([]);
  const [health, setHealth] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([
      request('/overview', token),
      request('/businesses?page=1&limit=6', token),
      request('/health', token),
    ]).then(([metrics, businesses, status]) => {
      if (!active) return;
      setOverview(metrics);
      setRecent(businesses.items || []);
      setHealth(status);
      setError('');
    }).catch((loadError) => {
      if (active) setError(loadError.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [token]);

  if (loading) return <LoadingState label="Gathering platform signals" />;
  if (error) return <ErrorState message={error} />;
  if (!overview) return null;

  const cards = [
    { label: 'Registered businesses', value: overview.businesses.total, note: 'Across the platform', icon: Building2, tone: 'leaf' },
    { label: 'Active users', value: overview.users.active, note: `${formatNumber(overview.users.total)} total accounts`, icon: Users, tone: 'blue' },
    { label: 'Locations', value: overview.branches.total, note: `${formatNumber(overview.branches.active)} currently active`, icon: MapPinned, tone: 'amber' },
    { label: 'Paid sales volume', value: formatMoney(overview.orders.grossRevenueCents), note: `${formatNumber(overview.orders.paid)} paid orders`, icon: WalletCards, tone: 'rose' },
  ];

  return (
    <div className="ia-page-stack">
      <section className="ia-welcome">
        <div>
          <p className="ia-eyebrow">{DASHBOARD_DATE} <span className="ia-eyebrow-line" /></p>
          <h2>Make the big picture<br /><em>feel smaller.</em></h2>
          <p>A live read on the businesses, people and activity that make up IMARA.</p>
        </div>
        <div className="ia-welcome-aside">
          <span className="ia-orbit"><span /></span>
          <div><small>PLATFORM STATUS</small><strong><i className={health?.ok ? 'ia-live-dot' : 'ia-live-dot is-down'} />{health?.ok ? 'All systems operational' : 'Service needs attention'}</strong></div>
          <span className="ia-welcome-date">{TODAY.getDate()} <small>{TODAY.toLocaleDateString('en', { month: 'short' }).toUpperCase()}<br />{TODAY.getFullYear()}</small></span>
        </div>
      </section>

      <section className="ia-metric-grid" aria-label="Platform metrics">
        {cards.map((card) => <MetricCard key={card.label} {...card} />)}
      </section>

      <section className="ia-overview-grid">
        <article className="ia-card ia-activity-card">
          <div className="ia-card-heading">
            <div><p className="ia-eyebrow">PLATFORM PULSE</p><h3>Activity at a glance</h3></div>
            <span className="ia-live-label"><i className="ia-live-dot" /> LIVE DATABASE</span>
          </div>
          <div className="ia-pulse-list">
            <PulseRow icon={FileClock} label="Orders processed" value={overview.orders.total} note={`${formatNumber(overview.orders.paid)} paid · ${formatNumber(overview.orders.refunds)} refunded`} />
            <PulseRow icon={CreditCard} label="Payments collected" value={formatMoney(overview.payments.paidAmountCents)} note={`${formatNumber(overview.payments.paid)} successful payments`} />
            <PulseRow icon={ArrowDownRight} label="Approved refunds" value={formatMoney(overview.refunds.approvedAmountCents)} note={`${formatNumber(overview.refunds.pending)} waiting for review`} />
            <PulseRow icon={Boxes} label="Available stock" value={formatNumber(overview.inventory.availableUnits)} note={`${formatNumber(overview.inventory.trackedProducts)} products tracked`} />
          </div>
        </article>
        <article className="ia-card ia-system-card">
          <div className="ia-card-heading">
            <div><p className="ia-eyebrow">SERVICE CHECK</p><h3>Healthy by design</h3></div>
            <ShieldCheck size={20} />
          </div>
          <div className="ia-health-block">
            <div className="ia-health-ring"><span>{health?.ok ? 'OK' : '—'}</span></div>
            <div><strong>Core API</strong><p>{health?.database === 'ok' ? 'Connected to the primary database.' : 'Database connectivity could not be confirmed.'}</p></div>
          </div>
          <div className="ia-health-foot"><span>DATABASE</span><StatusBadge value={health?.database || 'unknown'} /><span>UPTIME CHECK</span><b>{formatDate(health?.time)}</b></div>
        </article>
      </section>

      <section className="ia-card ia-recent-card">
        <div className="ia-card-heading">
          <div><p className="ia-eyebrow">NEW TO IMARA</p><h3>Recently registered businesses</h3></div>
          <button type="button" className="ia-text-button" onClick={onOpenBusinesses}>View directory <ArrowRight size={15} /></button>
        </div>
        {recent.length ? (
          <div className="ia-recent-list">{recent.map((business) => (
            <button type="button" className="ia-recent-row" key={business.id} onClick={() => onOpenBusinesses(business.name)}>
              <span className="ia-avatar">{initials(business.name)}</span>
              <span className="ia-recent-name"><strong>{business.name}</strong><small>{business.email || 'No contact email'} · joined {formatDate(business.created_at)}</small></span>
              <span className="ia-recent-count">{formatNumber(business.branch_count)} <small>locations</small></span>
              <ArrowRight size={16} />
            </button>
          ))}</div>
        ) : <EmptyState title="No businesses yet" detail="New registrations will appear here." />}
      </section>
    </div>
  );
}

function PulseRow({ icon: Icon, label, value, note }) {
  return <div className="ia-pulse-row"><span className="ia-pulse-icon"><Icon size={17} /></span><span className="ia-pulse-copy"><strong>{label}</strong><small>{note}</small></span><b>{value}</b></div>;
}

function LoadingState({ label = 'Loading platform data' }) {
  return <div className="ia-loading"><LoaderCircle className="ia-spin" size={22} /><span>{label}</span></div>;
}

function ErrorState({ message }) {
  return <div className="ia-error"><CircleHelp size={19} /><div><strong>Couldn’t load this view</strong><p>{message}</p></div></div>;
}

function EmptyState({ title, detail }) {
  return <div className="ia-empty"><span><Search size={19} /></span><strong>{title}</strong><p>{detail}</p></div>;
}

function DirectoryPage({ page, token, search, pageNumber, setPageNumber }) {
  const [result, setResult] = useState({ items: [], pagination: { page: 1, limit: 25, total: 0 } });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [activity, setActivity] = useState(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const query = useMemo(() => new URLSearchParams({
    page: String(pageNumber), limit: '25', ...(search ? { q: search } : {}),
    ...(page.filters || {}),
  }).toString(), [pageNumber, page.filters, search]);

  const refresh = useCallback(() => {
    request(`${page.endpoint}?${query}`, token).then((data) => {
      setResult(data);
      setError('');
    }).catch((loadError) => setError(loadError.message))
      .finally(() => setLoading(false));
  }, [page.endpoint, query, token]);

  useEffect(() => { refresh(); }, [refresh]);

  async function openBusiness(row) {
    if (page.kind !== 'businesses') return;
    setSelected(row);
    setActivity(null);
    setActivityLoading(true);
    try {
      const response = await request(`/businesses/${encodeURIComponent(row.id)}/activity?page=1&limit=8`, token);
      setActivity(response.items || []);
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setActivityLoading(false);
    }
  }

  if (error && !result.items.length) return <ErrorState message={error} />;
  const headings = columns[page.kind] || [];
  const pageCount = Math.max(1, Math.ceil((result.pagination?.total || 0) / (result.pagination?.limit || 25)));

  return (
    <div className="ia-page-stack">
      {page.kind === 'branches' && <p className="ia-readonly-note"><Shield size={15} /> Branch controls are read-only here; activation and settings changes require a dedicated audited API.</p>}
      {page.kind === 'users' && <p className="ia-readonly-note"><Shield size={15} /> User credentials and session tokens are never returned by this directory.</p>}
      <section className="ia-card ia-table-card">
        <div className="ia-table-toolbar">
          <div><strong>{formatNumber(result.pagination?.total)} <span>records</span></strong><small>Latest records first · page size 25</small></div>
          <label className="ia-search"><Search size={16} /><input value={search} onChange={(event) => { setPageNumber(1); page.onSearch?.(event.target.value); }} placeholder={`Search ${page.title.toLowerCase()}…`} aria-label={`Search ${page.title}`} /><kbd>↵</kbd></label>
        </div>
        {loading ? <LoadingState /> : result.items.length ? (
          <div className="ia-table-wrap">
            <table className="ia-table">
              <thead><tr>{headings.map((column) => <th className={column.numeric ? 'is-numeric' : ''} key={column.key}>{column.label}</th>)}</tr></thead>
              <tbody>{result.items.map((row) => (
                <tr key={row.id} className={page.kind === 'businesses' ? 'is-clickable' : ''} onClick={() => openBusiness(row)}>
                  {headings.map((column) => <td className={`${column.numeric ? 'is-numeric' : ''} ${column.primary ? 'is-primary' : ''}`} key={column.key}>
                    {column.date ? formatDate(row[column.key])
                      : column.money ? formatMoney(row[column.key])
                        : column.badge ? <StatusBadge value={row[column.key]} />
                          : column.active ? <StatusBadge value={row[column.key] ? 'active' : 'inactive'} />
                            : (row[column.key] ?? '—')}
                  </td>)}
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <EmptyState title="Nothing to show" detail={search ? 'Try another search term.' : 'Records will appear here as businesses use the platform.'} />}
        <Pagination pagination={result.pagination} pageCount={pageCount} onChange={setPageNumber} />
      </section>
      {selected && page.kind === 'businesses' && (
        <BusinessActivity business={selected} activity={activity} loading={activityLoading} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}

function Pagination({ pagination = {}, pageCount, onChange }) {
  const page = pagination.page || 1;
  const total = pagination.total || 0;
  return <div className="ia-pagination"><span>Showing {total ? ((page - 1) * (pagination.limit || 25)) + 1 : 0}–{Math.min(page * (pagination.limit || 25), total)} of {formatNumber(total)}</span><div><button type="button" disabled={page <= 1} aria-label="Previous page" onClick={() => onChange(page - 1)}><ChevronLeft size={17} /></button><b>{page} <small>/ {pageCount}</small></b><button type="button" disabled={page >= pageCount} aria-label="Next page" onClick={() => onChange(page + 1)}><ChevronRight size={17} /></button></div></div>;
}

function BusinessActivity({ business, activity, loading, onClose }) {
  return (
    <section className="ia-card ia-business-profile">
      <div className="ia-card-heading">
        <div><p className="ia-eyebrow">BUSINESS SNAPSHOT</p><h3>{business.name}</h3></div>
        <button type="button" className="ia-icon-button" onClick={onClose} aria-label="Close business snapshot"><X size={17} /></button>
      </div>
      <div className="ia-business-facts">
        <span><small>BUSINESS ID</small><code>{business.id}</code></span>
        <span><small>CONTACT</small><b>{business.email || business.phone || 'Not provided'}</b></span>
        <span><small>USERS</small><b>{formatNumber(business.user_count)}</b></span>
        <span><small>LOCATIONS</small><b>{formatNumber(business.branch_count)}</b></span>
        <span><small>ORDERS</small><b>{formatNumber(business.order_count)}</b></span>
      </div>
      <div className="ia-activity-feed"><strong>Business activity</strong>
        {loading ? <LoadingState label="Loading business history" /> : activity?.length ? activity.map((entry) => (
          <div className="ia-feed-row" key={entry.id}><i /><span><b>{entry.action}</b><small>{entry.actor_id ? `User ${entry.actor_id}` : 'System'} · {formatDate(entry.created_at)}</small></span></div>
        )) : <p className="ia-muted">No activity recorded for this business.</p>}
      </div>
    </section>
  );
}

function SummaryPage({ token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    request('/operations/summary', token).then((value) => { if (active) setData(value); })
      .catch((loadError) => { if (active) setError(loadError.message); });
    return () => { active = false; };
  }, [token]);
  if (error) return <ErrorState message={error} />;
  if (!data) return <LoadingState />;
  const cards = [
    { label: 'Gross paid sales', value: formatMoney(data.sales.grossRevenueCents), note: `${formatNumber(data.sales.paidOrders)} orders paid`, icon: WalletCards },
    { label: 'Total orders', value: formatNumber(data.orders.total), note: `${formatNumber(data.orders.pending)} pending`, icon: FileClock, tone: 'blue' },
    { label: 'Payments collected', value: formatMoney(data.payments.paidAmountCents), note: `${formatNumber(data.payments.paid)} successful`, icon: CreditCard, tone: 'amber' },
    { label: 'Approved refunds', value: formatMoney(data.refunds.approvedAmountCents), note: `${formatNumber(data.refunds.pending)} awaiting review`, icon: ArrowDownRight, tone: 'rose' },
    { label: 'Active products', value: formatNumber(data.products.active), note: `${formatNumber(data.products.total)} total listings`, icon: Package },
    { label: 'Available units', value: formatNumber(data.inventory.availableUnits), note: `${formatNumber(data.inventory.trackedProducts)} tracked products`, icon: Boxes, tone: 'blue' },
  ];
  return <div className="ia-page-stack"><div className="ia-metric-grid ia-metric-grid-six">{cards.map((card) => <MetricCard key={card.label} {...card} />)}</div><section className="ia-readonly-note"><Shield size={16} /> Metrics aggregate records across all businesses. Monetary values are reported in NGN and derived from stored transaction amounts.</section></div>;
}

function FeatureAccess({ token }) {
  const [features, setFeatures] = useState([]);
  const [overrides, setOverrides] = useState([]);
  const [form, setForm] = useState({ featureKey: '', scope: 'business', scopeId: '', enabled: true, reason: '', expiresAt: '', limits: '{}' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [catalog, current] = await Promise.all([
        request('/features', token),
        request('/features/overrides?page=1&limit=100', token),
      ]);
      setFeatures(catalog.features || []);
      setOverrides(current.items || []);
      setForm((value) => ({ ...value, featureKey: value.featureKey || catalog.features?.[0]?.feature_key || '' }));
      setError('');
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    let active = true;
    Promise.all([
      request('/features', token),
      request('/features/overrides?page=1&limit=100', token),
    ]).then(([catalog, current]) => {
      if (!active) return;
      setFeatures(catalog.features || []);
      setOverrides(current.items || []);
      setForm((value) => ({ ...value, featureKey: value.featureKey || catalog.features?.[0]?.feature_key || '' }));
      setError('');
    }).catch((loadError) => {
      if (active) setError(loadError.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [token]);

  async function saveOverride(event) {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const limits = JSON.parse(form.limits || '{}');
      if (!limits || Array.isArray(limits) || typeof limits !== 'object') throw new Error('Limits must be a JSON object.');
      await request(`/features/${encodeURIComponent(form.featureKey)}/overrides`, token, {
        method: 'PUT',
        body: JSON.stringify({
          scope: form.scope,
          scopeId: form.scopeId.trim(),
          enabled: form.enabled,
          reason: form.reason.trim(),
          expiresAt: form.expiresAt ? new Date(form.expiresAt).toISOString() : null,
          limits,
        }),
      });
      setMessage('Feature override saved and recorded in the platform audit log.');
      setForm((value) => ({ ...value, scopeId: '', reason: '', expiresAt: '', limits: '{}' }));
      await refresh();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  async function removeOverride(row) {
    if (!window.confirm(`Remove the ${row.feature_key} override for this ${row.scope_type}? The feature will return to its inherited setting.`)) return;
    setError('');
    setMessage('');
    try {
      await request(`/features/${encodeURIComponent(row.feature_key)}/overrides/${encodeURIComponent(row.scope_type)}/${encodeURIComponent(row.scope_id)}`, token, { method: 'DELETE' });
      setMessage('Override removed. The inherited setting is now in effect.');
      await refresh();
    } catch (removeError) {
      setError(removeError.message);
    }
  }

  if (loading) return <LoadingState label="Loading feature catalog and overrides" />;
  return (
    <div className="ia-page-stack">
      <div className="ia-readonly-note"><ShieldCheck size={16} /> Entitlements are enforced by backend permission middleware. Resolution order: branch → user → business → default. Every change requires a reason and is audited.</div>
      <section className="ia-card ia-feature-card">
        <div className="ia-card-heading"><div><p className="ia-eyebrow">ENTITLEMENT CATALOG</p><h3>{features.length} platform capabilities</h3></div><span className="ia-count-pill">{features.filter((feature) => feature.default_enabled).length} on by default</span></div>
        <div className="ia-feature-grid">{features.map((feature) => (
          <article className="ia-feature-tile" key={feature.feature_key}>
            <span className="ia-feature-icon"><ShieldCheck size={17} /></span>
            <div><strong>{feature.name}</strong><p>{feature.description}</p></div>
            <StatusBadge value={feature.default_enabled ? 'enabled' : 'disabled'} />
          </article>
        ))}</div>
      </section>
      <div className="ia-feature-layout">
        <section className="ia-card ia-override-card">
          <div className="ia-card-heading"><div><p className="ia-eyebrow">TARGETED CONTROL</p><h3>Set an override</h3></div><Settings2 size={19} /></div>
          <form className="ia-override-form" onSubmit={saveOverride}>
            <label>Feature<select required value={form.featureKey} onChange={(event) => setForm({ ...form, featureKey: event.target.value })}>{features.map((feature) => <option value={feature.feature_key} key={feature.feature_key}>{feature.name}</option>)}</select></label>
            <label>Applies to<select value={form.scope} onChange={(event) => setForm({ ...form, scope: event.target.value })}><option value="business">A business</option><option value="user">A user</option><option value="branch">A branch</option></select></label>
            <label className="ia-span-two">Target ID<input required maxLength={128} value={form.scopeId} onChange={(event) => setForm({ ...form, scopeId: event.target.value })} placeholder={`Paste the ${form.scope} ID`} /></label>
            <div className="ia-toggle-row"><div><strong>Access decision</strong><small>Enforced at the API boundary</small></div><button type="button" className={`ia-toggle ${form.enabled ? 'is-on' : ''}`} aria-pressed={form.enabled} onClick={() => setForm({ ...form, enabled: !form.enabled })}><span /></button><b>{form.enabled ? 'Enabled' : 'Disabled'}</b></div>
            <label className="ia-span-two">Reason for this override<textarea required minLength={3} maxLength={500} rows={3} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} placeholder="Document the support case or business reason" /></label>
            <label>Expires (optional)<input type="datetime-local" value={form.expiresAt} onChange={(event) => setForm({ ...form, expiresAt: event.target.value })} /></label>
            <label>Limits metadata (JSON)<input value={form.limits} onChange={(event) => setForm({ ...form, limits: event.target.value })} aria-describedby="ia-limit-help" /><small id="ia-limit-help">Stored for policy metadata; quota behavior is not defined.</small></label>
            {error && <p className="ia-form-error ia-span-two" role="alert">{error}</p>}
            {message && <p className="ia-success ia-span-two" role="status"><Check size={15} />{message}</p>}
            <button className="ia-button ia-button-primary ia-span-two" type="submit" disabled={saving || !features.length}>{saving ? <LoaderCircle size={16} className="ia-spin" /> : <Check size={16} />}{saving ? 'Saving override…' : 'Save audited override'}</button>
          </form>
        </section>
        <section className="ia-card ia-override-list">
          <div className="ia-card-heading"><div><p className="ia-eyebrow">ACTIVE RULES</p><h3>Current overrides</h3></div><span className="ia-count-pill">{overrides.length}</span></div>
          {overrides.length ? <div className="ia-overrides">{overrides.map((row) => (
            <article className="ia-override-row" key={row.id}>
              <div><strong>{row.feature_key}</strong><p>{row.scope_type} · <code>{row.scope_id}</code></p><small>{row.reason}</small>{row.expires_at && <small>Expires {formatDate(row.expires_at)}</small>}</div>
              <div className="ia-override-actions"><StatusBadge value={row.enabled ? 'enabled' : 'disabled'} /><button type="button" className="ia-remove-button" onClick={() => removeOverride(row)}>Remove</button></div>
            </article>
          ))}</div> : <EmptyState title="No overrides yet" detail="Default catalog settings apply until a targeted override is created." />}
        </section>
      </div>
    </div>
  );
}

function SupportPage({ token }) {
  const [items, setItems] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [status, setStatus] = useState('open');
  const [response, setResponse] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selected = items.find((item) => item.id === selectedId);

  const refresh = useCallback(async () => {
    try {
      const result = await request(`/support/tickets?page=1&limit=100${search ? `&q=${encodeURIComponent(search)}` : ''}`, token);
      setItems(result.items || []);
      setSelectedId((id) => result.items?.some((item) => item.id === id) ? id : '');
      setError('');
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, [search, token]);
  useEffect(() => {
    let active = true;
    request(`/support/tickets?page=1&limit=100${search ? `&q=${encodeURIComponent(search)}` : ''}`, token)
      .then((result) => {
        if (!active) return;
        setItems(result.items || []);
        setSelectedId((id) => result.items?.some((item) => item.id === id) ? id : '');
        setError('');
      }).catch((loadError) => {
        if (active) setError(loadError.message);
      }).finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [search, token]);
  async function updateTicket(event) {
    event.preventDefault();
    if (!selected) return;
    setSaving(true);
    setError('');
    try {
      await request(`/support/tickets/${encodeURIComponent(selected.id)}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ status, staffResponse: response }),
      });
      await refresh();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading && !items.length) return <LoadingState label="Loading support tickets" />;
  return (
    <div className="ia-page-stack">
      {error && <ErrorState message={error} />}
      <section className="ia-support-layout">
        <div className="ia-card ia-ticket-list">
          <div className="ia-card-heading"><div><p className="ia-eyebrow">CUSTOMER SUCCESS</p><h3>Support inbox</h3></div><span className="ia-count-pill">{items.length}</span></div>
          <label className="ia-search ia-ticket-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search tickets…" /></label>
          <div className="ia-tickets">{items.map((ticket) => <button type="button" key={ticket.id} className={`ia-ticket ${selectedId === ticket.id ? 'is-selected' : ''}`} onClick={() => { setSelectedId(ticket.id); setStatus(ticket.status); setResponse(ticket.staff_response || ''); }}>
            <span><strong>{ticket.subject}</strong><StatusBadge value={ticket.status} /></span>
            <small>{ticket.business_name} · {ticket.user_name}</small>
            <p>{ticket.message}</p>
            <time>{formatDate(ticket.updated_at)}</time>
          </button>)}</div>
          {!items.length && <EmptyState title="Inbox is clear" detail="No support tickets matched this view." />}
        </div>
        <div className="ia-card ia-ticket-detail">
          {selected ? <>
            <div className="ia-card-heading"><div><p className="ia-eyebrow">TICKET DETAILS</p><h3>{selected.subject}</h3></div><StatusBadge value={selected.status} /></div>
            <div className="ia-ticket-meta"><span><small>BUSINESS</small><b>{selected.business_name}</b></span><span><small>REQUESTED BY</small><b>{selected.user_name}</b></span><span><small>RECEIVED</small><b>{formatDate(selected.created_at)}</b></span></div>
            <div className="ia-ticket-message"><small>CUSTOMER MESSAGE</small><p>{selected.message}</p></div>
            <form className="ia-override-form" onSubmit={updateTicket}>
              <label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></select></label>
              <label className="ia-span-two">Internal response<textarea rows={6} maxLength={10000} value={response} onChange={(event) => setResponse(event.target.value)} placeholder="Add a response to this support case" /></label>
              <button type="submit" className="ia-button ia-button-primary ia-span-two" disabled={saving}>{saving ? <LoaderCircle size={16} className="ia-spin" /> : <Check size={16} />}{saving ? 'Saving…' : 'Save ticket update'}</button>
            </form>
          </> : <EmptyState title="Choose a ticket" detail="Select a conversation to review its details and update its status." />}
        </div>
      </section>
    </div>
  );
}

function HealthPage({ token }) {
  const [health, setHealth] = useState(null);
  const [capabilities, setCapabilities] = useState(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const refresh = useCallback(async (interactive = false) => {
    if (interactive) setChecking(true);
    try {
      const [service, limits] = await Promise.all([request('/health', token), request('/capabilities', token)]);
      setHealth(service);
      setCapabilities(limits);
      setError('');
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      if (interactive) setChecking(false);
    }
  }, [token]);
  useEffect(() => {
    let active = true;
    Promise.all([request('/health', token), request('/capabilities', token)])
      .then(([service, limits]) => {
        if (!active) return;
        setHealth(service);
        setCapabilities(limits);
        setError('');
      }).catch((loadError) => {
        if (active) setError(loadError.message);
      });
    return () => { active = false; };
  }, [token]);
  if (error) return <ErrorState message={error} />;
  if (!health) return <LoadingState />;
  return <div className="ia-page-stack"><section className="ia-card ia-health-detail"><div className="ia-health-banner"><span className="ia-health-large"><Activity size={25} /></span><div><p className="ia-eyebrow">LIVE CHECK</p><h3>{health.ok ? 'Systems are responding.' : 'System check needs attention.'}</h3><p>Last checked {formatDate(health.time)}</p></div><StatusBadge value={health.database || 'unknown'} /></div><div className="ia-health-checks"><div><span><i className="ia-live-dot" />Application API</span><StatusBadge value={health.ok ? 'active' : 'unavailable'} /></div><div><span><i className={health.database === 'ok' ? 'ia-live-dot' : 'ia-live-dot is-down'} />Primary database</span><StatusBadge value={health.database || 'unknown'} /></div></div><button type="button" className="ia-button ia-button-secondary" onClick={refresh} disabled={checking}>{checking ? <LoaderCircle size={16} className="ia-spin" /> : <Activity size={16} />}Run health check</button></section><section className="ia-card ia-capabilities"><div className="ia-card-heading"><div><p className="ia-eyebrow">IMPLEMENTATION REGISTER</p><h3>Admin API capabilities</h3></div></div><p className="ia-muted">The workspace shows only what the platform API currently supports. Unsupported capabilities are not represented with synthetic data.</p><div className="ia-capability-columns"><div><h4><Check size={15} />Available</h4>{(capabilities?.supported || []).map((item) => <span key={item}>{item.replaceAll('_', ' ')}</span>)}</div><div><h4><CircleHelp size={15} />Not available</h4>{(capabilities?.unavailable || []).map((item) => <span key={item}>{item.replaceAll('_', ' ')}</span>)}</div></div></section></div>;
}

function UnavailablePage({ page }) {
  return <section className="ia-card ia-unavailable"><span><Shield size={22} /></span><p className="ia-eyebrow">CAPABILITY NOT AVAILABLE</p><h3>This area needs a supported platform API.</h3><p>{page.unsupported}</p><small>No demo or placeholder records are shown here. Check System health for the current API capability register.</small></section>;
}

function AdminApp() {
  const location = useLocation();
  const navigate = useNavigate();
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY) || '');
  const [admin, setAdmin] = useState(null);
  const [authLoading, setAuthLoading] = useState(Boolean(sessionStorage.getItem(TOKEN_KEY)));
  const [mobileOpen, setMobileOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [pageNumber, setPageNumber] = useState(1);
  const path = location.pathname.replace(/\/+$/, '') || '/admin';
  const currentPage = allLinks.find((link) => link.path === path) || allLinks[0];
  const pageCopy = copy[currentPage.kind] || { title: currentPage.title, eyebrow: 'Platform administration', description: currentPage.unsupported || 'Platform administration.' };

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    request('/auth/session', token).then((result) => {
      if (active) setAdmin(result.admin);
    }).catch(() => {
      if (!active) return;
      sessionStorage.removeItem(TOKEN_KEY);
      setToken('');
      setAdmin(null);
    }).finally(() => { if (active) setAuthLoading(false); });
    return () => { active = false; };
  }, [token]);

  function signIn(session) {
    sessionStorage.setItem(TOKEN_KEY, session.token);
    setToken(session.token);
    setAdmin(session.admin);
    navigate('/admin', { replace: true, state: null });
  }

  async function signOut() {
    let logoutError;
    try {
      await request('/auth/logout', token, { method: 'POST' });
    } catch (error) {
      logoutError = error.message;
    } finally {
      sessionStorage.removeItem(TOKEN_KEY);
      setToken('');
      setAdmin(null);
      setAuthLoading(false);
      navigate('/admin/login', { replace: true, state: logoutError ? { logoutError } : null });
    }
  }

  function openBusinesses(query = '') {
    setSearch(query);
    setPageNumber(1);
    setMobileOpen(false);
    navigate('/admin/businesses', { state: { businessSearch: query } });
  }

  function navigateTo(pathname) {
    setSearch('');
    setPageNumber(1);
    setMobileOpen(false);
    navigate(pathname);
  }

  const activeSection = navigation.find((section) => section.links.some((link) => link.path === currentPage.path))?.label || 'Overview';

  if (authLoading) return <main className="ia-auth-loading"><LoaderCircle className="ia-spin" size={24} /><span>Verifying administrator session</span></main>;
  if (!token || !admin) return <AdminLogin onLogin={signIn} />;

  return (
    <div className="ia-shell">
      {mobileOpen && <button className="ia-mobile-backdrop" type="button" onClick={() => setMobileOpen(false)} aria-label="Close navigation" />}
      <aside className={`ia-sidebar ${mobileOpen ? 'is-open' : ''}`}>
        <a className="ia-brand" href="/admin" onClick={(event) => { event.preventDefault(); navigateTo('/admin'); }}>
          <span className="ia-brand-mark">i.</span>
          <span><strong>IMARA</strong><small>PLATFORM ADMIN</small></span>
        </a>
        <div className="ia-tenant-switch"><span className="ia-switch-icon"><Command size={16} /></span><span><small>WORKSPACE</small><strong>Control room</strong></span><ChevronDown size={15} /></div>
        <nav className="ia-nav" aria-label="Platform administration">
          {navigation.map((section) => <div className="ia-nav-section" key={section.label}>
            <p>{section.label}</p>
            {section.links.map((link) => {
              const Icon = link.icon;
              const active = path === link.path;
              return <a key={link.path} href={link.path} className={`ia-nav-link ${active ? 'is-active' : ''}`} aria-current={active ? 'page' : undefined} onClick={(event) => { event.preventDefault(); navigateTo(link.path); }}>
                <Icon size={17} strokeWidth={active ? 2 : 1.7} /><span>{link.title}</span>{link.kind === 'features' && <i className="ia-nav-dot" />}
              </a>;
            })}
          </div>)}
        </nav>
        <div className="ia-sidebar-foot">
          <div className="ia-admin-profile"><span className="ia-avatar ia-admin-avatar">{initials(admin.name)}</span><span><strong>{admin.name}</strong><small>Platform admin</small></span><button type="button" onClick={signOut} aria-label="Sign out"><LogOut size={16} /></button></div>
          <div className="ia-sidebar-version"><span><i className="ia-live-dot" /> API connected</span><span>IMARA / 01</span></div>
        </div>
      </aside>

      <main className="ia-main">
        <header className="ia-topbar">
          <div className="ia-topbar-left"><button className="ia-mobile-menu" type="button" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu size={20} /></button><span>{activeSection}</span><b>/</b><strong>{pageCopy.title}</strong></div>
          <div className="ia-topbar-actions">
            <form className="ia-global-search" onSubmit={(event) => { event.preventDefault(); openBusinesses(search); }}>
              <Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search businesses…" aria-label="Search businesses" /><kbd>⌘ K</kbd>
            </form>
            <span className="ia-topbar-date">{SHORT_DATE}</span>
            <span className="ia-avatar ia-top-avatar" title={admin.email}>{initials(admin.name)}</span>
          </div>
        </header>

        <div className="ia-content">
          <div className="ia-page-heading">
            <div><p className="ia-eyebrow">{pageCopy.eyebrow}</p><h1>{pageCopy.title}</h1><p>{pageCopy.description}</p></div>
            {currentPage.kind !== 'overview' && <span className="ia-page-index"><span>IMARA / ADMIN</span><b>{String(allLinks.indexOf(currentPage) + 1).padStart(2, '0')}</b></span>}
          </div>
          {currentPage.kind === 'overview' && <Overview token={token} onOpenBusinesses={openBusinesses} />}
          {currentPage.kind === 'summary' && <SummaryPage token={token} />}
          {['businesses', 'users', 'branches', 'orders', 'payments', 'refunds', 'products', 'inventory', 'audit', 'announcements'].includes(currentPage.kind) && (
            <DirectoryPage key={`${currentPage.kind}-${currentPage.filters?.q || ''}`} page={{ ...currentPage, title: pageCopy.title, onSearch: setSearch }} token={token} search={search} pageNumber={pageNumber} setPageNumber={setPageNumber} />
          )}
          {currentPage.kind === 'features' && <FeatureAccess token={token} />}
          {currentPage.kind === 'support' && <SupportPage token={token} />}
          {currentPage.kind === 'health' && <HealthPage token={token} />}
          {currentPage.unsupported && <UnavailablePage page={currentPage} />}
          <footer className="ia-footer"><span>IMARA PLATFORM ADMINISTRATION</span><span>PRIVATE WORKSPACE · {DASHBOARD_DATE}</span></footer>
        </div>
      </main>
    </div>
  );
}

export default AdminApp;
