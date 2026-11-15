function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

export function formatReceiptMoney(value, currency = 'NGN') {
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: /^[A-Z]{3}$/.test(currency) ? currency : 'NGN',
  }).format(Number(value || 0));
}

export function downloadReceipt(receipt) {
  const rows = receipt.items.map((item) => `
    <tr>
      <td>${escapeHtml(item.product_name || item.product_id)} × ${escapeHtml(item.quantity)}</td>
      <td>${formatReceiptMoney(item.total, receipt.currency)}</td>
    </tr>`).join('');
  const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Receipt ${escapeHtml(receipt.receipt_number)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:440px;margin:32px auto;padding:24px;color:#172820}h1{text-align:center;font-size:1.35rem}header,footer{text-align:center}.logo{display:block;max-width:92px;max-height:70px;object-fit:contain;margin:0 auto 10px}table{width:100%;border-collapse:collapse;margin:20px 0}td{padding:9px 0;border-bottom:1px dashed #cbd4cb}td:last-child{text-align:right}.line{display:flex;justify-content:space-between;padding:6px 0}.total{font-weight:800;border-top:1px solid #172820;margin-top:8px;padding-top:12px}@media print{body{margin:0}}</style>
<body><header>${receipt.business_logo_data_url ? `<img class="logo" src="${escapeHtml(receipt.business_logo_data_url)}" alt="">` : ''}<strong>${escapeHtml(receipt.business_name || 'POS.IMARA')}</strong>
<div>${escapeHtml(receipt.address || '')}</div><div>${escapeHtml(receipt.phone || '')}</div><div>${escapeHtml(receipt.email || '')}</div>
<p>${escapeHtml(receipt.header || '')}</p></header>
<h1>Receipt</h1><div class="line"><span>Receipt</span><strong>${escapeHtml(receipt.receipt_number)}</strong></div>
<div class="line"><span>Order</span><strong>${escapeHtml(receipt.order_number)}</strong></div>
<div class="line"><span>Date</span><span>${escapeHtml(new Date(receipt.order_date).toLocaleString())}</span></div>
<table><tbody>${rows}</tbody></table>
<div class="line"><span>Subtotal</span><span>${formatReceiptMoney(receipt.subtotal, receipt.currency)}</span></div>
${Number(receipt.discount) > 0 ? `<div class="line"><span>Discount</span><span>−${formatReceiptMoney(receipt.discount, receipt.currency)}</span></div>` : ''}
${receipt.show_tax ? `<div class="line"><span>Tax</span><span>${formatReceiptMoney(receipt.tax, receipt.currency)}</span></div>` : ''}
<div class="line total"><span>Total paid</span><span>${formatReceiptMoney(receipt.total, receipt.currency)}</span></div>
<div class="line"><span>Payment method</span><span>${escapeHtml(receipt.payment_method || '—')}</span></div>
<div class="line"><span>Transaction</span><span>${escapeHtml(receipt.transaction_reference || receipt.payment_reference || '—')}</span></div>
<footer><p>${escapeHtml(receipt.footer || 'Thank you for your purchase.')}</p></footer></body></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${receipt.receipt_number || 'receipt'}.html`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
