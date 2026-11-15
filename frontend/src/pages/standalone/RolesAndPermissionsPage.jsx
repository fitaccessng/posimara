import { styles, useResource } from '../CatalogOperationsShared.jsx';

export function RolesAndPermissionsPage() {
  const { data: roles, error, loading, refresh } = useResource('/staff/roles');
  return (
    <main className="imara-page">
      <style>{styles}</style>
      <header className="mast">
        <div><p className="kicker">People / Governance</p><h1>Roles &amp; permissions</h1><p className="lede">The access rules currently enforced by the backend.</p></div>
        <span className="id-stamp">LIVE POLICY</span>
      </header>
      {error && <p className="alert error" role="alert">{error}</p>}
      <section className="paper pad">
        <div className="toolbar"><h2 style={{ margin: 0 }}>Role permissions</h2><button className="btn secondary" type="button" onClick={refresh}>Refresh</button></div>
        {loading ? <p className="quiet">Loading roles...</p> : (
          <div className="tile-grid">{roles.map((role) => (
            <article className="tile" key={role.name}>
              <p className="kicker">ACCESS ROLE</p>
              <h3>{role.name}</h3>
              {role.permissions?.length
                ? <ul className="compact-list">{role.permissions.map((permission) => <li key={permission}>{permission}</li>)}</ul>
                : <p className="quiet">No permissions assigned.</p>}
            </article>
          ))}</div>
        )}
      </section>
    </main>
  );
}

export default RolesAndPermissionsPage;
