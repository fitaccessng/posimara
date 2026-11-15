import { useState } from "react";
import { styles, useResource } from "../CatalogOperationsShared.jsx";
import { Link } from 'react-router-dom';

export function ReceiptsPage() {
  const { data, error, loading } = useResource('/receipts')
  const [query, setQuery] = useState('')
  const receipts = data.filter((receipt) => `${receipt.receipt_number} ${receipt.payment_reference || ''} ${receipt.order_number || ''}`.toLowerCase().includes(query.toLowerCase()))
  return <main className="imara-page"><style>{styles}</style><header className="mast"><div><p className="kicker">Receipts / Register</p><h1>Receipts</h1><p className="lede">Every completed sale has a digital receipt linked to its order and payment.</p></div><span className="id-stamp">LIVE · /API/RECEIPTS</span></header><section className="paper pad"><div className="toolbar"><input className="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find receipt, order or payment reference…" aria-label="Search receipts" /><span className="pill">{receipts.length} records</span></div>{error && <div className="alert error" role="alert">{error}</div>}{loading ? <p className="quiet">Loading receipt records…</p> : receipts.length ? <div className="table-wrap"><table><thead><tr><th>Receipt</th><th>Order</th><th>Total</th><th>Payment</th><th>Created</th></tr></thead><tbody>{receipts.map((receipt) => <tr key={receipt.id}><td><Link to={`/receipts/${receipt.id}`}><b>{receipt.receipt_number}</b></Link></td><td><Link className="mono" to={`/orders/${receipt.order_id}`}>{receipt.order_number}</Link></td><td>{money(receipt.total)}</td><td>{receipt.payment_method || '—'} · {receipt.payment_status}</td><td>{receipt.order_date ? new Date(receipt.order_date).toLocaleString() : '—'}</td></tr>)}</tbody></table></div> : <div className="empty">No receipts match your search.</div>}</section></main>
}

export default ReceiptsPage;
