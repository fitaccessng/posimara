import "../core-pages.css";
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { money, request } from "../CoreBusinessShared.jsx";
import { apiRequest } from '../../api.js';
import { publishCustomerDisplay } from '../../customerDisplay.js';

export function PaymentConfirmationPage() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const [payment, setPayment] = useState(state?.payment || null);
  const [paymentState, setPaymentState] = useState(state?.payment?.status || 'pending');
  const [error, setError] = useState('');
  const receiptShareAttempted = useRef('');
  const displayItems = useMemo(() => state?.items || (state?.order?.items || []).map((item) => ({
    id: item.product_id || item.id,
    name: item.product_name || item.name,
    quantity: item.quantity,
    unitPrice: Number(item.unit_price),
    total: Number(item.total),
  })), [state?.items, state?.order?.items]);
  useEffect(() => {
    const reference = payment?.paymentReference || payment?.reference;
    if (!reference || paymentState !== 'pending') return undefined;
    let active = true;
    let timer;
    const refresh = async () => {
      try {
        const status = await request(`/payments/${encodeURIComponent(reference)}`);
        if (!active) return;
        setPayment((current) => ({ ...current, ...status }));
        setPaymentState(status.status);
        setError('');
        if (status.status === 'pending') timer = window.setTimeout(refresh, 2500);
      } catch (cause) {
        if (!active) return;
        setError(cause.message);
        timer = window.setTimeout(refresh, 5000);
      }
    };
    timer = window.setTimeout(refresh, 1500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [payment?.paymentReference, payment?.reference, paymentState]);

  useEffect(() => {
    const order = state?.order;
    if (!order?.id) return;
    publishCustomerDisplay({
      phase: 'payment',
      orderNumber: order.order_number,
      items: displayItems,
      subtotal: order.subtotal,
      discount: order.discount,
      tax: order.tax,
      total: Number(payment?.amount || order.total),
      currency: 'NGN',
      status: paymentState === 'paid' ? 'Payment confirmed' : 'Awaiting payment confirmation',
    });
  }, [displayItems, payment?.amount, paymentState, state?.order]);

  useEffect(() => {
    const receiptId = payment?.receiptId;
    const order = state?.order;
    if (paymentState !== 'paid' || !receiptId || !order?.id || receiptShareAttempted.current === receiptId) return undefined;
    receiptShareAttempted.current = receiptId;
    let active = true;
    apiRequest(`/receipts/${encodeURIComponent(receiptId)}/share`, { method: 'POST' })
      .then((sharedReceipt) => {
        if (!active) return;
        publishCustomerDisplay({
          phase: 'receipt',
          orderNumber: order.order_number,
          items: displayItems,
          subtotal: order.subtotal,
          discount: order.discount,
          tax: order.tax,
          total: Number(order.total),
          currency: 'NGN',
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
          orderNumber: order.order_number,
          items: displayItems,
          total: Number(order.total),
          currency: 'NGN',
          message,
        });
      });
    return () => { active = false; };
  }, [displayItems, payment?.receiptId, paymentState, state?.order]);

  const checkoutUrl = (() => {
    if (!payment?.checkoutUrl) return null;
    try {
      const url = new URL(payment.checkoutUrl);
      return url.protocol === 'https:' && (url.hostname === 'bachs.io' || url.hostname.endsWith('.bachs.io'))
        ? url.href
        : null;
    } catch {
      return null;
    }
  })();

  return (
    <main className="solo-page confirmation-solo"><div className="confirmation-orbit" /><header><Link to="/">IMARA / TRANSACTION STATUS</Link></header><section><p className="solo-kicker">Order {state?.order?.order_number || payment?.orderId || 'status'}</p><div className={paymentState === 'paid' ? 'confirmation-mark confirmed' : 'confirmation-mark'}>{paymentState === 'paid' ? '✓' : '…'}</div><h1>{paymentState === 'paid' ? 'Payment received.' : 'Payment is pending.'}</h1><p className="solo-intro">{paymentState === 'paid' ? 'The payment was verified by the provider. Inventory was updated and the receipt is ready.' : 'No payment has been confirmed. This order remains pending and its reserved stock has not been deducted.'}</p>{error && <p className="solo-alert" role="alert">{error}</p>}<dl><div><dt>REFERENCE</dt><dd>{payment?.paymentReference || payment?.reference || 'Unavailable'}</dd></div><div><dt>AMOUNT</dt><dd>{money(payment?.amount || state?.order?.total)}</dd></div><div><dt>STATUS</dt><dd>{paymentState.toUpperCase()}</dd></div></dl>{paymentState === 'pending' && checkoutUrl && <a className="solo-button" href={checkoutUrl} target="_blank" rel="noopener noreferrer">Continue to Bachs checkout <span>↗</span></a>}{paymentState === 'paid' && payment?.receiptId && <Link className="solo-button" to={`/receipts/${encodeURIComponent(payment.receiptId)}`}>Open receipt <span>→</span></Link>}<button className="solo-button" onClick={() => navigate('/orders')}>Return to orders <span>→</span></button></section></main>
  );
}

export default PaymentConfirmationPage;
