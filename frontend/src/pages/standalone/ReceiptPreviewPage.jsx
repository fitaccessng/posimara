import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { styles } from '../CatalogOperationsShared.jsx';
import { downloadReceipt, formatReceiptMoney } from './receiptUtils.js';
import { getSerialPrinterOptions, printReceiptOnSerial } from '../../hardwareDevices.js';

export function ReceiptPreviewPage({ receiptId }) {
  const [receipt, setReceipt] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [serialPrinterReady, setSerialPrinterReady] = useState(false);
  const [printing, setPrinting] = useState(false);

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

  useEffect(() => {
    let active = true;
    getSerialPrinterOptions()
      .then((printers) => {
        if (active) setSerialPrinterReady(printers.some((printer) => printer.selected));
      })
      .catch((cause) => {
        if (active) setError(cause.message || 'Unable to check the selected receipt printer.');
      });
    return () => { active = false; };
  }, []);

  async function print() {
    if (!receipt) return;
    if (!serialPrinterReady) {
      window.print();
      return;
    }
    setPrinting(true);
    setError('');
    try {
      await printReceiptOnSerial(receipt);
    } catch (cause) {
      setError(cause.message || 'The receipt could not be sent to the linked printer.');
    } finally {
      setPrinting(false);
    }
  }

  return (
    <main className="imara-page">
      <style>{styles}</style>
      <header className="mast"><div><p className="kicker">Receipts / Print layout</p><h1>Receipt preview</h1><p className="lede">Preview, print or download the recorded receipt.</p></div>{receipt && <div className="actions"><button className="btn secondary" type="button" onClick={() => downloadReceipt(receipt)}>Download receipt</button><button className="btn" type="button" onClick={print} disabled={printing}>{printing ? 'Sending to printer…' : serialPrinterReady ? 'Print to linked printer' : 'Print receipt'}</button></div>}</header>
      {error && <p className="alert error" role="alert">{error}</p>}
      {loading ? <p className="quiet">Loading receipt...</p> : receipt && (
        <article className="receipt">
          {receipt.business_logo_data_url && <img src={receipt.business_logo_data_url} alt="" style={{ display: 'block', maxWidth: 96, maxHeight: 72, objectFit: 'contain', margin: '0 auto 12px' }} />}
          <p style={{ textAlign: 'center' }}><strong>{receipt.business_name || 'POS.IMARA'}</strong></p>
          {[receipt.address, receipt.phone, receipt.email].filter(Boolean).map((contact) => <p key={contact} style={{ textAlign: 'center', marginBottom: 4 }}>{contact}</p>)}
          {receipt.header && <p style={{ textAlign: 'center' }}>{receipt.header}</p>}
          <h2>RECEIPT</h2>
          <div className="receipt-line"><span>Receipt</span><b>{receipt.receipt_number}</b></div>
          <div className="receipt-line"><span>Order</span><b>{receipt.order_number}</b></div>
          <div className="receipt-line"><span>Date</span><b>{new Date(receipt.order_date).toLocaleString()}</b></div>
          {receipt.items.map((item) => <div className="receipt-line" key={item.id}><span>{item.product_name || item.product_id} × {item.quantity}</span><b>{formatReceiptMoney(item.total, receipt.currency)}</b></div>)}
          <div className="receipt-line"><span>Subtotal</span><b>{formatReceiptMoney(receipt.subtotal, receipt.currency)}</b></div>
          {Number(receipt.discount) > 0 && <div className="receipt-line"><span>Discount</span><b>−{formatReceiptMoney(receipt.discount, receipt.currency)}</b></div>}
          {receipt.show_tax && <div className="receipt-line"><span>Tax</span><b>{formatReceiptMoney(receipt.tax, receipt.currency)}</b></div>}
          <div className="receipt-line"><span>Payment method</span><b>{receipt.payment_method || '—'}</b></div>
          <div className="receipt-line"><span>Transaction</span><b>{receipt.transaction_reference || receipt.payment_reference || '—'}</b></div>
          <div className="receipt-line"><span>Total paid</span><b>{formatReceiptMoney(receipt.total, receipt.currency)}</b></div>
          <p style={{ textAlign: 'center', margin: '22px 0 0' }}>{receipt.footer || 'Thank you for your purchase.'}</p>
        </article>
      )}
      <p className="quiet" style={{ marginTop: 16 }}><Link to={`/receipts/${receiptId}`}>Back to receipt details</Link></p>
    </main>
  );
}

export default function ReceiptPreviewRoute() {
  const { receiptId } = useParams();
  return <ReceiptPreviewPage key={receiptId} receiptId={receiptId} />;
}
