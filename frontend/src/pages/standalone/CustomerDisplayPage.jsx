import { useEffect, useState } from 'react';
import { connectCustomerDisplay } from '../../customerDisplay.js';

const currencyText = (value, currency) => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(value));
  } catch {
    return `${currency} ${Number(value).toFixed(2)}`;
  }
};

function isDisplayState(value) {
  return value && typeof value === 'object'
    && ['sale', 'checkout', 'payment', 'receipt', 'receipt-unavailable'].includes(value.phase)
    && Array.isArray(value.items)
    && value.items.every((item) => item && typeof item.name === 'string'
      && Number.isFinite(Number(item.quantity))
      && Number.isFinite(Number(item.total)));
}

const displayStyles = `
  .customer-display{--cd-ink:#f3f5ec;--cd-muted:#aab8a8;--cd-line:#35483c;min-height:100vh;padding:clamp(22px,5vw,64px);color:var(--cd-ink);background:radial-gradient(ellipse at 82% 0%,#1d4935 0,transparent 42%),#10271d;font-family:"Avenir Next",Avenir,ui-sans-serif,sans-serif}
  .customer-display *{box-sizing:border-box}
  .customer-display header{display:flex;align-items:center;justify-content:space-between;gap:20px;padding-bottom:22px;border-bottom:1px solid var(--cd-line)}
  .customer-display-brand{font-size:.8rem;font-weight:800;letter-spacing:.16em}
  .customer-display-live{display:flex;align-items:center;gap:8px;color:#c5d3c3;font-size:.7rem;letter-spacing:.12em;text-transform:uppercase}
  .customer-display-live i{width:7px;height:7px;border-radius:50%;background:#7bd49b;box-shadow:0 0 15px #7bd49b}
  .customer-display-grid{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(280px,.85fr);gap:clamp(28px,6vw,86px);align-items:start;max-width:1380px;margin:clamp(36px,8vh,90px) auto 0}
  .customer-display h1{max-width:700px;margin:0;font:400 clamp(2.8rem,7vw,6.6rem)/.98 Georgia,serif;letter-spacing:-.05em}
  .customer-display h1 em{color:#d8b972;font-weight:400}
  .customer-display-kicker{margin:0 0 14px;color:#d8b972;font-size:.66rem;font-weight:800;letter-spacing:.19em;text-transform:uppercase}
  .customer-display-intro{max-width:500px;color:var(--cd-muted);font-size:clamp(.9rem,1.5vw,1.05rem);line-height:1.75}
  .customer-display-card{padding:clamp(20px,3vw,34px);border:1px solid #476050;background:#172f23d9;box-shadow:0 26px 80px #06120b3d;backdrop-filter:blur(8px)}
  .customer-display-card h2{margin:0 0 16px;font:400 1.65rem Georgia,serif}
  .customer-display-lines{max-height:42vh;overflow:auto}
  .customer-display-line{display:flex;justify-content:space-between;gap:18px;padding:13px 0;border-bottom:1px solid var(--cd-line);font-size:.84rem}
  .customer-display-line div{min-width:0}
  .customer-display-line strong,.customer-display-line small{display:block}
  .customer-display-line strong{overflow-wrap:anywhere}
  .customer-display-line small{margin-top:5px;color:var(--cd-muted)}
  .customer-display-line b{flex:0 0 auto;font-variant-numeric:tabular-nums}
  .customer-display-total{display:flex;justify-content:space-between;gap:16px;margin-top:18px;padding-top:18px;border-top:1px solid #d8b972;color:#e3c984;font-size:.72rem;font-weight:800;letter-spacing:.14em;text-transform:uppercase}
  .customer-display-total strong{font:400 clamp(1.7rem,4vw,2.7rem) Georgia,serif;letter-spacing:-.04em}
  .customer-display-qr{display:grid;justify-items:center;gap:12px;margin:18px auto 0;padding:16px;background:#fff;color:#172820;text-align:center}
  .customer-display-qr img{display:block;width:min(220px,100%);aspect-ratio:1;object-fit:contain}
  .customer-display-qr strong{font-size:.78rem}
  .customer-display-qr small{max-width:280px;color:#607166;font-size:.68rem;line-height:1.5;overflow-wrap:anywhere}
  .customer-display-status{padding:10px 12px;border-left:2px solid #d8b972;color:#d7e1d3;font-size:.75rem;line-height:1.6}
  .customer-display-empty{display:grid;min-height:220px;align-content:center;justify-items:start;gap:12px}
  .customer-display-empty p{max-width:400px;color:var(--cd-muted);line-height:1.7}
  .customer-display-foot{margin-top:clamp(40px,8vh,90px);color:#829488;font-size:.65rem;letter-spacing:.1em;text-transform:uppercase}
  @media(max-width:760px){.customer-display-grid{grid-template-columns:1fr;margin-top:38px}.customer-display h1{font-size:clamp(2.7rem,13vw,4.7rem)}.customer-display-card{max-width:none}.customer-display-lines{max-height:34vh}}
  @media(prefers-reduced-motion:no-preference){.customer-display-card{animation:customer-display-arrive .45s ease both}@keyframes customer-display-arrive{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}}
`;

export default function CustomerDisplayPage() {
  const [sale, setSale] = useState(null);
  const [connected, setConnected] = useState(false);
  const sessionId = new URLSearchParams(window.location.search).get('session') || '';

  useEffect(() => {
    if (!/^[\w-]{36}$/.test(sessionId)) return undefined;
    const channel = connectCustomerDisplay((message) => {
      if (message.type === 'ready') {
        setConnected(true);
      } else if (isDisplayState(message.state)) {
        setSale(message.state);
        setConnected(true);
      }
    }, sessionId);
    if (!channel) return undefined;
    if (!channel) return undefined;
    channel.announceReady();
    return () => channel.close();
  }, [sessionId]);

  const items = sale?.items || [];
  const currency = sale?.currency || 'NGN';
  const isPayment = sale?.phase === 'payment';
  const isReceipt = sale?.phase === 'receipt';
  const isReceiptUnavailable = sale?.phase === 'receipt-unavailable';
  const receiptQr = typeof sale?.qrCode === 'string' && sale.qrCode.startsWith('data:image/png;base64,')
    ? sale.qrCode
    : '';
  const paymentQr = typeof sale?.qrCode === 'string' && sale.qrCode.startsWith('data:image/')
    ? sale.qrCode
    : '';

  return (
    <main className="customer-display">
      <style>{displayStyles}</style>
      <header>
        <span className="customer-display-brand">POS.IMARA <span style={{ color: '#d8b972' }}>·</span> CUSTOMER SCREEN</span>
        <span className="customer-display-live"><i />         {connected ? 'Register linked' : sessionId ? 'Waiting for register' : 'Open from the POS register'}</span>
      </header>
      <div className="customer-display-grid">
        <section>
          <p className="customer-display-kicker">
            {isReceipt || isReceiptUnavailable ? 'Purchase complete' : isPayment ? 'Secure checkout' : sale ? 'Your order' : 'At the counter'}
          </p>
          <h1>{isReceipt || isReceiptUnavailable ? <>Thank you for<br /><em>shopping with us.</em></> : isPayment ? <>Review and<br /><em>complete payment.</em></> : <>A clear view<br />of <em>your order.</em></>}</h1>
          <p className="customer-display-intro">
            {isReceipt
              ? 'Scan the code to open your itemized digital receipt.'
              : isReceiptUnavailable
                ? 'Your purchase is complete. Ask the cashier for a printed receipt or a new share link.'
              : isPayment
                ? 'Scan the secure payment code with your phone. The amount is confirmed by the payment provider.'
                : 'Items and prices appear here as the cashier adds them to your order.'}
          </p>
          {sale?.status && <p className="customer-display-status" role="status">{sale.status}</p>}
        </section>
        <section className="customer-display-card" aria-live="polite">
          {!sale ? (
            <div className="customer-display-empty">
              <p className="customer-display-kicker">Live order</p>
              <h2>Ready when you are.</h2>
              <p>{sessionId
                ? 'This screen will show the items and current total from the connected POS register. No products or prices are shown until a sale begins.'
                : 'Open Customer screen from the POS register to pair this display with the active sale.'}</p>
            </div>
          ) : (
            <>
              <p className="customer-display-kicker">{sale.orderNumber ? `Order ${sale.orderNumber}` : 'Current sale'}</p>
              <h2>{items.length ? `${items.length} ${items.length === 1 ? 'line item' : 'line items'}` : 'Order details'}</h2>
              <div className="customer-display-lines">
                {items.map((item, index) => (
                  <article className="customer-display-line" key={`${item.id || item.name}-${index}`}>
                    <div><strong>{item.name}</strong><small>{item.quantity} × {currencyText(item.unitPrice, currency)}</small></div>
                    <b>{currencyText(item.total, currency)}</b>
                  </article>
                ))}
              </div>
              {sale.subtotal != null && <div className="customer-display-line"><span>Subtotal</span><b>{currencyText(sale.subtotal, currency)}</b></div>}
              {Number(sale.discount) > 0 && <div className="customer-display-line"><span>Discount</span><b>−{currencyText(sale.discount, currency)}</b></div>}
              {sale.tax != null && <div className="customer-display-line"><span>{sale.taxLabel || 'Tax'}</span><b>{currencyText(sale.tax, currency)}</b></div>}
              <div className="customer-display-total"><span>{isReceipt ? 'Total paid' : 'Total due'}</span><strong>{currencyText(sale.total, currency)}</strong></div>
              {(paymentQr || receiptQr) && <div className="customer-display-qr">
                <img src={isReceipt ? receiptQr : paymentQr} alt={isReceipt ? 'QR code for the digital receipt' : 'QR code for the payment page'} />
                <strong>{isReceipt ? 'Scan for your digital receipt' : 'Scan to review and pay'}</strong>
                <small>{isReceipt ? sale.receiptUrl : sale.paymentUrl}</small>
              </div>}
              {sale.phase === 'receipt-unavailable' && <p className="customer-display-status" role="status">{sale.message}</p>}
              {!isPayment && !isReceipt && !['receipt-unavailable'].includes(sale.phase) && <p className="customer-display-status">Please confirm the displayed items and amount with the cashier.</p>}
            </>
          )}
        </section>
      </div>
      <footer className="customer-display-foot">Customer-facing display · Live data from this register only</footer>
    </main>
  );
}
