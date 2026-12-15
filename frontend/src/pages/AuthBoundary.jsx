import { useEffect, useState } from 'react';
import {
  Activity, ArrowUpRight, BarChart3, Boxes, ChevronDown, CircleHelp, CreditCard, LayoutDashboard,
  LogOut, Menu, Package, Plug, Receipt, Settings, ShoppingCart, Store, Users, X,
} from 'lucide-react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import './workspace-shell.css';
import './dashboard-redesign.css';
import './workspace-polish.css';
import PageSkeleton from './PageSkeleton.jsx';
import { useSession } from '../useSession.js';
import { NotificationBell } from './NotificationInbox.jsx';
import { syncOfflineSales } from '../offlineSales.js';
import { apiRequest } from '../api.js';

const workspaceYear = new Date().getFullYear();

const navigation = [
  { label: 'Overview', icon: LayoutDashboard, links: [['Dashboard', '/dashboard', LayoutDashboard]] },
  { label: 'Sales', icon: ShoppingCart, prefixes: ['/checkout', '/payment', '/qr-payment'], links: [['POS terminal', '/pos', ShoppingCart], ['Orders', '/orders', Receipt], ['Transactions', '/transactions', CreditCard], ['Receipts', '/receipts', Receipt], ['Refunds', '/refunds', CreditCard]] },
  { label: 'Catalogue', icon: Package, links: [['Products', '/products', Package], ['Categories', '/categories', Boxes], ['Variations', '/product-variations', Boxes], ['Barcodes', '/barcodes', Package]] },
  { label: 'Inventory', icon: Boxes, links: [['Stock overview', '/inventory', Boxes], ['Stock adjustment', '/inventory/adjustment', Package], ['Stock history', '/inventory/history', Activity], ['Low stock', '/inventory/low-stock', Boxes], ['Damaged products', '/inventory/damaged', Package], ['Returns', '/inventory/returns', Receipt], ['Transfers', '/inventory/transfers', Store]] },
  { label: 'Purchasing', icon: Package, links: [['Suppliers', '/suppliers', Store], ['Purchase orders', '/purchases', Package]] },
  { label: 'Customers', icon: Users, links: [['Customers', '/customers', Users]] },
  { label: 'Business', icon: Store, links: [['Staff', '/staff', Users], ['Roles & permissions', '/staff/roles', Settings], ['Branches', '/branches', Store], ['Activity log', '/staff/activity', Activity], ['Notifications', '/notifications', Activity]] },
  { label: 'Reports', icon: BarChart3, links: [['Sales', '/reports/sales', BarChart3], ['Revenue', '/reports/revenue', CreditCard], ['Profit & loss', '/reports/profit-and-loss', BarChart3], ['Best-selling products', '/reports/best-selling-products', Package], ['Expenses', '/reports/expenses', CreditCard], ['Inventory', '/reports/inventory', Boxes], ['Payment methods', '/reports/payments', CreditCard], ['Cashier performance', '/reports/cashier-performance', Users], ['Branch performance', '/reports/branch-performance', Store], ['Refunds', '/reports/refunds', Receipt]] },
  { label: 'Integrations', icon: Plug, links: [['Connected stores', '/integrations', Plug], ['Sync history', '/integrations/synchronization-history', Activity], ['API & webhooks', '/integrations/api-webhooks', Settings], ['Offline sales', '/offline/sales', ShoppingCart], ['Sync status', '/offline/synchronization', Activity], ['Sync errors', '/offline/sync-errors', Activity]] },
  { label: 'Settings', icon: Settings, links: [['Business profile', '/settings/business', Store], ['Personal profile', '/settings/profile', Users], ['Payment settings', '/settings/payments', CreditCard], ['Tax settings', '/settings/tax', Settings], ['Discount rules', '/settings/discounts', Settings], ['Currency', '/settings/currency', CreditCard], ['Notifications', '/settings/notifications', Activity], ['General preferences', '/settings', Settings], ['Subscription', '/subscription', CreditCard], ['Billing history', '/billing/history', Receipt], ['Security', '/settings/security', Settings], ['Receipt settings', '/receipts/settings', Receipt], ['Hardware devices', '/settings/devices', Plug]] },
  { label: 'Support', icon: CircleHelp, links: [['Help centre', '/help', CircleHelp], ['Support tickets & announcements', '/support', CircleHelp], ['Contact support', '/support/contact', CircleHelp]] },
];

const exactPaths = new Set([
  '/dashboard', '/products', '/orders', '/customers', '/branches', '/staff', '/transactions',
  '/receipts', '/refunds', '/integrations', '/inventory', '/suppliers', '/reports/sales', '/settings',
]);

const workspaceRouteLoaders = {
  '/dashboard': () => import('./standalone/BusinessDashboardPage.jsx'),
  '/pos': () => import('./standalone/PointOfSalePage.jsx'),
  '/orders': () => import('./standalone/OrdersDirectoryPage.jsx'),
  '/transactions': () => import('./standalone/TransactionsPage.jsx'),
  '/receipts': () => import('./standalone/ReceiptsPage.jsx'),
  '/refunds': () => import('./standalone/RefundsPage.jsx'),
  '/products': () => import('./standalone/ProductsPage.jsx'),
  '/categories': () => import('./standalone/CategoriesPage.jsx'),
  '/product-variations': () => import('./standalone/ProductVariationsPage.jsx'),
  '/inventory': () => import('./standalone/InventoryOverviewPage.jsx'),
  '/inventory/adjustment': () => import('./standalone/StockAdjustmentPage.jsx'),
  '/inventory/history': () => import('./standalone/StockHistoryPage.jsx'),
  '/inventory/low-stock': () => import('./standalone/LowStockPage.jsx'),
  '/inventory/damaged': () => import('./standalone/DamagedProductsPage.jsx'),
  '/inventory/returns': () => import('./standalone/ReturnsPage.jsx'),
  '/inventory/transfers': () => import('./standalone/StockTransfersPage.jsx'),
  '/customers': () => import('./standalone/CustomersPage.jsx'),
  '/suppliers': () => import('./standalone/SupplierPurchasePages.jsx'),
  '/purchases': () => import('./standalone/SupplierPurchasePages.jsx'),
  '/branches': () => import('./standalone/BranchesPage.jsx'),
  '/staff': () => import('./standalone/StaffPage.jsx'),
  '/reports/sales': () => import('./standalone/SalesReportsPage.jsx'),
  '/integrations': () => import('./standalone/Integrations.jsx'),
  '/settings/business': () => import('./standalone/BusinessProfilePage.jsx'),
  '/settings/payments': () => import('./standalone/PaymentSettingsPage.jsx'),
};
const preloadedWorkspaceRoutes = new Map();

function preloadWorkspaceRoute(path) {
  const load = workspaceRouteLoaders[path];
  if (!load || preloadedWorkspaceRoutes.has(path)) return;
  const pending = load().catch((error) => {
    preloadedWorkspaceRoutes.delete(path);
    console.error(`Could not preload workspace route ${path}.`, error);
  });
  preloadedWorkspaceRoutes.set(path, pending);
}

function initials(user) {
  if (!user) return 'IM';
  const name = String(user.name || user.businessName || user.email || '').trim();
  return name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || 'IM';
}

function BusinessWorkspace() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [offlineSyncError, setOfflineSyncError] = useState('');
  const [business, setBusiness] = useState(null);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, signOut: clearAuth } = useSession();
  const isGroupActive = (group) => (
    group.links.some(([, path]) => location.pathname === path || location.pathname.startsWith(`${path}/`))
    || group.prefixes?.some((prefix) => location.pathname.startsWith(prefix))
  );
  const currentGroup = navigation.find(isGroupActive);

  function signOut() {
    clearAuth();
    navigate('/login', { replace: true });
  }

  function closeMenu() {
    setMenuOpen(false);
  }

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') closeMenu();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [menuOpen]);

  useEffect(() => {
    let active = true;
    apiRequest('/api/business', { suppressFeedback: true })
      .then((profile) => { if (active) setBusiness(profile); })
      .catch((cause) => console.error('Business identity could not be loaded for the workspace header.', cause));
    const sync = () => {
      if (!user?.id || !navigator.onLine) return;
      syncOfflineSales(user.id).catch((cause) => {
        if (active) setOfflineSyncError(cause.message || 'Offline sales could not be synchronized.');
      });
    };
    sync();
    window.addEventListener('online', sync);
    return () => {
      active = false;
      window.removeEventListener('online', sync);
    };
  }, [user?.id]);

  return (
    <div className="workspace-shell">
      <a className="workspace-skip-link" href="#workspace-main">Skip to content</a>
      {menuOpen && <button className="workspace-scrim" type="button" aria-label="Close navigation" onClick={closeMenu} />}
      <aside id="workspace-navigation" className={`workspace-sidebar${menuOpen ? ' workspace-sidebar-open' : ''}`}>
        <Link className="workspace-brand" to="/dashboard" onClick={closeMenu} onPointerEnter={() => preloadWorkspaceRoute('/dashboard')} onFocus={() => preloadWorkspaceRoute('/dashboard')}>
          <span className="workspace-mark">i</span>
          <span><strong>POS.IMARA</strong><small>BUSINESS WORKSPACE</small></span>
        </Link>
        <Link className="workspace-new-sale" to="/pos" onClick={closeMenu} onPointerEnter={() => preloadWorkspaceRoute('/pos')} onFocus={() => preloadWorkspaceRoute('/pos')}>
          <ShoppingCart size={16} strokeWidth={1.9} />
          <span>Start a sale</span>
          <ArrowUpRight className="workspace-new-sale-key" size={14} aria-hidden="true" />
        </Link>
        <nav className="workspace-nav" aria-label="Business navigation">
          {navigation.map((group) => {
            const active = isGroupActive(group);
            return (
              <details className="workspace-nav-group" key={group.label} open={active}>
                <summary><group.icon size={15} strokeWidth={1.8} /><span>{group.label}</span><ChevronDown className="workspace-nav-chevron" size={13} /></summary>
                <div className="workspace-nav-links">
                  {group.links.map(([label, path, Icon]) => (
                    <NavLink
                      key={path}
                      to={path}
                      end={exactPaths.has(path)}
                      onClick={closeMenu}
                      onPointerEnter={() => preloadWorkspaceRoute(path)}
                      onFocus={() => preloadWorkspaceRoute(path)}
                    >
                      <Icon size={15} strokeWidth={1.8} /><span>{label}</span>
                    </NavLink>
                  ))}
                </div>
              </details>
            );
          })}
        </nav>
        <div className="workspace-sidebar-foot">
          <Link to="/help" onClick={closeMenu}><CircleHelp size={15} /><span>Help centre</span></Link>
          <button type="button" onClick={signOut}><LogOut size={15} /><span>Sign out</span></button>
        </div>
      </aside>
      <div className="workspace-main">
        <header className="workspace-topbar">
          <button type="button" className="workspace-menu-toggle" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} aria-controls="workspace-navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
            {menuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
          <span className="workspace-location">
            <span className="workspace-location-root">POS.IMARA</span>
            <span className="workspace-location-separator">/</span>
            <span>{currentGroup?.label || 'Workspace'}</span>
          </span>
          <div className="workspace-topbar-actions">
            <Link to="/help" className="workspace-help"><CircleHelp size={16} /><span>Help centre</span></Link>
            <NotificationBell />
            <Link to="/settings/profile" className="workspace-account" aria-label="Open personal profile" title={business?.name || 'Personal profile'}>
              {business?.logoDataUrl
                ? <img src={business.logoDataUrl} alt="" />
                : initials(user)}
            </Link>
          </div>
        </header>
        {offlineSyncError && <div role="alert" style={{ margin: '12px 20px 0', padding: '10px 14px', border: '1px solid #e6d9bb', borderRadius: 8, color: '#604d2d', background: '#fbf7ed', fontSize: '.84rem' }}>
          {offlineSyncError}
          <button type="button" aria-label="Dismiss synchronization message" onClick={() => setOfflineSyncError('')} style={{ float: 'right', border: 0, color: 'inherit', background: 'transparent', cursor: 'pointer' }}>Dismiss</button>
        </div>}
        <div id="workspace-main" className="workspace-content" tabIndex="-1"><PaidPlanBoundary userId={user?.id}><Outlet /></PaidPlanBoundary></div>
        <footer className="workspace-footer">
          <span>© {workspaceYear} POS.IMARA · Business workspace</span>
          <nav aria-label="Workspace footer">
            <Link to="/help">Help centre</Link>
            <Link to="/support/contact">Contact support</Link>
            <Link to="/privacy">Privacy</Link>
          </nav>
        </footer>
      </div>
    </div>
  );
}

function PaidPlanBoundary({ userId, children }) {
  const location = useLocation();
  const [access, setAccess] = useState({ userId: null, loading: true, active: false, error: '' });
  const currentAccess = access.userId === userId
    ? access
    : { loading: true, active: false, error: '' };
  const path = location.pathname;
  const allowedWithoutPlan = path === '/subscription'
    || path.startsWith('/subscription/')
    || path === '/billing/history'
    || path.startsWith('/billing/history/')
    || path === '/settings/payments'
    || path.startsWith('/settings/payments/')
    || path === '/help'
    || path.startsWith('/support');

  useEffect(() => {
    const controller = new AbortController();
    apiRequest('/api/business/subscription', { signal: controller.signal })
      .then((subscription) => {
        const active = subscription.status === 'active' && Number(subscription.plan?.price) > 0;
        setAccess({ userId, loading: false, active, error: '' });
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        if (cause.status === 404) {
          setAccess({ userId, loading: false, active: false, error: '' });
          return;
        }
        setAccess({ userId, loading: false, active: false, error: cause.message || 'Plan status could not be verified.' });
      });
    return () => controller.abort();
  }, [userId]);

  if (allowedWithoutPlan) return children;
  if (currentAccess.loading) return <PageSkeleton />;
  if (currentAccess.error) {
    return (
      <section className="subscription-access-message" role="alert">
        <p className="solo-kicker">Plan status</p>
        <h1>We could not verify your subscription.</h1>
        <p>{currentAccess.error}</p>
        <Link to="/subscription">Open plans and billing</Link>
      </section>
    );
  }
  if (!currentAccess.active) return <Navigate to="/subscription" replace state={{ from: location.pathname }} />;
  return children;
}

export function SignedInBoundary() {
  const { status, error, retry } = useSession();
  if (status === 'loading') return <PageSkeleton />;
  if (status === 'error') return <SessionUnavailable error={error} retry={retry} />;
  return status === 'authenticated' ? <BusinessWorkspace /> : <Navigate to="/login" replace />;
}

export function SignedOutBoundary() {
  const { status, error, retry } = useSession();
  if (status === 'loading') return <PageSkeleton />;
  if (status === 'error') return <SessionUnavailable error={error} retry={retry} />;
  return status === 'authenticated' ? <Navigate to="/dashboard" replace /> : <Outlet />;
}

function SessionUnavailable({ error, retry }) {
  return (
    <main className="solo-page">
      <p className="solo-kicker">Connection issue</p>
      <h1>Your session could not be verified.</h1>
      <p>{error}</p>
      <button type="button" onClick={retry}>Try again</button>
    </main>
  );
}
