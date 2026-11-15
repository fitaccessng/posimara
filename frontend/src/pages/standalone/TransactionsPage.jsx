import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api.js';
import { PageStyles } from '../AnalyticsSettingsShared.jsx';

const pageSize = 50;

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

export function TransactionsPage() {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [method, setMethod] = useState('');
  const [page, setPage] = useState(0);
  const [payments, setPayments] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, hasMore: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ limit: String(pageSize), offset: String(page * pageSize) });
    if (search) params.set('q', search);
    if (status) params.set('status', status);
    if (method) params.set('method', method);
    apiRequest(`/api/payments?${params}`, { signal: controller.signal })
      .then((result) => {
        setPayments(Array.isArray(result.payments) ? result.payments : []);
        setPagination(result.pagination || { total: 0, hasMore: false });
        setError('');
      })
      .catch((cause) => {
        if (cause.name !== 'AbortError') {
          setPayments([]);
          setError(cause.message || 'Transactions could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [method, page, search, status]);

  const submitSearch = (event) => {
    event.preventDefault();
    setPage(0);
    setLoading(true);
    setError('');
    setSearch(query.trim());
  };

  const nextPage = () => {
    setLoading(true);
    setError('');
    setPage((current) => current + 1);
  };
  const previousPage = () => {
    setLoading(true);
    setError('');
    setPage((current) => Math.max(0, current - 1));
  };

  return (
    <main className="im-page">
      <PageStyles />
      <style>{`
        .transaction-toolbar{display:grid;grid-template-columns:minmax(220px,1fr) repeat(2,minmax(150px,220px));gap:12px;align-items:end}
        .transaction-toolbar label{display:grid;gap:6px;color:#52645a;font-size:.78rem;font-weight:700}
        .transaction-toolbar input,.transaction-toolbar select{width:100%;min-height:44px;padding:10px 12px;border:1px solid #dce5da;border-radius:9px;background:#fff;color:#203a2e}
        .transaction-table td{vertical-align:middle}
        .transaction-status{display:inline-flex;padding:5px 9px;border-radius:999px;background:#eef2ec;color:#4f6257;font-size:.7rem;font-weight:800;text-transform:uppercase}
        .transaction-status-paid{background:#e8f4bd;color:#315b38}
        .transaction-status-pending{background:#fff3d8;color:#815b13}
        .transaction-status-failed,.transaction-status-cancelled{background:#fbebe5;color:#8e4933}
        .transaction-link{color:#204d3d;font-weight:750;text-decoration:none}
        .transaction-link:hover{text-decoration:underline}
        .transaction-pager{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:16px;color:#75817b;font-size:.8rem}
        @media(max-width:720px){.transaction-toolbar{grid-template-columns:1fr}.transaction-pager{align-items:flex-start;flex-direction:column}}
      `}</style>
      <div className="im-wrap im-flow">
        <header className="im-head">
          <div>
            <div className="im-eyebrow">Payments / Ledger</div>
            <h1>Transactions</h1>
            <p className="im-lede">Payment records for this business, linked to their originating orders. Pending payments are not treated as received.</p>
          </div>
          <span className="im-tag">PAYMENT LEDGER</span>
        </header>

        <section className="im-panel">
          <form className="transaction-toolbar" onSubmit={submitSearch}>
            <label>Search reference, order or customer
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Payment ref, order no., external ref…" />
            </label>
            <label>Payment status
              <select value={status} onChange={(event) => { setLoading(true); setError(''); setStatus(event.target.value); setPage(0); }}>
                <option value="">All statuses</option>
                <option value="paid">Successful / paid</option>
                <option value="pending">Pending</option>
                <option value="failed">Failed</option>
                <option value="cancelled">Cancelled</option>
                <option value="partially_refunded">Partially refunded</option>
                <option value="refunded">Refunded</option>
              </select>
            </label>
            <label>Payment method
              <select value={method} onChange={(event) => { setLoading(true); setError(''); setMethod(event.target.value); setPage(0); }}>
                <option value="">All methods</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="transfer">Bank transfer</option>
                <option value="qr">QR scan-to-pay</option>
                <option value="ussd">USSD</option>
              </select>
            </label>
            <button type="submit" className="im-button">Search</button>
          </form>
        </section>

        {error && <div className="im-status im-status-error" role="alert">{error}</div>}
        <section className="im-panel">
          <div className="im-panel-top">
            <div><div className="im-kicker">Transactions</div><h2>{loading ? 'Loading payment records…' : `${pagination.total} payment records`}</h2></div>
            <span className="im-tag">Page {page + 1}</span>
          </div>
          {loading ? <div className="im-status im-status-loading" role="status"><span className="im-spinner" />Loading payment records…</div>
            : error ? null
              : payments.length ? <div className="im-table-scroll">
                <table className="im-table transaction-table">
                  <thead><tr><th>Date & time</th><th>Reference</th><th>Order</th><th>Method / provider</th><th>Amount</th><th>Status</th></tr></thead>
                  <tbody>{payments.map((payment) => (
                    <tr key={payment.id}>
                      <td>{formatDate(payment.createdAt)}</td>
                      <td><Link className="transaction-link" to={`/transactions/details?id=${encodeURIComponent(payment.reference)}`}>{payment.reference}</Link></td>
                      <td><Link className="transaction-link" to={`/orders/${encodeURIComponent(payment.orderId)}`}>{payment.orderNumber}</Link></td>
                      <td>{payment.method} <small>· {payment.provider}</small></td>
                      <td>{formatCurrency(payment.amount, payment.currency)}</td>
                      <td><span className={`transaction-status transaction-status-${payment.status}`}>{payment.status.replaceAll('_', ' ')}</span></td>
                    </tr>
                  ))}</tbody>
                </table>
                <div className="transaction-pager">
                  <span>Showing {page * pageSize + 1}–{page * pageSize + payments.length} of {pagination.total}</span>
                  <div className="im-form-actions">
                    <button className="im-button" type="button" onClick={previousPage} disabled={page === 0}>Previous</button>
                    <button className="im-button" type="button" onClick={nextPage} disabled={!pagination.hasMore}>Next</button>
                  </div>
                </div>
              </div> : <div className="im-status im-status-empty"><strong>No payment records found</strong><span>Try another search or status filter. Payments are shown only when recorded by POS.IMARA.</span></div>}
        </section>
        <div className="im-note"><strong>Payment confirmation:</strong> Cash sales are recorded at checkout, manual card/transfer entries are staff attestations, Bachs payments require a validated provider event, and connected-store payment states remain identified as signed integration reports. Refund requests and approvals are managed from the refunds workspace.</div>
      </div>
    </main>
  );
}

export default TransactionsPage;
