const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

const testDatabasePath = path.join(os.tmpdir(), `posimara-checkout-${process.pid}-${randomUUID()}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = testDatabasePath;
process.env.JWT_SECRET = 'test-checkout-pricing-qr-secret';
delete process.env.PUBLIC_APP_URL;

const { app, db } = require('../server');

test.after(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${testDatabasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

async function request(server, route, options = {}) {
  const { headers: extraHeaders = {}, ...rest } = options;
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });
  const body = (response.headers.get('content-type') || '').includes('application/json')
    ? await response.json() : await response.text();
  return { response, body };
}

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

test('checkout pricing, stock, discounts, and QR capability lifecycle are backend-authoritative', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const originalPublicUrl = process.env.PUBLIC_APP_URL;

  try {
    const registration = await request(server, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'Checkout Test Shop',
        name: 'Checkout Test Owner',
        email: `checkout-${randomUUID()}@posimara.test`,
        password: 'CheckoutTest123!',
      }),
    });
    assert.equal(registration.response.status, 201);
    db.prepare(
      "UPDATE business_subscriptions SET status='active',assignment_source='paid' WHERE business_id=?"
    ).run(registration.body.user.business_id);
    const owner = registration.body.token;

    const configDefault = await request(server, '/api/checkout/config', { headers: auth(owner) });
    assert.equal(configDefault.response.status, 200);
    assert.deepEqual(configDefault.body.tax, { enabled: false, rate: 0, mode: 'exclusive', label: 'Tax' });
    assert.equal(configDefault.body.canApplyDiscount, true);
    assert.deepEqual(configDefault.body.paymentMethods, [
      { value: 'cash', label: 'Cash — paid at checkout' },
      { value: 'card', label: 'Card — external terminal or enabled provider' },
      { value: 'transfer', label: 'Bank transfer — verify funds received' },
      { value: 'qr', label: 'QR scan-to-pay — provider required' },
    ]);

    const disabledMethods = await request(server, '/api/settings/payment-methods', {
      method: 'PUT', headers: auth(owner), body: JSON.stringify({ cash: false, card: false, transfer: false, qr: false }),
    });
    assert.equal(disabledMethods.response.status, 400, 'at least one checkout method must remain enabled');
    const savedMethods = await request(server, '/api/settings/payment-methods', {
      method: 'PUT', headers: auth(owner), body: JSON.stringify({ cash: true, card: false, transfer: false, qr: false }),
    });
    assert.equal(savedMethods.response.status, 200);
    assert.deepEqual(savedMethods.body, { cash: true, card: false, transfer: false, qr: false });
    assert.equal((await request(server, '/api/checkout/config', { headers: auth(owner) })).body.paymentMethods.length, 1);
    const disabledQrOrder = await request(server, '/api/orders', {
      method: 'POST', headers: auth(owner),
      body: JSON.stringify({ paymentMethod: 'qr', items: [{ productId: 'missing-product', quantity: 1 }] }),
    });
    assert.equal(disabledQrOrder.response.status, 409);
    assert.equal(disabledQrOrder.body.code, 'PAYMENT_METHOD_DISABLED');
    const resetMethods = await request(server, '/api/settings/payment-methods', {
      method: 'PUT', headers: auth(owner), body: JSON.stringify({ cash: true, card: true, transfer: true, qr: true }),
    });
    assert.equal(resetMethods.response.status, 200);

    const invalidTax = await request(server, '/api/settings/tax', {
      method: 'PUT', headers: auth(owner),
      body: JSON.stringify({ value: { enabled: true, rate: 100.01, mode: 'exclusive', label: 'VAT' } }),
    });
    assert.equal(invalidTax.response.status, 400, 'tax rates above 100 must be rejected');

    const productResult = await request(server, '/api/products', {
      method: 'POST', headers: auth(owner),
      body: JSON.stringify({
        name: `Checkout ${Date.now()}`, description: '', category: 'General',
        sellingPrice: 10.01, costPrice: 5, quantity: 100, minStock: 1,
        sku: `CHECKOUT-${Date.now()}`,
      }),
    });
    assert.equal(productResult.response.status, 201);
    const product = productResult.body;

    const cashierCreated = await request(server, '/api/staff', {
      method: 'POST', headers: auth(owner),
      body: JSON.stringify({
        name: 'Checkout Cashier', email: `cashier-${Date.now()}@posimara.test`,
        password: 'Cashier123!', role: 'Cashier',
      }),
    });
    assert.equal(cashierCreated.response.status, 201);
    const cashierLogin = await request(server, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: cashierCreated.body.user.email, password: 'Cashier123!' }),
    });
    assert.equal(cashierLogin.response.status, 200);
    const cashier = cashierLogin.body.token;
    const cashierConfig = await request(server, '/api/checkout/config', { headers: auth(cashier) });
    assert.equal(cashierConfig.body.canApplyDiscount, false);
    const cashierCannotChangeMethods = await request(server, '/api/settings/payment-methods', { headers: auth(cashier) });
    assert.equal(cashierCannotChangeMethods.response.status, 403);

    const saveTax = async (tax) => request(server, '/api/settings/tax', {
      method: 'PUT', headers: auth(owner), body: JSON.stringify({ value: tax }),
    });
    assert.equal((await saveTax({ enabled: true, rate: 10, mode: 'exclusive', label: 'VAT' })).response.status, 200);
    const clientPricedOrder = await request(server, '/api/orders', {
      method: 'POST', headers: auth(owner),
      body: JSON.stringify({
        total: 0.01, items: [{ productId: product.id, quantity: 1, unitPrice: 0.01 }],
      }),
    });
    assert.equal(clientPricedOrder.response.status, 400, 'client-supplied prices and totals are not accepted');
    const cashExclusive = await request(server, '/api/orders', {
      method: 'POST', headers: auth(owner),
      body: JSON.stringify({ paymentMethod: 'cash', items: [{ productId: product.id, quantity: 2 }] }),
    });
    assert.equal(cashExclusive.response.status, 201);
    assert.equal(cashExclusive.body.order.subtotal, 20.02);
    assert.equal(cashExclusive.body.order.tax, 2);
    assert.equal(cashExclusive.body.order.total, 22.02);
    assert.equal(cashExclusive.body.order.payment_status, 'paid');
    assert.ok(cashExclusive.body.receipt?.id);
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE product_id=?').get(product.id).quantity, 98);
    const paidTransactions = await request(server, '/api/payments?method=cash&status=paid&limit=10&offset=0', {
      headers: auth(owner),
    });
    assert.equal(paidTransactions.response.status, 200);
    assert.ok(paidTransactions.body.payments.some((payment) => (
      payment.orderId === cashExclusive.body.order.id
      && payment.status === 'paid'
      && payment.confirmationSource === 'cash_recorded'
      && payment.amount === cashExclusive.body.order.total
    )));
    const listedCashPayment = paidTransactions.body.payments.find(
      (payment) => payment.orderId === cashExclusive.body.order.id,
    );
    assert.ok(listedCashPayment, JSON.stringify(paidTransactions.body));
    assert.ok(listedCashPayment.reference, JSON.stringify(paidTransactions.body));
    const paymentReference = listedCashPayment.reference;
    const paymentDetails = await request(server, `/api/payments/${paymentReference}`, { headers: auth(owner) });
    assert.equal(paymentDetails.response.status, 200);
    assert.equal(paymentDetails.body.order.id, cashExclusive.body.order.id);
    assert.equal(paymentDetails.body.reference, paymentReference);
    assert.equal(paymentDetails.body.confirmationSource, 'cash_recorded');
    assert.ok(paymentDetails.body.receipt.id);
    const searchedPayment = await request(server, `/api/payments?q=${encodeURIComponent(cashExclusive.body.order.order_number)}`, {
      headers: auth(owner),
    });
    assert.ok(searchedPayment.body.payments.some((payment) => payment.orderId === cashExclusive.body.order.id));
    const otherBusinessPayment = await request(server, `/api/payments/${paymentReference}`, { headers: auth('bad-token') });
    assert.equal(otherBusinessPayment.response.status, 401);

    assert.equal((await saveTax({ enabled: true, rate: 10, mode: 'inclusive', label: 'VAT' })).response.status, 200);
    const cashInclusive = await request(server, '/api/orders', {
      method: 'POST', headers: auth(owner),
      body: JSON.stringify({ paymentMethod: 'cash', items: [{ productId: product.id, quantity: 1 }] }),
    });
    assert.equal(cashInclusive.response.status, 201);
    assert.equal(cashInclusive.body.order.subtotal, 10.01);
    assert.equal(cashInclusive.body.order.tax, 0.91);
    assert.equal(cashInclusive.body.order.total, 10.01, 'inclusive tax is extracted without increasing gross');
    assert.ok(cashInclusive.body.receipt?.id);

    await saveTax({ enabled: true, rate: 10, mode: 'exclusive', label: 'VAT' });
    const fixedDiscount = await request(server, '/api/orders', {
      method: 'POST', headers: auth(owner),
      body: JSON.stringify({
        paymentMethod: 'cash', discount: { type: 'fixed', value: 1.005 },
        items: [{ productId: product.id, quantity: 2 }],
      }),
    });
    assert.equal(fixedDiscount.response.status, 201);
    assert.equal(fixedDiscount.body.order.discount, 1.01);
    assert.equal(fixedDiscount.body.order.tax, 1.9);
    assert.equal(fixedDiscount.body.order.total, 20.91);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='order.discount_applied' AND actor_id=?")
      .get(registration.body.user.id).count, 1);

    const percentDiscount = await request(server, '/api/orders', {
      method: 'POST', headers: auth(owner),
      body: JSON.stringify({
        paymentMethod: 'cash', discount: { type: 'percent', value: 10 },
        items: [{ productId: product.id, quantity: 2 }],
      }),
    });
    assert.equal(percentDiscount.response.status, 201);
    assert.equal(percentDiscount.body.order.discount, 2);
    assert.equal(percentDiscount.body.order.tax, 1.8);
    assert.equal(percentDiscount.body.order.total, 19.82);

    const cashierDiscount = await request(server, '/api/orders', {
      method: 'POST', headers: auth(cashier),
      body: JSON.stringify({
        discount: { type: 'fixed', value: 1 },
        items: [{ productId: product.id, quantity: 1 }],
      }),
    });
    assert.equal(cashierDiscount.response.status, 403, 'Cashiers cannot request any discount');
    for (const discount of [
      { type: 'fixed', value: 1000 },
      { type: 'percent', value: 100.01 },
    ]) {
      const invalid = await request(server, '/api/orders', {
        method: 'POST', headers: auth(owner),
        body: JSON.stringify({ discount, items: [{ productId: product.id, quantity: 1 }] }),
      });
      assert.equal(invalid.response.status, 400);
    }

    const duplicateOverstock = await request(server, '/api/orders', {
      method: 'POST', headers: auth(owner),
      body: JSON.stringify({
        paymentMethod: 'cash',
        items: [{ productId: product.id, quantity: 100 }, { productId: product.id, quantity: 1 }],
      }),
    });
    assert.equal(duplicateOverstock.response.status, 409, 'duplicate line quantities are aggregated for stock validation');

    const pending = await request(server, '/api/orders', {
      method: 'POST', headers: auth(owner),
      body: JSON.stringify({
        paymentMethod: 'qr',
        items: [{ productId: product.id, quantity: 1 }, { productId: product.id, quantity: 1 }],
      }),
    });
    assert.equal(pending.response.status, 201);
    assert.equal(pending.body.order.payment_status, 'pending');
    assert.equal(pending.body.receipt, null);
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE product_id=?').get(product.id).quantity, 93);
    assert.equal(db.prepare('SELECT reserved FROM inventory WHERE product_id=?').get(product.id).reserved, 2);
    const pendingTransactions = await request(server, '/api/payments?status=pending&method=qr', { headers: auth(owner) });
    assert.ok(pendingTransactions.body.payments.some((payment) => (
      payment.orderId === pending.body.order.id && payment.confirmationSource === 'awaiting_confirmation'
    )));
    const pendingTransaction = pendingTransactions.body.payments.find((payment) => payment.orderId === pending.body.order.id);
    const pendingTransactionDetails = await request(server, `/api/payments/${pendingTransaction.reference}`, {
      headers: auth(owner),
    });
    assert.equal(pendingTransactionDetails.body.status, 'pending');
    assert.equal(pendingTransactionDetails.body.order.items.length, 2);
    assert.equal(pendingTransactionDetails.body.receipt, null);

    const createQr = (body = { orderId: pending.body.order.id }) => request(server, '/api/qr-payments/create', {
      method: 'POST', headers: auth(owner), body: JSON.stringify(body),
    });
    const qrDisabled = await request(server, '/api/settings/payment-methods', {
      method: 'PUT', headers: auth(owner),
      body: JSON.stringify({ cash: true, card: false, transfer: false, qr: false }),
    });
    assert.equal(qrDisabled.response.status, 200);
    const disabledQrCheckout = await createQr();
    assert.equal(disabledQrCheckout.response.status, 409);
    assert.equal(disabledQrCheckout.body.code, 'PAYMENT_METHOD_DISABLED');
    await request(server, '/api/settings/payment-methods', {
      method: 'PUT', headers: auth(owner),
      body: JSON.stringify({ cash: true, card: true, transfer: true, qr: true }),
    });
    const missingConfig = await createQr();
    assert.equal(missingConfig.response.status, 503);
    assert.equal(missingConfig.body.code, 'PUBLIC_APP_URL_NOT_CONFIGURED');

    for (const url of ['javascript:alert(1)', 'https://user:pass@example.test', 'https://example.test/path?x=1', 'https://example.test/#frag']) {
      process.env.PUBLIC_APP_URL = url;
      assert.equal((await createQr()).response.status, 503, `reject invalid PUBLIC_APP_URL: ${url}`);
    }
    process.env.PUBLIC_APP_URL = 'https://pos.example.test/shop///';
    const rejectedClientAmount = await createQr({ orderId: pending.body.order.id, amount: 0.01 });
    assert.equal(rejectedClientAmount.response.status, 400, 'client-provided QR amounts are not accepted');

    const firstQr = await createQr();
    assert.equal(firstQr.response.status, 200);
    assert.equal(firstQr.body.collectionAvailable, false);
    assert.match(firstQr.body.message, /provider adapter/i);
    const firstToken = new URL(firstQr.body.paymentUrl).pathname.split('/').pop();
    assert.ok(Buffer.from(firstToken, 'base64url').length >= 32);
    assert.equal(new URL(firstQr.body.paymentUrl).origin, 'https://pos.example.test');
    assert.equal(new URL(firstQr.body.paymentUrl).search, '');
    assert.equal(new URL(firstQr.body.paymentUrl).hash, '');
    const firstSession = db.prepare('SELECT * FROM qr_payment_sessions WHERE order_id=? ORDER BY created_at DESC LIMIT 1')
      .get(pending.body.order.id);
    assert.equal(firstSession.token_hash, createHash('sha256').update(firstToken).digest('hex'));
    assert.notEqual(firstSession.token_hash, firstToken);
    assert.equal(db.prepare('PRAGMA table_info(qr_payment_sessions)').all().some((column) => column.name === 'token'), false);

    const publicPage = await request(server, `/api/public/qr-payments/${firstToken}`);
    assert.equal(publicPage.response.status, 200);
    assert.equal(publicPage.body.status, 'pending');
    assert.equal(publicPage.body.orderNumber, pending.body.order.order_number);
    assert.equal(publicPage.body.businessName, 'Checkout Test Shop');
    assert.equal(publicPage.body.branchName, 'Main Branch');
    assert.equal(publicPage.body.items.length, 2);
    assert.equal(publicPage.body.items[0].name, product.name);
    assert.equal(publicPage.body.subtotal, pending.body.order.subtotal);
    assert.equal(publicPage.body.discount, 0);
    assert.equal(publicPage.body.collectionAvailable, false);
    assert.equal(Object.hasOwn(publicPage.body, 'customer'), false);
    assert.equal(Object.hasOwn(publicPage.body, 'customerId'), false);

    const publicPost = await request(server, `/api/public/qr-payments/${firstToken}`, {
      method: 'POST', body: JSON.stringify({ status: 'paid' }),
    });
    assert.equal(publicPost.response.status, 404, 'public lookup has no payment-confirmation operation');
    assert.equal((await request(server, `/api/public/qr-payments/${firstToken}`)).body.status, 'pending');

    const secondQr = await createQr();
    assert.equal(secondQr.response.status, 200, 'reissuing for an unpaid QR order is allowed');
    const secondToken = new URL(secondQr.body.paymentUrl).pathname.split('/').pop();
    assert.notEqual(firstToken, secondToken, 'each QR capability token is random and unique');
    assert.equal(db.prepare('SELECT status FROM qr_payment_sessions WHERE token_hash=?').get(firstSession.token_hash).status, 'cancelled');
    assert.equal((await request(server, `/api/public/qr-payments/${firstToken}`)).response.status, 410);

    const secondSession = db.prepare('SELECT * FROM qr_payment_sessions WHERE token_hash=?')
      .get(createHash('sha256').update(secondToken).digest('hex'));
    db.prepare('UPDATE qr_payment_sessions SET expires_at=? WHERE id=?').run(Math.floor(Date.now() / 1000) - 1, secondSession.id);
    const expiredPage = await request(server, `/api/public/qr-payments/${secondToken}`);
    assert.equal(expiredPage.response.status, 410);
    assert.equal(expiredPage.body.status, 'expired');
    assert.equal(db.prepare('SELECT status FROM qr_payment_sessions WHERE id=?').get(secondSession.id).status, 'expired');
    assert.equal(db.prepare('SELECT status FROM payments WHERE id=?').get(secondSession.payment_id).status, 'pending',
      'local QR expiry does not cancel an unpaid payment');
    assert.equal((await request(server, `/api/public/qr-payments/${secondToken}`)).body.status, 'expired');

    const renewedQr = await createQr();
    assert.equal(renewedQr.response.status, 200, 'expired pending QR orders can be reissued');
    const renewedToken = new URL(renewedQr.body.paymentUrl).pathname.split('/').pop();

    // Test-only mock verification hook. It does not represent a production provider or customer return flow.
    const simulatedVerification = await request(server, '/api/payments/verify', {
      method: 'POST', headers: auth(owner),
      body: JSON.stringify({ paymentReference: renewedQr.body.reference, amount: pending.body.order.total }),
    });
    assert.equal(simulatedVerification.response.status, 200);
    assert.equal(simulatedVerification.body.status, 'paid');
    assert.ok(simulatedVerification.body.receipt?.id);
    const verifiedTransaction = await request(server, `/api/payments/${renewedQr.body.reference}`, { headers: auth(owner) });
    assert.equal(verifiedTransaction.body.status, 'paid');
    assert.equal(verifiedTransaction.body.confirmationSource, 'test_verified');
    assert.equal(verifiedTransaction.body.receiptId, simulatedVerification.body.receipt.id);
    assert.equal(db.prepare('SELECT quantity, reserved FROM inventory WHERE product_id=?').get(product.id).quantity, 91);
    assert.equal(db.prepare('SELECT reserved FROM inventory WHERE product_id=?').get(product.id).reserved, 0);
    assert.equal((await request(server, `/api/public/qr-payments/${renewedToken}`)).body.status, 'paid');
    assert.equal((await createQr()).response.status, 409, 'paid QR orders cannot create or reuse sessions');
  } finally {
    if (originalPublicUrl === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = originalPublicUrl;
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
