'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const databasePath = path.join(os.tmpdir(), `posimara-platform-admin-${process.pid}-${randomUUID()}.db`);
process.env.NODE_ENV = 'test';
process.env.SKIP_DOTENV = '1';
process.env.DATABASE_PATH = databasePath;
process.env.JWT_SECRET = 'isolated-platform-admin-test-secret';
const bcrypt = require('bcryptjs');
const { app, db, generateToken } = require('../server');
const { effectiveFeature } = require('../platform-admin');
const { createFirstPlatformAdmin } = require('../platform-admin-bootstrap');

test.after(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${databasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

test('first platform admin bootstrap validates and stores only a supplied password hash', () => {
  const bootstrapDb = new (require('better-sqlite3'))(':memory:');
  bootstrapDb.exec(`
    CREATE TABLE platform_admins (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL
    )
  `);
  try {
    const passwordHash = bcrypt.hashSync('bootstrap-password', 4);
    const admin = createFirstPlatformAdmin(bootstrapDb, {
      email: ' ADMIN@POSIMARA.SPACE ',
      name: 'IMARA Platform Admin',
      passwordHash,
    });
    assert.equal(admin.email, 'admin@posimara.space');
    assert.equal(bootstrapDb.prepare('SELECT password_hash FROM platform_admins WHERE id = ?').get(admin.id).password_hash, passwordHash);
    assert.throws(() => createFirstPlatformAdmin(bootstrapDb, {
      email: 'second@posimara.space',
      name: 'Second Admin',
      passwordHash,
    }), /first-admin only/);
    assert.throws(() => createFirstPlatformAdmin(bootstrapDb, {
      email: 'invalid',
      name: 'Second Admin',
      passwordHash,
    }), /valid platform admin email/);
    assert.throws(() => createFirstPlatformAdmin(bootstrapDb, {
      email: 'second@posimara.space',
      name: 'Second Admin',
      passwordHash: 'plaintext-password',
    }), /bcrypt password hash/);
  } finally {
    bootstrapDb.close();
  }
});

async function request(server, route, options = {}) {
  const { headers = {}, ...rest } = options;
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
  return { response, body: await response.json().catch(() => null) };
}

test('platform-admin authentication is separate, scoped directories paginate, and entitlement changes are audited/enforced', async () => {
  assert.equal(db.prepare('SELECT version FROM schema_migrations WHERE version=29').get().version, 29);
  const businessA = randomUUID();
  const businessB = randomUUID();
  const userA = randomUUID();
  const branchA = randomUUID();
  const adminId = randomUUID();
  db.prepare('INSERT INTO businesses (id, name, email) VALUES (?, ?, ?)')
    .run(businessA, 'Alpha Platform Test', 'alpha@test.invalid');
  db.prepare('INSERT INTO businesses (id, name, email) VALUES (?, ?, ?)')
    .run(businessB, 'Beta Platform Test', 'beta@test.invalid');
  db.prepare('INSERT INTO business_subscriptions (business_id, plan_id) VALUES (?, ?)')
    .run(businessA, 'basic');
  db.prepare('INSERT INTO business_subscriptions (business_id, plan_id) VALUES (?, ?)')
    .run(businessB, 'basic');
  db.prepare('INSERT INTO branches (id, business_id, name) VALUES (?, ?, ?)')
    .run(branchA, businessA, 'Alpha Main');
  db.prepare(
    `INSERT INTO users (id, business_id, name, email, password_hash, role, status)
     VALUES (?, ?, ?, ?, ?, 'Owner', 'active')`
  ).run(userA, businessA, 'Alpha Owner', `alpha-${userA}@test.invalid`, bcrypt.hashSync('tenant-password', 4));
  const productId = randomUUID();
  const orderId = randomUUID();
  const paymentId = randomUUID();
  const refundId = randomUUID();
  db.prepare('INSERT INTO products (id, business_id, branch_id, name, quantity, min_stock) VALUES (?, ?, ?, ?, ?, ?)')
    .run(productId, businessA, branchA, 'Test product', 4, 5);
  db.prepare(
    `INSERT INTO orders (id, business_id, branch_id, cashier_id, order_number, total, payment_status)
     VALUES (?, ?, ?, ?, ?, ?, 'paid')`
  ).run(orderId, businessA, branchA, userA, `ORD-${orderId}`, 2500);
  db.prepare(
    `INSERT INTO payments (id, business_id, order_id, reference, method, amount, status)
     VALUES (?, ?, ?, ?, 'cash', ?, 'paid')`
  ).run(paymentId, businessA, orderId, `PAY-${paymentId}`, 2500);
  db.prepare(
    `INSERT INTO refunds (id, business_id, order_id, payment_id, amount, reason, status)
     VALUES (?, ?, ?, ?, ?, ?, 'approved')`
  ).run(refundId, businessA, orderId, paymentId, 500, 'Test refund');
  db.prepare(
    'INSERT INTO inventory (id, business_id, product_id, branch_id, quantity, reserved) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(randomUUID(), businessA, productId, branchA, 4, 1);
  db.prepare(
    `INSERT INTO platform_admins (id, email, name, password_hash)
     VALUES (?, ?, ?, ?)`
  ).run(adminId, `admin-${adminId}@test.invalid`, 'Internal Admin', bcrypt.hashSync('platform-password', 4));
  db.prepare(
    'INSERT INTO audit_logs (id, business_id, actor_id, action, details) VALUES (?, ?, ?, ?, ?)'
  ).run(randomUUID(), businessA, userA, 'alpha.test', '{}');
  db.prepare(
    'INSERT INTO audit_logs (id, business_id, actor_id, action, details) VALUES (?, ?, ?, ?, ?)'
  ).run(randomUUID(), businessB, null, 'beta.test', '{}');

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const tenantToken = generateToken(db.prepare('SELECT * FROM users WHERE id = ?').get(userA));
    const blockedTenant = await request(server, '/api/platform/businesses', {
      headers: { Authorization: `Bearer ${tenantToken}` },
    });
    assert.equal(blockedTenant.response.status, 401);
    assert.equal((await request(server, '/api/platform/overview')).response.status, 401);

    const login = await request(server, '/api/platform/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: `admin-${adminId}@test.invalid`, password: 'platform-password' }),
    });
    assert.equal(login.response.status, 200);
    assert.equal(login.body.admin.id, adminId);
    const platformToken = login.body.token;
    const tenantApiDenied = await request(server, '/api/products', {
      headers: { Authorization: `Bearer ${platformToken}` },
    });
    assert.equal(tenantApiDenied.response.status, 401);
    const tenantSubscription = await request(server, '/api/business/subscription', {
      headers: { Authorization: `Bearer ${tenantToken}` },
    });
    assert.equal(tenantSubscription.response.status, 200);
    assert.equal(tenantSubscription.body.planId, 'basic');
    assert.equal(tenantSubscription.body.status, 'active');
    const basicPlans = await request(server, '/api/platform-admin/plans', {
      headers: { Authorization: `Bearer ${platformToken}` },
    });
    assert.deepEqual(basicPlans.body.items.map((plan) => plan.id), ['free', 'basic', 'pro', 'business']);
    assert.deepEqual(basicPlans.body.items.map((plan) => plan.limits), [
      { branches: 1, products: 100, seats: 2 },
      { branches: 1, products: 500, seats: 2 },
      { branches: 3, products: 2000, seats: 10 },
      { branches: 10, products: 10000, seats: 50 },
    ]);

    const basicStaffRoles = await request(server, '/api/staff/roles', {
      headers: { Authorization: `Bearer ${tenantToken}` },
    });
    assert.equal(basicStaffRoles.response.status, 403);
    assert.equal(basicStaffRoles.body.code, 'FEATURE_DISABLED');
    const basicSalesReport = await request(server, '/api/reports/sales', {
      headers: { Authorization: `Bearer ${tenantToken}` },
    });
    assert.equal(basicSalesReport.response.status, 200);
    const basicAdvancedReport = await request(server, '/api/reports/analytics', {
      headers: { Authorization: `Bearer ${tenantToken}` },
    });
    assert.equal(basicAdvancedReport.response.status, 403);
    assert.equal(basicAdvancedReport.body.feature, 'advanced_reports');
    const basicApiKeys = await request(server, '/api/api-keys', {
      headers: { Authorization: `Bearer ${tenantToken}` },
    });
    assert.equal(basicApiKeys.response.status, 403);
    assert.equal(basicApiKeys.body.feature, 'api_keys');
    const basicOffline = await request(server, '/api/offline/status', {
      headers: { Authorization: `Bearer ${tenantToken}` },
    });
    assert.equal(basicOffline.response.status, 200);
    const basicOfflineSync = await request(server, "/api/offline/sync", {
      method: "POST",
      headers: { Authorization: "Bearer " + tenantToken },
      body: JSON.stringify({ clientId: "basic-sync-0001", orders: [] }),
    });
    assert.equal(basicOfflineSync.response.status, 403);
    assert.equal(basicOfflineSync.body.code, "FEATURE_DISABLED");
    assert.equal(basicOfflineSync.body.feature, "offline_sync");
    const basicSeat = await request(server, '/api/staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({
        name: 'Basic Cashier', email: `cashier-${userA}@test.invalid`, password: 'cashier-password',
      }),
    });
    assert.equal(basicSeat.response.status, 201);
    const excessSeat = await request(server, '/api/staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({
        name: 'Extra Cashier', email: `extra-${userA}@test.invalid`, password: 'cashier-password',
      }),
    });
    assert.equal(excessSeat.response.status, 403);
    assert.equal(excessSeat.body.code, 'SEAT_QUOTA_EXCEEDED');

    const directory = await request(server, '/api/platform/businesses?q=Platform%20Test&page=1&limit=1', {
      headers: { Authorization: `Bearer ${platformToken}` },
    });
    assert.equal(directory.response.status, 200);
    assert.equal(directory.body.items.length, 1);
    assert.equal(directory.body.pagination.total, 2);
    assert.equal(directory.body.pagination.page, 1);
    assert.equal(directory.body.pagination.limit, 1);
    const overview = await request(server, '/api/platform/overview', {
      headers: { Authorization: `Bearer ${platformToken}` },
    });
    assert.equal(overview.response.status, 200);
    assert.equal(overview.body.businesses.total, 2);
    assert.equal(typeof overview.body.orders.grossRevenueCents, 'number');
    assert.equal(overview.body.orders.grossRevenueCents, 2500);
    assert.equal(overview.body.payments.paidAmountCents, 2500);
    assert.equal(overview.body.refunds.approvedAmountCents, 500);
    assert.equal(overview.body.inventory.availableUnits, 3);
    const documentedOverview = await request(server, '/api/platform-admin/overview', {
      headers: { Authorization: `Bearer ${platformToken}` },
    });
    assert.equal(documentedOverview.response.status, 200);
    const operations = await request(server, '/api/platform/operations/summary', {
      headers: { Authorization: `Bearer ${platformToken}` },
    });
    assert.equal(operations.body.sales.grossRevenueCents, 2500);
    for (const resource of ['orders', 'payments', 'refunds', 'products', 'inventory']) {
      const directoryResponse = await request(server, `/api/platform/operations/${resource}?page=1&limit=1`, {
        headers: { Authorization: `Bearer ${platformToken}` },
      });
      assert.equal(directoryResponse.response.status, 200);
      assert.equal(directoryResponse.body.pagination.total, 1);
      assert.equal(directoryResponse.body.items.length, 1);
    }
    const subscriptions = await request(server, '/api/platform-admin/subscriptions', {
      headers: { Authorization: `Bearer ${platformToken}` },
    });
    assert.equal(subscriptions.response.status, 200);
    assert.equal(subscriptions.body.pagination.total, 2);
    const assigned = await request(server, `/api/platform-admin/subscriptions/${businessA}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${platformToken}` },
      body: JSON.stringify({ planId: 'pro' }),
    });
    assert.equal(assigned.response.status, 200);
    assert.equal(assigned.body.subscription.planId, 'pro');
    assert.equal(assigned.body.changed, true);
    const repeatedAssignment = await request(server, `/api/platform-admin/subscriptions/${businessA}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${platformToken}` },
      body: JSON.stringify({ planId: 'pro' }),
    });
    assert.equal(repeatedAssignment.body.changed, false);
    const invalidAssignment = await request(server, `/api/platform-admin/subscriptions/${businessA}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${platformToken}` },
      body: JSON.stringify({ planId: 'not-a-plan' }),
    });
    assert.equal(invalidAssignment.response.status, 400);
    assert.equal(invalidAssignment.body.code, 'INVALID_PLAN');

    const secondBranch = await request(server, '/api/branches', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({ name: 'Pro Branch' }),
    });
    assert.equal(secondBranch.response.status, 201);

    db.prepare('UPDATE plan_catalog SET limits_json=? WHERE id=?')
      .run(JSON.stringify({ branches: 1, products: 1, seats: 2 }), 'basic');
    const proProduct = await request(server, '/api/products', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({ name: 'Second Product', sellingPrice: 1, costPrice: 1, quantity: 0 }),
    });
    assert.equal(proProduct.response.status, 201);
    const downgraded = await request(server, `/api/platform-admin/subscriptions/${businessA}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${platformToken}` },
      body: JSON.stringify({ planId: 'basic' }),
    });
    assert.equal(downgraded.response.status, 200);
    const branchQuota = await request(server, '/api/branches', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({ name: 'Over Basic Branch Limit' }),
    });
    assert.equal(branchQuota.response.status, 403);
    assert.equal(branchQuota.body.code, 'BRANCH_QUOTA_EXCEEDED');
    const productQuota = await request(server, '/api/products', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({ name: 'Over Basic Product Limit', sellingPrice: 1, costPrice: 1, quantity: 0 }),
    });
    assert.equal(productQuota.response.status, 403);
    assert.equal(productQuota.body.code, 'PRODUCT_QUOTA_EXCEEDED');
    db.prepare('UPDATE plan_catalog SET limits_json=? WHERE id=?')
      .run(JSON.stringify({ branches: 1, products: 2, seats: 2 }), 'basic');
    db.prepare("UPDATE products SET status='inactive' WHERE id=?").run(productId);
    const fillQuota = await request(server, '/api/products', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({ name: 'Fills Product Quota', sellingPrice: 1, costPrice: 1, quantity: 0 }),
    });
    assert.equal(fillQuota.response.status, 201);
    const reactivate = await request(server, `/api/products/${productId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({ status: 'active' }),
    });
    assert.equal(reactivate.response.status, 403);
    assert.equal(reactivate.body.code, 'PRODUCT_QUOTA_EXCEEDED');
    db.prepare('UPDATE plan_catalog SET limits_json=? WHERE id=?')
      .run(JSON.stringify({ branches: 1, products: 500, seats: 2 }), 'basic');
    const announcements = await request(server, '/api/platform/announcements', {
      headers: { Authorization: `Bearer ${platformToken}` },
    });
    assert.equal(announcements.response.status, 200);
    assert.deepEqual(announcements.body.pagination, { page: 1, limit: 25, total: 0 });

    const activityA = await request(server, `/api/platform/businesses/${businessA}/activity`, {
      headers: { Authorization: `Bearer ${platformToken}` },
    });
    assert.ok(activityA.body.items.some((row) => row.action === 'alpha.test'));
    const activityB = await request(server, `/api/platform/businesses/${businessB}/activity`, {
      headers: { Authorization: `Bearer ${platformToken}` },
    });
    assert.deepEqual(activityB.body.items.map((row) => row.action), ['beta.test']);

    const override = await request(server, '/api/platform/features/products/overrides', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${platformToken}` },
      body: JSON.stringify({
        scope: 'business', scopeId: businessA, enabled: false,
        reason: 'Entitlement suspension for test', expiresAt: null, limits: { maxItems: 25 },
      }),
    });
    assert.equal(override.response.status, 200);
    assert.equal(override.body.enabled, false);
    assert.deepEqual(override.body.limits, { maxItems: 25 });
    const deniedFeature = await request(server, '/api/products', {
      headers: { Authorization: `Bearer ${tenantToken}` },
    });
    assert.equal(deniedFeature.response.status, 403);
    assert.equal(deniedFeature.body.code, 'FEATURE_DISABLED');
    assert.equal(deniedFeature.body.feature, 'products');

    db.prepare(
      `INSERT INTO feature_entitlement_overrides
       (id, feature_key, scope_type, scope_id, enabled, reason, created_by)
       VALUES (?, 'products', 'user', ?, 1, 'user exception', ?)`
    ).run(randomUUID(), userA, adminId);
    assert.equal(effectiveFeature(db, {
      feature: 'products', businessId: businessA, userId: userA, branchId: branchA,
    }).enabled, true);
    db.prepare(
      `INSERT INTO feature_entitlement_overrides
       (id, feature_key, scope_type, scope_id, enabled, reason, created_by)
       VALUES (?, 'products', 'branch', ?, 0, 'branch restriction', ?)`
    ).run(randomUUID(), branchA, adminId);
    assert.equal(effectiveFeature(db, {
      feature: 'products', businessId: businessA, userId: userA, branchId: branchA,
    }).enabled, false);
    db.prepare(
      `UPDATE feature_entitlement_overrides SET expires_at = ?
       WHERE feature_key = 'products' AND scope_type = 'branch' AND scope_id = ?`
    ).run('2000-01-01T00:00:00Z', branchA);
    assert.equal(effectiveFeature(db, {
      feature: 'products', businessId: businessA, userId: userA, branchId: branchA,
    }).enabled, true);

    const audit = await request(server, '/api/platform/audit', {
      headers: { Authorization: `Bearer ${platformToken}` },
    });
    assert.ok(audit.body.items.some((row) => row.action === 'feature.override.updated'));
    assert.ok(audit.body.items.some((row) => row.action === 'business.plan.assigned'));

    const logout = await request(server, '/api/platform/auth/logout', {
      method: 'POST', headers: { Authorization: `Bearer ${platformToken}` },
    });
    assert.equal(logout.body.ok, true);
    assert.equal((await request(server, '/api/platform/auth/session', {
      headers: { Authorization: `Bearer ${platformToken}` },
    })).response.status, 401);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
