import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { ApiStatus, PageStyles } from '../AnalyticsSettingsShared.jsx';

function formatCurrency(value, currency) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(value || 0));
  } catch {
    return `${currency || ''} ${Number(value || 0).toFixed(2)}`.trim();
  }
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

const confirmationLabels = {
  awaiting_confirmation: 'Awaiting confirmation',
  provider_verified: 'Provider verified',
  signed_integration_reported: 'Signed store update',
  cash_recorded: 'Cash recorded at checkout',
  staff_attested: 'Staff attestation',
  test_verified: 'Test-only verification',
  unverified_source: 'Confirmation source unavailable',
};

export function TransactionDetailsPage() {
  const initialId = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('id') || '' : '';
  const [query, setQuery] = useState(initialId);
  const [lookup, setLookup] = useState(initialId);
  const [payment, setPayment] = useState(null);
  const [status, setStatus] = useState(initialId ? 'loading' : 'idle');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!lookup) {
      return undefined;
    }
    const controller = new AbortController();
    apiRequest(`/api/payments/${encodeURIComponent(lookup)}`, { signal: controller.signal })
      .then((result) => {
        setPayment(result);
        setStatus('ready');
      })
      .catch((cause) => {
        if (cause.name !== 'AbortError') {
          setPayment(null);
          setError(cause.message || 'Payment details could not be loaded.');
          setStatus('error');
        }
      });
    return () => controller.abort();
  }, [attempt, lookup]);

  const search = (event) => {
    event.preventDefault();
    const nextLookup = query.trim();
    setError('');
    if (!nextLookup) {
      setPayment(null);
      setStatus('idle');
    } else {
      setStatus('loading');
    }
    setLookup(nextLookup);
    if (nextLookup) setAttempt((current) => current + 1);
  };
  const paymentIsRefundable = ['paid', 'partially_refunded'].includes(payment?.status);

  return (
    <main className="im-page">
      <PageStyles />
      <style>{`
        .transaction-detail-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
        .transaction-detail-grid>div{display:grid;gap:6px;padding:14px;border:1px solid #e4e9e3;border-radius:10px;background:#fbfcf8}
        .transaction-detail-grid span,.transaction-detail-items small{color:#75817b;font-size:.75rem}
        .transaction-detail-grid strong{overflow-wrap:anywhere}
        .transaction-detail-items{display:grid;gap:10px}
        .transaction-detail-items>div{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid #e4e9e3}
        .transaction-detail-actions{display:flex;flex-wrap:wrap;gap:10px}
        .transaction-detail-actions a{display:inline-flex;align-items:center;text-decoration:none}
        @media(max-width:640px){.transaction-detail-grid{grid-template-columns:1fr}}
      `}</style>
      <div className="im-wrap im-flow">
        <header className="im-head">
          <div><div className="im-eyebrow">Payments / Record detail</div><h1>Transaction details</h1><p className="im-lede">Review the recorded payment, its confirmation source, linked order, receipt, and refund history.</p></div>
          <Link className="im-button" to="/transactions">Back to transactions</Link>
        </header>
        <section className="im-panel">
          <form onSubmit={search}>
            <label className="im-kicker" htmlFor="payment-reference">Payment reference, payment ID, order ID, or order number</label>
            <div className="im-form-actions">
              <input id="payment-reference" className="im-search" aria-label="Payment or order identifier" placeholder="Enter a payment reference or order number" value={query} onChange={(event) => setQuery(event.target.value)} />
              <button type="submit" className="im-button">Find payment</button>
            </div>
          </form>
        </section>

        {status === 'loading' && <ApiStatus resource={{ status: 'loading', records: [] }} emptyText="" />}
        {status === 'error' && <div className="im-status im-status-error" role="alert">{error}</div>}
        {status === 'idle' && <div className="im-status im-status-empty"><strong>Find a payment</strong><span>Open a payment from the transaction register or enter its payment/order identifier.</span></div>}
        {payment && status === 'ready' && <>
          <section className="im-panel">
            <div className="im-panel-top">
              <div><div className="im-kicker">Payment reference</div><h2>{payment.reference}</h2></div>
              <span className={`transaction-status transaction-status-${payment.status}`}>{payment.status.replaceAll('_', ' ')}</span>
            </div>
            <div className="transaction-detail-grid">
              <div><span>Amount</span><strong>{formatCurrency(payment.amount, payment.currency)}</strong></div>
              <div><span>Method / provider</span><strong>{payment.method} · {payment.provider}</strong></div>
              <div><span>Confirmation</span><strong>{confirmationLabels[payment.confirmationSource] || payment.confirmationSource}</strong></div>
              <div><span>External reference</span><strong>{payment.externalReference || '—'}</strong></div>
              <div><span>Created</span><strong>{formatDate(payment.createdAt)}</strong></div>
              <div><span>Last updated</span><strong>{formatDate(payment.updatedAt)}</strong></div>
            </div>
            <p className="im-muted">{payment.confirmationSource === 'awaiting_confirmation'
              ? 'This payment is not confirmed. Do not treat it as received or fulfill the sale.'
              : payment.confirmationSource === 'provider_verified'
                ? 'This payment was recorded through a provider-verified payment event.'
                : payment.confirmationSource === 'staff_attested'
                  ? 'A staff member attested that external funds were received. This record does not verify the bank or external terminal directly.'
                  : payment.confirmationSource === 'cash_recorded'
                    ? 'This is a cash sale recorded as paid when the order was completed.'
                    : payment.confirmationSource === 'signed_integration_reported'
                      ? 'A signed connected-store event reported this payment status. This is separate from Bachs provider settlement.'
                      : payment.confirmationSource === 'test_verified'
                        ? 'This status came from a test-only verification path and does not represent live provider confirmation.'
                        : 'The payment is marked paid, but its source is not classified as a verified provider or recorded manual tender.'}</p>
          </section>

          <section className="im-panel">
            <div className="im-panel-top"><div><div className="im-kicker">Linked order</div><h2>{payment.order.orderNumber}</h2></div><span className="im-tag">{payment.order.paymentStatus}</span></div>
            <div className="transaction-detail-grid">
              <div><span>Sales channel</span><strong>{payment.order.salesChannel}</strong></div>
              <div><span>Branch</span><strong>{payment.order.branchName || '—'}</strong></div>
              <div><span>Customer</span><strong>{payment.order.customerName || 'Walk-in customer'}</strong></div>
              <div><span>Fulfilment</span><strong>{payment.order.fulfilmentStatus}</strong></div>
            </div>
            <div className="transaction-detail-items">
              <h3>Order items</h3>
              {payment.order.items.map((item) => <div key={item.productId}>
                <span>{item.productName} × {item.quantity}<small>{formatCurrency(item.unitPrice, payment.currency)} each</small></span>
                <strong>{formatCurrency(item.total, payment.currency)}</strong>
              </div>)}
            </div>
            <ul className="im-list">
              <li><span>Subtotal</span><strong>{formatCurrency(payment.order.subtotal, payment.currency)}</strong></li>
              <li><span>Discount</span><strong>{formatCurrency(payment.order.discount, payment.currency)}</strong></li>
              <li><span>Tax</span><strong>{formatCurrency(payment.order.tax, payment.currency)}</strong></li>
              <li><span>Order total</span><strong>{formatCurrency(payment.order.total, payment.currency)}</strong></li>
            </ul>
            <div className="transaction-detail-actions">
              <Link className="im-button" to={`/orders/${encodeURIComponent(payment.order.id)}`}>Open order</Link>
              {payment.receiptId && <Link className="im-button" to={`/receipts/${encodeURIComponent(payment.receiptId)}`}>Open receipt</Link>}
              {paymentIsRefundable && <Link className="im-button" to={`/refunds?orderId=${encodeURIComponent(payment.order.id)}&paymentId=${encodeURIComponent(payment.id)}`}>Request a refund</Link>}
            </div>
          </section>

          <section className="im-panel">
            <div className="im-panel-top"><div><div className="im-kicker">Refund reconciliation</div><h2>Refund requests</h2></div><Link className="im-text-button" to="/refunds">Open refund register</Link></div>
            {payment.refunds.length ? <div className="im-table-scroll">
              <table className="im-table">
                <thead><tr><th>Requested</th><th>Reason</th><th>Amount</th><th>Status</th></tr></thead>
                <tbody>{payment.refunds.map((refund) => <tr key={refund.id}>
                  <td>{formatDate(refund.createdAt)}</td><td>{refund.reason || '—'}</td>
                  <td>{formatCurrency(refund.amount, payment.currency)}</td><td>{refund.status}</td>
                </tr>)}</tbody>
              </table>
            </div> : <div className="im-status im-status-empty"><strong>No refund requests</strong><span>Approved refunds update payment status; external provider refunds are not simulated.</span></div>}
          </section>
        </>}
      </div>
    </main>
  );
}

export default TransactionDetailsPage;
