import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { request, styles, money } from '../CatalogOperationsShared.jsx';

export function StaffDetailsPage() {
  const { id } = useParams();
  const [detail, setDetail] = useState(null);
  const [sales, setSales] = useState([]);
  const [roles, setRoles] = useState([]);
  const [branches, setBranches] = useState([]);
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [initialRole, setInitialRole] = useState('');
  const [initialStatus, setInitialStatus] = useState('');
  const [branchScope, setBranchScope] = useState(false);
  const [branchIds, setBranchIds] = useState([]);
  const [initialBranchScope, setInitialBranchScope] = useState(false);
  const [initialBranchIds, setInitialBranchIds] = useState([]);
  const [canRemoveScope, setCanRemoveScope] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([
      request(`/staff/${encodeURIComponent(id)}`),
      request(`/staff/${encodeURIComponent(id)}/sales`),
      request('/staff/roles'),
      request('/branches'),
      request('/profile'),
    ]).then(([staffResult, salesResult, roleResult, branchResult, profile]) => {
      if (!active) return;
      setDetail(staffResult);
      setSales(Array.isArray(salesResult) ? salesResult : salesResult.sales || []);
      const roleRows = Array.isArray(roleResult) ? roleResult : roleResult.roles || [];
      setRoles(roleRows.filter((item) => ['Owner', 'Administrator'].includes(profile.role)
        || !['Owner', 'Administrator', 'Manager'].includes(item.name) || item.name === staffResult.role));
      setBranches((Array.isArray(branchResult) ? branchResult : branchResult.branches || []).filter((branch) => branch.is_active !== 0));
      setRole(staffResult.role);
      setInitialRole(staffResult.role);
      setStatus(staffResult.status);
      setInitialStatus(staffResult.status);
      const currentScope = Boolean(staffResult.branch_scope_enabled);
      const currentBranchIds = (staffResult.branches || []).map((branch) => String(branch.id));
      setBranchScope(currentScope);
      setInitialBranchScope(currentScope);
      setBranchIds(currentBranchIds);
      setInitialBranchIds(currentBranchIds);
      setCanRemoveScope(['Owner', 'Administrator'].includes(profile.role) || !profile.branch_scope_enabled);
      setError('');
    }).catch((loadError) => {
      if (active) setError(loadError.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [id, revision]);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      if (branchScope && branchIds.length === 0) {
        setError('Select at least one branch or turn off branch restrictions.');
        return;
      }
      const selectedBranches = [...branchIds].sort();
      const originalBranches = [...initialBranchIds].sort();
      const assignmentsChanged = branchScope !== initialBranchScope
        || selectedBranches.join('\0') !== originalBranches.join('\0');
      const payload = {
        ...(role !== initialRole ? { role } : {}),
        ...(status !== initialStatus ? { status } : {}),
        ...(assignmentsChanged ? { branchIds: branchScope ? branchIds : [] } : {}),
      };
      if (Object.keys(payload).length === 0) {
        setNotice('There are no changes to save.');
        return;
      }
      await request(`/staff/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setNotice('Staff access and profile updated.');
      setLoading(true);
      setRevision((value) => value + 1);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  }

  function toggleBranch(branchId) {
    setBranchIds((current) => current.includes(String(branchId)) ? current.filter((value) => value !== String(branchId)) : [...current, String(branchId)]);
  }

  return (
    <main className="imara-page">
      <style>{`${styles}\n.imara-page .grid-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.imara-page .field{display:grid;gap:7px;margin:14px 0}.imara-page .check{display:flex;align-items:center;gap:10px;margin:14px 0}.imara-page .check input{width:auto}.imara-page .branch-list{border:1px solid var(--line);border-radius:5px;padding:12px 16px}.imara-page .branch-list legend{color:var(--green);font-size:.78rem;font-weight:800}.imara-page .permission-list,.imara-page .activity-list{padding-left:20px;line-height:1.9}.imara-page .activity-list{list-style:none;padding:0}.imara-page .activity-list li{padding:10px 0;border-bottom:1px solid var(--line)}@media(max-width:760px){.imara-page .grid-two{grid-template-columns:1fr}}`}</style>
      <div className="toolbar"><Link to="/staff">← Staff directory</Link><Link to="/staff/activity">Staff activity →</Link></div>
      {loading ? <p className="quiet">Loading staff profile…</p> : error && !detail ? <div className="alert error" role="alert">{error}</div> : detail && <>
        <header className="mast">
          <div><p className="kicker">Staff profile / {detail.id}</p><h1>{detail.name}</h1><p className="lede">{detail.email} · {detail.role}</p></div>
          <span className={`pill ${detail.status === 'active' ? '' : 'warn'}`}>{detail.status}</span>
        </header>
        {error && <div className="alert error" role="alert">{error}</div>}
        {notice && <div className="alert success" role="status">{notice}</div>}
        <section className="stat-row">
          <div className="paper stat"><small>Paid sales</small><strong>{detail.completed_sales || 0}</strong></div>
          <div className="paper stat"><small>Net sales</small><strong>{money(detail.net_sales || 0)}</strong></div>
          <div className="paper stat"><small>Role permissions</small><strong>{(roles.find((item) => item.name === detail.role)?.permissions || []).length}</strong></div>
        </section>
        <section className="grid-two">
          <form className="paper pad" onSubmit={save}>
            <h2>Access and assignment</h2>
            <label className="field"><span>Role</span><select value={role} onChange={(event) => setRole(event.target.value)}>{roles.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label>
            <label className="field"><span>Account status</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
            <label className="check"><input type="checkbox" checked={branchScope} disabled={!canRemoveScope} onChange={(event) => setBranchScope(event.target.checked)} /> Restrict this staff member to selected branches</label>
            {branchScope && <fieldset className="branch-list"><legend>Allowed branches</legend>{branches.map((branch) => <label className="check" key={branch.id}><input type="checkbox" checked={branchIds.includes(String(branch.id))} onChange={() => toggleBranch(branch.id)} /> {branch.name}</label>)}{branches.length === 0 && <p className="quiet">No branches are available to assign.</p>}</fieldset>}
            <p className="quiet">Branch-scoped managers can only change assignments within their own access; only an owner/admin or unrestricted manager can remove branch restrictions.</p>
            <button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save staff access'}</button>
          </form>
          <section className="paper pad">
            <h2>Current access</h2>
            <p><b>Branch scope:</b> {detail.branch_scope_enabled ? (detail.branches || []).map((branch) => branch.name).join(', ') || 'No branches assigned' : 'All business branches'}</p>
            {detail.branch_assignments_truncated && <p className="quiet">Other branch assignments are outside your access and remain unchanged when you save.</p>}
            <h3>Role permissions</h3>
            <ul className="permission-list">{(roles.find((item) => item.name === detail.role)?.permissions || []).map((permission) => <li key={permission}>{permission.replaceAll('.', ' ')}</li>)}</ul>
            <p className="quiet">Role permissions are predefined and enforced by the backend.</p>
          </section>
        </section>
        <section className="grid-two" style={{ marginTop: 16 }}>
          <section className="paper pad"><h2>Recent sales</h2>
            {sales.length ? <div className="table-wrap"><table><thead><tr><th>Order</th><th>Date</th><th>Status</th><th>Net total</th></tr></thead><tbody>{sales.map((sale) => <tr key={sale.id}><td>{sale.order_number || sale.reference || sale.id}</td><td>{sale.created_at ? new Date(sale.created_at).toLocaleString() : '—'}</td><td>{sale.status}</td><td>{money(sale.net_total ?? sale.total)}</td></tr>)}</tbody></table></div> : <p className="quiet">No paid sales recorded.</p>}
          </section>
          <section className="paper pad"><h2>Recent activity</h2>
            {detail.activity?.length ? <ul className="activity-list">{detail.activity.map((entry) => <li key={entry.id}><b>{entry.action}</b><small className="quiet" style={{ display: 'block' }}>{entry.created_at ? new Date(entry.created_at).toLocaleString() : ''}</small><span>{Object.keys(entry.details || {}).length ? JSON.stringify(entry.details) : ''}</span></li>)}</ul> : <p className="quiet">No recent staff activity recorded.</p>}
          </section>
        </section>
      </>}
    </main>
  );
}

export default StaffDetailsPage;
