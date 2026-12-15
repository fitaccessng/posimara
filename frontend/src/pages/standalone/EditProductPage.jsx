import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { request, styles, useResource } from '../CatalogOperationsShared.jsx';
import ProductImageField from '../ProductImageField.jsx';

const EMPTY_FORM = {
  name: '', sku: '', barcode: '', category: '', sellingPrice: '', costPrice: '',
  minStock: '', description: '', image: '', images: [], status: 'active', openMarket: false,
  minimumPrice: '', maximumPrice: '',
};

function productForm(product) {
  return {
    name: product.name || '',
    sku: product.sku || '',
    barcode: product.barcode || '',
    category: product.category || '',
    sellingPrice: String(product.selling_price ?? product.sellingPrice ?? ''),
    costPrice: String(product.cost_price ?? product.costPrice ?? ''),
    minStock: String(product.min_stock ?? product.minStock ?? 0),
    description: product.description || '',
    image: product.image || '',
    images: Array.isArray(product.images) ? product.images : product.image ? [product.image] : [],
    status: product.status || 'active',
    openMarket: Boolean(product.open_market ?? product.openMarket),
    minimumPrice: String(product.minimum_price ?? product.minimumPrice ?? ''),
    maximumPrice: String(product.maximum_price ?? product.maximumPrice ?? ''),
  };
}

export function EditProductPage({ productId }) {
  const navigate = useNavigate();
  const { refresh } = useResource('/products');
  const [form, setForm] = useState(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    request(`/products/${encodeURIComponent(productId || '')}`)
      .then((product) => {
        if (active) setForm(productForm(product));
      })
      .catch((cause) => {
        if (active) setError(cause.message || 'Product details could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [productId]);

  const change = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await request(`/products/${encodeURIComponent(productId || '')}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: form.name,
          sku: form.sku,
          barcode: form.barcode,
          category: form.category,
          sellingPrice: Number(form.sellingPrice),
          costPrice: Number(form.costPrice),
          minStock: Number(form.minStock),
          description: form.description,
          image: form.image,
          images: form.images,
          status: form.status,
          openMarket: form.openMarket,
          minimumPrice: form.openMarket ? Number(form.minimumPrice) : 0,
          maximumPrice: form.openMarket ? Number(form.maximumPrice) : 0,
        }),
      });
      setMessage('Product changes saved.');
      refresh();
    } catch (cause) {
      setError(cause.message || 'Product changes could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="imara-page">
      <style>{styles}</style>
      <div className="backline"><span /> PRODUCT WORKSPACE / EDIT RECORD</div>
      <header className="mast">
        <div><p className="kicker">Product Management</p><h1>Edit product</h1><p className="lede">Update the catalog record, price rules, and product image.</p></div>
        <div className="id-stamp">ID · {productId || 'NOT SELECTED'}</div>
      </header>
      {loading ? <section className="paper pad"><p className="quiet" role="status">Loading product…</p></section> : error && !form.name
        ? <section className="paper pad"><div className="alert error" role="alert">{error}</div><Link className="btn secondary" to="/products">Back to products</Link></section>
        : <section className="paper pad">
          <form onSubmit={save}>
            <div className="form-grid">
              <label>Product name<input required minLength="2" maxLength="160" value={form.name} onChange={change('name')} /></label>
              <label>Category<input required maxLength="80" value={form.category} onChange={change('category')} /></label>
              <label>SKU<input maxLength="100" value={form.sku} onChange={change('sku')} /></label>
              <label>Barcode<input maxLength="100" value={form.barcode} onChange={change('barcode')} /></label>
              <label>Selling price<input required type="number" min="0" max="1000000000" step=".01" value={form.sellingPrice} onChange={change('sellingPrice')} /></label>
              <label>Cost price<input required type="number" min="0" max="1000000000" step=".01" value={form.costPrice} onChange={change('costPrice')} /></label>
              <label>Low-stock threshold<input required type="number" min="0" step="1" value={form.minStock} onChange={change('minStock')} /></label>
              <label>Status<select value={form.status} onChange={change('status')}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
              <label className="wide" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input type="checkbox" checked={form.openMarket} onChange={(event) => setForm((current) => ({ ...current, openMarket: event.target.checked }))} style={{ width: 'auto' }} />
                Open-market pricing
              </label>
              {form.openMarket && <>
                <label>Minimum sale price<input required type="number" min="0" step=".01" value={form.minimumPrice} onChange={change('minimumPrice')} /></label>
                <label>Maximum sale price<input required type="number" min="0" step=".01" value={form.maximumPrice} onChange={change('maximumPrice')} /></label>
              </>}
              <label className="wide">Description<textarea rows="3" maxLength="2000" value={form.description} onChange={change('description')} /></label>
              <ProductImageField value={form.images} onChange={(images) => setForm((current) => ({ ...current, images, image: images[0] || '' }))} />
            </div>
            {error && <div className="alert error" role="alert">{error}</div>}
            {message && <div className="alert success" role="status">{message}</div>}
            <div className="form-actions">
              <button type="button" className="btn secondary" onClick={() => navigate('/products')}>Cancel</button>
              <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save changes ↗'}</button>
            </div>
          </form>
        </section>}
    </main>
  );
}

export default function EditProductRoute() {
  const { productId } = useParams();
  return <EditProductPage productId={productId} />;
}
