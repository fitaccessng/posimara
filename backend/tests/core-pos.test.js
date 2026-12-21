const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

const testDatabasePath = path.join(os.tmpdir(), `posimara-core-${process.pid}-${randomUUID()}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = testDatabasePath;
process.env.JWT_SECRET = 'test-core-pos-secret';
const { app, db } = require('../server');
test.after(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${testDatabasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

async function request(server, path, options = {}) {
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const { headers: extraHeaders = {}, ...rest } = options;
  const response = await fetch(`${baseUrl}${path}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
  });

  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await response.json() : await response.text();

  return { response, body };
}

test('core POS flow keeps stock and order state consistent', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    const registrationResult = await request(server, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'Core POS Test Shop',
        name: 'Core POS Test Owner',
        email: `core-pos-${randomUUID()}@posimara.test`,
        password: 'CorePosTest123!',
      }),
    });

    assert.equal(registrationResult.response.status, 201, 'real registration should succeed');

    const subscriptionResult = await request(server, '/api/business/subscription', {
      headers: { Authorization: `Bearer ${registrationResult.body.token}` },
    });
    assert.equal(subscriptionResult.response.status, 200, 'subscription lookup should use the SQLite interval column');
    assert.equal(subscriptionResult.body.planId, 'free');
    assert.equal(subscriptionResult.body.status, 'active');
    assert.equal(subscriptionResult.body.plan.interval, 'month');

    const checkoutReadiness = await request(server, '/api/business/subscription/checkout-readiness', {
      headers: { Authorization: `Bearer ${registrationResult.body.token}` },
    });
    assert.equal(checkoutReadiness.response.status, 200);
    assert.equal(checkoutReadiness.body.available, false);
    assert.ok(checkoutReadiness.body.blockers.length > 0);

    const blockedCheckout = await request(server, '/api/business/subscription/checkout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${registrationResult.body.token}` },
      body: JSON.stringify({ planId: 'business', billingCycle: 'monthly' }),
    });
    assert.equal(blockedCheckout.response.status, 503);
    assert.ok(blockedCheckout.body.blockers.length > 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM subscription_purchases WHERE business_id=?')
      .get(registrationResult.body.user.business_id).count, 0);

    db.prepare("UPDATE business_subscriptions SET plan_id='pro',status='active',assignment_source='paid' WHERE business_id=?")
      .run(registrationResult.body.user.business_id);
    const token = registrationResult.body.token;
    assert.ok(token, 'registration response should include a token');

    const productSeed = {
      name: `Core POS Test ${Date.now()}`,
      description: 'Regression check',
      category: 'General',
      sellingPrice: 1250,
      costPrice: 700,
      quantity: 9,
      minStock: 2,
      sku: `CORE-POS-${Date.now()}`,
      barcode: `CORE-BAR-${Date.now()}`,
    };

    const createResult = await request(server, '/api/products', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: JSON.stringify(productSeed),
    });

    assert.equal(createResult.response.status, 201, 'product creation should succeed');
    const createdProduct = createResult.body;
    assert.ok(createdProduct.id, 'created product should include an id');

    const marketProductResult = await request(server, '/api/products', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: `Open Market Test ${Date.now()}`,
        sellingPrice: 10,
        costPrice: 4,
        quantity: 5,
        openMarket: true,
        minimumPrice: 5,
        maximumPrice: 15,
        image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pt0AAAAASUVORK5CYII=',
      }),
    });
    assert.equal(marketProductResult.response.status, 201, 'open-market product should be created');
    const marketProduct = marketProductResult.body;
    assert.equal(marketProduct.open_market, 1);
    assert.equal(marketProduct.minimum_price, 5);
    assert.equal(marketProduct.maximum_price, 15);
    assert.ok(marketProduct.image.startsWith('data:image/png;base64,'));

    const updateMarketResult = await request(server, `/api/products/${marketProduct.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ sellingPrice: 11, minimumPrice: 6, maximumPrice: 16 }),
    });
    assert.equal(updateMarketResult.response.status, 200, 'product details should be editable');
    assert.equal(updateMarketResult.body.minimum_price, 6);
    assert.equal(updateMarketResult.body.maximum_price, 16);

    const marketOrderResult = await request(server, '/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ paymentMethod: 'cash', items: [{ productId: marketProduct.id, quantity: 1, unitPrice: 12.5 }] }),
    });
    assert.equal(marketOrderResult.response.status, 201, 'sale should accept an open-market price inside its range');
    assert.equal(marketOrderResult.body.order.subtotal, 12.5);

    const outsideRangeResult = await request(server, '/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ paymentMethod: 'cash', items: [{ productId: marketProduct.id, quantity: 1, unitPrice: 17 }] }),
    });
    assert.equal(outsideRangeResult.response.status, 400, 'sale should reject an open-market price outside its range');

    const standardPriceOverrideResult = await request(server, '/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ paymentMethod: 'cash', items: [{ productId: createdProduct.id, quantity: 1, unitPrice: 99 }] }),
    });
    assert.equal(standardPriceOverrideResult.response.status, 400, 'standard products should reject cashier price overrides');

    const orderPayload = {
      customerId: null,
      paymentMethod: 'cash',
      items: [{ productId: createdProduct.id, quantity: 2 }],
    };

    const orderResult = await request(server, '/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(orderPayload),
    });

    assert.equal(orderResult.response.status, 201, 'order creation should succeed');
    assert.equal(orderResult.body.order.payment_status, 'paid', 'cash orders should be recorded as paid');
    assert.equal(orderResult.body.order.fulfilment_status, 'completed', 'cash orders should be marked complete');
    assert.ok(orderResult.body.receipt?.id, 'completed cash sales should issue a receipt');

    const stockAfterOrder = db.prepare('SELECT quantity FROM products WHERE id = ?').get(createdProduct.id);
    const inventoryAfterOrder = db.prepare('SELECT quantity FROM inventory WHERE product_id = ? ORDER BY created_at DESC LIMIT 1').get(createdProduct.id);

    assert.equal(stockAfterOrder.quantity, 7, 'product quantity should decrease by the sold amount');
    assert.equal(inventoryAfterOrder.quantity, 7, 'inventory quantity should decrease by the sold amount');

    const movement = db.prepare(
      'SELECT SUM(change) AS delta FROM inventory_movements WHERE product_id = ? AND reason = ?'
    ).get(createdProduct.id, 'sale');
    assert.equal(movement.delta, -2, 'sale should create a negative inventory movement');

    const pendingOrderResult = await request(server, '/api/orders', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: JSON.stringify({
        customerId: null,
        paymentMethod: 'card',
        items: [{ productId: createdProduct.id, quantity: 2 }],
      }),
    });
    assert.equal(pendingOrderResult.response.status, 201);
    assert.equal(pendingOrderResult.body.order.payment_status, 'pending');
    assert.equal(pendingOrderResult.body.receipt, null, 'unpaid orders must not issue receipts');
    const cardOrderId = pendingOrderResult.body.order.id;
    const beforeConfirm = db.prepare('SELECT quantity, reserved FROM inventory WHERE product_id = ?')
      .get(createdProduct.id);
    assert.deepEqual(beforeConfirm, { quantity: 7, reserved: 2 }, 'unpaid card orders reserve stock without deducting it');

    const confirmation = await request(server, '/api/payments/manual-confirm', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: JSON.stringify({ orderId: cardOrderId, method: 'card', externalReference: 'TERM-APPROVAL-123' }),
    });
    assert.equal(confirmation.response.status, 200);
    assert.equal(confirmation.body.status, 'paid');
    assert.ok(confirmation.body.receipt.id);
    assert.equal(db.prepare('SELECT external_reference FROM payments WHERE order_id = ?').get(cardOrderId).external_reference, 'TERM-APPROVAL-123');
    assert.deepEqual(
      db.prepare('SELECT quantity, reserved FROM inventory WHERE product_id = ?').get(createdProduct.id),
      { quantity: 5, reserved: 0 },
      'confirmed payment deducts reserved stock exactly once'
    );

    const repeatedConfirmation = await request(server, '/api/payments/manual-confirm', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: JSON.stringify({ orderId: cardOrderId, method: 'card' }),
    });
    assert.equal(repeatedConfirmation.response.status, 200);
    assert.equal(repeatedConfirmation.body.alreadyConfirmed, true);
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(createdProduct.id).quantity, 5);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test('test-only payment verification, refunds, and staff permissions use real order state', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const originalPublicAppUrl = process.env.PUBLIC_APP_URL;

  try {
    const ownerRegistration = await request(server, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'Core POS Refund Shop',
        name: 'Core POS Refund Owner',
        email: `core-pos-refund-${randomUUID()}@posimara.test`,
        password: 'CorePosTest123!',
      }),
    });
    assert.equal(ownerRegistration.response.status, 201);
    db.prepare("UPDATE business_subscriptions SET plan_id='pro',status='active',assignment_source='paid' WHERE business_id=?")
      .run(ownerRegistration.body.user.business_id);
    const ownerToken = ownerRegistration.body.token;

    const productResult = await request(server, '/api/products', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + ownerToken },
      body: JSON.stringify({
        name: `QR Refund Test ${Date.now()}`,
        description: 'Operational flow regression',
        category: 'General',
        sellingPrice: 31,
        costPrice: 18,
        quantity: 8,
        minStock: 3,
        sku: `QR-REFUND-${Date.now()}`,
        barcode: `QR-REFUND-BAR-${Date.now()}`,
      }),
    });
    assert.equal(productResult.response.status, 201);
    const createdProduct = productResult.body;

    const orderResult = await request(server, '/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        customerId: null,
        paymentMethod: 'qr',
        items: [{ productId: createdProduct.id, quantity: 1 }],
      }),
    });
    assert.equal(orderResult.response.status, 201);
    const order = orderResult.body.order;
    assert.equal(order.payment_status, 'pending');
    assert.equal(orderResult.body.receipt, null, 'pending QR orders must not issue receipts');

    process.env.PUBLIC_APP_URL = 'https://posimara.example';
    const qrResult = await request(server, '/api/qr-payments/create', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ orderId: order.id }),
    });
    assert.equal(qrResult.response.status, 200, 'QR creation should succeed for pending order');
    assert.equal(qrResult.body.status, 'pending');

    // NODE_ENV=test only: this simulates provider verification and is not a real provider integration.
    const invalidVerify = await request(server, '/api/payments/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ paymentReference: qrResult.body.reference, amount: 1 }),
    });
    assert.equal(invalidVerify.response.status, 400, 'mismatched QR amount should be rejected');

    const validVerify = await request(server, '/api/payments/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ paymentReference: qrResult.body.reference, amount: order.total }),
    });
    assert.equal(validVerify.response.status, 200, 'matching QR amount should verify');
    assert.equal(validVerify.body.status, 'paid');
    assert.ok(validVerify.body.receipt?.id, 'verified payments should issue a receipt');

    const receiptShare = await request(server, `/api/receipts/${validVerify.body.receipt.id}/share`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(receiptShare.response.status, 200);
    assert.match(receiptShare.body.url, /^https:\/\/posimara\.example\/receipt\//);
    assert.match(receiptShare.body.qrCode, /^data:image\/png;base64,/);
    const shareToken = new URL(receiptShare.body.url).pathname.split('/').pop();
    assert.equal(shareToken.length, 43);
    const storedShare = db.prepare('SELECT share_token_hash, share_expires_at FROM receipts WHERE id = ?').get(validVerify.body.receipt.id);
    assert.equal(storedShare.share_token_hash, createHash('sha256').update(shareToken).digest('hex'));
    assert.ok(storedShare.share_expires_at > Math.floor(Date.now() / 1000));
    const publicReceipt = await request(server, `/api/public/receipts/${shareToken}`);
    assert.equal(publicReceipt.response.status, 200);
    assert.equal(publicReceipt.body.receipt_number, validVerify.body.receipt.receipt_number);
    assert.equal(publicReceipt.body.payment_method, 'qr');
    assert.equal(publicReceipt.body.customer_id, undefined, 'public receipt does not expose customer identifiers');
    const refreshedReceiptShare = await request(server, `/api/receipts/${validVerify.body.receipt.id}/share`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(refreshedReceiptShare.response.status, 200);
    assert.equal((await request(server, `/api/public/receipts/${shareToken}`)).response.status, 404, 'reissuing a link invalidates the prior capability');

    const missingRefundAmount = await request(server, '/api/refunds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ orderId: order.id, reason: 'refund without amount' }),
    });
    assert.equal(missingRefundAmount.response.status, 400, 'no-item refunds must specify an amount');
    const excessItemRefund = await request(server, '/api/refunds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        orderId: order.id,
        amount: Number(order.total) + 1,
        reason: 'amount exceeds returned goods',
        returnedItems: [{ productId: createdProduct.id, quantity: 1 }],
      }),
    });
    assert.equal(excessItemRefund.response.status, 409, 'refund amount cannot exceed returned item value');

    const refundResult = await request(server, '/api/refunds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        orderId: order.id,
        amount: 15,
        reason: 'customer request',
        returnedItems: [{ productId: createdProduct.id, quantity: 1, restock: true }],
      }),
    });
    assert.equal(refundResult.response.status, 201, 'refund request should be created');
    assert.equal(refundResult.body.status, 'pending');
    assert.deepEqual(refundResult.body.returnedItems.map((item) => item.quantity), [1]);
    assert.equal(refundResult.body.returnedItems[0].restock, true);
    assert.equal(refundResult.body.requested_by_name, 'Core POS Refund Owner');
    assert.equal(
      (await request(server, `/api/receipts/${validVerify.body.receipt.id}` , {
        headers: { Authorization: `Bearer ${ownerToken}` },
      })).body.payment_method,
      'qr',
      'receipt details should include the payment method',
    );

    const stockBeforeRefundApproval = db.prepare('SELECT quantity FROM products WHERE id = ?').get(createdProduct.id).quantity;
    assert.equal(stockBeforeRefundApproval, 7, 'requesting a refund must not restock before approval');

    const excessRefund = await request(server, '/api/refunds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ orderId: order.id, amount: 17 }),
    });
    assert.equal(excessRefund.response.status, 409, 'pending refunds must reserve the refundable balance');

    const excessReturn = await request(server, '/api/refunds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        orderId: order.id,
        amount: 1,
        returnedItems: [{ productId: createdProduct.id, quantity: 1 }],
      }),
    });
    assert.equal(excessReturn.response.status, 409, 'pending refunds must reserve returned quantities too');

    const refundList = await request(server, '/api/refunds', {
      method: 'GET',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(refundList.response.status, 200);
    assert.ok(refundList.body.some((refund) => refund.id === refundResult.body.id));

    const approvedRefund = await request(server, `/api/refunds/${refundResult.body.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(approvedRefund.response.status, 200);
    assert.equal(approvedRefund.body.status, 'approved');
    assert.equal(approvedRefund.body.resolved_by_name, 'Core POS Refund Owner');
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(createdProduct.id).quantity, 8);
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE product_id = ? ORDER BY created_at DESC LIMIT 1').get(createdProduct.id).quantity, 8);

    const returnMovement = db.prepare(
      'SELECT SUM(change) AS delta FROM inventory_movements WHERE product_id = ? AND reason = ?'
    ).get(createdProduct.id, 'refund_return');
    assert.equal(returnMovement.delta, 1, 'approved returned items should create one positive inventory movement');

    const duplicateApproval = await request(server, `/api/refunds/${refundResult.body.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(duplicateApproval.response.status, 409, 'approved refunds cannot be applied twice');

    const remainingRefund = await request(server, '/api/refunds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ orderId: order.id, amount: 16 }),
    });
    assert.equal(remainingRefund.response.status, 201, 'remaining payment balance should be refundable');
    const fullyRefunded = await request(server, `/api/refunds/${remainingRefund.body.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(fullyRefunded.response.status, 200);
    assert.equal(db.prepare('SELECT status FROM payments WHERE id = ?').get(remainingRefund.body.payment_id).status, 'refunded');
    assert.equal(db.prepare('SELECT payment_status FROM orders WHERE id = ?').get(order.id).payment_status, 'refunded');

    const rejectionOrderResult = await request(server, '/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        customerId: null,
        paymentMethod: 'cash',
        items: [{ productId: createdProduct.id, quantity: 1 }],
      }),
    });
    assert.equal(rejectionOrderResult.response.status, 201);
    const rejectionOrder = rejectionOrderResult.body.order;
    const rejectedCandidate = await request(server, '/api/refunds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        orderId: rejectionOrder.id,
        amount: rejectionOrder.total,
        returnedItems: [{ productId: createdProduct.id, quantity: 1 }],
      }),
    });
    assert.equal(rejectedCandidate.response.status, 201);
    const rejectedRefund = await request(server, `/api/refunds/${rejectedCandidate.body.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ status: 'rejected' }),
    });
    assert.equal(rejectedRefund.response.status, 200);
    assert.equal(rejectedRefund.body.status, 'rejected');
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(createdProduct.id).quantity, 7);

    const replacementRefund = await request(server, '/api/refunds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ orderId: rejectionOrder.id, amount: rejectionOrder.total }),
    });
    assert.equal(replacementRefund.response.status, 201, 'rejected refunds should release reserved refundable balance');
    const replacementApproval = await request(server, `/api/refunds/${replacementRefund.body.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(replacementApproval.response.status, 200);
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(createdProduct.id).quantity, 7, 'refunds without returned items must not change stock');

    const autoAmountOrderResult = await request(server, '/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        customerId: null,
        paymentMethod: 'cash',
        items: [{ productId: createdProduct.id, quantity: 1 }],
      }),
    });
    assert.equal(autoAmountOrderResult.response.status, 201);
    const autoAmountOrder = autoAmountOrderResult.body.order;
    const autoAmountRefund = await request(server, '/api/refunds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        orderId: autoAmountOrder.id,
        reason: 'returned product',
        returnedItems: [{ productId: createdProduct.id, quantity: 1, restock: false }],
      }),
    });
    assert.equal(autoAmountRefund.response.status, 201);
    assert.equal(autoAmountRefund.body.amount, autoAmountOrder.total, 'server calculates the maximum refund from returned item value');
    assert.equal(autoAmountRefund.body.returnedItems[0].restock, false);
    const autoAmountApproval = await request(server, `/api/refunds/${autoAmountRefund.body.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(autoAmountApproval.response.status, 200);
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(createdProduct.id).quantity, 6, 'items not marked resalable are not restocked after approval');

    const reportResult = await request(server, '/api/reports/sales', {
      method: 'GET',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(reportResult.response.status, 200);
    const orderDay = db.prepare('SELECT date(created_at) AS day FROM orders WHERE id = ?').get(order.id).day;
    const reportDay = reportResult.body.find((row) => row.day === orderDay);
    assert.ok(reportDay, 'sales report should include the refund day');
    assert.ok(reportDay.refunds >= 62, 'sales report should include approved refunds');
    assert.equal(reportDay.netRevenue, Number((reportDay.revenue - reportDay.refunds).toFixed(2)));

    const staffResult = await request(server, '/api/staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        name: 'Test Cashier',
        email: `cashier-${Date.now()}@posimara.test`,
        password: 'Cashier123!',
        role: 'Cashier',
      }),
    });
    assert.equal(staffResult.response.status, 201, 'owner should be able to create staff');

    const cashierLoginResult = await request(server, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: staffResult.body.user.email, password: 'Cashier123!' }),
    });
    assert.equal(cashierLoginResult.response.status, 200, 'new cashier should be able to log in');

    const cashierStaffList = await request(server, '/api/staff', {
      method: 'GET',
      headers: { Authorization: `Bearer ${cashierLoginResult.body.token}` },
    });
    assert.equal(cashierStaffList.response.status, 403, 'cashier should not view staff list without permission');
    const cashierRefundList = await request(server, '/api/refunds', {
      method: 'GET',
      headers: { Authorization: `Bearer ${cashierLoginResult.body.token}` },
    });
    assert.equal(cashierRefundList.response.status, 403, 'cashiers without refunds.manage cannot access refund records');
  } finally {
    if (originalPublicAppUrl === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = originalPublicAppUrl;
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
