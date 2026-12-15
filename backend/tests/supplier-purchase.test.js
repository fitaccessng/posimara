const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const testDatabasePath = path.join(os.tmpdir(), `posimara-supplier-${process.pid}-${randomUUID()}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = testDatabasePath;
process.env.JWT_SECRET = 'test-supplier-purchase-secret';
const { app, db, generateToken } = require('../server');

test.after(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${testDatabasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

async function request(server, route, options = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const body = await response.json().catch(() => null);
  return { response, body };
}

async function registerOwner(server, suffix) {
  const registration = await request(server, '/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      businessName: `Supplier Test Shop ${suffix}`,
      name: `Supplier Test Owner ${suffix}`,
      email: `supplier-${suffix}-${randomUUID()}@posimara.test`,
      password: 'SupplierTest123!',
    }),
  });
  assert.equal(registration.response.status, 201);
  db.prepare("UPDATE business_subscriptions SET plan_id='pro',status='active',assignment_source='paid' WHERE business_id=?")
    .run(registration.body.user.business_id);
  return registration.body;
}

async function createProduct(server, token) {
  const result = await request(server, '/api/products', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      name: 'Purchase Test Product',
      sellingPrice: 3,
      costPrice: 1,
      quantity: 20,
      minStock: 2,
      sku: `PURCHASE-${randomUUID()}`,
    }),
  });
  assert.equal(result.response.status, 201);
  return result.body;
}

test('supplier and purchase workflow is scoped, authorized, and receives inventory once', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    assert.equal(db.prepare('SELECT version FROM schema_migrations WHERE version = 3').get().version, 3);
    const registration = await registerOwner(server, 'workflow');
    const owner = db.prepare('SELECT * FROM users WHERE id = ?').get(registration.user.id);
    const ownerToken = registration.token;
    const auth = { Authorization: `Bearer ${ownerToken}` };
    const productResult = await createProduct(server, ownerToken);
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productResult.id);
    const branch = db.prepare('SELECT * FROM branches WHERE business_id = ?').get(owner.business_id);
    const before = db.prepare('SELECT quantity FROM inventory WHERE product_id = ? AND branch_id = ?')
      .get(product.id, branch.id).quantity;

    assert.equal((await request(server, '/api/suppliers')).response.status, 401);
    const supplierResult = await request(server, '/api/suppliers', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: 'Test Supplier', contactName: 'Sam', email: 'sam@example.test' }),
    });
    assert.equal(supplierResult.response.status, 201);
    const supplier = supplierResult.body;
    assert.equal((await request(server, '/api/suppliers', {
      method: 'POST', headers: auth, body: JSON.stringify({ name: 'test supplier' }),
    })).response.status, 409);

    const purchaseResult = await request(server, '/api/purchases', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        supplierId: supplier.id,
        branchId: branch.id,
        items: [{ productId: product.id, quantity: 4, unitCost: 1.25 }],
      }),
    });
    assert.equal(purchaseResult.response.status, 201);
    const purchase = purchaseResult.body;
    assert.equal(purchase.status, 'ordered');
    assert.equal(purchase.total_cost, 5);
    assert.equal(purchase.items[0].received_quantity, 0);
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE product_id = ? AND branch_id = ?')
      .get(product.id, branch.id).quantity, before, 'purchase creation must not increase stock');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM inventory_movements WHERE product_id = ? AND reason = ?')
      .get(product.id, 'purchase_receive').count, 0);

    const otherBusiness = randomUUID();
    const otherBranch = randomUUID();
    const otherUser = randomUUID();
    db.prepare('INSERT INTO businesses (id, name) VALUES (?, ?)').run(otherBusiness, 'Other Business');
    db.prepare("INSERT INTO business_subscriptions (business_id,plan_id,status,assignment_source) VALUES (?,'pro','active','paid')")
      .run(otherBusiness);
    db.prepare('INSERT INTO branches (id, business_id, name) VALUES (?, ?, ?)').run(otherBranch, otherBusiness, 'Other Branch');
    db.prepare(
      'INSERT INTO users (id, business_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(otherUser, otherBusiness, 'Other Owner', `${otherUser}@example.test`, 'not-used', 'Owner');
    const otherAuth = { Authorization: `Bearer ${generateToken({ id: otherUser, business_id: otherBusiness, role: 'Owner' })}` };
    assert.equal((await request(server, `/api/suppliers/${supplier.id}`, { headers: otherAuth })).response.status, 404);
    assert.equal((await request(server, '/api/purchases', {
      method: 'POST',
      headers: otherAuth,
      body: JSON.stringify({
        supplierId: supplier.id,
        branchId: otherBranch,
        items: [{ productId: product.id, quantity: 1, unitCost: 1 }],
      }),
    })).response.status, 404);

    const cashierId = randomUUID();
    db.prepare(
      'INSERT INTO users (id, business_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(cashierId, owner.business_id, 'Test Cashier', `${cashierId}@example.test`, 'not-used', 'Cashier');
    const cashierAuth = { Authorization: `Bearer ${generateToken({ id: cashierId, business_id: owner.business_id, role: 'Cashier' })}` };
    assert.equal((await request(server, `/api/purchases/${purchase.id}/receive`, {
      method: 'POST', headers: cashierAuth,
    })).response.status, 403);

    const received = await request(server, `/api/purchases/${purchase.id}/receive`, {
      method: 'POST', headers: auth,
    });
    assert.equal(received.response.status, 200);
    assert.equal(received.body.status, 'received');
    assert.equal(received.body.alreadyReceived, false);
    assert.equal(received.body.items[0].received_quantity, 4);
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE product_id = ? AND branch_id = ?')
      .get(product.id, branch.id).quantity, before + 4);
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(product.id).quantity, product.quantity + 4);
    assert.equal(db.prepare('SELECT cost_price FROM products WHERE id = ?').get(product.id).cost_price, 125);
    assert.equal(db.prepare(
      'SELECT SUM(change) AS quantity, COUNT(*) AS count FROM inventory_movements WHERE product_id = ? AND reason = ?'
    ).get(product.id, 'purchase_receive').quantity, 4);

    const repeatedReceive = await request(server, `/api/purchases/${purchase.id}/receive`, {
      method: 'POST', headers: auth,
    });
    assert.equal(repeatedReceive.response.status, 200);
    assert.equal(repeatedReceive.body.alreadyReceived, true);
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE product_id = ? AND branch_id = ?')
      .get(product.id, branch.id).quantity, before + 4);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM inventory_movements WHERE product_id = ? AND reason = ?')
      .get(product.id, 'purchase_receive').count, 1);

    assert.equal((await request(server, `/api/purchases/${purchase.id}`, { headers: otherAuth })).response.status, 404);
    const updated = await request(server, `/api/suppliers/${supplier.id}`, {
      method: 'PUT', headers: auth, body: JSON.stringify({ phone: '+123456789' }),
    });
    assert.equal(updated.response.status, 200);
    assert.equal(updated.body.phone, '+123456789');
    assert.equal((await request(server, `/api/suppliers/${supplier.id}`, { method: 'DELETE', headers: auth })).response.status, 204);
    assert.equal((await request(server, '/api/suppliers', { headers: auth })).body.length, 0);
    assert.equal((await request(server, '/api/suppliers?includeInactive=true', { headers: auth })).body.length, 1);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test('invalid purchase payloads and an inconsistent receipt never change stock', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const registration = await registerOwner(server, 'validation');
    const owner = db.prepare('SELECT * FROM users WHERE id = ?').get(registration.user.id);
    const auth = { Authorization: `Bearer ${registration.token}` };
    const productResult = await createProduct(server, registration.token);
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productResult.id);
    const supplierResult = await request(server, '/api/suppliers', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ name: 'Validation Supplier' }),
    });
    assert.equal(supplierResult.response.status, 201);
    const supplier = db.prepare('SELECT * FROM suppliers WHERE business_id = ?').get(owner.business_id);
    db.prepare("UPDATE suppliers SET status = 'active' WHERE id = ?").run(supplier.id);
    const branch = db.prepare('SELECT * FROM branches WHERE business_id = ?').get(owner.business_id);
    assert.equal((await request(server, '/api/purchases', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        supplierId: supplier.id,
        branchId: branch.id,
        items: [
          { productId: product.id, quantity: 1, unitCost: 1 },
          { productId: product.id, quantity: 2, unitCost: 1 },
        ],
      }),
    })).response.status, 400);

    const created = await request(server, '/api/purchases', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        supplierId: supplier.id,
        branchId: branch.id,
        items: [{ productId: product.id, quantity: 2, unitCost: 1 }],
      }),
    });
    assert.equal(created.response.status, 201);
    db.prepare('UPDATE purchase_items SET received_quantity = 1 WHERE purchase_id = ?').run(created.body.id);
    const stockBefore = db.prepare('SELECT quantity FROM inventory WHERE product_id = ? AND branch_id = ?')
      .get(product.id, branch.id).quantity;
    const invalidReceive = await request(server, `/api/purchases/${created.body.id}/receive`, {
      method: 'POST', headers: auth,
    });
    assert.equal(invalidReceive.response.status, 409);
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE product_id = ? AND branch_id = ?')
      .get(product.id, branch.id).quantity, stockBefore);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM inventory_movements WHERE product_id = ? AND reason = ?')
      .get(product.id, 'purchase_receive').count, 0, 'rejected receive must not add a movement');

    const rollbackPurchase = await request(server, '/api/purchases', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        supplierId: supplier.id,
        branchId: branch.id,
        items: [{ productId: product.id, quantity: 3, unitCost: 1 }],
      }),
    });
    assert.equal(rollbackPurchase.response.status, 201);
    const productStockBeforeFailure = db.prepare('SELECT quantity FROM products WHERE id = ?').get(product.id).quantity;
    db.exec(`
      CREATE TRIGGER fail_purchase_receive_ledger
      BEFORE INSERT ON inventory_movements
      WHEN NEW.reason = 'purchase_receive'
      BEGIN SELECT RAISE(ABORT, 'test ledger failure'); END;
    `);
    const failedReceive = await request(server, `/api/purchases/${rollbackPurchase.body.id}/receive`, {
      method: 'POST', headers: auth,
    });
    assert.equal(failedReceive.response.status, 500);
    db.exec('DROP TRIGGER fail_purchase_receive_ledger');
    assert.equal(db.prepare('SELECT status FROM purchases WHERE id = ?').get(rollbackPurchase.body.id).status, 'ordered');
    assert.equal(db.prepare('SELECT received_quantity FROM purchase_items WHERE purchase_id = ?')
      .get(rollbackPurchase.body.id).received_quantity, 0);
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE product_id = ? AND branch_id = ?')
      .get(product.id, branch.id).quantity, stockBefore, 'ledger failure must roll back inventory changes');
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(product.id).quantity, productStockBeforeFailure);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
