import { styles } from "../CatalogOperationsShared.jsx";
import { useParams } from 'react-router-dom';

export function EditProductPage({ productId }) {
  return <main className="imara-page"><style>{styles}</style><header className="mast"><div><p className="kicker">Product Management / Edit</p><h1>Update a product</h1><p className="lede">Product edits are intentionally unavailable until a write API is connected.</p></div><div className="id-stamp">ID · {productId || 'NOT SELECTED'}</div></header><section className="disconnected"><div className="notice-icon">!</div><p className="kicker">Disconnected workflow</p><h2>Changes cannot be saved yet</h2><p className="quiet">The current backend supports <code>GET /api/products</code> and <code>POST /api/products</code>, but does not expose a product update route. No changes will be staged or saved here.</p><div className="alert">Read-only boundary · editing remains disabled until an update endpoint exists.</div></section></main>
}

export default function EditProductRoute() {
  const { productId } = useParams();
  return <EditProductPage productId={productId} />;
}
