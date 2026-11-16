import "../core-pages.css";
import { useContext, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { money, request } from "../CoreBusinessShared.jsx";
import { SessionContext } from '../../session-context.js';
import { loadOfflineBootstrap, queueOfflineSale, saveOfflineBootstrap } from '../../offlineSales.js';
import { publishCustomerDisplay } from '../../customerDisplay.js';

const cents = (value) => Math.round(Number(value || 0) * 100);
const EMPTY_CART = [];

function calculateTotals(cart, taxPolicy, discountType, discountValue) {
  const subtotalCents = cart.reduce((sum, item) => sum + cents(item.selling_price) * item.quantity, 0);
  const discountCents = discountType === 'percent'
    ? Math.round(subtotalCents * Number(discountValue || 0) / 100)
    : discountType === 'fixed' ? cents(discountValue) : 0;
  const discountedCents = Math.max(0, subtotalCents - discountCents);
  const taxRate = Number(taxPolicy?.rate || 0);
  const taxCents = taxPolicy?.enabled
    ? taxPolicy.mode === 'inclusive'
      ? Math.round(discountedCents * taxRate / (100 + taxRate))
      : Math.round(discountedCents * taxRate / 100)
    : 0;
  const totalCents = taxPolicy?.enabled && taxPolicy.mode === 'inclusive'
    ? discountedCents
    : discountedCents + taxCents;
  return { subtotalCents, discountCents, taxCents, totalCents };
}

export function CheckoutPage() {
  const { state } = useLocation();
  const cachedDefaultBranchId = state?.defaultBranchId;
  const navigate = useNavigate();
  const session = useContext(SessionContext);
  const canCreateOrders = ['Owner', 'Administrator', 'Manager', 'Cashier'].includes(session?.user?.role);
  const [customerId, setCustomerId] = useState('');
  const [customers, setCustomers] = useState([]);
  const [method, setMethod] = useState('cash');
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [branches, setBranches] = useState([]);
  const [branchId, setBranchId] = useState('');
  const [discountType, setDiscountType] = useState('none');
  const [discountValue, setDiscountValue] = useState('');
  const [taxPolicy, setTaxPolicy] = useState(null);
  const [canApplyDiscount, setCanApplyDiscount] = useState(false);
  const [currentProducts, setCurrentProducts] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [usingCachedData, setUsingCachedData] = useState(false);
  const cart = state?.cart || EMPTY_CART;
  const [openMarketPrices, setOpenMarketPrices] = useState(() => Object.fromEntries(
    cart.filter((item) => item.open_market || item.openMarket)
      .map((item) => [item.id, String(item.selling_price)]),
  ));
  const pricedCart = useMemo(() => cart.map((item) => {
    const current = currentProducts.find((product) => product.id === item.id);
    const merged = current ? { ...item, ...current, quantity: item.quantity } : item;
    return merged.open_market || merged.openMarket
      ? { ...merged, selling_price: openMarketPrices[item.id] ?? merged.selling_price }
      : merged;
  }), [cart, currentProducts, openMarketPrices]);
  const totals = useMemo(
    () => calculateTotals(pricedCart, taxPolicy, discountType, discountValue),
    [pricedCart, taxPolicy, discountType, discountValue],
  );
  const discountInvalid = totals.discountCents > totals.subtotalCents;
  const openMarketPriceInvalid = pricedCart.some((item) => {
    if (!(item.open_market || item.openMarket)) return false;
    const price = Number(item.selling_price);
    return !Number.isFinite(price)
      || price < Number(item.minimum_price)
      || price > Number(item.maximum_price);
  });
  const availableMethods = online ? paymentMethods : paymentMethods.filter((option) => option.value === 'cash');
  const ready = canCreateOrders && Boolean(taxPolicy) && availableMethods.length > 0 && !saving
    && Boolean(cart.length) && !discountInvalid && !openMarketPriceInvalid;

  useEffect(() => {
    publishCustomerDisplay({
      phase: 'checkout',
      items: pricedCart.map((item) => ({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        unitPrice: Number(item.selling_price),
        total: Number(item.selling_price) * item.quantity,
      })),
      subtotal: totals.subtotalCents / 100,
      discount: totals.discountCents / 100,
      tax: taxPolicy?.enabled ? totals.taxCents / 100 : null,
      taxLabel: taxPolicy?.label,
      total: totals.totalCents / 100,
      currency: 'NGN',
    });
  }, [pricedCart, totals, taxPolicy]);

  useEffect(() => {
    let active = true;
    const accountId = session?.user?.id;
    const load = async () => {
      if (!navigator.onLine) {
        try {
          const cached = await loadOfflineBootstrap(accountId);
          if (!active) return;
          if (!cached?.config || !cached?.products || !cached?.branches) {
            setError('Checkout data is not cached on this device. Reconnect before creating an offline sale.');
            return;
          }
          setUsingCachedData(true);
          setTaxPolicy(cached.config.tax);
          setCanApplyDiscount(false);
          setPaymentMethods(cached.config.paymentMethods || []);
          setMethod('cash');
          setCurrentProducts(cached.products);
          setBranches(cached.branches);
          setBranchId(cachedDefaultBranchId || cached.defaultBranchId || cached.branches[0]?.id || '');
          setCustomers([]);
        } catch (cause) {
          if (active) setError(cause.message);
        }
        return;
      }
      try {
        const [config, productRows, branchResult] = await Promise.all([
          request('/checkout/config'),
          request('/products'),
          request('/checkout/branches'),
        ]);
        if (!active) return;
        const snapshot = {
          config,
          products: productRows,
          branches: branchResult.branches || [],
          defaultBranchId: branchResult.defaultBranchId || '',
        };
        setUsingCachedData(false);
        setTaxPolicy(config.tax);
        setCanApplyDiscount(config.canApplyDiscount);
        setPaymentMethods(Array.isArray(config.paymentMethods) ? config.paymentMethods : []);
        setMethod((current) => config.paymentMethods?.some((option) => option.value === current)
          ? current : config.paymentMethods?.[0]?.value || 'cash');
        setCurrentProducts(productRows);
        setBranches(snapshot.branches);
        setBranchId(snapshot.defaultBranchId || snapshot.branches[0]?.id || '');
        await saveOfflineBootstrap(accountId, snapshot);
        request('/customers').then((rows) => {
          if (active) setCustomers(rows);
        }).catch((cause) => {
          if (active && navigator.onLine) setError(cause.message);
        });
      } catch (cause) {
        if (!active) return;
        if (!navigator.onLine || cause instanceof TypeError) {
          if (cause instanceof TypeError) setOnline(false);
          try {
            const cached = await loadOfflineBootstrap(accountId);
            if (!active) return;
            if (!cached?.config || !cached?.products || !cached?.branches) throw new Error('Checkout data is not cached on this device. Reconnect before creating an offline sale.');
            setUsingCachedData(true);
            setTaxPolicy(cached.config.tax);
            setCanApplyDiscount(false);
            setPaymentMethods(cached.config.paymentMethods || []);
            setMethod('cash');
            setCurrentProducts(cached.products);
            setBranches(cached.branches);
            setBranchId(cachedDefaultBranchId || cached.defaultBranchId || cached.branches[0]?.id || '');
          } catch (storageError) {
            setError(storageError.message);
          }
        } else {
          setError(cause.message);
        }
      }
    };
    const handleOnline = () => setOnline(true);
    const handleOffline = () => {
      setOnline(false);
      setCustomerId('');
      setDiscountType('none');
      setDiscountValue('');
      setMethod('cash');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    load();
    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [session?.user?.id, online, cachedDefaultBranchId]);

  const finish = async () => {
    if (!cart.length) {
      setError('There is no basket to check out. Start a sale first.');
      return;
    }
    if (discountInvalid) {
      setError('The discount cannot be greater than the subtotal.');
      return;
    }
    setSaving(true);
    setError('');
    if (!online || !navigator.onLine) {
      if (method !== 'cash') {
        setError('Only cash can be recorded offline. Online-verified payment methods cannot be marked successful without a connection.');
        setSaving(false);
        return;
      }
      try {
        await queueOfflineSale(session?.user?.id, branchId, pricedCart);
        navigate('/offline/sales');
      } catch (cause) {
        setError(cause.message || 'Unable to save this sale on the device.');
      } finally {
        setSaving(false);
      }
      return;
    }
    const discount = discountType !== 'none' && Number(discountValue) > 0
      ? { type: discountType, value: Number(discountValue) }
      : undefined;
    try {
      const result = await request('/orders', {
        method: 'POST',
        body: JSON.stringify({
          customerId: customerId || null,
          branchId,
          paymentMethod: method,
          discount,
          items: pricedCart.map((item) => ({
            productId: item.id,
            quantity: item.quantity,
            ...((item.open_market || item.openMarket) ? { unitPrice: Number(item.selling_price) } : {}),
          })),
        }),
      });
      if (method === 'cash') {
        const displayItems = pricedCart.map((item) => ({
          id: item.id,
          name: item.name,
          quantity: item.quantity,
          unitPrice: Number(item.selling_price),
          total: Number(item.selling_price) * item.quantity,
        }));
        try {
          const sharedReceipt = await request(`/receipts/${encodeURIComponent(result.receipt.id)}/share`, { method: 'POST' });
          publishCustomerDisplay({
            phase: 'receipt',
            orderNumber: result.order.order_number,
            items: displayItems,
            subtotal: totals.subtotalCents / 100,
            discount: totals.discountCents / 100,
            tax: taxPolicy?.enabled ? totals.taxCents / 100 : null,
            taxLabel: taxPolicy?.label,
            total: Number(result.order.total),
            currency: 'NGN',
            receiptUrl: sharedReceipt.url,
            qrCode: sharedReceipt.qrCode,
          });
          navigate(`/receipts/${encodeURIComponent(result.receipt.id)}`, {
            state: { shareUrl: sharedReceipt.url, shareQrCode: sharedReceipt.qrCode },
          });
        } catch (shareError) {
          publishCustomerDisplay({
            phase: 'receipt-unavailable',
            orderNumber: result.order.order_number,
            items: displayItems,
            subtotal: totals.subtotalCents / 100,
            discount: totals.discountCents / 100,
            tax: taxPolicy?.enabled ? totals.taxCents / 100 : null,
            taxLabel: taxPolicy?.label,
            total: Number(result.order.total),
            currency: 'NGN',
            message: `Payment is complete, but a public receipt QR could not be created: ${shareError.message}`,
          });
          navigate(`/receipts/${encodeURIComponent(result.receipt.id)}`, { state: { shareError: shareError.message } });
        }
        return;
      }
      if (method === 'qr') {
        navigate('/qr-payment', {
          state: {
            order: result.order,
            items: pricedCart.map((item) => ({
              id: item.id,
              name: item.name,
              quantity: item.quantity,
              unitPrice: Number(item.selling_price),
              total: Number(item.selling_price) * item.quantity,
            })),
          },
        });
        return;
      }
      navigate('/payment', {
        state: {
          order: result.order,
          method,
          items: pricedCart.map((item) => ({
            id: item.id,
            name: item.name,
            quantity: item.quantity,
            unitPrice: Number(item.selling_price),
            total: Number(item.selling_price) * item.quantity,
          })),
        },
      });
    } catch (cause) {
      setError(cause instanceof TypeError
        ? 'The connection failed while submitting. Check Orders before retrying; the server may already have received this sale.'
        : cause.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="solo-page checkout-solo">
      <header className="checkout-head"><Link to="/pos">← Back to basket</Link><span>CHECKOUT / ORDER REVIEW</span><b>IMARA</b></header>
      <section className="checkout-layout">
        <div>
          <p className="solo-kicker">Before we take payment</p>
          <h1>Check the<br /><em>small details.</em></h1>
          <p className="solo-intro">Confirm who we’re serving and how this order should be paid.</p>
          <label className="checkout-field">Customer
            <select value={customerId} onChange={(event) => setCustomerId(event.target.value)} disabled={!online}>
              <option value="">Walk-in customer</option>
              {customers.map((customer) => <option value={customer.id} key={customer.id}>{customer.name}</option>)}
            </select>
          </label>
          <label className="checkout-field">Branch
            <select value={branchId} onChange={(event) => setBranchId(event.target.value)} required disabled={!online}>
              {branches.map((branch) => <option value={branch.id} key={branch.id}>{branch.name}</option>)}
            </select>
          </label>
          <label className="checkout-field">Payment method
            <select value={method} onChange={(event) => setMethod(event.target.value)}>
              {availableMethods.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
            </select>
          </label>
          {canApplyDiscount && online && <div className="checkout-adjustments">
            <label>Authorized discount
              <select value={discountType} onChange={(event) => setDiscountType(event.target.value)}>
                <option value="none">No discount</option>
                <option value="percent">Percentage</option>
                <option value="fixed">Fixed amount</option>
              </select>
            </label>
            {discountType !== 'none' && <label>{discountType === 'percent' ? 'Discount (%)' : 'Discount amount'}
              <input
                type="number"
                min="0"
                max={discountType === 'percent' ? '100' : undefined}
                step="0.01"
                value={discountValue}
                onChange={(event) => setDiscountValue(event.target.value)}
                inputMode="decimal"
              />
            </label>}
          </div>}
          {!online && <p className="solo-alert" role="status">Offline sale mode is cash-only. The basket and branch are saved locally; the server will validate current prices and stock when synchronization succeeds. No customer details or card/bank credentials are stored in the local queue.</p>}
          {error && <p className="solo-alert" role="alert">{error}</p>}
          {discountInvalid && <p className="solo-alert" role="alert">Discount cannot exceed the order subtotal.</p>}
          {openMarketPriceInvalid && <p className="solo-alert" role="alert">Enter a valid price within each open-market product’s minimum and maximum.</p>}
          <p className="checkout-capability-note">
            {method === 'cash'
              ? 'Cash sales are recorded as paid when submitted.'
              : method === 'qr'
                ? 'A unique expiring QR session will display this order securely. When Bachs Connect is enabled for this business, the customer can continue to its hosted checkout. Only a verified provider webhook completes payment.'
                : method === 'card'
                  ? 'Choose Bachs hosted checkout or use an external card terminal. POS.IMARA completes Bachs payments only after provider verification.'
                  : 'Use the business bank account, then record confirmation only after verifying the funds. POS.IMARA does not claim to contact the bank.'}
            {' '}The server re-reads current product prices, stock, tax settings and discount permissions when the order is created.
          </p>
        </div>
        <aside className="checkout-summary">
          <p className="solo-kicker">Order summary</p>
          <h2>{cart.length ? `${cart.length} line items` : 'No basket yet'}</h2>
          {pricedCart.map((item) => <div className="summary-row" key={item.id}>
            <span>{item.quantity} × {item.name}{(item.open_market || item.openMarket) && <small style={{ display: 'block', color: 'var(--muted)' }}>Open-market price · {money(item.minimum_price)}–{money(item.maximum_price)}</small>}</span>
            {(item.open_market || item.openMarket)
              ? <label style={{ display: 'grid', gap: 4, minWidth: 120 }}>
                <span className="sr-only">Unit price for {item.name}</span>
                <input
                  type="number"
                  aria-label={`Unit price for ${item.name}`}
                  min={item.minimum_price}
                  max={item.maximum_price}
                  step=".01"
                  value={openMarketPrices[item.id] ?? item.selling_price}
                  onChange={(event) => setOpenMarketPrices((prices) => ({ ...prices, [item.id]: event.target.value }))}
                  inputMode="decimal"
                />
                <b>{money(Number(item.selling_price) * item.quantity)}</b>
              </label>
              : <b>{money(Number(item.selling_price) * item.quantity)}</b>}
          </div>)}
          <div className="summary-row summary-sub"><span>Subtotal</span><span>{money(totals.subtotalCents / 100)}</span></div>
          {totals.discountCents > 0 && <div className="summary-row summary-sub"><span>Discount</span><span>−{money(totals.discountCents / 100)}</span></div>}
          <div className="summary-row summary-sub">
            <span>{taxPolicy?.enabled ? `${taxPolicy.label}${taxPolicy.mode === 'inclusive' ? ' (included)' : ''}` : 'Tax'}</span>
            <span>{taxPolicy?.enabled ? money(totals.taxCents / 100) : 'Not configured'}</span>
          </div>
          <div className="summary-grand"><span>Total due</span><strong>{money(totals.totalCents / 100)}</strong></div>
          {taxPolicy && !taxPolicy.enabled && <small>No tax policy is configured. No tax rate is assumed.</small>}
          <button className="solo-button" disabled={!ready || !branchId || (!online && method !== 'cash')} onClick={finish}>
            {saving ? 'Creating order…' : !online ? 'Queue cash sale on this device' : method === 'cash' ? 'Complete cash sale' : method === 'qr' ? 'Create QR payment session' : 'Create pending order'}
            <span>→</span>
          </button>
          {!taxPolicy && <small>Loading checkout rules…</small>}
          <small>{usingCachedData ? 'Using the last cached checkout rules and catalogue. Final totals and stock are validated when synchronized.' : 'Amounts shown are a preview. Final totals and stock are validated by the POS.IMARA server.'}</small>
        </aside>
      </section>
    </main>
  );
}

export default CheckoutPage;
