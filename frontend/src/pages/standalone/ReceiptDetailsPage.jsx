import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { styles } from '../CatalogOperationsShared.jsx';
import { downloadReceipt, formatReceiptMoney } from './receiptUtils.js';

export function ReceiptDetailsPage({ receiptId }) {
  const location = useLocation();
  const [receipt, setReceipt] = useState(null);
  const [error, setError] = useState(location.state?.shareError || '');
  const [message, setMessage] = useState('');
  const [shareUrl, setShareUrl] = useState(location.state?.shareUrl || '');
  const [shareQrCode, setShareQrCode] = useState(location.state?.shareQrCode || '');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest(`/receipts/${receiptId}`, { signal: controller.signal })
      .then(setReceipt)
      .catch((failure) => {
        if (failure.name !== 'AbortError') setError(failure.message || 'Unable to load this receipt.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [receiptId]);

  async function createShareLink() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await apiRequest(`/receipts/${receiptId}/share`, { method: 'POST' });
      setShareUrl(result.url);
      setShareQrCode(result.qrCode);
      setMessage(`Secure receipt link created. It expires ${new Date(result.expiresAt).toLocaleString()}.`);
    } catch (failure) {
      setError(failure.message || 'Unable to create a receipt share link.');
    } finally {
      setBusy(false);
    }
  }

  async function copyShareLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setMessage('Receipt link copied. You can send it to the customer.');
    } catch {
      setMessage('Select and copy the receipt link to share it with the customer.');
    }
  }

  async function shareLink() {
    if (!navigator.share) {
      await copyShareLink();
      return;
    }
    try {
      await navigator.share({ title: `Receipt ${receipt.receipt_number}`, url: shareUrl });
    } catch (failure) {
      if (failure.name !== 'AbortError') setError(failure.message || 'Unable to share this receipt.');
    }
  }

  return (
    <main className="imara-page">
      <style>{styles}</style>
      <header className="mast">
        <div><p className="kicker">Receipts / Transaction record</p><h1>Receipt details</h1><p className="lede">A digital proof of purchase linked to its paid order and transaction.</p></div>
        {receipt && <div className="actions">
          <Link className="btn secondary" to={`/receipts/${receiptId}/preview`}>Print preview</Link>
          <button className="btn secondary" type="button" onClick={() => downloadReceipt(receipt)}>Download receipt</button>
          <button className="btn" type="button" disabled={busy} onClick={createShareLink}>{busy ? 'Creating link…' : 'Create share link'}</button>
        </div>}
      </header>
      {error && <p className="alert error" role="alert">{error}</p>}
      {message && <p className="alert success" role="status">{message}</p>}
      {shareUrl && <section className="paper pad" style={{ marginBottom: 18 }}>
        <label>Secure customer receipt link<input readOnly value={shareUrl} onFocus={(event) => event.target.select()} /></label>
        {shareQrCode.startsWith('data:image/png;base64,') && <div style={{ display: 'grid', justifyItems: 'start', gap: 8, marginTop: 14 }}>
          <img src={shareQrCode} alt="QR code for the secure customer receipt link" width="192" height="192" />
          <span className="quiet">Customer can scan this code to open the digital receipt.</span>
        </div>}
        <div className="actions" style={{ marginTop: 12 }}>
          <button className="btn secondary" type="button" onClick={copyShareLink}>Copy link</button>
          <button className="btn secondary" type="button" onClick={shareLink}>Share with customer</button>
        </div>
      </section>}
      {loading ? <p className="quiet">Loading receipt...</p> : receipt && (
        <section className="split">
          <div className="paper pad">
            {receipt.business_logo_data_url && <img src={receipt.business_logo_data_url} alt="" style={{ display: 'block', maxWidth: 96, maxHeight: 72, objectFit: 'contain', marginBottom: 12 }} />}
            <h2>{receipt.business_name || 'POS.IMARA'}</h2>
            <p className="quiet">{[receipt.address, receipt.phone, receipt.email].filter(Boolean).join(' · ')}</p>
            {receipt.header && <p>{receipt.header}</p>}
            <div className="split-stat"><span>Receipt</span><b>{receipt.receipt_number}</b></div>
            <div className="split-stat"><span>Order</span><Link to={`/orders/${receipt.order_id}`}>{receipt.order_number}</Link></div>
            <div className="split-stat"><span>Transaction</span><Link to={`/transactions/${receipt.transaction_reference || receipt.payment_reference}`}>{receipt.transaction_reference || receipt.payment_reference || '—'}</Link></div>
            <div className="split-stat"><span>Payment method</span><b>{receipt.payment_method || '—'}</b></div>
            <div className="split-stat"><span>Payment status</span><b>{receipt.payment_status}</b></div>
            <div className="split-stat"><span>Date</span><b>{new Date(receipt.order_date).toLocaleString()}</b></div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Product</th><th>Quantity</th><th>Unit price</th><th>Total</th></tr></thead>
                <tbody>{receipt.items.map((item) => <tr key={item.id}><td>{item.product_name || item.product_id}</td><td>{item.quantity}</td><td>{formatReceiptMoney(item.unit_price, receipt.currency)}</td><td>{formatReceiptMoney(item.total, receipt.currency)}</td></tr>)}</tbody>
              </table>
            </div>
            <div className="split-stat"><span>Subtotal</span><b>{formatReceiptMoney(receipt.subtotal, receipt.currency)}</b></div>
            {Number(receipt.discount) > 0 && <div className="split-stat"><span>Discount</span><b>−{formatReceiptMoney(receipt.discount, receipt.currency)}</b></div>}
            {receipt.show_tax && <div className="split-stat"><span>Tax</span><b>{formatReceiptMoney(receipt.tax, receipt.currency)}</b></div>}
            <div className="split-stat"><span>Total</span><b>{formatReceiptMoney(receipt.total, receipt.currency)}</b></div>
            <p className="quiet">{receipt.footer || 'Thank you for your purchase.'}</p>
          </div>
        </section>
      )}
    </main>
  );
}

export default function ReceiptDetailsRoute() {
  const { receiptId } = useParams();
  return <ReceiptDetailsPage key={receiptId} receiptId={receiptId} />;
}
