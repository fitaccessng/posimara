import { useState } from 'react';
import { request, styles, useResource } from '../CatalogOperationsShared.jsx';
import { useConfirm } from '../useConfirm.js';

export function DamagedProductsPage() {
  const confirm = useConfirm();
  const { data: products, error: productsError, loading: productsLoading } = useResource('/products');
  const { data: branches, error: branchesError, loading: branchesLoading } = useResource('/branches');
  const { data: records, error: recordsError, loading, refresh } = useResource('/inventory/damaged');
  const [productId, setProductId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const selectedProduct = products.find((product) => String(product.id) === String(productId));
  const selectedBranch = branches.find((branch) => String(branch.id) === String(branchId));

  async function save(event) {
    event.preventDefault();
    const damagedQuantity = Number(quantity);
    if (!productId || !Number.isInteger(damagedQuantity) || damagedQuantity < 1 || reason.trim().length < 2) {
      setError('Select a product and enter a positive whole quantity and a reason.');
      return;
    }
    if (!await confirm({
      title: 'Record damaged stock?',
      message: `${damagedQuantity} ${damagedQuantity === 1 ? 'unit' : 'units'} of ${selectedProduct?.name || 'this product'} will be removed from ${selectedBranch?.name || 'the default branch'} and added to the write-off ledger.`,
      confirmLabel: 'Record write-off',
      danger: true,
    })) return;

    setBusy(true);
    setError('');
    setMessage('');
    try {
      await request('/inventory/damaged', {
        method: 'POST',
        body: JSON.stringify({
          productId,
          ...(branchId ? { branchId } : {}),
          quantity: damagedQuantity,
          reason: reason.trim(),
        }),
      });
      setQuantity('');
      setReason('');
      setMessage('Damaged quantity was deducted from available stock and recorded in the inventory ledger.');
      refresh();
    } catch (cause) {
      setError(cause.message || 'Damaged stock could not be recorded.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="imara-page">
      <style>{styles}</style>
      <header className="mast"><div><p className="kicker">Inventory / Exceptions</p><h1>Damaged products</h1><p className="lede">Record damaged units as a real stock write-off with a reason and audit trail.</p></div><span className="id-stamp">LIVE DAMAGE LOG</span></header>
      <div className="split">
        <section className="paper pad">
          <h2>Log damaged stock</h2>
          <p className="quiet">Units are removed from available inventory when saved.</p>
          <form onSubmit={save}>
            <div className="form-grid">
              <label className="wide">Product
                <select required value={productId} onChange={(event) => setProductId(event.target.value)}>
                  <option value="">Select a product</option>
                  {products.map((product) => <option value={product.id} key={product.id}>{product.name}{product.sku ? ` · ${product.sku}` : ''}</option>)}
                </select>
              </label>
              <label>Branch
                <select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
                  <option value="">Default branch</option>
                  {branches.map((branch) => <option value={branch.id} key={branch.id}>{branch.name}</option>)}
                </select>
              </label>
              <label>Damaged quantity<input required type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
              <label className="wide">Reason<input required minLength="2" maxLength="200" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="e.g. broken packaging, spoilage" /></label>
            </div>
            {(productsError || branchesError) && <p className="alert error" role="alert">{productsError || branchesError}</p>}
            {error && <p className="alert error" role="alert">{error}</p>}
            {message && <p className="alert success" role="status">{message}</p>}
            <div className="form-actions"><button className="btn" disabled={busy || productsLoading || branchesLoading || !productId || !quantity || Number(quantity) <= 0}>{busy ? 'Recording…' : 'Record damaged stock ↗'}</button></div>
          </form>
        </section>
        <aside className="focus-card"><p className="kicker">Inventory control</p><div className="hero-number">{records.length}</div><h3>Logged write-offs</h3><p className="quiet">Every entry below is loaded from the business inventory movement ledger.</p></aside>
      </div>
      <section className="paper pad" style={{ marginTop: 18 }}>
        <div className="toolbar"><h2 style={{ margin: 0 }}>Damage history</h2><button className="btn secondary" type="button" onClick={refresh}>Refresh</button></div>
        {recordsError && <p className="alert error" role="alert">{recordsError}</p>}
        {loading ? <p className="quiet" role="status">Loading damage history…</p> : records.length ? (
          <div className="table-wrap"><table><thead><tr><th>Date</th><th>Product</th><th>Branch</th><th>Units written off</th><th>Reason</th><th>Recorded by</th></tr></thead>
            <tbody>{records.map((record) => <tr key={record.id}><td>{new Date(record.created_at).toLocaleString()}</td><td>{record.product_name}</td><td>{record.branch_name || '—'}</td><td>{Math.abs(Number(record.change))}</td><td>{record.note || 'Damaged stock'}</td><td>{record.actor_name || '—'}</td></tr>)}</tbody>
          </table></div>
        ) : <p className="empty">No damaged stock has been logged yet.</p>}
      </section>
    </main>
  );
}

export default DamagedProductsPage;
