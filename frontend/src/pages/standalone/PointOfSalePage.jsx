import "../core-pages.css";
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Barcode, Package, Search, ShoppingCart, Trash2 } from 'lucide-react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { money, request } from "../CoreBusinessShared.jsx";
import { useContext } from 'react';
import { SessionContext } from '../../session-context.js';
import { getOfflineSales, loadOfflineBootstrap, saveOfflineBootstrap } from '../../offlineSales.js';
import { connectCustomerDisplay, getCustomerDisplaySessionId, getCustomerDisplayUrl } from '../../customerDisplay.js';

export function PointOfSalePage() {
  const [products, setProducts] = useState([]);
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [cart, setCart] = useState([]);
  const [error, setError] = useState('');
  const [mobileView, setMobileView] = useState('catalogue');
  const [online, setOnline] = useState(navigator.onLine);
  const [defaultBranchId, setDefaultBranchId] = useState('');
  const [offlineReserved, setOfflineReserved] = useState({});
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const searchRef = useRef(null);
  const videoRef = useRef(null);
  const displayBusRef = useRef(null);
  const displaySnapshotRef = useRef(null);
  const displaySessionIdRef = useRef('');
  const navigate = useNavigate();
  const session = useContext(SessionContext);
  const canCreateOrders = ['Owner', 'Administrator', 'Manager', 'Cashier'].includes(session?.user?.role);
  useEffect(() => {
    let active = true;
    const accountId = session?.user?.id;
    const refreshReservations = async (branchId) => {
      if (!accountId || !branchId) return;
      const localSales = await getOfflineSales(accountId);
      if (!active) return;
      setOfflineReserved(localSales.filter((sale) => sale.branchId === branchId && sale.status !== 'synced')
        .reduce((totals, sale) => {
          for (const item of sale.items) totals[item.productId] = (totals[item.productId] || 0) + item.quantity;
          return totals;
        }, {}));
    };
    Promise.all([
      import('./CheckoutPage.jsx'),
      import('./OfflineSales.jsx'),
    ]).catch((cause) => {
      if (active) setError(`Offline checkout screens could not be prepared: ${cause.message}`);
    });
    request('/products').then(async (rows) => {
      if (!active) return;
      setProducts(rows);
      if (accountId) {
        const cached = await loadOfflineBootstrap(accountId);
        if (cached?.defaultBranchId) {
          setDefaultBranchId(cached.defaultBranchId);
          await refreshReservations(cached.defaultBranchId);
        }
        await saveOfflineBootstrap(accountId, { ...cached, products: rows });
      }
    }).catch(async (cause) => {
      if (!active) return;
      if (navigator.onLine && !(cause instanceof TypeError)) {
        setError(cause.message);
        return;
      }
      if (cause instanceof TypeError) setOnline(false);
      try {
        const cached = await loadOfflineBootstrap(accountId);
        if (cached?.products) {
          setProducts(cached.products);
          setDefaultBranchId(cached.defaultBranchId || '');
          await refreshReservations(cached.defaultBranchId);
        }
        else setError('No product catalogue is cached on this device. Reconnect before starting an offline sale.');
      } catch (storageError) {
        setError(storageError.message);
      }
    });
    Promise.all([request('/checkout/config'), request('/checkout/branches')]).then(async ([config, branchResult]) => {
      if (!active || !accountId) return;
      const cached = await loadOfflineBootstrap(accountId);
      const defaultId = branchResult.defaultBranchId || branchResult.branches?.[0]?.id || '';
      setDefaultBranchId(defaultId);
      await refreshReservations(defaultId);
      await saveOfflineBootstrap(accountId, {
        ...cached,
        config,
        branches: branchResult.branches || [],
        defaultBranchId: defaultId,
      });
    }).catch((cause) => {
      if (!active) return;
      if (cause instanceof TypeError) setOnline(false);
      else if (navigator.onLine) setError(`Offline checkout data could not be cached: ${cause.message}`);
    });
    const handleOnline = () => {
      setOnline(true);
    };
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [session?.user?.id]);
  const categoryOptions = [...new Set(products.map((product) => product.category).filter(Boolean))].sort();
  const visibleProducts = products.filter((product) => {
    const matchesQuery = `${product.name} ${product.sku || ''} ${product.barcode || ''}`.toLowerCase().includes(query.toLowerCase());
    return matchesQuery && (category === 'all' || product.category === category);
  });
  const availableForSale = useCallback((product) => Math.max(0, Number(product.available_quantity ?? product.quantity) - Number(offlineReserved[product.id] || 0)), [offlineReserved]);
  const total = useMemo(() => cart.reduce((sum, item) => sum + Number(item.selling_price) * item.quantity, 0), [cart]);
  const add = useCallback((product) => setCart((items) => {
    const found = items.find((item) => item.id === product.id);
    const available = availableForSale(product);
    if (available <= 0) return items;
    if (found) return items.map((item) => item.id === product.id
      ? { ...item, quantity: Math.min(item.quantity + 1, available) }
      : item);
    return [...items, { ...product, available_quantity: available, quantity: 1 }];
  }), [availableForSale]);
  useEffect(() => {
    displaySessionIdRef.current = getCustomerDisplaySessionId();
    const channel = connectCustomerDisplay((message) => {
      if (message.type === 'ready' && displaySnapshotRef.current) {
        displayBusRef.current?.publish(displaySnapshotRef.current);
      }
    }, displaySessionIdRef.current);
    displayBusRef.current = channel;
    return () => {
      channel?.close();
      displayBusRef.current = null;
    };
  }, []);

  useEffect(() => {
    const state = {
      phase: 'sale',
      items: cart.map((item) => ({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        unitPrice: Number(item.selling_price),
        total: Number(item.selling_price) * item.quantity,
      })),
      subtotal: total,
      total,
      currency: 'NGN',
    };
    displaySnapshotRef.current = state;
    displayBusRef.current?.publish(state);
  }, [cart, total]);

  useEffect(() => {
    if (!cameraOpen) return undefined;
    let active = true;
    let controls;
    const reader = new BrowserMultiFormatReader();
    reader.decodeFromConstraints(
      { audio: false, video: { facingMode: { ideal: 'environment' } } },
      videoRef.current,
      (result) => {
        if (!active || !result) return;
        const scanned = result.getText().trim().toLowerCase();
        const product = products.find((item) => (
          String(item.barcode || '').toLowerCase() === scanned
          || String(item.sku || '').toLowerCase() === scanned
        ));
        if (!product) {
          setCameraError(`No active product matches barcode "${result.getText()}".`);
          return;
        }
        add(product);
        setCameraOpen(false);
        setCameraError('');
      },
    ).then((nextControls) => {
      controls = nextControls;
      if (!active) controls.stop();
    }).catch((cause) => {
      if (active) setCameraError(cause.message || 'The camera could not be started. Check browser camera permission.');
    });
    return () => {
      active = false;
      controls?.stop();
    };
  }, [cameraOpen, products, add]);
  const scanOrSearch = (event) => {
    if (event.key !== 'Enter') return;
    const scanned = query.trim().toLowerCase();
    if (!scanned) return;
    const exactMatch = products.find((product) => (
      String(product.barcode || '').toLowerCase() === scanned
      || String(product.sku || '').toLowerCase() === scanned
    ));
    if (!exactMatch) return;
    add(exactMatch);
    setQuery('');
    searchRef.current?.focus();
  };
  const openCustomerDisplay = () => {
    const display = window.open(
      getCustomerDisplayUrl(displaySessionIdRef.current),
      `posimara-customer-display-${displaySessionIdRef.current}`,
    );
    if (!display) setError('The customer screen was blocked by the browser. Allow pop-ups for this site and try again.');
  };

  return (
    <main className="solo-page register-solo pos-solo">
      <header className="pos-head"><div className="pos-register-state"><span className="live-dot" /> {online ? 'Register open' : 'Offline register'}</div><div className="pos-head-actions"><button type="button" onClick={openCustomerDisplay}>Customer screen ↗</button><Link to="/offline/sales">Offline queue <ArrowRight size={14} /></Link></div></header>
      {!online && <p className="solo-alert" role="status">Offline mode: the cached catalogue is available. Checkout accepts cash-only sales and queues them on this device.</p>}
      <section className="pos-title"><div><p className="solo-kicker">Point of sale</p><h1>New sale</h1></div><span className="pos-date">Products&nbsp; / &nbsp;{products.length} active</span></section>
      {error && <p className="solo-alert">{error}</p>}
      <div className="pos-mobile-switch" role="tablist" aria-label="Sale workspace">
        <button type="button" role="tab" aria-selected={mobileView === 'catalogue'} onClick={() => setMobileView('catalogue')}>Catalogue <span>{visibleProducts.length}</span></button>
        <button type="button" role="tab" aria-selected={mobileView === 'basket'} onClick={() => setMobileView('basket')}>Basket <span>{cart.reduce((sum, item) => sum + item.quantity, 0)}</span></button>
      </div>
      <div className="pos-workspace">
        <section className={`catalog-area${mobileView === 'basket' ? ' pos-mobile-hidden' : ''}`}>
          <div className="catalog-toolbar">
            <label className="catalog-search"><Search size={16} /><input autoFocus ref={searchRef} id="catalog-search" aria-label="Search products or scan a barcode" placeholder="Search products or scan barcode…" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={scanOrSearch} /><Barcode size={17} /></label>
            <button type="button" className="pos-camera-trigger" onClick={() => { setCameraError(''); setCameraOpen(true); }}>Camera scan</button>
            <span>{visibleProducts.length} products</span>
          </div>
          {categoryOptions.length > 0 && <div className="catalog-categories" aria-label="Product categories">
            <button type="button" className={category === 'all' ? 'active' : ''} onClick={() => setCategory('all')}>All products</button>
            {categoryOptions.map((item) => <button type="button" className={category === item ? 'active' : ''} key={item} onClick={() => setCategory(item)}>{item}</button>)}
          </div>}
          {error ? null : visibleProducts.length ? <div className="catalog-tiles">{visibleProducts.map((product) => {
            const available = availableForSale(product);
            return <button className="catalog-tile" key={product.id} onClick={() => add(product)} disabled={available <= 0}><span className="tile-symbol"><Package size={18} strokeWidth={1.7} /></span><strong>{product.name}</strong><small>{product.sku || 'No SKU'} · {available} available</small><b>{money(product.selling_price)}</b></button>;
          })}</div> : <div className="catalog-empty"><Package size={22} /><strong>No products found</strong><span>Try a different search or category.</span></div>}
        </section>
        <aside className={`basket-sheet${mobileView === 'catalogue' ? ' pos-mobile-hidden' : ''}`}>
          <div className="basket-heading"><div><p className="solo-kicker">Current sale</p><h2>Basket</h2></div><span>{cart.reduce((sum, item) => sum + item.quantity, 0)} items</span></div>
          {cart.length ? <div className="basket-lines">{cart.map((item) => <article key={item.id}><div><strong>{item.name}</strong><small>{money(item.selling_price)} each</small></div><div className="basket-line-actions"><div className="basket-stepper"><button aria-label={`Remove one ${item.name}`} onClick={() => setCart((rows) => rows.map((row) => row.id === item.id ? { ...row, quantity: row.quantity - 1 } : row).filter((row) => row.quantity > 0))}>−</button><span>{item.quantity}</span><button aria-label={`Add one ${item.name}`} disabled={item.quantity >= Number(item.available_quantity ?? item.quantity)} onClick={() => add(item)}>+</button></div><button className="basket-remove" aria-label={`Remove ${item.name} from basket`} onClick={() => setCart((rows) => rows.filter((row) => row.id !== item.id))}><Trash2 size={15} /></button></div></article>)}</div> : <div className="basket-empty"><ShoppingCart size={23} /><p>Your basket is empty.</p><span>Add a product to get started.</span></div>}
          <div className="basket-total"><span>Subtotal</span><strong>{money(total)}</strong><small>Taxes and discounts are confirmed at checkout.</small></div>
          <button className="solo-button" disabled={!cart.length || !canCreateOrders} onClick={() => navigate('/checkout', { state: { cart, defaultBranchId } })}>Continue to checkout <ArrowRight size={16} /></button>
        </aside>
      </div>
      {cameraOpen && <div className="pos-camera-backdrop">
        <section className="pos-camera-dialog" role="dialog" aria-modal="true" aria-labelledby="pos-camera-title">
          <p className="solo-kicker">Barcode scanner</p>
          <h2 id="pos-camera-title">Scan a product barcode</h2>
          <p>USB scanners that type into the search field work automatically. This camera scanner adds an exact catalogue match to the current sale.</p>
          <video ref={videoRef} autoPlay muted playsInline aria-label="Camera barcode scanner" />
          {cameraError && <p className="solo-alert" role="alert">{cameraError}</p>}
          <button type="button" onClick={() => setCameraOpen(false)}>Close scanner</button>
        </section>
      </div>}
      <button
        type="button"
        className="pos-mobile-checkout"
        disabled={!cart.length || !canCreateOrders}
        onClick={() => mobileView === 'catalogue' ? setMobileView('basket') : navigate('/checkout', { state: { cart, defaultBranchId } })}
      >
        {mobileView === 'catalogue' ? <><ShoppingCart size={16} /> View basket <span>{cart.reduce((sum, item) => sum + item.quantity, 0)} · {money(total)}</span><ArrowRight size={15} /></> : <>Continue to checkout <span>{money(total)}</span><ArrowRight size={15} /></>}
      </button>
    </main>
  );
}

export default PointOfSalePage;
