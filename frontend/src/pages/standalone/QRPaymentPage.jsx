import "../core-pages.css";
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { money, request } from "../CoreBusinessShared.jsx";
import { apiRequest } from '../../api.js';
import { publishCustomerDisplay } from '../../customerDisplay.js';

const createPaymentSession = (orderId) => request('/qr-payments/create', {
  method: 'POST',
  body: JSON.stringify({ orderId }),
});

export function QRPaymentPage() {
  const { state } = useLocation();
  const order = state?.order;
  const orderId = order?.id;
  const displayItems = useMemo(() => state?.items || (order?.items || []).map((item) => ({
    id: item.product_id || item.id,
    name: item.product_name || item.name,
    quantity: item.quantity,
    unitPrice: Number(item.unit_price),
    total: Number(item.total),
  })), [state?.items, order?.items]);
  const [payment, setPayment] = useState(null);
  const [paymentStatus, setPaymentStatus] = useState('pending');
  const [error, setError] = useState('');
  const [qrImageError, setQrImageError] = useState(false);
  const [creating, setCreating] = useState(true);
  const receiptShareAttempted = useRef('');

  const createSession = useCallback(async () => {
    if (!orderId) return;
    setCreating(true);
    setError('');
    try {
      const session = await createPaymentSession(orderId);
      setPayment(session);
      setPaymentStatus(session.status);
      setQrImageError(false);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setCreating(false);
    }
  }, [orderId]);

  useEffect(() => {
    let active = true;
    if (!orderId) return undefined;
    createPaymentSession(orderId)
      .then((session) => {
        if (!active) return;
        setPayment(session);
        setPaymentStatus(session.status);
        setQrImageError(false);
      })
      .catch((cause) => {
        if (active) setError(cause.message);
      })
      .finally(() => {
        if (active) setCreating(false);
      });
    return () => { active = false; };
  }, [orderId]);

  useEffect(() => {
    if (!payment?.reference || paymentStatus !== 'pending') return undefined;
    let active = true;
    let timer;
    const refresh = async () => {
      try {
        const status = await request(`/qr-payments/${encodeURIComponent(payment.reference)}`);
        if (!active) return;
        setPaymentStatus(status.status);
        setPayment((current) => ({ ...current, ...status }));
        if (status.status === 'pending') timer = window.setTimeout(refresh, 2500);
      } catch (cause) {
        if (!active) return;
        setError(cause.message);
        timer = window.setTimeout(refresh, 5000);
      }
    };
    timer = window.setTimeout(refresh, 2500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [payment?.reference, paymentStatus]);

  useEffect(() => {
    if (!order?.id) return;
    publishCustomerDisplay({
      phase: 'payment',
      orderNumber: order.order_number || order.orderNumber,
      items: displayItems,
      subtotal: order.subtotal,
      discount: order.discount,
      tax: order.tax,
      total: Number(payment?.amount ?? order.total),
      currency: payment?.currency || 'NGN',
      status: paymentStatus === 'paid' ? 'Payment confirmed' : `Payment ${paymentStatus}`,
      paymentUrl: payment?.paymentUrl,
      qrCode: payment?.qrCode,
    });
  }, [displayItems, order, payment, paymentStatus]);

  useEffect(() => {
    const receiptId = payment?.receiptId;
    if (paymentStatus !== 'paid' || !receiptId || receiptShareAttempted.current === receiptId) return undefined;
    receiptShareAttempted.current = receiptId;
    let active = true;
    apiRequest(`/receipts/${encodeURIComponent(receiptId)}/share`, { method: 'POST' })
      .then((sharedReceipt) => {
        if (!active) return;
        publishCustomerDisplay({
          phase: 'receipt',
          orderNumber: order?.order_number || order?.orderNumber,
          items: displayItems,
          subtotal: order?.subtotal,
          discount: order?.discount,
          tax: order?.tax,
          total: Number(order?.total),
          currency: payment?.currency || 'NGN',
          receiptUrl: sharedReceipt.url,
          qrCode: sharedReceipt.qrCode,
        });
      })
      .catch((cause) => {
        if (!active) return;
        const message = `Payment is complete, but a public receipt QR could not be created: ${cause.message}`;
        setError(message);
        publishCustomerDisplay({
          phase: 'receipt-unavailable',
          orderNumber: order?.order_number || order?.orderNumber,
          items: displayItems,
          total: Number(order?.total),
          currency: payment?.currency || 'NGN',
          message,
        });
      });
    return () => { active = false; };
  }, [displayItems, order, payment, paymentStatus]);

  if (!order?.id) {
    return <main className="solo-page qr-solo"><header><Link to="/pos">IMARA <span>PAY BY QR</span></Link></header><section className="qr-layout"><div><p className="solo-alert" role="alert">Order details are missing. No QR payment session was created.</p><Link className="solo-button" to="/orders">Return to orders <span>→</span></Link></div></section></main>;
  }

  const isPaid = paymentStatus === 'paid';
  const isClosed = ['cancelled', 'expired', 'failed'].includes(paymentStatus);

  return (
    <main className="solo-page qr-solo">
      <header><Link to="/pos">IMARA <span>PAY BY QR</span></Link><small>ORDER {order.order_number || order.orderNumber || '—'}</small></header>
      <section className="qr-layout">
        <div>
          <p className="solo-kicker">Order-specific payment session</p>
          <h1>Scan.<br /><em>Review. Pay.</em></h1>
          <p className="solo-intro">The QR contains a one-time secure link to this order. The customer can review its items and amount on their phone.</p>
          <div className="qr-value"><small>AMOUNT TO PAY</small><strong>{money(payment?.amount ?? order.total)}</strong></div>
          <div className="qr-order-reference"><span>ORDER</span><strong>{order.order_number || order.orderNumber || '—'}</strong><span>STATUS</span><strong>{paymentStatus.toUpperCase()}</strong></div>
        </div>
        <div className="qr-frame">
          {error && <p className="solo-alert" role="alert">{error}</p>}
          {creating && !payment ? <div className="qr-placeholder"><span>Preparing secure code…</span></div>
            : payment?.qrCode && !qrImageError ? <img src={payment.qrCode} alt={`Secure QR payment link ${payment.reference}`} onError={() => setQrImageError(true)} />
              : <div className="qr-placeholder"><span>QR session unavailable</span></div>}
          <strong>{payment?.reference || (creating ? 'Creating session' : 'No active session')}</strong>
          <small>{payment?.expiresAt ? `Expires ${new Date(payment.expiresAt).toLocaleTimeString()}` : 'A session expires after 15 minutes.'}</small>
          {payment?.paymentUrl && <a className="qr-open-link" href={payment.paymentUrl} target="_blank" rel="noreferrer">Open customer payment page ↗</a>}
        </div>
      </section>
      <div className="qr-collection-warning" role="status">
        {isPaid
          ? 'Payment was verified by the provider. Inventory and the order have been updated.'
          : payment?.collectionAvailable
            ? 'A secure Bachs checkout is ready. The order will update only after POS.IMARA verifies payment with the provider.'
            : 'Payment collection is not available for this business yet. The order remains unpaid; complete provider setup before accepting online payment.'}
      </div>
      {(error && !payment || qrImageError) && <button className="solo-button qr-status-button" type="button" onClick={createSession} disabled={creating}>{creating ? 'Retrying…' : 'Retry QR session'} <span>→</span></button>}
      {isClosed && !isPaid && <button className="solo-button qr-status-button" type="button" onClick={createSession} disabled={creating}>{creating ? 'Generating…' : 'Generate a new QR session'} <span>→</span></button>}
      {isPaid && payment?.receiptId && <Link className="solo-button qr-status-button" to={`/receipts/${encodeURIComponent(payment.receiptId)}`}>Open receipt <span>→</span></Link>}
      {error && payment && <p className="solo-alert qr-error-note" role="alert">{error}</p>}
      <p className="qr-disclaimer">Cashier status refreshes automatically. A customer return, scan, or status check never marks an order paid.</p>
      <Link to="/orders" className="qr-back-link">Return to orders</Link>
    </main>
  );
}

export default QRPaymentPage;
