import "../core-pages.css";
import "../dashboard-redesign.css";
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Boxes, ChartNoAxesCombined, CircleAlert, CircleDollarSign, ClipboardList, PackagePlus, Plus, ShoppingBag, ShoppingCart, ShieldCheck, Store, UserRoundPlus, Users } from 'lucide-react';
import { money, readableAction, formatActivityDate, SalesOverview, request } from "../CoreBusinessShared.jsx";
import GlareHover from '../../components/GlareHover.jsx';

const quickActions = [
  { label: 'New sale', to: '/pos', icon: ShoppingCart },
  { label: 'Add product', to: '/products/new', icon: PackagePlus },
  { label: 'Add customer', to: '/customers/new', icon: UserRoundPlus },
  { label: 'View orders', to: '/orders', icon: ClipboardList },
  { label: 'Adjust stock', to: '/inventory/adjustment', icon: Boxes },
  { label: 'View reports', to: '/reports', icon: ChartNoAxesCombined },
];

export function BusinessDashboardPage() {
  const [dashboard, setDashboard] = useState(null);
  const [error, setError] = useState('');
  const [recentOrders, setRecentOrders] = useState(null);
  const [ordersError, setOrdersError] = useState('');
  const [recentActivity, setRecentActivity] = useState(null);
  const [activityError, setActivityError] = useState('');
  const [salesOverview, setSalesOverview] = useState(null);
  const [salesError, setSalesError] = useState('');
  const [branches, setBranches] = useState(null);
  const [branchesError, setBranchesError] = useState('');
  const [staff, setStaff] = useState(null);
  const [staffError, setStaffError] = useState('');
  const [roles, setRoles] = useState(null);
  const [rolesError, setRolesError] = useState('');
  useEffect(() => {
    let active = true;
    request('/dashboard')
      .then((data) => { if (active) setDashboard(data); })
      .catch((cause) => { if (active) setError(cause.message); });
    request('/orders')
      .then((orders) => { if (active) setRecentOrders(orders.slice(0, 5)); })
      .catch((cause) => { if (active) setOrdersError(cause.message); });
    request('/staff/activity?limit=5')
      .then((activity) => { if (active) setRecentActivity(activity); })
      .catch((cause) => { if (active) setActivityError(cause.message); });
    request('/reports/sales')
      .then((rows) => { if (active) setSalesOverview(rows); })
      .catch((cause) => { if (active) setSalesError(cause.message); });
    request('/branches')
      .then((rows) => { if (active) setBranches(Array.isArray(rows) ? rows : rows?.branches || []); })
      .catch((cause) => { if (active) setBranchesError(cause.message || 'Branches could not be loaded.'); });
    request('/staff')
      .then((rows) => { if (active) setStaff(Array.isArray(rows) ? rows : rows?.staff || []); })
      .catch((cause) => { if (active) setStaffError(cause.message || 'Staff accounts could not be loaded.'); });
    Promise.all([request('/staff/roles'), request('/profile')])
      .then(([rows, profile]) => {
        if (!active) return;
        const roleRows = Array.isArray(rows) ? rows : rows?.roles || [];
        const canAssignElevatedRoles = ['Owner', 'Administrator'].includes(profile.role);
        setRoles(roleRows.filter((role) => canAssignElevatedRoles || !['Owner', 'Administrator', 'Manager'].includes(role.name)));
      })
      .catch((cause) => { if (active) setRolesError(cause.message || 'Role permissions could not be loaded.'); });
    return () => { active = false; };
  }, []);

  return (
    <main className="solo-page dashboard-solo">
      <section className="dashboard-page-heading">
        <div className="dashboard-heading-copy"><p className="solo-kicker">Your business at a glance</p><h1>Good morning{dashboard?.businessName ? `, ${dashboard.businessName}` : ''}.</h1><p className="solo-intro">A clear view of today's trade, stock and team activity.</p></div>
        <div className="dashboard-heading-actions">
          <GlareHover className="dashboard-glare">
            <Link className="dashboard-primary-action" to="/pos"><ShoppingCart size={16} /> New sale <ArrowRight size={15} /></Link>
          </GlareHover>
          <Link className="dashboard-secondary-action" to="/products/new"><PackagePlus size={16} /> Add product</Link>
        </div>
      </section>
      {error ? <p className="solo-alert">{error}</p> : !dashboard ? <p className="solo-muted">Loading your business activity…</p> : <>
        <section className="metric-ribbon">
          <article className="dashboard-metric">
            <span className="dashboard-metric-icon"><CircleDollarSign size={17} strokeWidth={1.8} /></span>
            <small>SALES TODAY</small><strong>{money(dashboard.salesToday)}</strong><span>Paid sales recorded today</span>
          </article>
          <article className="dashboard-metric">
            <span className="dashboard-metric-icon"><ShoppingBag size={17} strokeWidth={1.8} /></span>
            <small>ALL ORDERS</small><strong>{dashboard.transactionCount}</strong><span>Orders across your business</span>
          </article>
          <article className="dashboard-metric">
            <span className="dashboard-metric-icon"><ChartNoAxesCombined size={17} strokeWidth={1.8} /></span>
            <small>EST. STOCK MARGIN</small><strong>{money(dashboard.grossProfit)}</strong><span>Margin across current stock</span>
          </article>
          <article className="dashboard-metric metric-alert">
            <span className="dashboard-metric-icon"><CircleAlert size={17} strokeWidth={1.8} /></span>
            <small>LOW STOCK</small><strong>{dashboard.lowStock}</strong><span>Products at or below minimum</span>
          </article>
        </section>
        <section className="dashboard-quick-actions" aria-labelledby="dashboard-quick-actions-title">
          <div className="dashboard-quick-heading">
            <div><p className="solo-kicker">Shortcuts</p><h2 id="dashboard-quick-actions-title">Quick actions</h2></div>
          </div>
          <div className="dashboard-quick-grid">
            {quickActions.map(({ label, to, icon: Icon }) => (
              <Link className="dashboard-quick-action" key={to} to={to}>
                <span className="dashboard-quick-icon"><Icon size={17} strokeWidth={1.8} /></span>
                <strong>{label}</strong>
                <ArrowRight className="dashboard-quick-arrow" size={14} />
              </Link>
            ))}
          </div>
        </section>
        <section className="solo-sheet dashboard-business-panel">
          <div className="feed-heading">
            <div><p className="solo-kicker">Business setup</p><h2>Branches &amp; teams</h2></div>
            <div className="dashboard-business-actions">
              <Link to="/branches/new"><Plus size={14} /> Create branch</Link>
              <Link to="/staff/roles"><ShieldCheck size={14} /> Staff roles</Link>
            </div>
          </div>
          <p className="dashboard-business-intro">Create locations, add staff accounts to each branch, and review the access roles assigned to your team.</p>
          {branchesError && <p className="feed-message" role="alert">Branches: {branchesError}</p>}
          {staffError && <p className="feed-message" role="alert">Staff: {staffError}</p>}
          <div className="dashboard-business-grid">
            <div className="dashboard-branch-grid">
              {branches === null ? <p className="feed-message" role="status">Loading branches…</p> : branches.length ? branches.map((branch) => {
                const branchStaff = (staff || []).filter((member) => (
                  !member.branch_scope_enabled
                  || member.branches?.some((assignedBranch) => String(assignedBranch.id) === String(branch.id))
                ));
                return (
                  <article className="dashboard-branch-card" key={branch.id}>
                    <div className="dashboard-branch-heading">
                      <span className="dashboard-branch-icon"><Store size={17} /></span>
                      <span className={`dashboard-branch-status${branch.is_active ? '' : ' is-inactive'}`}>{branch.is_active ? 'Active' : 'Inactive'}</span>
                    </div>
                    <h3>{branch.name}</h3>
                    <p className="dashboard-branch-address">{branch.address || 'Branch address not set'}</p>
                    {staffError ? <p className="feed-message">Team assignments unavailable.</p> : staff === null ? <p className="feed-message">Loading team…</p> : (
                      <div className="dashboard-branch-team">
                        <div className="dashboard-branch-team-title"><Users size={14} /><span>{branchStaff.length} team {branchStaff.length === 1 ? 'member' : 'members'}</span></div>
                        {branchStaff.length ? branchStaff.slice(0, 4).map((member) => (
                          <div className="dashboard-team-member" key={member.id}>
                            <span>{member.name}</span><b>{member.role}</b>
                          </div>
                        )) : <p className="feed-message">No staff accounts assigned yet.</p>}
                        {branchStaff.length > 4 && <p className="dashboard-team-more">and {branchStaff.length - 4} more</p>}
                      </div>
                    )}
                    <div className="dashboard-branch-actions">
                      <Link to={`/staff/new?branchId=${encodeURIComponent(branch.id)}`}><Plus size={13} /> Add staff account</Link>
                      <Link to={`/branches/${encodeURIComponent(branch.id)}`}>Branch details <ArrowRight size={13} /></Link>
                    </div>
                  </article>
                );
              }) : <div className="dashboard-branch-empty"><Store size={20} /><strong>No branches yet</strong><span>Create your first branch to assign a team and manage its operations.</span><Link to="/branches/new">Create a branch <ArrowRight size={13} /></Link></div>}
            </div>
            <section className="dashboard-role-card">
              <div className="dashboard-role-card-heading"><ShieldCheck size={17} /><div><small>ACCESS CONTROL</small><h3>Roles allowed</h3></div></div>
              {rolesError ? <p className="feed-message" role="alert">{rolesError}</p> : roles === null ? <p className="feed-message" role="status">Loading available roles…</p> : roles.length ? (
                <ul className="dashboard-role-list">{roles.map((role) => (
                  <li key={role.name}><span>{role.name}</span><small>{role.permissions?.length || 0} permissions</small></li>
                ))}</ul>
              ) : <p className="feed-message">No staff roles are available.</p>}
              <p className="dashboard-role-note">Role and branch access are enforced by the server. Elevated roles may be restricted when creating staff accounts.</p>
              <Link to="/staff/roles">View role permissions <ArrowRight size={13} /></Link>
            </section>
          </div>
        </section>
        <section className="dashboard-primary-grid">
          <article className="solo-sheet sales-overview-panel">
            <div className="feed-heading"><div><p className="solo-kicker">Sales performance</p><h2>Recent sales</h2></div></div>
            <SalesOverview rows={salesOverview} error={salesError} />
          </article>
          <article className="solo-sheet best-sellers-panel">
            <div className="feed-heading"><div><p className="solo-kicker">Product performance</p><h2>Best sellers</h2></div></div>
            {dashboard.topProducts?.length ? dashboard.topProducts.map((item, index) => <div className="rank-row" key={item.name}><b>{String(index + 1).padStart(2, '0')}</b><span>{item.name}</span><strong>{item.sold_count} sold</strong></div>) : <p className="feed-message">Sales activity will appear as orders are completed.</p>}
          </article>
        </section>
        <section className="dashboard-columns">
          <article className="solo-sheet stock-watch-panel"><div className="feed-heading"><div><p className="solo-kicker">Needs attention</p><h2>Low stock</h2></div></div>{dashboard.lowStockItems?.length ? dashboard.lowStockItems.slice(0, 5).map((item) => <div className="stock-row" key={item.id}><span>{item.name}</span><strong>{item.quantity} left</strong></div>) : <p className="feed-message">No products are below their minimum stock levels.</p>}</article>
          <article className="solo-sheet"><div className="feed-heading"><div><p className="solo-kicker">Recent activity</p><h2>Team updates</h2></div></div>{activityError ? <p className="feed-message" role="status">Activity is unavailable: {activityError}</p> : recentActivity === null ? <p className="feed-message" role="status">Loading activity…</p> : recentActivity.length ? <div className="recent-activity-list">{recentActivity.slice(0, 4).map((item) => <article className="recent-activity-row" key={item.id}><span className="activity-marker" aria-hidden="true" /><div><strong>{readableAction(item.action)}</strong><small>{item.actor_name || 'POS.IMARA'} · {formatActivityDate(item.created_at)}</small></div></article>)}</div> : <p className="feed-message">Important business actions will appear here.</p>}</article>
        </section>
        <section className="solo-sheet dashboard-orders-panel">
          <div className="feed-heading"><div><p className="solo-kicker">Latest transactions</p><h2>Recent orders</h2></div></div>
          {ordersError ? <p className="feed-message" role="status">Orders are unavailable: {ordersError}</p> : recentOrders === null ? <p className="feed-message" role="status">Loading recent orders…</p> : recentOrders.length ? <div className="recent-order-list">{recentOrders.slice(0, 4).map((order) => <article className="recent-order-row" key={order.id}><span><strong>{order.order_number}</strong><small>{order.customer_name || 'Walk-in customer'} · {formatActivityDate(order.created_at)}</small></span><span className="recent-order-total"><strong>{money(order.total)}</strong><small className={`order-status ${order.payment_status}`}>{readableAction(order.payment_status)}</small></span></article>)}</div> : <p className="feed-message">Orders will appear here as sales are completed.</p>}
        </section>
      </>}
    </main>
  );
}

export default BusinessDashboardPage;
