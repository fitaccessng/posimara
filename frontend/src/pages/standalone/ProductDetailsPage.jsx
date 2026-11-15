import { styles } from "../CatalogOperationsShared.jsx";
import { useParams } from 'react-router-dom';

export function ProductDetailsPage({ productId }) {
  return <main className="imara-page"><style>{styles}</style><div className="backline"><span /> PRODUCT REGISTER / RECORD VIEW</div><header className="mast"><div><p className="kicker">Product Management / Details</p><h1>Product record</h1><p className="lede">A dedicated item view, ready to connect to a product detail endpoint.</p></div><div className="id-stamp">REF · {productId || '—'}</div></header><div className="split"><section className="paper pad"><p className="kicker">Record snapshot</p><div className="hero-number">—</div><h2>Details not loaded</h2><p className="quiet">The backend exposes a catalog list, but no product-by-ID route. This view does not fabricate product data.</p><div className="tabline"><b>OVERVIEW</b><b>STOCK</b><b>PRICING</b></div><div className="empty">Connect GET /api/products/:id to reveal verified item details.</div></section><aside className="focus-card"><p className="kicker">Data connection</p><h3>Explicitly unavailable</h3><p className="quiet">No detail API route is configured for this screen.</p><code>GET /api/products/:id</code></aside></div></main>
}

export default function ProductDetailsRoute() {
  const { productId } = useParams();
  return <ProductDetailsPage productId={productId} />;
}
