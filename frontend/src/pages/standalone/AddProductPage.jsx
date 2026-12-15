import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { request, styles, useResource, usePost } from '../CatalogOperationsShared.jsx';
import ProductImageField from '../ProductImageField.jsx';

const initialForm = { name: '', sku: '', barcode: '', category: '', sellingPrice: '', costPrice: '', quantity: '', minStock: '5', description: '', image: '', images: [], openMarket: false, minimumPrice: '', maximumPrice: '' };

export function AddProductPage() {
  const { refresh } = useResource('/products');
  const { busy, message, error, submit } = usePost('/products', refresh);
  const [form, setForm] = useState(initialForm);
  const [categories, setCategories] = useState([]);
  const [categoryError, setCategoryError] = useState('');
  const [preferenceError, setPreferenceError] = useState('');
  const thresholdCustomized = useRef(false);

  useEffect(() => {
    let active = true;
    request('/categories')
      .then((rows) => { if (active) setCategories(rows); })
      .catch((cause) => { if (active) setCategoryError(cause.message); });
    request('/settings/workspace')
      .then((settings) => {
        if (active && !thresholdCustomized.current) {
          setForm((current) => ({ ...current, minStock: String(settings.defaultMinStock) }));
        }
      })
      .catch((cause) => { if (active) setPreferenceError(cause.message || 'The default stock threshold could not be loaded.'); });
    return () => { active = false; };
  }, []);

  const change = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  async function save(event) {
    event.preventDefault();
    const saved = await submit({
      ...form,
      sellingPrice: Number(form.sellingPrice),
      costPrice: Number(form.costPrice),
      quantity: Number(form.quantity),
      minStock: Number(form.minStock),
      openMarket: form.openMarket,
      minimumPrice: form.openMarket ? Number(form.minimumPrice) : 0,
      maximumPrice: form.openMarket ? Number(form.maximumPrice) : 0,
    });
    if (saved) setForm(initialForm);
  }

  return (
    <main className="imara-page">
      <style>{styles}</style>
      <div className="backline"><span /> PRODUCT WORKSPACE / NEW RECORD</div>
      <header className="mast"><div><p className="kicker">Product Management</p><h1>Add a product</h1><p className="lede">Create a database-backed catalogue item and establish its opening stock.</p></div><div className="id-stamp">CATALOG · CREATE</div></header>
      <div className="split">
        <section className="paper pad"><form onSubmit={save}><div className="form-grid">
          <label>Product name<input required minLength="2" value={form.name} onChange={change('name')} placeholder="e.g. House blend, 250 g" /></label>
          <label>Category<select value={form.category} onChange={change('category')}><option value="">General / uncategorized</option>{categories.map((category) => <option value={category.name} key={category.id}>{category.name}</option>)}</select>{categoryError ? <span className="field-note">Categories could not be loaded: {categoryError}</span> : <Link to="/categories">Create or manage categories</Link>}</label>
          <label>SKU<span className="field-note">Leave empty to auto-generate</span><input value={form.sku} onChange={change('sku')} placeholder="IM-COF-0250" /></label>
          <label>Barcode<input value={form.barcode} onChange={change('barcode')} placeholder="Scan or enter code" /></label>
          <label>Selling price<input required type="number" min="0" step=".01" value={form.sellingPrice} onChange={change('sellingPrice')} placeholder="0.00" /></label>
          <label className="wide" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input type="checkbox" checked={form.openMarket} onChange={(event) => setForm((current) => ({ ...current, openMarket: event.target.checked }))} style={{ width: 'auto' }} />
            Open-market pricing
          </label>
          {form.openMarket && <>
            <label>Minimum sale price<input required type="number" min="0" step=".01" value={form.minimumPrice} onChange={change('minimumPrice')} /></label>
            <label>Maximum sale price<input required type="number" min="0" step=".01" value={form.maximumPrice} onChange={change('maximumPrice')} /></label>
          </>}
          <label>Cost price<input required type="number" min="0" step=".01" value={form.costPrice} onChange={change('costPrice')} placeholder="0.00" /></label>
          <label>Opening quantity<input required type="number" min="0" step="1" value={form.quantity} onChange={change('quantity')} placeholder="0" /></label>
          <label>Low-stock threshold<input type="number" min="0" value={form.minStock} onChange={(event) => {
            thresholdCustomized.current = true;
            change('minStock')(event);
          }} />{preferenceError && <span className="field-note">{preferenceError}</span>}</label>
          <label className="wide">Description<textarea rows="3" value={form.description} onChange={change('description')} placeholder="A short note for your team…" /></label>
          <ProductImageField value={form.images} onChange={(images) => setForm((current) => ({ ...current, images, image: images[0] || '' }))} />
        </div>
        {error && <div className="alert error" role="alert">{error}</div>}
        {message && <div className="alert success" role="status">{message}</div>}
        <div className="form-actions"><button className="btn secondary" type="reset" onClick={() => setForm(initialForm)}>Clear</button><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Create product ↗'}</button></div>
        </form></section>
        <aside className="banner"><p className="kicker">Connected by design</p><h2>One clean record.<br />A clearer shelf.</h2><p>Price and opening stock are recorded together. Once saved, this active product is immediately available to the POS terminal through the shared catalogue API.</p></aside>
      </div>
    </main>
  );
}

export default AddProductPage;
