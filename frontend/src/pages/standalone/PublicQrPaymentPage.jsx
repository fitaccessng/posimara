import "../core-pages.css";
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { request } from "../CoreBusinessShared.jsx";

function formatCurrency(value, currency) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(value || 0));
  } catch {
    return `${currency || ''} ${Number(value || 0).toFixed(2)}`.trim();
  }
}

const stateCopy = {
  pending: ['Payment pending', 'Complete the secure checkout below. This page will update after the provider confirms payment.'],
  paid: ['Payment received', 'The payment was verified and recorded for this order.'],
  expired: ['QR session expired', 'Ask the cashier to create a fresh QR payment session.'],
  cancelled: ['Payment session cancelled', 'This payment link can no longer be used. Ask the cashier for help.'],
  failed: ['Payment failed', 'No payment was recorded. Ask the cashier to retry with an active payment method.'],
};

function safeBachsCheckoutUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && (url.hostname === 'bachs.io' || url.hostname.endsWith('.bachs.io'))) {
      return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

export function PublicQrPaymentPage() {
  const { token = '' } = useParams();
  const [payment, setPayment] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    let timer;
    const load = async () => {
      try {
        const result = await request(`/public/qr-payments/${encodeURIComponent(token)}`);
        if (!active) return;
        setPayment(result);
        setError('');
        if (result.status === 'pending') timer = window.setTimeout(load, 3500);
      } catch (cause) {
        if (!active) return;
        if (cause.payload?.status && cause.payload.status !== 'not_found') {
          setPayment((current) => ({ ...current, ...cause.payload }));
          setError('');
          if (cause.payload.status === 'pending') timer = window.setTimeout(load, 3500);
        } else {
          setPayment(null);
          setError(cause.payload?.message || cause.message);
        }
      }
    };
    load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [token]);

  const currency = payment?.currency || 'NGN';
  const [heading, description] = stateCopy[payment?.status] || ['Secure order payment', 'Loading the order associated with this QR code.'];
  const hasOrderSummary = Boolean(payment?.businessName && payment?.orderNumber);
  const checkoutUrl = safeBachsCheckoutUrl(payment?.checkoutUrl);

  return (
    <main className="solo-page public-qr-solo">
      <header className="public-qr-head">
        <Link to="/" className="solo-brand">POS.IMARA <span>ORDER PAYMENT</span></Link>
        <small>{payment?.orderNumber ? `ORDER ${payment.orderNumber}` : 'SECURE PAYMENT LINK'}</small>
      </header>
      <section className="public-qr-content">
        {error ? <div className="public-qr-error" role="alert"><h1>Payment link unavailable.</h1><p>{error}</p><p>Do not send money to an unverified account. Please contact the cashier.</p></div> : payment ? <>
          <div className="public-qr-title">
            <p className="solo-kicker">{payment.branchName || 'POS.IMARA'}</p>
            <h1>{payment.businessName || 'Order payment'}</h1>
            <p className="solo-intro">{heading} · {description}</p>
          </div>
          <article className="public-qr-summary">
            <div className="public-qr-total"><span>AMOUNT DUE</span><strong>{formatCurrency(payment.total ?? payment.amount, currency)}</strong></div>
            <div className="public-qr-lines">
              {payment.items?.map((item, index) => <div className="public-qr-line" key={`${item.name}-${index}`}>
                <span>{item.name} × {item.quantity}<small>{formatCurrency(item.unitPrice, currency)} each</small></span>
                <b>{formatCurrency(item.total, currency)}</b>
              </div>)}
            </div>
            <div className="public-qr-totals"><span>Subtotal</span><b>{formatCurrency(payment.subtotal, currency)}</b></div>
            {Number(payment.discount) > 0 && <div className="public-qr-totals"><span>Discount</span><b>−{formatCurrency(payment.discount, currency)}</b></div>}
            <div className="public-qr-totals"><span>Tax</span><b>{formatCurrency(payment.tax, currency)}</b></div>
            <div className="public-qr-grand"><span>Total payable</span><strong>{formatCurrency(payment.total ?? payment.amount, currency)}</strong></div>
            <div className={`public-qr-status public-qr-status-${payment.status}`} role="status">{payment.status.toUpperCase()}</div>
          </article>
          {payment.status === 'pending' && payment.collectionAvailable && checkoutUrl
            ? <a className="public-qr-pay-button" href={checkoutUrl} target="_blank" rel="noopener noreferrer">Continue to secure checkout <span aria-hidden="true">↗</span></a>
            : payment.status === 'pending' && <p className="public-qr-provider-note">Online payment collection is not available for this business yet. This page only displays the order and cannot accept or confirm payment. Please complete payment with the cashier.</p>}
          {payment.status === 'paid' && <p className="public-qr-provider-note">Payment confirmation was received from the payment system. You can close this page.</p>}
        </> : <div className="public-qr-loading" role="status">Loading secure order details…</div>}
      </section>
      <footer className="public-qr-foot"><span>Reference {hasOrderSummary ? payment.reference : '—'}</span><span>POS.IMARA</span></footer>
    </main>
  );
}

export default PublicQrPaymentPage;
