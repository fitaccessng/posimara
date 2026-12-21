'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolvePostgresEntitlement,
  requirePostgresFeature,
  quotaResponse,
} = require('../postgres-plan-entitlements');

test('PostgreSQL entitlement resolver requires an active subscription before feature checks', async () => {
  const queries = [];
  let subscription = {
    status: 'active', price: 5,
    features_json: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings'],
  };
  const database = {
    async query(sql, values) {
      queries.push({ sql, values });
      return { rows: subscription ? [{ ...subscription }] : [] };
    },
  };
  assert.deepEqual(await resolvePostgresEntitlement(database, 'tenant-1', 'orders'), {
    enabled: true, source: 'plan',
  });
  assert.deepEqual(await resolvePostgresEntitlement(database, 'tenant-1', 'staff'), {
    enabled: false, source: 'plan',
  });
  assert.equal(queries.length, 2);

  subscription = { ...subscription, status: 'suspended' };
  assert.deepEqual(await resolvePostgresEntitlement(database, 'tenant-1', 'orders'), {
    enabled: false, source: 'subscription',
  });
  subscription = { ...subscription, status: 'active', price: 0 };
  assert.deepEqual(await resolvePostgresEntitlement(database, 'tenant-1', 'orders'), {
    enabled: true, source: 'plan',
  });
  assert.deepEqual(await resolvePostgresEntitlement(database, 'tenant-1', 'staff'), {
    enabled: false, source: 'plan',
  });
  subscription = null;
  assert.deepEqual(await resolvePostgresEntitlement(database, 'tenant-1', 'orders'), {
    enabled: false, source: 'subscription',
  });

  subscription = { status: 'suspended', price: 5, features_json: ['orders'] };
  const response = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  let nextCalled = false;
  await requirePostgresFeature(database, 'staff')(
    { user: { business_id: 'tenant-1' } }, response, () => { nextCalled = true; },
  );
  assert.equal(nextCalled, false);
  assert.equal(response.statusCode, 403);
  assert.deepEqual(response.body, {
    message: 'An active plan is required to use business features.',
    code: 'SUBSCRIPTION_REQUIRED',
    feature: 'staff',
  });
});

test('PostgreSQL quota errors map trigger details to stable 403 responses', () => {
  const response = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  assert.equal(quotaResponse(response, new Error('PIM_QUOTA:products')), response);
  assert.equal(response.statusCode, 403);
  assert.equal(response.body.code, 'PRODUCT_QUOTA_EXCEEDED');
  assert.equal(response.body.quota, 'products');
});
