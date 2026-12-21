const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const databasePath = path.join(os.tmpdir(), `posimara-product-bulk-${process.pid}-${randomUUID()}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = databasePath;
process.env.JWT_SECRET = 'test-product-bulk-secret';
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
  return { response, body: await response.json().catch(() => null) };
}

async function register(server, suffix) {
  const result = await request(server, '/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      businessName: `Bulk Shop ${suffix}`,
      name: `Bulk Owner ${suffix}`,
      email: `bulk-${suffix}-${randomUUID()}@posimara.test`,
      password: 'BulkTest123!',
    }),
  });
  assert.equal(result.response.status, 201);
  db.prepare(
    "UPDATE business_subscriptions SET plan_id='basic',status='active',assignment_source='paid' WHERE business_id=?"
  ).run(result.body.user.business_id);
  return result.body;
}

function counts(businessId) {
  return Object.fromEntries(['products', 'inventory', 'inventory_movements', 'audit_logs'].map((table) => [
    table,
    db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE business_id = ?`).get(businessId).count,
  ]));
}

test.after(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${databasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

test('bulk product import validates atomically, is tenant-scoped, and requires products.manage', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  try {
    const owner = await register(server, 'owner');
    const otherOwner = await register(server, 'other');
    const businessId = owner.user.business_id;
    const otherBusinessId = otherOwner.user.business_id;
    const defaultBranchId = db.prepare(
      'SELECT id FROM branches WHERE business_id = ? ORDER BY created_at ASC LIMIT 1',
    ).get(businessId).id;

    const unauthenticated = await request(server, '/api/products/bulk', {
      method: 'POST', body: JSON.stringify({ products: [] }),
    });
    assert.equal(unauthenticated.response.status, 401);

    const before = counts(businessId);
    const beforeOther = counts(otherBusinessId);
    const cashierId = otherOwner.user.id;
    db.prepare("UPDATE users SET role = 'Cashier' WHERE id = ?").run(cashierId);
    const forbidden = await request(server, '/api/products/bulk', {
      token: otherOwner.token,
      method: 'POST',
      body: JSON.stringify({ products: [{ name: 'No Permission', sellingPrice: 1, costPrice: 0, quantity: 0 }] }),
    });
    assert.equal(forbidden.response.status, 403);
    assert.deepEqual(counts(otherBusinessId), beforeOther);
    db.prepare("UPDATE users SET role = 'Owner' WHERE id = ?").run(cashierId);
    assert.deepEqual(counts(businessId), before);

    const imported = await request(server, '/api/products/bulk', {
      token: owner.token,
      method: 'POST',
      body: JSON.stringify({
        products: [
          {
            name: 'Imported Tea', sku: `BULK-${randomUUID()}`, sellingPrice: 12.34,
            costPrice: 5.67, quantity: 8, minStock: 2, image: 'https://example.test/tea.png',
            images: ['https://example.test/tea.png', 'https://example.test/tea-side.png'],
          },
          {
            name: 'Imported Coffee', selling_price: '20.50', cost_price: '9.25',
            initial_stock: '4', min_stock: '1', barcode: `BAR-${randomUUID()}`,
          },
        ],
      }),
    });
    assert.equal(imported.response.status, 201, JSON.stringify(imported.body));
    assert.deepEqual(imported.body, { created: 2 });
    const tea = db.prepare('SELECT * FROM products WHERE business_id = ? AND name = ?')
      .get(businessId, 'Imported Tea');
    const coffee = db.prepare('SELECT * FROM products WHERE business_id = ? AND name = ?')
      .get(businessId, 'Imported Coffee');
    assert.equal(tea.selling_price, 1234);
    assert.equal(tea.cost_price, 567);
    assert.equal(tea.image, 'https://example.test/tea.png');
    assert.deepEqual(JSON.parse(tea.images_json), [
      'https://example.test/tea.png', 'https://example.test/tea-side.png',
    ]);
    assert.equal(coffee.selling_price, 2050);
    assert.equal(coffee.cost_price, 925);
    for (const item of [tea, coffee]) {
      assert.equal(item.branch_id, defaultBranchId);
      assert.equal(db.prepare(
        'SELECT quantity, reserved FROM inventory WHERE product_id = ? AND business_id = ?',
      ).get(item.id, businessId).quantity, item.quantity);
    }
    assert.equal(db.prepare(
      "SELECT COUNT(*) AS count FROM inventory_movements WHERE business_id = ? AND reason = 'initial_stock'",
    ).get(businessId).count, 2);
    assert.equal(db.prepare(
      "SELECT COUNT(*) AS count FROM audit_logs WHERE business_id = ? AND action = 'product.created'",
    ).get(businessId).count, 2);
    assert.match(tea.sku, /^BULK-/);
    assert.match(coffee.sku, /^SKU-/);
    assert.match(tea.barcode, /^BAR-/);
    const listedTea = await request(server, `/api/products/${tea.id}`, { token: owner.token });
    assert.equal(listedTea.response.status, 200);
    assert.equal(listedTea.body.image, 'https://example.test/tea.png');
    assert.deepEqual(listedTea.body.images, [
      'https://example.test/tea.png', 'https://example.test/tea-side.png',
    ]);

    const expandedDescription = '\\'.repeat(1_100_000);
    const expandedBody = JSON.stringify({
      products: [{
        name: 'Expanded JSON', description: expandedDescription,
        sellingPrice: 1, costPrice: 0, quantity: 0,
      }],
    });
    assert.ok(Buffer.byteLength(expandedBody) > 2 * 1024 * 1024);
    const expandedImport = await request(server, '/api/products/bulk', {
      token: owner.token,
      method: 'POST',
      body: expandedBody,
    });
    assert.equal(expandedImport.response.status, 201);
    assert.deepEqual(expandedImport.body, { created: 1 });
    assert.equal(db.prepare('SELECT length(description) AS length FROM products WHERE name = ?')
      .get('Expanded JSON').length, expandedDescription.length);

    const afterImport = counts(businessId);
    const invalid = await request(server, '/api/products/bulk', {
      token: owner.token,
      method: 'POST',
      body: JSON.stringify({
        products: [
          { name: 'Valid row', sellingPrice: 1, costPrice: 0, quantity: 2 },
          { name: 'X', sellingPrice: -1, costPrice: 0, quantity: 0, image: 'javascript:alert(1)' },
          { name: 'Missing required data', sellingPrice: 1, costPrice: 0 },
          { name: 'Fractional quantity', sellingPrice: 1, costPrice: 0, quantity: 1.5 },
        ],
      }),
    });
    assert.equal(invalid.response.status, 400);
    assert.deepEqual(invalid.body.errors.map((error) => error.row), [2, 2, 2, 3, 4]);
    assert.ok(invalid.body.errors.some((error) => error.row === 2 && error.message.startsWith('name:')));
    assert.ok(invalid.body.errors.some((error) => error.row === 2 && error.message.startsWith('sellingPrice:')));
    assert.ok(invalid.body.errors.some((error) => error.row === 2 && error.message.startsWith('image:')));
    assert.ok(invalid.body.errors.some((error) => error.row === 3 && error.message.startsWith('quantity:')));
    assert.ok(invalid.body.errors.some((error) => error.row === 4 && error.message.startsWith('quantity:')));
    assert.ok(invalid.body.errors.every((error) => Object.keys(error).sort().join(',') === 'message,row'));
    assert.deepEqual(counts(businessId), afterImport);

    const tooMany = await request(server, '/api/products/bulk', {
      token: owner.token,
      method: 'POST',
      body: JSON.stringify({ products: Array.from({ length: 501 }, () => ({})) }),
    });
    assert.equal(tooMany.response.status, 400);
    assert.match(tooMany.body.errors[0].message, /maximum of 500/);
    assert.deepEqual(counts(businessId), afterImport);

    const malformedJson = await request(server, '/api/products/bulk', {
      token: owner.token,
      method: 'POST',
      body: '{',
    });
    assert.equal(malformedJson.response.status, 400);
    assert.deepEqual(malformedJson.body, {
      message: 'Invalid JSON payload.',
      errors: [{ row: null, message: 'Request body must contain valid JSON.' }],
    });

    const oversizedJson = await request(server, '/api/products/bulk', {
      token: owner.token,
      method: 'POST',
      body: ' '.repeat(16 * 1024 * 1024 + 1),
    });
    assert.equal(oversizedJson.response.status, 413);
    assert.deepEqual(oversizedJson.body, {
      message: 'Request body too large.',
      errors: [{ row: null, message: 'JSON request body must not exceed 16mb.' }],
    });
    assert.deepEqual(counts(businessId), afterImport);

    const existing = await request(server, '/api/products', {
      token: owner.token,
      method: 'POST',
      body: JSON.stringify({
        name: 'Existing SKU', sku: 'Tenant-SKU', sellingPrice: 1, costPrice: 0, quantity: 0,
      }),
    });
    assert.equal(existing.response.status, 201);
    const otherTenantSameSku = await request(server, '/api/products/bulk', {
      token: otherOwner.token,
      method: 'POST',
      body: JSON.stringify({ products: [{
        name: 'Other Tenant SKU', sku: 'tenant-sku', sellingPrice: 1, costPrice: 0, quantity: 0,
      }] }),
    });
    assert.equal(otherTenantSameSku.response.status, 201);
    assert.deepEqual(otherTenantSameSku.body, { created: 1 });
    assert.equal(db.prepare('SELECT sku FROM products WHERE business_id = ? AND sku = ?')
      .get(otherBusinessId, 'tenant-sku').sku, 'tenant-sku');
    const beforeDuplicates = counts(businessId);
    const duplicates = await request(server, '/api/products/bulk', {
      token: owner.token,
      method: 'POST',
      body: JSON.stringify({
        products: [
          { name: 'Existing collision', sku: 'tEnAnT-sKu', sellingPrice: 1, costPrice: 0, quantity: 0 },
          { name: 'First in-batch', sku: 'Same-Batch', sellingPrice: 1, costPrice: 0, quantity: 0 },
          { name: 'Second in-batch', sku: 'same-batch', sellingPrice: 1, costPrice: 0, quantity: 0 },
        ],
      }),
    });
    assert.equal(duplicates.response.status, 400);
    assert.deepEqual(duplicates.body.errors.map(({ row }) => row), [1, 3]);
    assert.ok(duplicates.body.errors.every((error) => error.message.startsWith('SKU "')));
    assert.ok(duplicates.body.errors.every((error) => Object.keys(error).sort().join(',') === 'message,row'));
    assert.deepEqual(counts(businessId), beforeDuplicates);

    db.prepare('UPDATE plan_catalog SET limits_json=? WHERE id=?')
      .run(JSON.stringify({ branches: 1, products: 3, seats: 2 }), 'basic');
    const beforeQuotaBulk = counts(businessId);
    const overQuotaBulk = await request(server, '/api/products/bulk', {
      token: owner.token,
      method: 'POST',
      body: JSON.stringify({ products: [{
        name: 'Bulk Quota Exceeded', sellingPrice: 1, costPrice: 0, quantity: 0,
      }] }),
    });
    assert.equal(overQuotaBulk.response.status, 403);
    assert.equal(overQuotaBulk.body.code, 'PRODUCT_QUOTA_EXCEEDED');
    assert.deepEqual(counts(businessId), beforeQuotaBulk);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
