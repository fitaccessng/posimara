import { useEffect, useState } from 'react'
import { apiRequest, getSessionToken } from '../api.js';

const apiPaths = {
  sales: '/api/reports/sales',
  revenue: '/api/reports/revenue',
  profitAndLoss: '/api/reports/profit-and-loss',
  products: '/api/reports/best-selling-products',
  payments: '/api/reports/payments',
  cashiers: '/api/reports/cashier-performance',
  branches: '/api/reports/branch-performance',
  inventory: '/api/reports/inventory',
  refunds: '/api/refunds',
  refundReport: '/api/reports/refunds',
  orders: '/api/orders',
  receipts: '/api/receipts',
};

async function mutateApi(path, method, body) {
  const token = getSessionToken();
  if (!token) throw new Error('Sign in to manage refunds.');
  const payload = await apiRequest(path, {
    method,
    headers: {
      Authorization: `Bearer ${token}` ,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });
  return payload;
}

function unwrapRecords(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of ['data', 'results', 'items', 'records', 'orders', 'receipts', 'refunds', 'sales', 'transactions']) {
    if (Array.isArray(value[key])) return value[key];
    if (value[key] && typeof value[key] === 'object') {
      const nested = unwrapRecords(value[key]);
      if (nested.length) return nested;
    }
  }
  return Object.keys(value).length ? [value] : [];
}

function useApiCollection(path, label) {
  const [result, setResult] = useState({ status: 'loading', records: [], message: '' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function load() {
      setResult({ status: 'loading', records: [], message: '' });
      const token = getSessionToken();
      if (!token) {
        setResult({
          status: 'error',
          records: [],
          message: `No POS.IMARA session token was found. Sign in to load ${label.toLowerCase()}.`,
        });
        return;
      }

      try {
        const payload = await apiRequest(path, {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          signal: controller.signal,
        });
        if (active) setResult({ status: 'ready', records: unwrapRecords(payload), message: '', payload });
      } catch (error) {
        if (active && error.name !== 'AbortError') {
          setResult({ status: 'error', records: [], message: error.message || `Unable to load ${label.toLowerCase()}.` });
        }
      }
    }

    load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [path, label, attempt]);

  return { ...result, retry: () => setAttempt((value) => value + 1) };
}

function valueFor(record, candidates) {
  if (!record || typeof record !== 'object') return undefined;
  const wanted = candidates.map((candidate) => candidate.toLowerCase());
  const key = Object.keys(record).find((field) => wanted.includes(field.toLowerCase()));
  return key ? record[key] : undefined;
}

function numberFor(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/[,\s$£€]/g, ''));
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function amountOf(record) {
  return numberFor(valueFor(record, ['total', 'amount', 'total_amount', 'grand_total', 'net_total', 'netRevenue', 'revenue', 'sales', 'gross_sales', 'subtotal']));
}

function readable(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return Array.isArray(value) ? value.join(', ') : JSON.stringify(value);
  return String(value);
}

function formatNumber(value) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
}

function ApiStatus({ resource, emptyText, className = '' }) {
  if (resource.status === 'loading') {
    return <div className={`im-status im-status-loading ${className}`} role="status"><span className="im-spinner" />Loading live data…</div>;
  }
  if (resource.status === 'error') {
    return (
      <div className={`im-status im-status-error ${className}`} role="alert">
        <span><strong>Couldn’t load this data.</strong><br />{resource.message}</span>
        <button type="button" className="im-text-button" onClick={resource.retry}>Try again</button>
      </div>
    );
  }
  if (!resource.records.length) {
    return <div className={`im-status im-status-empty ${className}`}><span className="im-empty-mark">∅</span><strong>No records returned</strong><span>{emptyText}</span></div>;
  }
  return null;
}

function RecordTable({ records, fields, emptyLabel = 'No value returned' }) {
  const columns = fields || [...new Set(records.flatMap((record) => Object.keys(record || {})))].slice(0, 5);
  if (!columns.length) return <p className="im-muted">{emptyLabel}</p>;
  return (
    <div className="im-table-scroll">
      <table className="im-table">
        <thead><tr>{columns.map((field) => <th key={field}>{field.replaceAll('_', ' ')}</th>)}</tr></thead>
        <tbody>
          {records.slice(0, 12).map((record, index) => (
            <tr key={readable(valueFor(record, ['id', 'order_id', 'receipt_number', 'reference']) ?? index)}>
              {columns.map((field) => <td key={field}>{readable(record?.[field])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {records.length > 12 && <p className="im-table-foot">Showing 12 of {formatNumber(records.length)} returned records.</p>}
    </div>
  );
}

function UnavailableNotice({ detail }) {
  return (
    <div className="im-unavailable" role="note">
      <span className="im-unavailable-icon" aria-hidden="true">⌁</span>
      <div><strong>Not connected yet</strong><p>{detail}</p><small>This screen is read-only. No settings are saved or simulated.</small></div>
    </div>
  );
}

function PageStyles() {
  return (
    <style>{`
      .im-page{--ink:#17231f;--muted:#75817b;--line:#e4e9e3;--paper:#fbfcf8;--card:#fff;--green:#204d3d;--lime:#d9f36a;--rust:#bd6546;--shadow:0 12px 35px rgba(27,52,40,.055);min-height:100vh;padding:clamp(20px,4vw,48px);background:radial-gradient(ellipse at 92% 4%,rgba(217,243,106,.17),transparent 25%),#f5f7f1;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
      .im-page *{box-sizing:border-box}.im-page h1,.im-page h2,.im-page h3,.im-page p{margin-top:0}.im-page h1{font-family:Georgia,"Times New Roman",serif;font-weight:500;letter-spacing:-.045em;line-height:1.04;font-size:clamp(2rem,4vw,3.55rem);margin-bottom:12px}.im-page h2{font-size:1.02rem;letter-spacing:-.02em;margin-bottom:8px}.im-page h3{margin-bottom:5px}.im-page p{line-height:1.55}.im-wrap{max-width:1220px;margin:0 auto}.im-eyebrow{display:flex;align-items:center;gap:9px;color:#527060;text-transform:uppercase;letter-spacing:.15em;font-size:.69rem;font-weight:800;margin-bottom:16px}.im-eyebrow:before{content:"";width:20px;height:2px;background:#a5c74d}.im-lede{color:#69766f;max-width:650px;font-size:.97rem;margin-bottom:0}.im-head{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;padding-bottom:26px;border-bottom:1px solid var(--line);margin-bottom:25px}.im-head-aside{color:#738078;font-size:.76rem;letter-spacing:.04em;text-align:right}.im-head-aside strong{display:block;color:var(--green);font-size:.92rem;margin-bottom:4px}.im-kicker{display:flex;align-items:center;gap:7px;color:#66756c;font-size:.75rem;font-weight:700;text-transform:uppercase;letter-spacing:.1em}.im-live-dot{height:7px;width:7px;border-radius:50%;background:#71aa67;box-shadow:0 0 0 4px #e6f2de;display:inline-block}.im-grid{display:grid;gap:16px}.im-grid-4{grid-template-columns:repeat(4,minmax(0,1fr))}.im-grid-3{grid-template-columns:repeat(3,minmax(0,1fr))}.im-card{background:var(--card);border:1px solid var(--line);border-radius:15px;box-shadow:var(--shadow);padding:21px}.im-card-dark{background:var(--green);color:#fff;border-color:var(--green)}.im-card-lime{background:#e8f4bd;border-color:#e1edb9}.im-card-rust{background:#fbf0e9;border-color:#f1dfd3}.im-card-label{color:#7a8780;font-size:.77rem;margin-bottom:9px}.im-card-dark .im-card-label{color:#bed0c5}.im-stat{font-family:Georgia,"Times New Roman",serif;font-size:clamp(1.7rem,2.4vw,2.35rem);letter-spacing:-.04em;line-height:1.1;margin:0}.im-stat-sub{font-size:.76rem;color:#7a8780;margin:8px 0 0}.im-card-dark .im-stat-sub{color:#c6d6cc}.im-panel{background:#fff;border:1px solid var(--line);border-radius:17px;padding:22px;box-shadow:var(--shadow)}.im-panel-top{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;margin-bottom:18px}.im-panel-top p{color:#7a8780;font-size:.82rem;margin:0}.im-tag{display:inline-flex;align-items:center;gap:6px;padding:7px 10px;background:#f1f5ec;border:1px solid #e6ebdf;border-radius:999px;color:#547060;font-size:.7rem;font-weight:700;white-space:nowrap}.im-table-scroll{overflow:auto}.im-table{border-collapse:collapse;width:100%;min-width:540px;font-size:.83rem}.im-table th{text-align:left;color:#76827b;text-transform:uppercase;letter-spacing:.09em;font-size:.65rem;font-weight:700;padding:11px 12px;border-bottom:1px solid var(--line);white-space:nowrap}.im-table td{padding:14px 12px;border-bottom:1px solid #edf0eb;color:#394941;max-width:300px;overflow-wrap:anywhere}.im-table tbody tr:last-child td{border-bottom:0}.im-table tbody tr:hover{background:#fafbf8}.im-table-foot{color:#849087;font-size:.76rem;margin:12px 0 0}.im-status{display:flex;align-items:center;gap:12px;padding:18px;border-radius:12px;font-size:.85rem}.im-status-loading{background:#f7f9f4;color:#68776d}.im-status-error{background:#fff3ef;border:1px solid #f1d8ce;color:#8f4937;justify-content:space-between}.im-status-empty{min-height:145px;background:#fafbf8;border:1px dashed #dfe6dc;color:#738078;flex-direction:column;justify-content:center;text-align:center}.im-status-empty strong{color:#384c40}.im-empty-mark{font-family:Georgia,serif;font-size:1.8rem;color:#9bad89}.im-spinner{width:17px;height:17px;border-radius:50%;border:2px solid #dfe7d9;border-top-color:#547760;animation:im-spin .8s linear infinite}@keyframes im-spin{to{transform:rotate(360deg)}}.im-text-button{border:0;background:transparent;color:#8c4936;text-decoration:underline;text-underline-offset:3px;font-weight:700;padding:8px}.im-muted{color:#77837c;font-size:.86rem}.im-note{padding:14px 16px;border-left:3px solid #adc94e;background:#f4f7e9;color:#65734d;border-radius:0 10px 10px 0;font-size:.82rem;line-height:1.5}.im-note strong{color:#43532c}.im-unavailable{display:flex;gap:15px;padding:21px;background:#fff;border:1px solid #e8e9de;border-radius:15px;box-shadow:var(--shadow)}.im-unavailable-icon{height:38px;width:38px;display:grid;place-items:center;flex:none;border-radius:12px;background:#f1f4e3;color:#697b37;font-size:1.35rem}.im-unavailable strong{display:block;font-family:Georgia,serif;font-size:1.2rem;font-weight:500;margin-bottom:5px}.im-unavailable p{margin:0 0 5px;color:#69766f;font-size:.86rem}.im-unavailable small{color:#8a948d;font-size:.73rem}.im-flow{display:flex;flex-direction:column;gap:18px}.im-split{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(260px,.65fr);gap:16px}.im-aside{display:flex;flex-direction:column;gap:14px}.im-list{list-style:none;padding:0;margin:0}.im-list li{display:flex;justify-content:space-between;gap:14px;padding:12px 0;border-bottom:1px solid #edf0eb;font-size:.82rem}.im-list li:last-child{border-bottom:0}.im-list span{color:#718078}.im-list strong{font-weight:700;text-align:right}.im-rank{display:grid;grid-template-columns:34px 1fr auto;gap:12px;align-items:center;padding:13px 0;border-bottom:1px solid #edf0eb}.im-rank:last-child{border:0}.im-rank-no{font-family:Georgia,serif;color:#a6b0a7;font-size:1.1rem}.im-rank-name{font-weight:700;font-size:.85rem}.im-rank-detail{font-size:.72rem;color:#859087;margin-top:3px}.im-rank-value{font-size:.82rem;font-weight:700;color:#315b47}.im-search{width:min(100%,360px);padding:12px 14px;border:1px solid #dce5da;border-radius:10px;background:#fff;color:#203a2e;outline:none}.im-search:focus{border-color:#819c61;box-shadow:0 0 0 3px #ecf2df}.im-number{font-variant-numeric:tabular-nums}.im-hero-band{display:grid;grid-template-columns:1.3fr .7fr;min-height:190px;border-radius:20px;overflow:hidden;background:#1f4638;color:#fff}.im-hero-copy{padding:28px 30px}.im-hero-copy h2{font-family:Georgia,serif;font-size:1.8rem;font-weight:500;margin:10px 0}.im-hero-copy p{color:#d1dfd5;font-size:.84rem;max-width:440px;margin-bottom:0}.im-hero-mark{background:radial-gradient(circle at 30% 30%,rgba(217,243,106,.42),transparent 48%),linear-gradient(140deg,#466e51,#244d3b);display:grid;place-items:center;color:#e5f29c;font-family:Georgia,serif;font-size:4rem;letter-spacing:-.08em}.im-source{font-size:.7rem;color:#87938b}.im-empty-slot{min-height:115px;display:grid;place-items:center;color:#829087;font-size:.82rem}.im-billboard{padding:26px;border-radius:18px;background:linear-gradient(125deg,#edf4dd,#f8f9ef 72%);border:1px solid #e0e9cf}.im-billboard h2{font-family:Georgia,serif;font-weight:500;font-size:1.6rem}.im-settings-columns{display:grid;grid-template-columns:220px minmax(0,1fr);gap:17px}.im-settings-index{background:#1d4436;color:#e8f0e8;border-radius:15px;padding:20px;align-self:start}.im-settings-index span{display:block;color:#abc1b2;font-size:.66rem;text-transform:uppercase;letter-spacing:.14em;margin-bottom:13px}.im-settings-index b{display:block;padding:11px 0;border-bottom:1px solid #ffffff20;font-size:.82rem;font-weight:600}.im-settings-index b:last-child{border:0}.im-profile-banner{display:flex;align-items:center;gap:17px;padding:20px;border-radius:14px;background:#f2f5eb;margin-bottom:16px}.im-avatar{height:52px;width:52px;border-radius:50%;display:grid;place-items:center;background:#d9e7bc;color:#365741;font-family:Georgia,serif;font-size:1.45rem}.im-profile-banner p{margin:0;color:#77837b;font-size:.8rem}.im-timeline{border-left:1px solid #dce4d9;margin-left:6px;padding-left:17px}.im-timeline p{position:relative;color:#78837c;font-size:.82rem}.im-timeline p:before{content:"";position:absolute;left:-22px;top:5px;height:9px;width:9px;border-radius:50%;background:#bdd272}.im-legal{font-size:.74rem;color:#87928a;line-height:1.55}.im-card-stack{display:flex;flex-direction:column;gap:12px}.im-slab{padding:15px 16px;border-radius:12px;border:1px solid #e9ede5;background:#fbfcf9}.im-slab strong{display:block;margin-bottom:5px;font-size:.84rem}.im-slab span{display:block;color:#77837b;font-size:.76rem;line-height:1.5}.im-offset{margin-top:18px}.im-callout-dark{border-radius:14px;padding:18px;background:#243f35;color:#e5eee7}.im-callout-dark p{font-size:.81rem;color:#c5d5ca;margin:7px 0 0}.im-callout-dark strong{font-family:Georgia,serif;font-size:1.12rem;font-weight:500}.im-divider{height:1px;background:var(--line);margin:18px 0}.im-tag-warn,.tag-warn{background:#fbf0e8;border-color:#f0dfd1;color:#9a573b}
      @media(max-width:850px){.im-grid-4{grid-template-columns:repeat(2,minmax(0,1fr))}.im-split{grid-template-columns:1fr}.im-settings-columns{grid-template-columns:1fr}.im-settings-index{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 14px}.im-settings-index span{grid-column:1/-1}.im-hero-band{grid-template-columns:1fr .45fr}}
      @media(max-width:560px){.im-page{padding:22px 15px}.im-head{align-items:flex-start;flex-direction:column}.im-head-aside{text-align:left}.im-grid-4,.im-grid-3{grid-template-columns:1fr 1fr}.im-panel,.im-card{padding:17px}.im-hero-band{grid-template-columns:1fr}.im-hero-mark{min-height:92px;font-size:3rem}.im-settings-index{grid-template-columns:1fr}.im-settings-index span{grid-column:auto}.im-panel-top{flex-direction:column}.im-search{width:100%}}
      @media(prefers-reduced-motion:reduce){.im-spinner{animation:none}}
    `}</style>
  );
}


export { apiPaths, mutateApi, unwrapRecords, useApiCollection, valueFor, numberFor, amountOf, readable, formatNumber, ApiStatus, RecordTable, UnavailableNotice, PageStyles };
