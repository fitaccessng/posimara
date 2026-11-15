import "../core-pages.css";
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { money, request } from "../CoreBusinessShared.jsx";
import { useConfirm } from '../useConfirm.js';
import { publishCustomerDisplay } from '../../customerDisplay.js';
import './transfer-destinations.css';

const methodLabels = { card: 'external card terminal', transfer: 'bank transfer' };

export function PaymentPage() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const order = state?.order;
  const method = state?.method;
  const displayItems = state?.items || (order?.items || []).map((item) => ({
    id: item.product_id || item.id,
    name: item.product_name || item.name,
    quantity: item.quantity,
    unitPrice: Number(item.unit_price),
    total: Number(item.total),
  }));
  const [externalReference, setExternalReference] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [startingBachs, setStartingBachs] = useState(false);
  const [manualAvailable, setManualAvailable] = useState(true);
  const [error, setError] = useState('');
  const [transferDestinationResult, setTransferDestinationResult] = useState(null);
  const methodLabel = methodLabels[method];
  const transferDestinationsLoaded = transferDestinationResult?.orderId === order?.id;
  const transferDestinations = transferDestinationsLoaded ? transferDestinationResult.destinations : [];
  const transferDestinationError = transferDestinationsLoaded ? transferDestinationResult.error : '';

  useEffect(() => {
    if (method !== 'transfer' || !order?.id) return undefined;
    const controller = new AbortController();
    request('/payments/transfer-destinations', { signal: controller.signal })
      .then((destinations) => setTransferDestinationResult({
        orderId: order.id,
        destinations: Array.isArray(destinations) ? destinations : [],
        error: '',
      }))
      .catch((cause) => {
        if (cause.name !== 'AbortError') {
          setTransferDestinationResult({
            orderId: order.id,
            destinations: [],
            error: cause.message || 'Transfer destination accounts could not be loaded.',
          });
        }
      });
    return () => controller.abort();
  }, [method, order?.id]);

  useEffect(() => {
    if (!order?.id) return;
    publishCustomerDisplay({
      phase: 'payment',
      orderNumber: order.order_number,
      items: displayItems,
      subtotal: order.subtotal,
      discount: order.discount,
      tax: order.tax,
      total: Number(order.total),
      currency: 'NGN',
      status: 'Awaiting payment confirmation',
    });
  }, [displayItems, order]);

  const startBachsCheckout = async () => {
    if (!order?.id || method !== 'card') {
      setError('A card order is required to start Bachs checkout.');
      return;
    }
    setStartingBachs(true);
    setError('');
    try {
      const payment = await request('/payments/initiate', {
        method: 'POST',
        body: JSON.stringify({ orderId: order.id, method: 'card', provider: 'bachs' }),
      });
      if (!payment.collectionAvailable || !payment.checkoutUrl) {
        setManualAvailable(false);
        setError('Bachs may have created a checkout, but no secure checkout link was returned. Leave this order pending and contact an administrator.');
        return;
      }
      navigate('/payment-confirmation', {
        state: {
          order,
          items: displayItems,
          payment: {
            reference: payment.paymentReference,
            paymentReference: payment.paymentReference,
            amount: payment.amount,
            status: payment.status,
            provider: payment.provider,
            checkoutUrl: payment.checkoutUrl,
            receiptId: null,
          },
        },
      });
    } catch (cause) {
      const safeManualFallback = cause.status === 503 && cause.code === 'BACHS_COLLECTION_NOT_READY';
      setManualAvailable(safeManualFallback);
      setError(cause.message || 'Bachs checkout could not be started.');
    } finally {
      setStartingBachs(false);
    }
  };

  const confirmPayment = async () => {
    if (!order?.id || !methodLabel) {
      setError('Payment order details are missing. Return to the orders list; no payment was confirmed.');
      return;
    }
    if (!await confirm({
      title: 'Confirm payment received?',
      message: `Confirm that ${money(order.total)} was received through the ${methodLabel}? This will complete the order, deduct reserved stock, and issue a receipt.`,
      confirmLabel: 'Confirm funds received',
    })) return;
    setConfirming(true);
    setError('');
    try {
      const result = await request('/payments/manual-confirm', {
        method: 'POST',
        body: JSON.stringify({ orderId: order.id, method, externalReference: externalReference.trim() }),
      });
      navigate('/payment-confirmation', {
        state: {
          order,
          items: displayItems,
          payment: {
            reference: result.paymentReference,
            amount: order.total,
            status: result.status,
            receiptId: result.receipt.id,
          },
        },
      });
    } catch (cause) {
      setError(cause.message);
    } finally {
      setConfirming(false);
    }
  };

  if (!order?.id || !methodLabel) {
    return <main className="solo-page payment-solo"><header className="payment-nav"><Link to="/pos">IMARA / PAYMENT DESK</Link></header><section className="payment-card"><p className="solo-alert" role="alert">Order details are missing. No payment has been recorded.</p><Link className="solo-button" to="/orders">Return to orders</Link></section></main>;
  }

  return (
    <main className="solo-page payment-solo">
      <header className="payment-nav"><Link to="/pos">IMARA / PAYMENT DESK</Link><span>IN-PERSON TENDER</span></header>
      <section className="payment-card">
        <p className="solo-kicker">Payment / {method.toUpperCase()}</p>
        <div className="payment-icon">{method === 'card' ? '▤' : '↗'}</div>
        <h1>Verify funds first.</h1>
        <p className="solo-intro">{method === 'card' ? 'Collect through your connected Bachs account or use a separate card terminal. Provider payments complete only after POS.IMARA receives a verified webhook.' : 'Check your bank account and confirm the transfer has arrived before completing this order.'} Manual confirmation is an audited staff attestation; it does not contact an external terminal or bank.</p>
        <div className="payment-amount"><small>AMOUNT TO CONFIRM</small><strong>{money(order.total)}</strong></div>
        <div className="reference-box"><span>ORDER</span><b>{order.order_number}</b><small>Inventory is reserved until payment is confirmed.</small></div>
        {method === 'transfer' && <section className="transfer-destinations">
          <div className="transfer-destinations-heading"><strong>Business transfer accounts</strong><span>Verify the account name and number before paying.</span></div>
          {!transferDestinationsLoaded && <p role="status">Loading transfer details…</p>}
          {transferDestinationError && <p className="solo-alert" role="alert">{transferDestinationError}</p>}
          {transferDestinationsLoaded && !transferDestinationError && transferDestinations.length === 0 && <p>No customer transfer destinations are configured. Ask the business owner to add an account in Payment settings.</p>}
          {transferDestinations.map((destination) => <article className="transfer-destination" key={destination.id}>
            <div><small>{destination.bankName} · {destination.currency}</small><strong>{destination.accountName}</strong></div>
            <b>{destination.accountNumber}</b>
          </article>)}
        </section>}
        {method === 'card' && <button className="solo-button" type="button" onClick={startBachsCheckout} disabled={startingBachs || confirming}>
          {startingBachs ? 'Starting secure checkout…' : 'Collect through Bachs Connect'} <span>→</span>
        </button>}
        <label className="checkout-field" style={{ textAlign: 'left', marginTop: 18 }}>External transaction reference (optional)<input maxLength={120} value={externalReference} onChange={(event) => setExternalReference(event.target.value)} placeholder="Terminal approval or bank transfer reference" /></label>
        {error && <p className="solo-alert" role="alert">{error}</p>}
        {manualAvailable && <button className="solo-button" onClick={confirmPayment} disabled={confirming || startingBachs}>{confirming ? 'Recording payment…' : 'Confirm external funds received'} <span>→</span></button>}
        {!manualAvailable && <p className="solo-alert" role="alert">This order may have an active Bachs payment attempt. Do not collect through another method or manually confirm it.</p>}
        <Link className="solo-text-link" to="/orders">Leave pending and return to orders ↗</Link>
      </section>
    </main>
  );
}

export default PaymentPage;
