const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const databasePath = path.join(os.tmpdir(), `posimara-variations-${process.pid}-${randomUUID()}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = databasePath;
process.env.JWT_SECRET = 'test-product-variations-secret';
const { app, db } = require('../server');

async function request(server, route, { token, ...options } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    ...options,
    headers: {
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const body = response.status === 204 ? null : await response.json();
  return { response, body };
}

async function register(server, suffix) {
  const result = await request(server, '/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      businessName: `Variation Shop ${suffix}`,
      name: `Variation Owner ${suffix}`,
      email: `variation-${suffix}-${randomUUID()}@posimara.test`,
      password: 'VariationTest123!',
    }),
  });
  assert.equal(result.response.status, 201);
  db.prepare(
    "UPDATE business_subscriptions SET plan_id='basic',status='active',assignment_source='paid' WHERE business_id=?"
  ).run(result.body.user.business_id);
  return result.body;
}

test.after(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${databasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

test('product variations are tenant-scoped, validated, auditable, and use independent stock in sales', async () => {
  assert.ok(db.prepare('SELECT version FROM schema_migrations WHERE version = 25').get());
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  test('active product quota includes newly created variations', async () => {
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    try {
      const owner = await register(server, 'quota');
      const parent = await request(server, '/api/products', {
        token: owner.token,
        method: 'POST',
        body: JSON.stringify({
          name: 'Quota Parent', sellingPrice: 40, costPrice: 20, quantity: 0,
        }),
      });
      assert.equal(parent.response.status, 201);
      db.prepare('UPDATE plan_catalog SET limits_json=? WHERE id=?')
        .run(JSON.stringify({ branches: 1, products: 1, seats: 2 }), 'basic');
      const variation = await request(server, `/api/products/${parent.body.id}/variations`, {
        token: owner.token,
        method: 'POST',
        body: JSON.stringify({
          optionType: 'size', optionValue: 'Large', sellingPrice: 45, costPrice: 20, quantity: 0,
        }),
      });
      assert.equal(variation.response.status, 403);
      assert.equal(variation.body.code, 'PRODUCT_QUOTA_EXCEEDED');
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM products WHERE business_id=?')
        .get(owner.user.business_id).count, 1);
      db.prepare('UPDATE plan_catalog SET limits_json=? WHERE id=?')
        .run(JSON.stringify({ branches: 1, products: 500, seats: 2 }), 'basic');
    } finally {
      await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
  });

  try {
    const owner = await register(server, 'owner');
    const otherOwner = await register(server, 'other');
    const unauthenticated = await request(server, '/api/products/not-a-product/variations');
    assert.equal(unauthenticated.response.status, 401);

    const productResult = await request(server, '/api/products', {
      token: owner.token,
      method: 'POST',
      body: JSON.stringify({
        name: 'Variation Test Shirt', sellingPrice: 40, costPrice: 20,
        quantity: 20, minStock: 2, sku: `VAR-PARENT-${randomUUID()}`,
        barcode: `VAR-PARENT-BAR-${randomUUID()}`,
        images: ['https://images.example.test/shirt-front.png', 'https://images.example.test/shirt-back.png'],
      }),
    });
    assert.equal(productResult.response.status, 201);
    const parent = productResult.body;
    const invalid = await request(server, `/api/products/${parent.id}/variations`, {
      token: owner.token, method: 'POST',
      body: JSON.stringify({
        optionType: 'texture', optionValue: 'Large', sellingPrice: 45, costPrice: 22, quantity: 5,
      }),
    });
    assert.equal(invalid.response.status, 400);

    const created = await request(server, `/api/products/${parent.id}/variations`, {
      token: owner.token, method: 'POST',
      body: JSON.stringify({
        optionType: 'size', optionValue: 'Large', sku: `VARIANT-${randomUUID()}`,
        barcode: `VARIANT-BAR-${randomUUID()}`, sellingPrice: 45.5, costPrice: 22,
        quantity: 10, minStock: 2,
      }),
    });
    assert.equal(created.response.status, 201);
    const variant = created.body;
    assert.equal(variant.parentProductId, parent.id);
    assert.equal(variant.optionType, 'size');
    assert.equal(variant.optionValue, 'Large');
    assert.equal(variant.quantity, 10);
    assert.equal(variant.selling_price, 45.5);
    assert.deepEqual(variant.images, parent.images);

    const duplicate = await request(server, `/api/products/${parent.id}/variations`, {
      token: owner.token, method: 'POST',
      body: JSON.stringify({
        optionType: 'size', optionValue: 'large', sellingPrice: 45, costPrice: 22, quantity: 1,
      }),
    });
    assert.equal(duplicate.response.status, 409);

    const crossTenantList = await request(server, `/api/products/${parent.id}/variations`, { token: otherOwner.token });
    assert.equal(crossTenantList.response.status, 404);
    const crossTenantUpdate = await request(server, `/api/products/${parent.id}/variations/${variant.id}`, {
      token: otherOwner.token, method: 'PATCH', body: JSON.stringify({ quantity: 0 }),
    });
    assert.equal(crossTenantUpdate.response.status, 404);

    const adjusted = await request(server, `/api/products/${parent.id}/variations/${variant.id}`, {
      token: owner.token, method: 'PATCH', body: JSON.stringify({ quantity: 13 }),
    });
    assert.equal(adjusted.response.status, 200);
    assert.equal(adjusted.body.quantity, 13);
    const adjustmentMovement = db.prepare(
      `SELECT change, reason FROM inventory_movements
       WHERE product_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`
    ).get(variant.id);
    assert.deepEqual(adjustmentMovement, { change: 3, reason: 'variation_adjustment' });

    const sale = await request(server, '/api/orders', {
      token: owner.token, method: 'POST',
      body: JSON.stringify({ paymentMethod: 'cash', items: [{ productId: variant.id, quantity: 2 }] }),
    });
    assert.equal(sale.response.status, 201);
    assert.equal(sale.body.order.items[0].product_id, variant.id);
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(variant.id).quantity, 11);
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(parent.id).quantity, 20);
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE product_id = ?').get(variant.id).quantity, 11);
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE product_id = ?').get(parent.id).quantity, 20);

    const pending = await request(server, '/api/orders', {
      token: owner.token, method: 'POST',
      body: JSON.stringify({ paymentMethod: 'card', items: [{ productId: variant.id, quantity: 2 }] }),
    });
    assert.equal(pending.response.status, 201);
    assert.deepEqual(
      db.prepare('SELECT quantity, reserved FROM inventory WHERE product_id = ?').get(variant.id),
      { quantity: 11, reserved: 2 },
    );
    const confirmed = await request(server, '/api/payments/manual-confirm', {
      token: owner.token, method: 'POST',
      body: JSON.stringify({ orderId: pending.body.order.id, method: 'card' }),
    });
    assert.equal(confirmed.response.status, 200);
    assert.deepEqual(
      db.prepare('SELECT quantity, reserved FROM inventory WHERE product_id = ?').get(variant.id),
      { quantity: 9, reserved: 0 },
    );
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(parent.id).quantity, 20);

    const tooLow = await request(server, `/api/products/${parent.id}/variations/${variant.id}`, {
      token: owner.token, method: 'PATCH', body: JSON.stringify({ quantity: -1 }),
    });
    assert.equal(tooLow.response.status, 400);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM audit_logs WHERE business_id = ? AND action = ?')
      .get(owner.user.business_id, 'product.variation_created').count, 1);
    const visibleProducts = await request(server, '/api/products', { token: owner.token });
    assert.equal(visibleProducts.body.some((product) => product.id === variant.id), false);

    const deleted = await request(server, `/api/products/${parent.id}/variations/${variant.id}`, {
      token: owner.token, method: 'DELETE',
    });
    assert.equal(deleted.response.status, 204);
    const remaining = await request(server, `/api/products/${parent.id}/variations`, { token: owner.token });
    assert.deepEqual(remaining.body, []);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
