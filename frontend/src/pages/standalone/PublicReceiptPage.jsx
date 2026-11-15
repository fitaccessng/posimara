import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { downloadReceipt, formatReceiptMoney } from './receiptUtils.js';

const pageStyles = `
  .public-receipt-page{min-height:100vh;padding:32px 16px;background:#f3f6f0;color:#172820;font-family:Poppins,ui-sans-serif,sans-serif}
  .public-receipt-card{max-width:620px;margin:0 auto;padding:clamp(22px,5vw,42px);background:#fff;border:1px solid #dfe7dd;border-radius:16px;box-shadow:0 20px 60px #193b2612}
  .public-receipt-card h1{margin:0 0 8px;font:500 clamp(1.8rem,5vw,2.5rem)/1.08 Georgia,serif}
  .public-receipt-card p{line-height:1.55}.public-receipt-brand{text-align:center;padding-bottom:22px;border-bottom:1px solid #e8eee6}
  .public-receipt-brand strong{font-size:1.3rem}.public-receipt-muted{color:#66766b;font-size:.88rem;margin:4px 0}
  .public-receipt-meta,.public-receipt-total{display:flex;justify-content:space-between;gap:14px;padding:11px 0;border-bottom:1px solid #edf0ea}
  .public-receipt-meta span:first-child{color:#66766b}.public-receipt-lines{margin:20px 0}
  .public-receipt-lines article{display:flex;justify-content:space-between;gap:15px;padding:11px 0;border-bottom:1px dashed #dfe7dd}
  .public-receipt-summary{margin-top:20px}.public-receipt-total{font-weight:800;font-size:1.08rem;border-top:2px solid #193b26;margin-top:8px}
  .public-receipt-actions{display:flex;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:24px}
  .public-receipt-actions button{border:0;border-radius:8px;padding:12px 16px;background:#204d3d;color:#fff;font:700 .88rem Poppins,ui-sans-serif,sans-serif;cursor:pointer}
  .public-receipt-actions button.secondary{background:#edf3e9;color:#204d3d}
  .public-receipt-error{max-width:620px;margin:12vh auto;padding:28px;background:#fff;border:1px solid #edc8c0;border-radius:14px;color:#913b31}
  @media print{.public-receipt-page{padding:0;background:#fff}.public-receipt-card{box-shadow:none;border:0;border-radius:0}.public-receipt-actions{display:none}}
`;

export default function PublicReceiptPage() {
  const { token } = useParams();
  const [receipt, setReceipt] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest(`/public/receipts/${encodeURIComponent(token)}`, { signal: controller.signal })
      .then(setReceipt)
      .catch((failure) => {
        if (failure.name !== 'AbortError') setError(failure.message || 'This receipt link is invalid or expired.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [token]);

  if (loading) {
    return <main className="public-receipt-page"><style>{pageStyles}</style><section className="public-receipt-card"><p>Loading digital receipt…</p></section></main>;
  }
  if (error || !receipt) {
    return <main className="public-receipt-page"><style>{pageStyles}</style><section className="public-receipt-error" role="alert"><h1>Receipt unavailable</h1><p>{error || 'This receipt link is invalid or expired.'}</p></section></main>;
  }

  return (
    <main className="public-receipt-page">
      <style>{pageStyles}</style>
      <article className="public-receipt-card">
        <header className="public-receipt-brand">
          <strong>{receipt.business_name || 'POS.IMARA'}</strong>
          {receipt.address && <p className="public-receipt-muted">{receipt.address}</p>}
          {receipt.phone && <p className="public-receipt-muted">{receipt.phone}</p>}
          {receipt.email && <p className="public-receipt-muted">{receipt.email}</p>}
          {receipt.header && <p>{receipt.header}</p>}
        </header>
        <h1>Digital receipt</h1>
        <p className="public-receipt-muted">Your proof of purchase</p>
        <div className="public-receipt-meta"><span>Receipt</span><strong>{receipt.receipt_number}</strong></div>
        <div className="public-receipt-meta"><span>Order</span><strong>{receipt.order_number}</strong></div>
        <div className="public-receipt-meta"><span>Date</span><strong>{new Date(receipt.order_date).toLocaleString()}</strong></div>
        <div className="public-receipt-meta"><span>Payment</span><strong>{receipt.payment_method || '—'} · {receipt.payment_status}</strong></div>
        <section className="public-receipt-lines" aria-label="Purchased items">
          {receipt.items.map((item) => <article key={item.id}>
            <span>{item.product_name || item.product_id} × {item.quantity}<br /><small>{formatReceiptMoney(item.unit_price, receipt.currency)} each</small></span>
            <strong>{formatReceiptMoney(item.total, receipt.currency)}</strong>
          </article>)}
        </section>
        <section className="public-receipt-summary">
          <div className="public-receipt-meta"><span>Subtotal</span><strong>{formatReceiptMoney(receipt.subtotal, receipt.currency)}</strong></div>
          {Number(receipt.discount) > 0 && <div className="public-receipt-meta"><span>Discount</span><strong>−{formatReceiptMoney(receipt.discount, receipt.currency)}</strong></div>}
          {receipt.show_tax && <div className="public-receipt-meta"><span>Tax</span><strong>{formatReceiptMoney(receipt.tax, receipt.currency)}</strong></div>}
          <div className="public-receipt-total"><span>Total</span><span>{formatReceiptMoney(receipt.total, receipt.currency)}</span></div>
          <div className="public-receipt-meta"><span>Transaction reference</span><strong>{receipt.transaction_reference || receipt.payment_reference || '—'}</strong></div>
        </section>
        <p className="public-receipt-muted" style={{ textAlign: 'center', marginTop: 22 }}>{receipt.footer || 'Thank you for your purchase.'}</p>
        <div className="public-receipt-actions">
          <button type="button" onClick={() => window.print()}>Print / Save as PDF</button>
          <button className="secondary" type="button" onClick={() => downloadReceipt(receipt)}>Download receipt</button>
        </div>
      </article>
    </main>
  );
}
