import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { request, styles } from '../CatalogOperationsShared.jsx';

export function AddStaffPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedBranchId = searchParams.get('branchId');
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'Cashier' });
  const [roles, setRoles] = useState([]);
  const [branches, setBranches] = useState([]);
  const [branchScope, setBranchScope] = useState(true);
  const [branchIds, setBranchIds] = useState([]);
  const [canRemoveScope, setCanRemoveScope] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([request('/staff/roles'), request('/branches'), request('/profile')])
      .then(([roleResult, branchResult, profile]) => {
        if (!active) return;
        const roleRows = Array.isArray(roleResult) ? roleResult : roleResult.roles || [];
        const branchRows = (Array.isArray(branchResult) ? branchResult : branchResult.branches || []).filter((branch) => branch.is_active !== 0);
        const availableRoles = roleRows.filter((role) => ['Owner', 'Administrator'].includes(profile.role)
          || !['Owner', 'Administrator', 'Manager'].includes(role.name));
        setRoles(availableRoles);
        setBranches(branchRows);
        setBranchScope(true);
        const requestedBranch = branchRows.find((branch) => String(branch.id) === requestedBranchId);
        setBranchIds(requestedBranch ? [String(requestedBranch.id)] : branchRows.map((branch) => String(branch.id)));
        setCanRemoveScope(['Owner', 'Administrator'].includes(profile.role) || !profile.branch_scope_enabled);
        if (availableRoles.length && !availableRoles.some((role) => role.name === 'Cashier')) {
          setForm((current) => ({ ...current, role: availableRoles[0].name }));
        }
      })
      .catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [requestedBranchId]);

  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const toggleBranch = (branchId) => setBranchIds((current) => current.includes(String(branchId))
    ? current.filter((value) => value !== String(branchId))
    : [...current, String(branchId)]);

  async function save(event) {
    event.preventDefault();
    setError('');
    if (branchScope && branchIds.length === 0) {
      setError('Select at least one branch or turn off branch restrictions.');
      return;
    }
    setBusy(true);
    try {
      await request('/staff', {
        method: 'POST',
        body: JSON.stringify({ ...form, ...(branchScope ? { branchIds } : {}) }),
      });
      navigate('/staff', { state: { notice: 'Staff account created.' } });
    } catch (cause) {
      setError(cause.message || 'Could not create this staff account.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="imara-page">
    <style>{`${styles}\n.imara-page .check{display:flex;align-items:center;gap:10px;margin:16px 0}.imara-page .check input{width:auto}.imara-page .branch-list{border:1px solid var(--line);border-radius:5px;padding:12px 16px}.imara-page .branch-list legend{color:var(--green);font-size:.78rem;font-weight:800}`}</style>
    <div className="toolbar"><Link to="/staff">← Staff directory</Link></div>
    <header className="mast"><div><p className="kicker">People / Add to team</p><h1>Add staff</h1><p className="lede">Create a staff login and define its role and branch access.</p></div><span className="id-stamp">POST · /API/STAFF</span></header>
    {error && <div className="alert error" role="alert">{error}</div>}
    <div className="split">
      <form className="paper pad" onSubmit={save}>
        <div className="form-grid">
          <label className="wide">Full name<input required minLength="2" value={form.name} onChange={set('name')} placeholder="Team member" /></label>
          <label className="wide">Work email<input required type="email" value={form.email} onChange={set('email')} placeholder="name@business.com" /></label>
          <label className="wide">Temporary password<input required minLength="8" type="password" value={form.password} onChange={set('password')} placeholder="At least 8 characters" /></label>
          <label className="wide">Role<select value={form.role} onChange={set('role')} disabled={loading}>{roles.map((role) => <option key={role.name} value={role.name}>{role.name}</option>)}</select></label>
        </div>
        <label className="check"><input type="checkbox" checked={branchScope} disabled={!canRemoveScope} onChange={(event) => setBranchScope(event.target.checked)} /> Restrict this staff member to selected branches</label>
        {branchScope && <fieldset className="branch-list"><legend>Allowed branches</legend>{branches.map((branch) => <label className="check" key={branch.id}><input type="checkbox" checked={branchIds.includes(String(branch.id))} onChange={() => toggleBranch(branch.id)} /> {branch.name}</label>)}{branches.length === 0 && <p className="quiet">No branches are available to assign.</p>}</fieldset>}
        <p className="quiet">Branch access is restricted by default. Only owners/admins or unrestricted managers can create business-wide staff access; elevated roles can only be assigned by an owner or administrator.</p>
        <div className="form-actions"><button className="btn" disabled={busy || loading || (branchScope && branchIds.length === 0)}>{busy ? 'Creating…' : 'Create staff account ↗'}</button></div>
      </form>
      <aside className="focus-card"><p className="kicker">Access note</p><h2>Permissions follow the role</h2><p className="quiet">{roles.find((role) => role.name === form.role)?.permissions?.join(', ') || 'Role permissions are loading.'}</p><p className="quiet">The initial password should be shared securely with the staff member. A self-service invitation flow is not configured.</p></aside>
    </div>
  </main>;
}

export default AddStaffPage;
