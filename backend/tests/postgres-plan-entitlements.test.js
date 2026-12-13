'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolvePostgresEntitlement,
  requirePostgresFeature,
  quotaResponse,
} = require('../postgres-plan-entitlements');

test('PostgreSQL entitlement resolver applies Basic features and returns actionable feature errors', async () => {
  const queries = [];
  const database = {
    async query(sql, values) {
      queries.push({ sql, values });
      return { rows: [{ status: 'active', features_json: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings'] }] };
    },
  };
  assert.deepEqual(await resolvePostgresEntitlement(database, 'tenant-1', 'orders'), {
    enabled: true, source: 'plan',
  });
  assert.deepEqual(await resolvePostgresEntitlement(database, 'tenant-1', 'staff'), {
    enabled: false, source: 'plan',
  });
  assert.equal(queries.length, 2);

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
    message: 'This feature requires a plan that includes staff.',
    code: 'FEATURE_DISABLED',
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
