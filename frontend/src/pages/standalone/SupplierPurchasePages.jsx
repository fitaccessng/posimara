import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { styles, request, money } from '../CatalogOperationsShared.jsx';
import { useSession } from '../../useSession.js';
import { useConfirm } from '../useConfirm.js';

const supplierRoles = new Set(['Owner', 'Administrator', 'Manager', 'Inventory Staff']);
const purchaseRoles = new Set(['Owner', 'Administrator', 'Manager', 'Inventory Staff']);

function PageFrame({ children }) {
  return <main className="imara-page"><style>{styles}</style><style>{`
    .imara-page{font-family:'Poppins',sans-serif}
    .supply-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 22px}
    .supply-tabs a{padding:9px 13px;border:1px solid #dce3db;border-radius:5px;color:#34443a;text-decoration:none;font-size:.82rem;font-weight:700}
    .supply-tabs a.active{border-color:#246344;background:#246344;color:#fff}
    .supply-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px;align-items:end}
    .supply-form label{display:grid;gap:6px;color:#47574b;font-size:.8rem;font-weight:700}
    .supply-form input,.supply-form select,.supply-form textarea{min-width:0;width:100%;padding:10px 11px;border:1px solid #dce3db;border-radius:5px;background:#fff;color:#17211b;font:inherit}
    .supply-form .wide{grid-column:1/-1}
    .supply-action{min-height:40px;padding:0 14px;border:0;border-radius:5px;background:#246344;color:#fff;font:inherit;font-weight:700}
    .supply-action:disabled{opacity:.55;cursor:not-allowed}
    .supply-inline{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .purchase-line{display:grid;grid-template-columns:minmax(180px,2fr) minmax(100px,.7fr) minmax(120px,1fr) auto;gap:9px;align-items:end;margin:12px 0}
    .purchase-line label{display:grid;gap:6px;font-size:.77rem;font-weight:700}
    .purchase-line input,.purchase-line select{min-width:0;width:100%;padding:10px;border:1px solid #dce3db;border-radius:5px;background:#fff;color:#17211b;font:inherit}
    .purchase-remove{min-height:38px;padding:0 10px;border:1px solid #d9b8ac;border-radius:5px;background:#fff;color:#923f32}
    @media(max-width:700px){.supply-form{grid-template-columns:1fr}.supply-form .wide{grid-column:auto}.purchase-line{grid-template-columns:1fr 1fr}.purchase-line label:first-child{grid-column:1/-1}}
  `}</style>{children}</main>;
}

function SupplyTabs({ active }) {
  return <nav className="supply-tabs" aria-label="Purchasing"><Link className={active === 'suppliers' ? 'active' : ''} to="/suppliers">Suppliers</Link><Link className={active === 'purchases' ? 'active' : ''} to="/purchases">Purchases</Link></nav>;
}

export function SuppliersPage() {
  const { user } = useSession();
  const confirm = useConfirm();
  const canManage = supplierRoles.has(user?.role);
  const [suppliers, setSuppliers] = useState([]);
  const [query, setQuery] = useState('');
  const [form, setForm] = useState({ name: '', contactName: '', email: '', phone: '', address: '', notes: '' });
  const [editingId, setEditingId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadSuppliers = async () => setSuppliers(await request('/suppliers?includeInactive=true'));
  useEffect(() => {
    let active = true;
    request('/suppliers?includeInactive=true')
      .then((rows) => { if (active) setSuppliers(rows); })
      .catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const visible = useMemo(() => suppliers.filter((supplier) => (
    `${supplier.name} ${supplier.contact_name} ${supplier.email} ${supplier.phone}`.toLowerCase().includes(query.toLowerCase())
  )), [suppliers, query]);
  const activeCount = suppliers.filter((supplier) => supplier.status === 'active').length;
  const updateForm = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      if (editingId) {
        await request(`/suppliers/${encodeURIComponent(editingId)}`, { method: 'PUT', body: JSON.stringify(form) });
      } else {
        await request('/suppliers', { method: 'POST', body: JSON.stringify(form) });
      }
      await loadSuppliers();
      setForm({ name: '', contactName: '', email: '', phone: '', address: '', notes: '' });
      setEditingId('');
      setMessage(editingId ? 'Supplier updated.' : 'Supplier created.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSaving(false);
    }
  };

  const edit = (supplier) => {
    setEditingId(supplier.id);
    setForm({
      name: supplier.name || '',
      contactName: supplier.contact_name || '',
      email: supplier.email || '',
      phone: supplier.phone || '',
      address: supplier.address || '',
      notes: supplier.notes || '',
    });
    setError('');
    setMessage('');
  };

  const deactivate = async (supplier) => {
    if (!await confirm({
      title: 'Deactivate supplier?',
      message: `Deactivate ${supplier.name}? Existing purchase history will be retained.`,
      confirmLabel: 'Deactivate supplier',
      danger: true,
    })) return;
    setError('');
    setMessage('');
    try {
      await request(`/suppliers/${encodeURIComponent(supplier.id)}`, { method: 'DELETE' });
      await loadSuppliers();
      setMessage(`${supplier.name} was deactivated.`);
    } catch (cause) {
      setError(cause.message);
    }
  };

  return <PageFrame><div className="backline"><span /> PURCHASING / SUPPLIER REGISTER</div><header className="mast"><div><p className="kicker">Procurement / Contacts</p><h1>Suppliers</h1><p className="lede">Manage supplier records and retain purchase history when a supplier is deactivated.</p></div><div className="mast-meta"><b>SUPPLIER REGISTER</b>{loading ? 'Loading…' : `${activeCount} active · ${suppliers.length - activeCount} inactive`}</div></header><SupplyTabs active="suppliers" />
    {canManage && <section className="paper pad"><div className="toolbar"><div><p className="kicker">{editingId ? 'Update supplier' : 'New supplier'}</p><h2>{editingId ? 'Edit supplier details' : 'Add a supplier'}</h2></div></div><form className="supply-form" onSubmit={save}>
      <label>Supplier name<input required minLength={2} maxLength={160} value={form.name} onChange={updateForm('name')} /></label>
      <label>Contact name<input maxLength={160} value={form.contactName} onChange={updateForm('contactName')} /></label>
      <label>Email<input type="email" value={form.email} onChange={updateForm('email')} /></label>
      <label>Phone<input maxLength={60} value={form.phone} onChange={updateForm('phone')} /></label>
      <label className="wide">Address<input maxLength={500} value={form.address} onChange={updateForm('address')} /></label>
      <label className="wide">Notes<textarea rows={2} maxLength={2000} value={form.notes} onChange={updateForm('notes')} /></label>
      <div className="supply-inline wide"><button className="supply-action" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Create supplier'}</button>{editingId && <button className="btn secondary" type="button" onClick={() => { setEditingId(''); setForm({ name: '', contactName: '', email: '', phone: '', address: '', notes: '' }); }}>Cancel</button>}</div>
    </form></section>}
    {error && <div className="alert error" role="alert">{error}</div>}{message && <div className="alert success" role="status">{message}</div>}
    <section className="paper pad"><div className="toolbar"><input className="search" aria-label="Search suppliers" placeholder="Search supplier or contact…" value={query} onChange={(event) => setQuery(event.target.value)} /><span className="quiet">{visible.length} records</span></div>
      {loading ? <p className="quiet">Loading suppliers…</p> : visible.length ? <div className="table-wrap"><table><thead><tr><th>Supplier</th><th>Contact</th><th>Email</th><th>Phone</th><th>Status</th>{canManage && <th>Actions</th>}</tr></thead><tbody>{visible.map((supplier) => <tr key={supplier.id}><td><b>{supplier.name}</b></td><td>{supplier.contact_name || '—'}</td><td>{supplier.email || '—'}</td><td>{supplier.phone || '—'}</td><td><span className={`pill ${supplier.status === 'active' ? '' : 'warn'}`}>{supplier.status}</span></td>{canManage && <td><div className="supply-inline"><button className="btn secondary" onClick={() => edit(supplier)}>Edit</button>{supplier.status === 'active' && <button className="purchase-remove" onClick={() => deactivate(supplier)}>Deactivate</button>}</div></td>}</tr>)}</tbody></table></div> : <div className="empty">No suppliers match your search.</div>}
    </section>
  </PageFrame>;
}

export function PurchasesPage() {
  const { user } = useSession();
  const canCreate = purchaseRoles.has(user?.role);
  const [purchases, setPurchases] = useState([]);
  const [status, setStatus] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    request('/purchases')
      .then((rows) => { if (active) setPurchases(rows); })
      .catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const filtered = status === 'all' ? purchases : purchases.filter((purchase) => purchase.status === status);
  const pendingCount = purchases.filter((purchase) => purchase.status === 'ordered').length;
  const total = purchases.reduce((sum, purchase) => sum + Number(purchase.total_cost || 0), 0);

  return <PageFrame><div className="backline"><span /> PURCHASING / STOCK ORDERS</div><header className="mast"><div><p className="kicker">Procurement / Ledger</p><h1>Purchases</h1><p className="lede">Purchase orders are tracked separately from stock; inventory changes when goods are received.</p></div>{canCreate && <Link className="btn" to="/purchases/new">Create purchase order ↗</Link>}</header><SupplyTabs active="purchases" />
    <section className="stat-row"><div className="paper stat"><small>Purchase orders</small><strong>{loading ? '—' : purchases.length}</strong></div><div className="paper stat"><small>Awaiting receipt</small><strong>{loading ? '—' : pendingCount}</strong></div><div className="paper stat"><small>Recorded purchase cost</small><strong>{loading ? '—' : money(total)}</strong></div></section>
    {error && <div className="alert error" role="alert">{error}</div>}
    <section className="paper pad"><div className="toolbar"><label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">All statuses</option><option value="ordered">Awaiting receipt</option><option value="received">Received</option></select></label><span className="quiet">{filtered.length} orders</span></div>
      {loading ? <p className="quiet">Loading purchase orders…</p> : filtered.length ? <div className="table-wrap"><table><thead><tr><th>Created</th><th>Supplier</th><th>Branch</th><th>Items</th><th>Status</th><th>Total cost</th><th /></tr></thead><tbody>{filtered.map((purchase) => <tr key={purchase.id}><td>{new Date(purchase.created_at).toLocaleDateString()}</td><td>{purchase.supplier_name}</td><td>{purchase.branch_name}</td><td>{purchase.items?.length || 0}</td><td><span className={`pill ${purchase.status === 'received' ? '' : 'warn'}`}>{purchase.status}</span></td><td>{money(purchase.total_cost)}</td><td><Link to={`/purchases/${encodeURIComponent(purchase.id)}`}>Open →</Link></td></tr>)}</tbody></table></div> : <div className="empty">No purchase orders to show.</div>}
    </section>
  </PageFrame>;
}

export function NewPurchasePage() {
  const navigate = useNavigate();
  const { user } = useSession();
  const canCreate = purchaseRoles.has(user?.role);
  const [suppliers, setSuppliers] = useState([]);
  const [branches, setBranches] = useState([]);
  const [products, setProducts] = useState([]);
  const [supplierId, setSupplierId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState([{ productId: '', quantity: '1', unitCost: '' }]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([request('/suppliers'), request('/branches'), request('/products')])
      .then(([supplierRows, branchRows, productRows]) => {
        if (!active) return;
        const activeBranches = branchRows.filter((branch) => branch.is_active !== 0);
        setSuppliers(supplierRows.filter((supplier) => supplier.status === 'active'));
        setBranches(activeBranches);
        setProducts(productRows.filter((product) => product.status === 'active'));
        if (activeBranches[0]) setBranchId(activeBranches[0].id);
      })
      .catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const usedProducts = new Set(items.map((item) => item.productId).filter(Boolean));
  const total = items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.unitCost || 0), 0);
  const updateItem = (index, key, value) => setItems((current) => current.map((item, currentIndex) => (
    currentIndex === index ? { ...item, [key]: value } : item
  )));
  const addItem = () => setItems((current) => [...current, { productId: '', quantity: '1', unitCost: '' }]);
  const removeItem = (index) => setItems((current) => current.length === 1 ? current : current.filter((_, currentIndex) => currentIndex !== index));

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const result = await request('/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplierId,
          branchId,
          notes: notes.trim(),
          items: items.map((item) => ({ productId: item.productId, quantity: Number(item.quantity), unitCost: Number(item.unitCost) })),
        }),
      });
      navigate(`/purchases/${encodeURIComponent(result.id)}`);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSaving(false);
    }
  };

  if (!canCreate) return <PageFrame><div className="backline"><span /> PURCHASING / STOCK ORDER</div><div className="alert error" role="alert">Your role cannot create purchase orders.</div><Link className="btn secondary" to="/purchases">Back to purchases</Link></PageFrame>;

  return <PageFrame><div className="backline"><span /> PURCHASING / NEW ORDER</div><header className="mast"><div><p className="kicker">Procurement / New order</p><h1>Create purchase order</h1><p className="lede">Creating an order records expected goods only. Stock increases when the order is received.</p></div><Link className="btn secondary" to="/purchases">Back to purchases</Link></header>
    {loading ? <p className="quiet" role="status">Loading suppliers, branches, and products…</p> : !suppliers.length ? <div className="alert">Add an active supplier before creating a purchase order. <Link to="/suppliers">Open suppliers →</Link></div> : !products.length ? <div className="alert">An active product is required for a purchase order. <Link to="/products/new">Add product →</Link></div> : <section className="paper pad"><form onSubmit={submit}>
      <div className="supply-form"><label>Supplier<select required value={supplierId} onChange={(event) => setSupplierId(event.target.value)}><option value="">Select supplier</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label><label>Receiving branch<select required value={branchId} onChange={(event) => setBranchId(event.target.value)}><option value="">Select branch</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label></div>
      <div className="toolbar"><h2>Items</h2><button className="btn secondary" type="button" onClick={addItem} disabled={items.length >= products.length}>Add item</button></div>
      {items.map((item, index) => <div className="purchase-line" key={index}><label>Product<select required value={item.productId} onChange={(event) => updateItem(index, 'productId', event.target.value)}><option value="">Select product</option>{products.filter((product) => !usedProducts.has(product.id) || product.id === item.productId).map((product) => <option key={product.id} value={product.id}>{product.name} {product.sku ? `· ${product.sku}` : ''}</option>)}</select></label><label>Quantity<input required type="number" min="1" max="1000000" step="1" value={item.quantity} onChange={(event) => updateItem(index, 'quantity', event.target.value)} /></label><label>Unit cost<input required type="number" min="0" max="1000000000" step=".01" value={item.unitCost} onChange={(event) => updateItem(index, 'unitCost', event.target.value)} /></label><button className="purchase-remove" type="button" disabled={items.length === 1} onClick={() => removeItem(index)}>Remove</button></div>)}
      <label style={{ display: 'grid', gap: 7, marginTop: 16 }}>Notes<textarea rows={3} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
      <div className="toolbar"><strong>Purchase total: {money(total)}</strong><button className="supply-action" disabled={saving || !supplierId || !branchId || items.some((item) => !item.productId || Number(item.quantity) < 1 || Number(item.unitCost) < 0)}>{saving ? 'Creating…' : 'Create order'}</button></div>
      {error && <div className="alert error" role="alert">{error}</div>}
    </form></section>}
    {error && loading && <div className="alert error" role="alert">{error}</div>}
  </PageFrame>;
}

export function PurchaseDetailsPage() {
  const { purchaseId } = useParams();
  const { user } = useSession();
  const confirm = useConfirm();
  const canReceive = purchaseRoles.has(user?.role);
  const [purchase, setPurchase] = useState(null);
  const [loading, setLoading] = useState(true);
  const [receiving, setReceiving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const load = async () => setPurchase(await request(`/purchases/${encodeURIComponent(purchaseId)}`));

  useEffect(() => {
    let active = true;
    request(`/purchases/${encodeURIComponent(purchaseId)}`)
      .then((result) => { if (active) setPurchase(result); })
      .catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [purchaseId]);

  const receive = async () => {
    if (!await confirm({
      title: 'Receive purchase order?',
      message: 'Confirm that all items on this purchase order have physically arrived at the selected branch? This will update live stock.',
      confirmLabel: 'Receive goods',
    })) return;
    setReceiving(true);
    setError('');
    setMessage('');
    try {
      const result = await request(`/purchases/${encodeURIComponent(purchaseId)}/receive`, { method: 'POST', body: JSON.stringify({}) });
      setPurchase(result.purchase);
      setMessage(result.alreadyReceived ? 'This purchase was already received; stock was not changed again.' : 'Goods received. Inventory movements were recorded.');
    } catch (cause) {
      setError(cause.message);
      try { await load(); } catch (reloadError) { setError(`${cause.message} Could not refresh purchase state: ${reloadError.message}`); }
    } finally {
      setReceiving(false);
    }
  };

  return <PageFrame><div className="backline"><span /> PURCHASING / ORDER DETAIL</div>{loading ? <p className="quiet" role="status">Loading purchase order…</p> : error && !purchase ? <div className="alert error" role="alert">{error}</div> : purchase && <>
    <header className="mast"><div><p className="kicker">Purchase order / {purchase.status}</p><h1>{purchase.supplier_name}</h1><p className="lede">{purchase.branch_name} · Created {new Date(purchase.created_at).toLocaleString()}</p></div><Link className="btn secondary" to="/purchases">All purchases</Link></header>
    <section className="stat-row"><div className="paper stat"><small>Status</small><strong>{purchase.status}</strong></div><div className="paper stat"><small>Items</small><strong>{purchase.items.length}</strong></div><div className="paper stat"><small>Total cost</small><strong>{money(purchase.total_cost)}</strong></div></section>
    {error && <div className="alert error" role="alert">{error}</div>}{message && <div className="alert success" role="status">{message}</div>}
    <section className="paper pad"><div className="toolbar"><h2>Ordered items</h2>{purchase.status === 'ordered' && canReceive && <button className="supply-action" disabled={receiving} onClick={receive}>{receiving ? 'Receiving…' : 'Confirm goods received'}</button>}</div>
      <div className="table-wrap"><table><thead><tr><th>Product</th><th>SKU</th><th>Ordered</th><th>Received</th><th>Unit cost</th><th>Line total</th></tr></thead><tbody>{purchase.items.map((item) => <tr key={item.id}><td>{item.product_name}</td><td>{item.sku || '—'}</td><td>{item.quantity}</td><td>{item.received_quantity}</td><td>{money(item.unit_cost)}</td><td>{money(Number(item.unit_cost) * Number(item.quantity))}</td></tr>)}</tbody></table></div>
      {purchase.notes && <p className="quiet">Notes: {purchase.notes}</p>}
      {purchase.status === 'ordered' && !canReceive && <div className="alert">Your role can view this order but cannot receive stock.</div>}
      {purchase.status === 'received' && <p className="quiet">Received {purchase.received_at ? new Date(purchase.received_at).toLocaleString() : ''}</p>}
    </section>
  </>}</PageFrame>;
}
