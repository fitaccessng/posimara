import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { request, styles } from '../CatalogOperationsShared.jsx';

const today = () => new Date().toISOString().slice(0, 10);
const priorDate = (days) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const number = (value) => Number(String(value ?? 0).replace(/[^0-9.-]/g, '')) || 0;
const escapeCsv = (value) => {
  const text = String(value ?? '');
  const safe = /^[=+\-@]/.test(text.trimStart()) && !/^-?\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
};
const escapeXml = (value) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');

function currencyFormatter(code) {
  const currency = /^[A-Z]{3}$/.test(code || '') ? code : 'NGN';
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 });
}

function toReportSheets(report) {
  const summary = report.summary;
  return [
    { name: 'Summary', rows: [
      ['Metric', 'Value', 'Currency'],
      ['Gross sales', summary.gross_sales, report.currency],
      ['Approved refunds', summary.approved_refunds, report.currency],
      ['Net revenue', summary.net_revenue, report.currency],
      ['Transactions', summary.transaction_count, ''],
      ['Pending transactions', summary.pending_count, ''],
      ['Cancelled or failed', summary.cancelled_count, ''],
      ['Cost of goods sold', summary.cost_of_goods, report.currency],
      ['Gross profit', summary.gross_profit, report.currency],
      ['Expenses', summary.expenses, report.currency],
      ['Net profit', summary.net_profit, report.currency],
      ['Inventory value at cost', report.inventory.value_at_cost, report.currency],
      ['Period', `${report.period.from} to ${report.period.to}`, ''],
    ] },
    { name: 'Sales by day', rows: [
      ['Date', 'Gross sales', 'Refunds approved', 'Net sales', 'Transactions'],
      ...report.daily.map((row) => [row.day, row.gross_sales, row.refunds, row.net_sales, row.transactions]),
    ] },
    { name: 'Products', rows: [
      ['Product', 'SKU', 'Units sold', 'Revenue before order discounts', 'Recorded cost', 'Gross profit', 'Last sale'],
      ...report.products.map((row) => [row.name, row.sku, row.sold_count, row.revenue, row.cost_of_goods, row.gross_profit, row.last_sold_at]),
    ] },
    { name: 'Inventory', rows: [
      ['Branch', 'Product', 'SKU', 'On hand', 'Reserved', 'Available', 'Minimum stock', 'Cost value'],
      ...report.inventory.rows.map((row) => [row.branch_name, row.name, row.sku, row.quantity, row.reserved, row.quantity - row.reserved, row.min_stock, row.value_at_cost]),
    ] },
    { name: 'Payments', rows: [
      ['Method', 'Status', 'Transactions', 'Amount'],
      ...report.payments.map((row) => [row.method, row.status, row.count, row.amount]),
    ] },
    { name: 'Branches', rows: [
      ['Branch', 'Transactions', 'Gross sales'],
      ...report.branches.map((row) => [row.name, row.transaction_count, row.gross_sales]),
    ] },
    { name: 'Staff sales', rows: [
      ['Staff member', 'Transactions', 'Gross sales'],
      ...report.staff.map((row) => [row.staff_name || 'Unassigned', row.transaction_count, row.gross_sales]),
    ] },
    { name: 'Refunds', rows: [
      ['Status', 'Refunds', 'Amount'],
      ...report.refunds.map((row) => [row.status, row.count, row.amount]),
    ] },
    { name: 'Transactions', rows: [
      ['Order', 'Date', 'Channel', 'Branch', 'Staff', 'Customer', 'Payment status', 'Fulfilment status', 'Gross', 'Approved refunds', 'Net total'],
      ...report.transactions.map((row) => [row.order_number, row.created_at, row.source, row.branch_name, row.staff_name, row.customer_name, row.payment_status, row.fulfilment_status, row.total, row.approved_refunds, row.net_total]),
    ] },
  ];
}

function saveFile(filename, content, mimeType) {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function groupedSales(daily, mode) {
  const groups = new Map();
  daily.forEach((row) => {
    let key = row.day;
    if (mode === 'month') key = row.day.slice(0, 7);
    if (mode === 'week') {
      const date = new Date(`${row.day}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
      key = date.toISOString().slice(0, 10);
    }
    const current = groups.get(key) || { label: key, sales: 0, refunds: 0, transactions: 0 };
    current.sales += number(row.net_sales);
    current.refunds += number(row.refunds);
    current.transactions += Number(row.transactions || 0);
    groups.set(key, current);
  });
  return [...groups.values()];
}

export function ReportsDashboardPage() {
  const [filters, setFilters] = useState({ from: priorDate(29), to: today(), branchId: '', productId: '', staffId: '' });
  const [report, setReport] = useState(null);
  const [periodMode, setPeriodMode] = useState('day');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [requestNumber, setRequestNumber] = useState(0);

  const query = useMemo(() => {
    const params = new URLSearchParams({ from: filters.from, to: filters.to });
    if (filters.branchId) params.set('branchId', filters.branchId);
    if (filters.productId) params.set('productId', filters.productId);
    if (filters.staffId) params.set('staffId', filters.staffId);
    return params.toString();
  }, [filters]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    request(`/reports/analytics?${query}`, { signal: controller.signal })
      .then((result) => {
        if (active) {
          setReport(result);
          setError('');
        }
      })
      .catch((cause) => {
        if (active && cause.name !== 'AbortError') setError(cause.message || 'Unable to load analytics.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [query, requestNumber]);

  const currency = useMemo(() => currencyFormatter(report?.currency || 'NGN'), [report?.currency]);
  const grouped = useMemo(() => groupedSales(report?.daily || [], periodMode), [report?.daily, periodMode]);
  const peak = Math.max(1, ...grouped.map((item) => item.sales));
  const bestSellers = (report?.products || []).filter((row) => Number(row.sold_count) > 0).slice(0, 8);
  const slowMovers = (report?.products || []).filter((row) => Number(row.sold_count) === 0)
    .map((row) => ({ ...row, stock: (report?.inventory.rows || []).filter((stock) => stock.product_id === row.product_id).reduce((sum, stock) => sum + Number(stock.quantity || 0), 0) }))
    .filter((row) => row.stock > 0).slice(0, 8);

  function setFilter(key, value) {
    setLoading(true);
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function applyPreset(days) {
    setLoading(true);
    setFilters((current) => ({ ...current, from: priorDate(days - 1), to: today() }));
  }

  function refreshReport() {
    setLoading(true);
    setRequestNumber((value) => value + 1);
  }

  function exportCsv() {
    if (!report) return;
    const rows = toReportSheets(report).flatMap((sheet) => [[sheet.name], ...sheet.rows, []]);
    saveFile(`pos-imara-report-${report.period.from}-to-${report.period.to}.csv`,
      rows.map((row) => row.map(escapeCsv).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
  }

  function exportExcel() {
    if (!report) return;
    const worksheets = toReportSheets(report).map((sheet) => `<Worksheet ss:Name="${escapeXml(sheet.name)}"><Table>${sheet.rows.map((row) => `<Row>${row.map((cell) => {
      const numeric = typeof cell === 'number' || (typeof cell === 'string' && /^-?\d+(?:\.\d+)?$/.test(cell));
      return `<Cell><Data ss:Type="${numeric ? 'Number' : 'String'}">${escapeXml(cell)}</Data></Cell>`;
    }).join('')}</Row>`).join('')}</Table></Worksheet>`).join('');
    const workbook = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${worksheets}</Workbook>`;
    saveFile(`pos-imara-report-${report.period.from}-to-${report.period.to}.xls`, workbook, 'application/vnd.ms-excel;charset=utf-8');
  }

  function printReport() {
    if (!report) return;
    window.print();
  }

  return (
    <main className="imara-page reports-page">
      <style>{`${styles}
        .reports-page .report-filters{display:grid;grid-template-columns:repeat(5,minmax(130px,1fr));gap:12px;align-items:end}
        .reports-page .report-filters label{display:grid;gap:6px;color:var(--muted);font-size:.72rem;font-weight:800;letter-spacing:.07em;text-transform:uppercase}
        .reports-page .report-controls{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
        .reports-page .period-tabs,.reports-page .export-actions{display:flex;gap:8px;flex-wrap:wrap}
        .reports-page .period-tabs button{border:1px solid var(--line);border-radius:4px;background:#fff;padding:8px 11px;color:var(--ink);font:inherit;font-size:.78rem}
        .reports-page .period-tabs button[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:#fff}
        .reports-page .chart{display:grid;gap:9px}
        .reports-page .chart-row{display:grid;grid-template-columns:105px 1fr 100px;align-items:center;gap:12px;font-size:.78rem}
        .reports-page .chart-track{height:13px;border-radius:20px;background:#edf1e9;overflow:hidden}
        .reports-page .chart-fill{height:100%;border-radius:20px;background:linear-gradient(90deg,#246344,#93bb69);min-width:2px;transition:width .3s ease}
        .reports-page .report-section{scroll-margin-top:18px;margin-top:18px}
        .reports-page .report-section h2{margin-bottom:14px}
        .reports-page .report-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
        .reports-page .report-kicker{color:var(--green);font-size:.72rem;font-weight:800;letter-spacing:.13em;text-transform:uppercase}
        .reports-page .metric-caption{display:block;color:var(--muted);font-size:.74rem;margin-top:5px}
        .reports-page .filter-shortcuts{display:flex;gap:7px;flex-wrap:wrap;margin:12px 0 0}
        .reports-page .filter-shortcuts button{border:0;background:#edf3e8;border-radius:20px;color:var(--green);padding:6px 10px;font:inherit;font-size:.75rem;font-weight:700}
        .reports-page .report-nav{display:flex;gap:18px;overflow-x:auto;border-bottom:1px solid var(--line);padding:0 0 12px;margin:18px 0;color:var(--muted);font-size:.8rem}
        .reports-page .report-nav a{white-space:nowrap;color:inherit;text-decoration:none}
        .reports-page .report-nav a:hover{color:var(--green)}
        @media(max-width:850px){.reports-page .report-filters{grid-template-columns:repeat(2,minmax(0,1fr))}}
        @media(max-width:560px){.reports-page .report-filters,.reports-page .report-columns{grid-template-columns:1fr}.reports-page .chart-row{grid-template-columns:80px 1fr 78px}.reports-page .export-actions{width:100%}.reports-page .export-actions .btn{flex:1}}
        @media print{.reports-page{padding:10px!important;background:#fff!important}.reports-page .report-filters,.reports-page .report-controls,.reports-page .report-nav,.reports-page .actions,.reports-page .toolbar button{display:none!important}.reports-page .paper{box-shadow:none!important;break-inside:avoid}.reports-page .table-wrap{overflow:visible}.reports-page table{min-width:0!important;font-size:9pt}.reports-page td,.reports-page th{padding:5px!important}.reports-page .report-section{break-inside:avoid}.reports-page .mast{margin-bottom:12px}}
      `}</style>
      <header className="mast">
        <div><p className="kicker">Business intelligence / Live ledger</p><h1>Reports &amp; analytics</h1><p className="lede">A location-aware view of sales, stock, payments and team performance—calculated from your recorded business activity.</p></div>
        <div className="actions export-actions">
          <button className="btn secondary" type="button" disabled={!report || loading} onClick={exportCsv}>Export CSV</button>
          <button className="btn secondary" type="button" disabled={!report || loading} onClick={exportExcel}>Excel workbook</button>
          <button className="btn" type="button" disabled={!report || loading} onClick={printReport}>Print / PDF</button>
        </div>
      </header>
      <section className="paper pad">
        <div className="report-controls">
          <div><p className="report-kicker">Report scope</p><p className="quiet" style={{ marginBottom: 0 }}>Choose dates and dimensions. Currency: <b>{report?.currency || '—'}</b></p></div>
          <div className="filter-shortcuts" aria-label="Date range presets">
            <button type="button" onClick={() => applyPreset(7)}>7 days</button>
            <button type="button" onClick={() => applyPreset(30)}>30 days</button>
            <button type="button" onClick={() => applyPreset(90)}>90 days</button>
          </div>
        </div>
        <div className="report-filters" style={{ marginTop: 16 }}>
          <label>From<input type="date" value={filters.from} max={filters.to} onChange={(event) => setFilter('from', event.target.value)} /></label>
          <label>To<input type="date" value={filters.to} min={filters.from} max={today()} onChange={(event) => setFilter('to', event.target.value)} /></label>
          <label>Branch<select value={filters.branchId} onChange={(event) => setFilter('branchId', event.target.value)}><option value="">All accessible branches</option>{(report?.filters.branches || []).map((branch) => <option value={branch.id} key={branch.id}>{branch.name}{branch.is_active ? '' : ' · inactive'}</option>)}</select></label>
          <label>Product<select value={filters.productId} onChange={(event) => setFilter('productId', event.target.value)}><option value="">All products</option>{(report?.filters.products || []).map((product) => <option value={product.id} key={product.id}>{product.name}{product.sku ? ` · ${product.sku}` : ''}</option>)}</select></label>
          <label>Staff member<select value={filters.staffId} onChange={(event) => setFilter('staffId', event.target.value)}><option value="">All staff</option>{(report?.filters.staff || []).map((staff) => <option value={staff.id} key={staff.id}>{staff.name}</option>)}</select></label>
        </div>
      </section>
      {error && <div className="alert error" role="alert">{error}<button className="btn secondary" type="button" onClick={refreshReport}>Retry</button></div>}
      {loading && !report ? <section className="paper pad" style={{ marginTop: 16 }}><p className="quiet">Loading verified report data…</p></section> : report && <>
        <nav className="report-nav" aria-label="Report sections">
          <a href="#overview">Overview</a><a href="#sales-trend">Sales trend</a><a href="#products">Products</a><a href="#inventory">Inventory</a><a href="#payments">Payments</a><a href="#branches">Branches</a><a href="#staff">Staff</a><a href="#transactions">Transactions</a>
        </nav>
        <section id="overview" className="stat-row">
          <article className="paper stat"><small>Net revenue</small><strong>{currency.format(number(report.summary.net_revenue))}</strong><span className="metric-caption">Gross sales less approved refunds in period</span></article>
          <article className="paper stat"><small>Paid transactions</small><strong>{Number(report.summary.transaction_count).toLocaleString()}</strong><span className="metric-caption">{currency.format(number(report.summary.average_transaction))} average sale</span></article>
          <article className="paper stat"><small>Gross profit</small><strong>{currency.format(number(report.summary.gross_profit))}</strong><span className="metric-caption">Net revenue less cost of goods sold</span></article>
        </section>
        <section className="stat-row">
          <article className="paper stat"><small>Inventory at cost</small><strong>{currency.format(number(report.inventory.value_at_cost))}</strong><span className="metric-caption">{Number(report.inventory.units).toLocaleString()} on hand · {Number(report.inventory.reserved_units).toLocaleString()} reserved</span></article>
          <article className="paper stat"><small>Refunds approved</small><strong>{currency.format(number(report.summary.approved_refunds))}</strong><span className="metric-caption">{report.refunds.find((row) => row.status === 'approved')?.count || 0} approved refund records</span></article>
          <article className="paper stat"><small>Pending / cancelled</small><strong>{Number(report.summary.pending_count).toLocaleString()} / {Number(report.summary.cancelled_count).toLocaleString()}</strong><span className="metric-caption">Orders in selected period</span></article>
        </section>
        <div className="report-columns report-section">
          <section id="sales-trend" className="paper pad">
            <div className="toolbar"><div><p className="report-kicker">Sales over time</p><h2 style={{ marginBottom: 0 }}>Net sales trend</h2></div><div className="period-tabs" role="group" aria-label="Sales grouping">{['day', 'week', 'month'].map((mode) => <button type="button" aria-pressed={periodMode === mode} onClick={() => setPeriodMode(mode)} key={mode}>{mode}</button>)}</div></div>
            {grouped.length ? <div className="chart">{grouped.slice(-18).map((item) => <div className="chart-row" key={item.label}><span>{item.label}</span><div className="chart-track" role="img" aria-label={`${item.label}: ${currency.format(item.sales)}`}><div className="chart-fill" style={{ width: `${Math.max(1, item.sales / peak * 100)}%` }} /></div><b style={{ textAlign: 'right' }}>{currency.format(item.sales)}</b></div>)}</div> : <div className="empty">No daily sales for this period.</div>}
          </section>
          <section className="paper pad">
            <p className="report-kicker">Financial bridge</p><h2>Profit, grounded in cost</h2>
            <ul className="compact-list">
              <li><span>Gross sales</span><b>{currency.format(number(report.summary.gross_sales))}</b></li>
              <li><span>Approved refunds</span><b>−{currency.format(number(report.summary.approved_refunds))}</b></li>
              <li><span>Net revenue</span><b>{currency.format(number(report.summary.net_revenue))}</b></li>
              <li><span>Net cost of goods sold</span><b>−{currency.format(number(report.summary.cost_of_goods))}</b></li>
              <li><span>Gross profit</span><b>{currency.format(number(report.summary.gross_profit))}</b></li>
              <li><span>Recorded expenses</span><b>−{currency.format(number(report.summary.expenses))}</b></li>
              <li><span>Net profit</span><b>{currency.format(number(report.summary.net_profit))}</b></li>
            </ul>
            <p className="quiet" style={{ marginTop: 14 }}>Order line costs are captured when a sale is created. Inventory valuation uses each product’s current recorded cost. Branch and date filters apply to this period; product and staff filters narrow sales. Unassigned expenses are excluded from branch-filtered reports.</p>
          </section>
        </div>
        <div className="report-columns report-section">
          <section id="products" className="paper pad">
            <p className="report-kicker">Product mix</p><h2>Best sellers</h2>
            {bestSellers.length ? <div className="table-wrap"><table><thead><tr><th>Product</th><th>Units</th><th>Revenue*</th><th>Gross profit*</th></tr></thead><tbody>{bestSellers.map((row) => <tr key={row.product_id}><td><b>{row.name}</b><small className="quiet" style={{ display: 'block' }}>{row.sku || 'No SKU'}</small></td><td>{Number(row.sold_count).toLocaleString()}</td><td>{currency.format(number(row.revenue))}</td><td>{currency.format(number(row.gross_profit))}</td></tr>)}</tbody></table></div> : <div className="empty">No paid product sales in this period.</div>}
            <p className="quiet" style={{ marginTop: 10 }}>* Product-line values are before allocating order-level discounts and taxes.</p>
          </section>
          <section className="paper pad">
            <p className="report-kicker">Stock with no recent movement</p><h2>Slow movers</h2>
            {slowMovers.length ? <div className="table-wrap"><table><thead><tr><th>Product</th><th>Current stock</th><th>Last sale</th></tr></thead><tbody>{slowMovers.map((row) => <tr key={row.product_id}><td>{row.name}</td><td>{row.stock}</td><td>{row.last_sold_at ? new Date(row.last_sold_at).toLocaleDateString() : 'No sales in period'}</td></tr>)}</tbody></table></div> : <p className="quiet">No in-stock products without sales in this date range.</p>}
          </section>
        </div>
        <section id="inventory" className="paper pad report-section">
          <p className="report-kicker">Stock valuation</p><h2>Inventory by branch</h2>
          <p className="quiet">Valuation is on-hand units multiplied by current recorded product cost. It is not a historical snapshot.</p>
          {report.inventory.rows.length ? <div className="table-wrap"><table><thead><tr><th>Branch</th><th>Product</th><th>On hand</th><th>Reserved</th><th>Available</th><th>Min stock</th><th>Value at cost</th></tr></thead><tbody>{report.inventory.rows.map((row) => <tr key={`${row.branch_id}-${row.product_id}`}><td>{row.branch_name}</td><td>{row.name}</td><td>{row.quantity}</td><td>{row.reserved}</td><td>{row.quantity - row.reserved}</td><td>{row.min_stock}</td><td>{currency.format(number(row.value_at_cost))}</td></tr>)}</tbody></table></div> : <div className="empty">No inventory records match the selected location/product.</div>}
        </section>
        <div className="report-columns report-section">
          <section id="payments" className="paper pad"><p className="report-kicker">Tender mix</p><h2>Payment methods &amp; status</h2>
            {report.payments.length ? <div className="table-wrap"><table><thead><tr><th>Method</th><th>Status</th><th>Count</th><th>Amount</th></tr></thead><tbody>{report.payments.map((row) => <tr key={`${row.method}-${row.status}`}><td>{row.method}</td><td>{row.status}</td><td>{row.count}</td><td>{currency.format(number(row.amount))}</td></tr>)}</tbody></table></div> : <div className="empty">No payment records match these filters.</div>}
          </section>
          <section id="branches" className="paper pad"><p className="report-kicker">Location comparison</p><h2>Branch performance</h2>
            {report.branches.length ? <div className="table-wrap"><table><thead><tr><th>Branch</th><th>Transactions</th><th>Gross sales</th></tr></thead><tbody>{report.branches.map((row) => <tr key={row.branch_id}><td><Link to={`/branches/${encodeURIComponent(row.branch_id)}`}>{row.name}</Link></td><td>{row.transaction_count}</td><td>{currency.format(number(row.gross_sales))}</td></tr>)}</tbody></table></div> : <div className="empty">No accessible branch records.</div>}
          </section>
        </div>
        <div className="report-columns report-section">
          <section id="staff" className="paper pad"><p className="report-kicker">Team performance</p><h2>Sales by staff</h2>
            {report.staff.length ? <div className="table-wrap"><table><thead><tr><th>Staff member</th><th>Transactions</th><th>Gross sales</th></tr></thead><tbody>{report.staff.map((row) => <tr key={row.staff_id || 'unassigned'}><td>{row.staff_name || 'Unassigned'}</td><td>{row.transaction_count}</td><td>{currency.format(number(row.gross_sales))}</td></tr>)}</tbody></table></div> : <div className="empty">No cashier sales match these filters.</div>}
          </section>
          <section className="paper pad"><p className="report-kicker">Refund register</p><h2>Refund status</h2>
            {report.refunds.length ? <div className="table-wrap"><table><thead><tr><th>Status</th><th>Count</th><th>Amount</th></tr></thead><tbody>{report.refunds.map((row) => <tr key={row.status}><td>{row.status}</td><td>{row.count}</td><td>{currency.format(number(row.amount))}</td></tr>)}</tbody></table></div> : <div className="empty">No refund activity in this period.</div>}
          </section>
        </div>
        <section id="transactions" className="paper pad report-section">
          <div className="toolbar"><div><p className="report-kicker">Order ledger</p><h2 style={{ marginBottom: 0 }}>Transactions</h2></div><span className="quiet">{report.transactions.length.toLocaleString()} rows{report.transactions_truncated ? ' · display capped at 1,000' : ''}</span></div>
          {report.transactions.length ? <div className="table-wrap"><table><thead><tr><th>Order / date</th><th>Channel</th><th>Branch</th><th>Staff</th><th>Customer</th><th>Payment</th><th>Fulfilment</th><th>Net total</th></tr></thead><tbody>{report.transactions.map((row) => <tr key={row.id}><td><b>{row.order_number}</b><small className="quiet" style={{ display: 'block' }}>{new Date(row.created_at).toLocaleString()}</small></td><td>{row.source}</td><td>{row.branch_name || '—'}</td><td>{row.staff_name || '—'}</td><td>{row.customer_name || 'Walk-in'}</td><td>{row.payment_status}</td><td>{row.fulfilment_status}</td><td>{currency.format(number(row.net_total))}</td></tr>)}</tbody></table></div> : <div className="empty">No orders match the selected filters.</div>}
          {report.transactions_truncated && <p className="quiet" style={{ marginTop: 12 }}>The transaction table and export include the newest 1,000 matching orders. Summary totals use the full filtered period.</p>}
        </section>
        {loading && <div className="alert">Updating the report for the selected filters…</div>}
      </>}
    </main>
  );
}

export default ReportsDashboardPage;
