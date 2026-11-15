import { useState } from 'react';
import { Link } from 'react-router-dom';
import { styles, useResource } from '../CatalogOperationsShared.jsx';

export function BranchesPage() {
  const { data, error, loading } = useResource('/branches');
  const [query, setQuery] = useState('');
  const branches = data.filter((branch) => `${branch.name} ${branch.address} ${branch.contact_name} ${branch.phone} ${branch.email}`
    .toLowerCase().includes(query.toLowerCase()));
  const activeCount = data.filter((branch) => branch.is_active).length;
  const inactiveCount = data.length - activeCount;

  return <main className="imara-page">
    <style>{`${styles}\n.imara-page .branch-card{display:flex;flex-direction:column;min-height:230px}.imara-page .branch-card .branch-actions{display:flex;gap:7px;flex-wrap:wrap;margin-top:auto;padding-top:16px}.imara-page .branch-card .branch-actions a{font-size:.76rem}.imara-page .branch-card-head{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}.imara-page .branch-register{display:flex;justify-content:space-between;gap:12px;align-items:center}`}</style>
    <header className="mast">
      <div><p className="kicker">Locations / Network</p><h1>Branch network</h1><p className="lede">One business, with separate stock, sales and team access at every physical location.</p></div>
      <div className="actions"><Link className="btn" to="/branches/new">Add branch</Link><Link className="btn secondary" to="/inventory/transfers">Transfer stock</Link><Link className="btn secondary" to="/reports/branch-performance">Compare performance</Link></div>
    </header>
    <section className="stat-row">
      <div className="paper stat"><small>Accessible locations</small><strong>{loading ? '—' : data.length}</strong></div>
      <div className="paper stat"><small>Active branches</small><strong>{loading ? '—' : activeCount}</strong></div>
      <div className="paper stat"><small>Inactive locations</small><strong>{loading ? '—' : inactiveCount}</strong></div>
    </section>
    {error && <div className="alert error" role="alert">{error}</div>}
    {loading ? <section className="paper pad"><p className="quiet">Loading branch network…</p></section> : <>
      {data.length > 0 && <section className="paper pad" style={{ marginBottom: 16 }}>
        <div className="toolbar"><input className="search" aria-label="Search branches" placeholder="Search by location or contact…" value={query} onChange={(event) => setQuery(event.target.value)} /><span className="quiet">{branches.length} matching branches</span></div>
      </section>}
      {branches.length ? <section className="tile-grid">
        {branches.map((branch, index) => <article className="tile branch-card" key={branch.id}>
          <div className="branch-card-head"><p className="kicker">LOCATION / {String(index + 1).padStart(2, '0')}</p><span className={`pill ${branch.is_active ? '' : 'warn'}`}>{branch.is_active ? 'Active' : 'Inactive'}</span></div>
          <h3>{branch.name}</h3>
          <p className="quiet">{branch.address || 'Address not provided'}</p>
          {(branch.contact_name || branch.phone || branch.email) && <p className="quiet">{[branch.contact_name, branch.phone, branch.email].filter(Boolean).join(' · ')}</p>}
          <div className="branch-actions">
            <Link to={`/branches/${encodeURIComponent(branch.id)}`}>Branch profile</Link>
            <Link to={`/branches/${encodeURIComponent(branch.id)}/inventory`}>Inventory</Link>
            <Link to={`/branches/${encodeURIComponent(branch.id)}/sales`}>Sales</Link>
          </div>
        </article>)}
      </section> : <section className="paper pad"><div className="empty">{data.length ? 'No branches match your search.' : 'No branches are accessible for this account.'}</div></section>}
    </>}
    {!loading && data.length > 0 && <section className="paper pad branch-register" style={{ marginTop: 18 }}>
      <div><p className="kicker">Location register</p><h2 style={{ marginBottom: 0 }}>Branch details</h2></div>
      <Link to="/reports/branch-performance">Open branch comparison →</Link>
    </section>}
  </main>;
}

export default BranchesPage;
