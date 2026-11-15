import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { styles, useResource, money } from '../CatalogOperationsShared.jsx';

export function StaffPage() {
  const { data, error, loading } = useResource('/staff');
  const { state } = useLocation();
  const [query, setQuery] = useState('');
  const staff = data.filter((row) => `${row.name} ${row.email} ${row.role} ${row.branches.map((branch) => branch.name).join(' ')}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <main className="imara-page">
      <style>{styles}</style>
      <header className="mast">
        <div><p className="kicker">People / Access directory</p><h1>Staff</h1><p className="lede">Manage team roles, branch access and the sales each staff member has processed.</p></div>
        <div className="actions"><Link className="btn" to="/staff/new">Add staff</Link><Link className="btn secondary" to="/staff/roles">Role permissions</Link></div>
      </header>
      <section className="stat-row">
        <div className="paper stat"><small>Team members</small><strong>{loading ? '—' : data.length}</strong></div>
        <div className="paper stat"><small>Active accounts</small><strong>{loading ? '—' : data.filter((member) => member.status === 'active').length}</strong></div>
        <div className="paper stat"><small>Net sales recorded</small><strong>{loading ? '—' : money(data.reduce((sum, member) => sum + Number(member.net_sales || 0), 0))}</strong></div>
      </section>
      <section className="paper pad">
        <div className="toolbar"><input className="search" aria-label="Search staff" placeholder="Search name, email, role or branch…" value={query} onChange={(event) => setQuery(event.target.value)} /><Link to="/staff/activity">View staff activity →</Link></div>
        {state?.notice && <div className="alert success" role="status">{state.notice}</div>}
        {error && <div className="alert error" role="alert">{error}</div>}
        {loading ? <p className="quiet">Loading staff…</p> : staff.length ? (
          <div className="table-wrap"><table><thead><tr><th>Team member</th><th>Role</th><th>Branch access</th><th>Status</th><th>Paid sales</th><th>Net sales</th></tr></thead>
            <tbody>{staff.map((member) => <tr key={member.id}>
              <td><Link to={`/staff/${encodeURIComponent(member.id)}`}><b>{member.name}</b></Link><small className="quiet" style={{ display: 'block' }}>{member.email}</small></td>
              <td>{member.role}</td>
              <td>{member.branch_scope_enabled ? member.branches.map((branch) => branch.name).join(', ') || 'No branches assigned' : 'All branches'}</td>
              <td><span className={`pill ${member.status === 'active' ? '' : 'warn'}`}>{member.status}</span></td>
              <td>{member.completed_sales}</td>
              <td>{money(member.net_sales)}</td>
            </tr>)}</tbody>
          </table></div>
        ) : <div className="empty">No team members match.</div>}
      </section>
      <p className="quiet" style={{ marginTop: 14 }}>Staff roles are enforced by the API. Branch assignments limit POS checkout, branch records and inventory operations.</p>
    </main>
  );
}

export default StaffPage;
