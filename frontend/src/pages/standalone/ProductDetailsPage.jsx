import { useContext, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { request, styles, money } from '../CatalogOperationsShared.jsx';
import { SessionContext } from '../../session-context.js';

export function ProductDetailsPage({ productId }) {
  const session = useContext(SessionContext);
  const canManageProducts = ['Owner', 'Administrator', 'Manager', 'Inventory Staff'].includes(session?.user?.role);
  const [product, setProduct] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    request(`/products/${encodeURIComponent(productId || '')}`)
      .then((result) => {
        if (active) setProduct(result);
      })
      .catch((cause) => {
        if (active) setError(cause.message || 'Product details could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [productId]);

  return (
    <main className="imara-page">
      <style>{styles}</style>
      <div className="backline"><span /> PRODUCT REGISTER / RECORD VIEW</div>
      <header className="mast">
        <div><p className="kicker">Product Management / Details</p><h1>{product?.name || 'Product record'}</h1><p className="lede">A verified view of this catalog item and its current pricing.</p></div>
        <div className="product-import-actions">
          <div className="id-stamp">REF · {productId || '—'}</div>
          {canManageProducts && product && <Link className="btn" to={`/products/${encodeURIComponent(product.id)}/edit`}>Edit product</Link>}
        </div>
      </header>
      {error && <div className="alert error" role="alert">{error}</div>}
      {loading ? <section className="paper pad"><p className="quiet" role="status">Loading product details…</p></section>
        : product ? <div className="split">
          <section className="paper pad">
            {product.image && <img src={product.image} alt={product.name} style={{ maxWidth: '100%', maxHeight: 320, objectFit: 'contain', marginBottom: 20 }} />}
            <p className="kicker">Catalog record</p>
            <div className="hero-number">{money(product.selling_price)}</div>
            <p className="quiet">{product.open_market ? `Open-market range · ${money(product.minimum_price)}–${money(product.maximum_price)}` : 'Fixed selling price'}</p>
            <div className="tabline"><b>OVERVIEW</b><b>STOCK</b><b>PRICING</b></div>
            <dl>
              <div><dt>SKU</dt><dd>{product.sku || '—'}</dd></div>
              <div><dt>Barcode</dt><dd>{product.barcode || '—'}</dd></div>
              <div><dt>Category</dt><dd>{product.category || 'General'}</dd></div>
              <div><dt>On hand</dt><dd>{product.quantity ?? 0}</dd></div>
              <div><dt>Status</dt><dd>{product.status || 'active'}</dd></div>
              <div><dt>Description</dt><dd>{product.description || 'No description'}</dd></div>
            </dl>
          </section>
          <aside className="focus-card"><p className="kicker">Inventory controls</p><h3>{product.quantity ?? 0} units on hand</h3><p className="quiet">Low-stock alert at {product.min_stock ?? product.minStock ?? 0} units.</p><p className="quiet">Cost price · {money(product.cost_price)}</p></aside>
        </div>
        : <section className="paper pad"><div className="empty">Product not found.</div><Link className="btn secondary" to="/products">Back to products</Link></section>}
    </main>
  );
}

export default function ProductDetailsRoute() {
  const { productId } = useParams();
  return <ProductDetailsPage productId={productId} />;
}
