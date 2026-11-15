import { useEffect, useState } from 'react';
import { apiRequest } from '../../api.js';
import { styles, useResource, money } from '../CatalogOperationsShared.jsx';
import { useConfirm } from '../useConfirm.js';

const emptyForm = {
  optionType: 'size',
  optionValue: '',
  optionType2: 'color',
  optionValue2: '',
  sku: '',
  barcode: '',
  sellingPrice: '',
  costPrice: '',
  quantity: '0',
  minStock: '',
};
const optionTypes = [
  { value: 'size', label: 'Size' },
  { value: 'color', label: 'Colour' },
  { value: 'pack', label: 'Pack' },
];

function optionLabel(type, value) {
  const label = optionTypes.find((option) => option.value === type)?.label || type;
  return `${label}: ${value}`;
}

export function ProductVariationsPage() {
  const { data: products = [], error: productsError, loading: productsLoading } = useResource('/products');
  const { data: branches = [], error: branchesError } = useResource('/branches');
  const confirm = useConfirm();
  const [productId, setProductId] = useState(() => new URLSearchParams(window.location.search).get('productId') || '');
  const [branchId, setBranchId] = useState('');
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState({ key: '', variants: [], error: '' });
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState('');
  const [saving, setSaving] = useState(false);
  const [deactivatingId, setDeactivatingId] = useState('');
  const [mutationError, setMutationError] = useState('');
  const [notice, setNotice] = useState('');
  const selectedProduct = products.find((product) => product.id === productId);
  const variants = loaded.variants;
  const requestKey = `${productId}:${branchId}:${revision}`;
  const loadingVariants = Boolean(productId) && loaded.key !== requestKey && !loaded.error;
  const visibleVariants = loaded.key === requestKey ? variants : [];
  const totalStock = visibleVariants.reduce((sum, variant) => sum + Number(variant.quantity || 0), 0);
  const availableTypes = new Set(visibleVariants.flatMap((variant) => [
    variant.optionType || variant.variation_type,
    variant.optionType2 || variant.variation_type2,
  ]).filter(Boolean));

  useEffect(() => {
    if (!productId) return undefined;
    const controller = new AbortController();
    const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    apiRequest(`/api/products/${encodeURIComponent(productId)}/variations${query}`, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        const rows = Array.isArray(result) ? result : result?.variations || [];
        setLoaded({ key: requestKey, variants: rows, error: '' });
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setLoaded({ key: requestKey, variants: [], error: cause.message || 'Unable to load variations.' });
        }
      });
    return () => controller.abort();
  }, [productId, branchId, revision, requestKey]);

  function updateForm(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function resetForm() {
    setForm(emptyForm);
    setEditingId('');
    setMutationError('');
  }

  function editVariant(variant) {
    setEditingId(variant.id);
    setForm({
      optionType: variant.optionType || variant.variation_type || 'size',
      optionValue: variant.optionValue || variant.variation_value || '',
      optionType2: variant.optionType2 || variant.variation_type2 || '',
      optionValue2: variant.optionValue2 || variant.variation_value2 || '',
      sku: variant.sku || '',
      barcode: variant.barcode || '',
      sellingPrice: String(variant.selling_price ?? variant.sellingPrice ?? ''),
      costPrice: String(variant.cost_price ?? variant.costPrice ?? ''),
      quantity: String(variant.quantity ?? 0),
      minStock: String(variant.min_stock ?? variant.minStock ?? ''),
    });
    setMutationError('');
    setNotice('');
  }

  async function saveVariant(event) {
    event.preventDefault();
    setSaving(true);
    setMutationError('');
    setNotice('');
    const payload = {
      optionType: form.optionType,
      optionValue: form.optionValue.trim(),
      optionType2: form.optionType2,
      optionValue2: form.optionValue2.trim(),
      sellingPrice: Number(form.sellingPrice),
      costPrice: Number(form.costPrice),
      quantity: Number(form.quantity),
      ...(form.sku.trim() ? { sku: form.sku.trim() } : {}),
      ...(form.barcode.trim() ? { barcode: form.barcode.trim() } : {}),
      ...(form.minStock.trim() ? { minStock: Number(form.minStock) } : {}),
      ...(branchId ? { branchId } : {}),
    };

    try {
      const path = `/api/products/${encodeURIComponent(productId)}/variations`;
      await apiRequest(editingId ? `${path}/${encodeURIComponent(editingId)}` : path, {
        method: editingId ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      });
      setNotice(editingId ? 'Variant and its selected-branch stock were updated.' : 'Variant created and its opening stock recorded.');
      resetForm();
      setRevision((value) => value + 1);
    } catch (cause) {
      setMutationError(cause.message || 'The variant could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  async function deactivateVariant(variant) {
    const labels = [
      optionLabel(variant.optionType || variant.variation_type, variant.optionValue || variant.variation_value),
      ...(variant.optionValue2 || variant.variation_value2
        ? [optionLabel(variant.optionType2 || variant.variation_type2, variant.optionValue2 || variant.variation_value2)]
        : []),
    ];
    if (!await confirm({
      title: 'Deactivate this variant?',
      message: `${labels.join(' / ')} will no longer be available for new sales. Its order and inventory history will be kept.`,
      confirmLabel: 'Deactivate variant',
      danger: true,
    })) return;

    setDeactivatingId(variant.id);
    setMutationError('');
    setNotice('');
    try {
      await apiRequest(`/api/products/${encodeURIComponent(productId)}/variations/${encodeURIComponent(variant.id)}`, { method: 'DELETE' });
      setNotice('Variant deactivated. Its history has been retained.');
      setRevision((value) => value + 1);
      if (editingId === variant.id) resetForm();
    } catch (cause) {
      setMutationError(cause.message || 'The variant could not be deactivated.');
    } finally {
      setDeactivatingId('');
    }
  }

  return (
    <main className="imara-page">
      <style>{styles}</style>
      <style>{`
        .imara-page .variant-page{display:grid;gap:22px}
        .imara-page .variant-head{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;flex-wrap:wrap}
        .imara-page .variant-controls{display:flex;align-items:end;gap:10px;flex-wrap:wrap}
        .imara-page .variant-controls label,.imara-page .variant-form label{display:grid;gap:6px;color:#47574b;font-size:.79rem;font-weight:700}
        .imara-page .variant-controls select,.imara-page .variant-form input,.imara-page .variant-form select{min-width:0;min-height:42px;padding:10px 11px;border:1px solid #dce3db;border-radius:5px;background:#fff;color:var(--ink);font:inherit}
        .imara-page .variant-controls .product-select{min-width:min(290px,75vw)}
        .imara-page .variant-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
        .imara-page .variant-metric{padding:18px;border:1px solid var(--line);border-top:3px solid var(--green);background:#fff}
        .imara-page .variant-metric small{color:var(--muted);font-size:.7rem;letter-spacing:.08em;text-transform:uppercase}
        .imara-page .variant-metric strong{display:block;margin-top:8px;font:500 1.8rem Georgia,serif}
        .imara-page .variant-content{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(280px,.7fr);gap:18px;align-items:start}
        .imara-page .variant-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px;align-items:end}
        .imara-page .variant-form .wide{grid-column:1/-1}
        .imara-page .variant-form .form-actions{grid-column:1/-1}
        .imara-page .variant-axis-heading{grid-column:1/-1;margin:4px 0 -4px;padding-top:12px;border-top:1px solid var(--line);font-size:.77rem;letter-spacing:.08em;text-transform:uppercase;color:var(--green)}
        .imara-page .variant-table td{vertical-align:middle}
        .imara-page .variant-option{display:grid;gap:3px}
        .imara-page .variant-option small{color:var(--muted);font-size:.73rem}
        .imara-page .variant-row-actions{display:flex;gap:7px;flex-wrap:wrap}
        .imara-page .variant-row-actions .btn{padding:8px 10px;font-size:.73rem}
        .imara-page .variant-note{padding:16px;border-left:3px solid var(--orange);background:#f4f6ed;color:#566359;font-size:.83rem;line-height:1.55}
        @media(max-width:850px){.imara-page .variant-content{grid-template-columns:1fr}}
        @media(max-width:600px){.imara-page .variant-metrics{grid-template-columns:1fr 1fr}.imara-page .variant-form{grid-template-columns:1fr}.imara-page .variant-form .wide,.imara-page .variant-form .form-actions,.imara-page .variant-axis-heading{grid-column:auto}.imara-page .variant-controls{width:100%}.imara-page .variant-controls label,.imara-page .variant-controls .product-select{width:100%;min-width:0}}
      `}</style>

      <div className="variant-page">
        <header className="variant-head">
          <div>
            <p className="kicker">Product Management / Variants</p>
            <h1>Product variations</h1>
            <p className="lede">Create linked size, colour, and pack combinations with their own barcode, prices, and branch stock.</p>
          </div>
          <div className="variant-controls">
            <label>Parent product
              <select className="product-select" value={productId} onChange={(event) => {
                setProductId(event.target.value);
                resetForm();
                setNotice('');
                setMutationError('');
              }}>
                <option value="">Select a parent product</option>
                {products.map((product) => <option value={product.id} key={product.id}>{product.name} · {product.sku || product.id}</option>)}
              </select>
            </label>
            <label>Stock branch
              <select value={branchId} onChange={(event) => {
                setBranchId(event.target.value);
                resetForm();
              }}>
                <option value="">Default branch</option>
                {branches.map((branch) => <option value={branch.id} key={branch.id}>{branch.name}</option>)}
              </select>
            </label>
          </div>
        </header>

        {(productsError || branchesError) && <div className="alert error" role="alert">{productsError || branchesError}</div>}
        {productsLoading && <p className="quiet" role="status">Loading products…</p>}
        {!productsLoading && !productsError && products.length === 0 && <div className="empty">Create a product first, then add its size, colour, or pack variations here.</div>}

        {selectedProduct && <>
          <section className="variant-metrics" aria-label="Variation summary">
            <div className="variant-metric"><small>Parent product</small><strong>{selectedProduct.name}</strong></div>
            <div className="variant-metric"><small>Active variants</small><strong>{loadingVariants ? '…' : visibleVariants.length}</strong></div>
            <div className="variant-metric"><small>Units at selected branch</small><strong>{loadingVariants ? '…' : totalStock.toLocaleString()}</strong></div>
          </section>

          {(mutationError || notice) && <div className={mutationError ? 'alert error' : 'alert success'} role={mutationError ? 'alert' : 'status'}>{mutationError || notice}</div>}
          {loaded.key === requestKey && loaded.error && <div className="alert error" role="alert">{loaded.error}</div>}

          <section className="variant-content">
            <div className="paper pad">
              <div className="toolbar"><div><p className="kicker">Variant inventory</p><h2 style={{ margin: 0 }}>Options and stock</h2></div><button className="btn secondary" type="button" onClick={() => setRevision((value) => value + 1)} disabled={loadingVariants}>Refresh</button></div>
              <p className="quiet">Stock is shown for {branchId ? branches.find((branch) => branch.id === branchId)?.name || 'the selected branch' : 'the default branch'}. Each option combination is its own sellable item.</p>
              {loadingVariants ? <p className="quiet" role="status">Loading variations…</p> : visibleVariants.length ? <div className="table-wrap">
                <table className="variant-table">
                  <thead><tr><th>Variant</th><th>SKU / barcode</th><th>Price</th><th>On hand / available</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>{visibleVariants.map((variant) => <tr key={variant.id}>
                    <td><div className="variant-option"><b>{optionLabel(variant.optionType || variant.variation_type, variant.optionValue || variant.variation_value)}</b>{(variant.optionValue2 || variant.variation_value2) && <small>{optionLabel(variant.optionType2 || variant.variation_type2, variant.optionValue2 || variant.variation_value2)}</small>}</div></td>
                    <td><div className="variant-option"><span className="mono">{variant.sku || '—'}</span><small>{variant.barcode || 'No barcode'}</small></div></td>
                    <td>{money(variant.selling_price ?? variant.sellingPrice)}</td>
                    <td>{Number(variant.quantity || 0)} / {Number(variant.available_quantity ?? variant.quantity ?? 0)}</td>
                    <td><span className={`pill ${variant.status === 'active' ? '' : 'warn'}`}>{variant.status || 'active'}</span></td>
                    <td><div className="variant-row-actions"><button className="btn secondary" type="button" onClick={() => editVariant(variant)}>Edit / stock</button>{variant.status !== 'inactive' && <button className="btn secondary" type="button" onClick={() => deactivateVariant(variant)} disabled={deactivatingId === variant.id}>{deactivatingId === variant.id ? 'Deactivating…' : 'Deactivate'}</button>}</div></td>
                  </tr>)}</tbody>
                </table>
              </div> : <div className="empty">No variants for this product yet. Create the first option combination using the form.</div>}
              <div className="variant-note" style={{ marginTop: 16 }}>Variant sales use the variant’s own product ID and stock. Parent product stock remains separate. Stock edits set the physical on-hand quantity and cannot reduce it below reserved units.</div>
            </div>

            <section className="paper pad">
              <p className="kicker">{editingId ? 'Edit existing variant' : 'New variant'}</p>
              <h2>{editingId ? 'Update options and stock' : 'Add an option combination'}</h2>
              <form className="variant-form" onSubmit={saveVariant}>
                <h3 className="variant-axis-heading">Required option</h3>
                <label>Option type
                  <select value={form.optionType} onChange={(event) => updateForm('optionType', event.target.value)}>
                    {optionTypes.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <label>Option value<input required maxLength="100" value={form.optionValue} onChange={(event) => updateForm('optionValue', event.target.value)} placeholder="e.g. Large" /></label>
                <h3 className="variant-axis-heading">Second option (optional)</h3>
                <label>Option type
                  <select value={form.optionType2} onChange={(event) => updateForm('optionType2', event.target.value)}>
                    <option value="">No second option</option>
                    {optionTypes.filter((option) => option.value !== form.optionType).map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <label>Option value<input maxLength="100" disabled={!form.optionType2} required={Boolean(form.optionType2)} value={form.optionValue2} onChange={(event) => updateForm('optionValue2', event.target.value)} placeholder="e.g. Blue" /></label>
                <h3 className="variant-axis-heading">Product and stock</h3>
                <label>SKU<input maxLength="100" value={form.sku} onChange={(event) => updateForm('sku', event.target.value)} placeholder="Auto-generated if blank" /></label>
                <label>Barcode<input maxLength="100" value={form.barcode} onChange={(event) => updateForm('barcode', event.target.value)} placeholder="Optional unique barcode" /></label>
                <label>Selling price<input required type="number" min="0" step=".01" value={form.sellingPrice} onChange={(event) => updateForm('sellingPrice', event.target.value)} /></label>
                <label>Cost price<input required type="number" min="0" step=".01" value={form.costPrice} onChange={(event) => updateForm('costPrice', event.target.value)} /></label>
                <label>On-hand quantity<input required type="number" min="0" step="1" value={form.quantity} onChange={(event) => updateForm('quantity', event.target.value)} /></label>
                <label>Low-stock threshold<input type="number" min="0" step="1" value={form.minStock} onChange={(event) => updateForm('minStock', event.target.value)} placeholder="Use parent default" /></label>
                <div className="form-actions"><button className="btn secondary" type="button" onClick={resetForm} disabled={saving}>{editingId ? 'Cancel edit' : 'Clear form'}</button><button className="btn" type="submit" disabled={saving || !productId || !form.optionValue.trim() || Boolean(form.optionType2 && !form.optionValue2.trim())}>{saving ? 'Saving…' : editingId ? 'Save variant' : 'Create variant'}</button></div>
              </form>
            </section>
          </section>
        </>}
      </div>
    </main>
  );
}

export default ProductVariationsPage;
