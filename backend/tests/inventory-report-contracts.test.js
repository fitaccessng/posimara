const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const databasePath = path.join(os.tmpdir(), `posimara-inventory-reports-${process.pid}-${randomUUID()}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = databasePath;
process.env.JWT_SECRET = 'test-inventory-reports-secret';
const { app, db, generateToken } = require('../server');

test.after(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${databasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

async function request(server, route, options = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  return { response, body: await response.json().catch(() => null) };
}

async function register(server, label) {
  const result = await request(server, '/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      businessName: `${label} Shop`,
      name: `${label} Owner`,
      email: `${label.toLowerCase()}-${randomUUID()}@posimara.test`,
      password: 'InventoryReport123!',
    }),
  });
  assert.equal(result.response.status, 201);
  db.prepare("UPDATE business_subscriptions SET plan_id='pro',status='active',assignment_source='paid' WHERE business_id=?")
    .run(result.body.user.business_id);
  return result.body;
}

test('catalog aliases, adjustments, damaged stock, purchase details, and returns persist real changes', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const registration = await register(server, 'Workflow');
    const businessId = registration.user.business_id;
    const auth = { Authorization: `Bearer ${registration.token}` };
    const branch = db.prepare('SELECT * FROM branches WHERE business_id = ?').get(businessId);

    const created = await request(server, '/api/products', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        name: 'Aliased catalog item', price: '12.50', cost_price: '5.25',
        initial_stock: '10', min_stock: '2', sku: `CAT-${randomUUID()}`,
      }),
    });
    assert.equal(created.response.status, 201);
    assert.equal(created.body.selling_price, 12.5);
    assert.equal(created.body.cost_price, 5.25);
    const productId = created.body.id;
    const pendingOrder = await request(server, '/api/orders', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ customerId: null, paymentMethod: 'card', items: [{ productId, quantity: 2 }] }),
    });
    assert.equal(pendingOrder.response.status, 201);
    assert.equal(db.prepare('SELECT reserved FROM inventory WHERE product_id = ?').get(productId).reserved, 2);
    const reservedStockBefore = db.prepare('SELECT quantity, reserved FROM inventory WHERE product_id = ?').get(productId);
    const productStockBefore = db.prepare('SELECT quantity FROM products WHERE id = ?').get(productId).quantity;
    const movementCountBefore = db.prepare('SELECT COUNT(*) AS count FROM inventory_movements WHERE product_id = ?')
      .get(productId).count;
    const reservedAdjustment = await request(server, '/api/inventory/adjustments', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ productId, branchId: branch.id, quantityDelta: -9, reason: 'cycle count' }),
    });
    assert.equal(reservedAdjustment.response.status, 409);
    const reservedDamage = await request(server, '/api/inventory/damaged', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ productId, branchId: branch.id, quantity: 9, reason: 'damaged packaging' }),
    });
    assert.equal(reservedDamage.response.status, 409);
    assert.deepEqual(
      db.prepare('SELECT quantity, reserved FROM inventory WHERE product_id = ?').get(productId),
      reservedStockBefore,
    );
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(productId).quantity, productStockBefore);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM inventory_movements WHERE product_id = ?')
      .get(productId).count, movementCountBefore, 'rejected adjustments must not write stock movements');
    const cashierId = randomUUID();
    db.prepare('INSERT INTO users (id,business_id,name,email,password_hash,role) VALUES (?,?,?,?,?,?)')
      .run(cashierId, businessId, 'Inventory cashier', `${cashierId}@posimara.test`, 'not-used', 'Cashier');
    const cashierAuth = { Authorization: `Bearer ${generateToken({ id: cashierId, business_id: businessId, role: 'Cashier' })}` };
    assert.equal((await request(server, '/api/inventory/damaged', {
      method: 'POST', headers: cashierAuth,
      body: JSON.stringify({ productId, quantity: 1 }),
    })).response.status, 403);
    assert.equal((await request(server, '/api/inventory/damaged')).response.status, 401);

    const adjustment = await request(server, '/api/inventory/adjustments', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ productId, branchId: branch.id, quantityDelta: 2, reason: 'cycle count' }),
    });
    assert.equal(adjustment.response.status, 200);
    assert.equal(adjustment.body.quantity, 12);

    const damaged = await request(server, '/api/inventory/damaged', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ productId, branchId: branch.id, quantity: 3, reason: 'broken packaging' }),
    });
    assert.equal(damaged.response.status, 201);
    assert.equal(damaged.body.quantity, 9);
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(productId).quantity, 9);
    assert.deepEqual(
      db.prepare('SELECT change, reason FROM inventory_movements WHERE product_id = ? ORDER BY rowid DESC LIMIT 2')
        .all(productId),
      [{ change: -3, reason: 'damaged_stock' }, { change: 2, reason: 'cycle count' }],
    );
    const damageLog = (await request(server, `/api/inventory/damaged?branchId=${branch.id}`, { headers: auth })).body[0];
    assert.equal(damageLog.reason, 'damaged_stock');
    assert.equal(damageLog.note, 'broken packaging');
    const history = await request(server, `/api/inventory/history?productId=${productId}&branchId=${branch.id}`, { headers: auth });
    assert.equal(history.response.status, 200);
    assert.deepEqual(Object.keys(history.body[0]).sort(), [
      'id', 'business_id', 'product_id', 'branch_id', 'change', 'reason', 'note',
      'created_by', 'created_at', 'product_name', 'actor_name', 'branch_name',
    ].sort());
    const damageAudit = db.prepare("SELECT details FROM audit_logs WHERE business_id = ? AND action = 'inventory.damaged'")
      .get(businessId);
    assert.deepEqual(JSON.parse(damageAudit.details), {
      productId, branchId: branch.id, quantity: 3, reason: 'broken packaging',
    });

    const supplier = await request(server, '/api/suppliers', {
      method: 'POST', headers: auth, body: JSON.stringify({ name: 'Purchase details supplier' }),
    });
    assert.equal(supplier.response.status, 201);
    const purchase = await request(server, '/api/purchases', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        supplierId: supplier.body.id, branchId: branch.id,
        items: [{ productId, quantity: 4, unitCost: 6.25 }],
      }),
    });
    assert.equal(purchase.response.status, 201);
    assert.equal(purchase.body.items.length, 1);
    const details = await request(server, `/api/purchases/${purchase.body.id}`, { headers: auth });
    assert.equal(details.response.status, 200);
    assert.equal(details.body.items.length, 1);
    assert.equal(details.body.items[0].productId, productId);
    assert.equal(details.body.items[0].productName, 'Aliased catalog item');
    assert.equal(details.body.items[0].unitCost, 6.25);
    assert.equal(details.body.items[0].receivedQuantity, 0);

    const order = await request(server, '/api/orders', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ customerId: null, paymentMethod: 'cash', items: [{ productId, quantity: 1 }] }),
    });
    assert.equal(order.response.status, 201);
    const returnRequest = await request(server, '/api/returns', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        orderId: order.body.order.id, reason: 'returned unopened item',
        returnedItems: [{ productId, quantity: 1, restock: true }],
      }),
    });
    assert.equal(returnRequest.response.status, 201);
    assert.equal(returnRequest.body.status, 'pending');
    assert.equal(returnRequest.body.order_number, order.body.order.order_number);
    assert.deepEqual(Object.keys(returnRequest.body.returnedItems[0]).sort(),
      ['productId', 'productName', 'quantity', 'restock'].sort());
    assert.equal((await request(server, '/api/returns', { headers: auth })).body.length, 1);
    const unrelated = await register(server, 'Unrelated');
    const unrelatedAuth = { Authorization: `Bearer ${unrelated.token}` };
    assert.deepEqual((await request(server, '/api/returns', { headers: unrelatedAuth })).body, []);
    assert.equal((await request(server, `/api/returns/${returnRequest.body.id}`, {
      method: 'PATCH', headers: unrelatedAuth, body: JSON.stringify({ status: 'approved' }),
    })).response.status, 404);
    assert.equal((await request(server, '/api/returns', {
      method: 'POST', headers: unrelatedAuth,
      body: JSON.stringify({ orderId: order.body.order.id, amount: 1 }),
    })).response.status, 404);
    const approved = await request(server, `/api/returns/${returnRequest.body.id}`, {
      method: 'PATCH', headers: auth, body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(approved.response.status, 200);
    assert.equal(approved.body.status, 'approved');
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(productId).quantity, 9);
    assert.equal(db.prepare(
      "SELECT change FROM inventory_movements WHERE product_id = ? AND reason = 'refund_return' ORDER BY rowid DESC LIMIT 1"
    ).get(productId).change, 1);
    assert.ok(db.prepare("SELECT 1 FROM audit_logs WHERE business_id = ? AND action = 'refund.approved'").get(businessId));
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test('report APIs require authentication and return live business-scoped aggregates', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const first = await register(server, 'ReportOne');
    const firstAuth = { Authorization: `Bearer ${first.token}` };
    const product = await request(server, '/api/products', {
      method: 'POST', headers: firstAuth,
      body: JSON.stringify({
        name: 'Report product', sellingPrice: 20, costPrice: 8, quantity: 5,
        sku: `REPORT-${randomUUID()}`,
      }),
    });
    assert.equal(product.response.status, 201);
    const branch = db.prepare('SELECT id FROM branches WHERE business_id = ?').get(first.user.business_id);
    const order = await request(server, '/api/orders', {
      method: 'POST', headers: firstAuth,
      body: JSON.stringify({ customerId: null, paymentMethod: 'cash', items: [{ productId: product.body.id, quantity: 2 }] }),
    });
    assert.equal(order.response.status, 201);

    const second = await register(server, 'ReportTwo');
    const secondAuth = { Authorization: `Bearer ${second.token}` };
    for (const route of ['/api/reports/sales', '/api/reports/products', '/api/reports/inventory', '/api/reports/payments']) {
      assert.equal((await request(server, route)).response.status, 401, `${route} must authenticate`);
    }
    const sales = await request(server, '/api/reports/sales', { headers: firstAuth });
    assert.equal(sales.response.status, 200);
    assert.ok(sales.body.some((row) => row.orders === 1 && row.revenue === 40));
    const today = new Date().toISOString().slice(0, 10);
    const filteredSales = await request(server,
      `/api/reports/sales?from=${today}&to=${today}&branchId=${branch.id}&productId=${product.body.id}&staffId=${first.user.id}`,
      { headers: firstAuth });
    assert.equal(filteredSales.response.status, 200);
    assert.deepEqual(filteredSales.body, [{
      day: today, revenue: 40, refunds: 0, orders: 1, netRevenue: 40,
    }]);
    assert.equal((await request(server, '/api/reports/sales?from=2026-02-31', { headers: firstAuth })).response.status, 400);
    const analytics = await request(server,
      `/api/reports/analytics?from=${today}&to=${today}&branchId=${branch.id}&productId=${product.body.id}&staffId=${first.user.id}`,
      { headers: firstAuth });
    assert.equal(analytics.response.status, 200);
    assert.deepEqual(Object.keys(analytics.body).sort(), [
      'branches', 'currency', 'daily', 'filters', 'inventory', 'payments', 'period',
      'products', 'refunds', 'staff', 'summary', 'transactions', 'transactions_truncated',
    ].sort());
    assert.equal(analytics.body.summary.transaction_count, 1);
    assert.equal(analytics.body.period.from, today);
    assert.equal(analytics.body.products[0].product_id, product.body.id);
    const products = await request(server, '/api/reports/products', { headers: firstAuth });
    assert.equal(products.body.length, 1);
    assert.equal(products.body[0].sold_count, 2);
    assert.equal(products.body[0].revenue, 40);
    const inventory = await request(server, '/api/reports/inventory', { headers: firstAuth });
    assert.equal(inventory.body.length, 1);
    assert.equal(inventory.body[0].quantity, 3);
    const payments = await request(server, '/api/reports/payments', { headers: firstAuth });
    assert.ok(payments.body.some((row) => row.count === 1 && row.total === 40));
    const bestSellers = await request(server, '/api/reports/best-sellers', { headers: firstAuth });
    assert.equal(bestSellers.body[0].sold_count, 2);
    assert.equal((await request(server, '/api/reports/branches', { headers: firstAuth })).body[0].branch_id, branch.id);
    assert.equal((await request(server, '/api/reports/cashier-performance', { headers: firstAuth })).body[0].cashier_id, first.user.id);
    assert.equal((await request(server, '/api/reports/profit-loss', { headers: firstAuth })).body.revenue, 40);
    assert.equal((await request(server, '/api/reports/refunds', { headers: firstAuth })).response.status, 200);
    assert.deepEqual((await request(server, '/api/reports/products', { headers: secondAuth })).body, []);
    const isolatedSales = (await request(server, '/api/reports/sales', { headers: secondAuth })).body;
    assert.equal(isolatedSales.length, 7);
    assert.ok(isolatedSales.every((row) => row.revenue === 0 && row.orders === 0));
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
