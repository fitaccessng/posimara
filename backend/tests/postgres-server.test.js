'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startPostgresServer } = require('../postgres-server');

function recordingPoolClass({ failHealthCheck = false } = {}) {
  const calls = [];
  class RecordingPool {
    constructor(options) {
      this.options = options;
      this.versions = [];
      this.closed = false;
    }

    on() {}

    async query(text, values) {
      calls.push(text.trim());
      if (text === 'SELECT 1' && failHealthCheck) {
        throw Object.assign(new Error('sensitive connection detail'), { code: '08006' });
      }
      if (text.includes('SELECT version FROM schema_migrations')) {
        return { rows: this.versions.map((version) => ({ version: String(version) })) };
      }
      if (text.includes('INSERT INTO schema_migrations')) {
        this.versions.push(values[0]);
      }
      return { rows: text === 'SELECT 1' ? [{ '?column?': 1 }] : [], rowCount: 1 };
    }

    async connect() {
      return {
        query: async (text, values) => this.query(text, values),
        release() {},
      };
    }

    async end() {
      this.closed = true;
    }
  }
  return { RecordingPool, calls };
}

const syntheticEnvironment = {
  DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:5432/posimara_test',
  JWT_SECRET: 'synthetic-local-test-jwt-secret',
  NODE_ENV: 'test',
};

test('PostgreSQL server verifies connectivity and applies the application migration before startup', async () => {
  const { RecordingPool, calls } = recordingPoolClass();
  const started = await startPostgresServer({
    env: syntheticEnvironment,
    PoolClass: RecordingPool,
    listen: false,
    logger: { info() {} },
  });
  try {
    assert.ok(calls.includes('SELECT 1'));
    assert.ok(calls.some((sql) => sql.includes('CREATE TABLE businesses')));
    assert.ok(calls.some((sql) => sql.includes('CREATE TABLE users')));
    assert.ok(calls.some((sql) => sql.includes('CREATE TABLE audit_logs')));
    for (const table of ['branches', 'staff_branch_assignments', 'categories', 'products', 'inventory', 'orders', 'order_items', 'payments', 'receipts', 'business_settings', 'suppliers', 'purchases', 'purchase_items', 'refunds', 'refund_items', 'business_bank_accounts', 'payment_webhook_events', 'expenses', 'stock_transfers', 'offline_sync_events', 'integrations', 'password_reset_tokens', 'contact_submissions', 'integration_webhook_events', 'integration_external_mappings', 'integration_sync_events', 'integration_sync_attempts', 'qr_payment_sessions', 'bachs_business_accounts', 'bachs_webhook_events', 'bachs_payout_requests', 'notifications', 'support_tickets', 'system_announcements', 'api_keys', 'sqlite_source_migrations']) {
      assert.ok(calls.some((sql) => sql.includes(`CREATE TABLE ${table}`)), `missing ${table} schema`);
    }
    assert.ok(calls.some((sql) => sql.includes('CREATE INDEX customers_business_created_idx')));
    assert.ok(calls.some((sql) => sql.includes('CREATE INDEX refunds_payment_status_idx')));
    assert.ok(calls.some((sql) => sql.includes('CREATE INDEX business_bank_accounts_business_created_idx')));
    assert.ok(calls.some((sql) => sql.includes('ADD COLUMN IF NOT EXISTS updated_at')));
    assert.ok(calls.some((sql) => sql.includes('INSERT INTO bachs_business_accounts (business_id,status,idempotency_key)')));
    assert.ok(calls.some((sql) => sql.includes('CREATE TABLE plan_catalog')));
    assert.ok(calls.some((sql) => sql.includes('CREATE TABLE business_subscriptions')));
    assert.ok(calls.some((sql) => sql.includes('CREATE TABLE subscription_purchases')));
    assert.ok(calls.some((sql) => sql.includes('PIM_QUOTA:')));
    assert.equal(calls.filter((sql) => sql.includes('INSERT INTO schema_migrations')).length, 15);
  } finally {
    await started.close();
  }
});

test('PostgreSQL startup refuses missing configuration and closes a failed pool', async () => {
  await assert.rejects(startPostgresServer({
    env: { JWT_SECRET: 'synthetic-local-test-jwt-secret' },
    listen: false,
  }), /DATABASE_URL is required/);

  const { RecordingPool } = recordingPoolClass({ failHealthCheck: true });
  await assert.rejects(startPostgresServer({
    env: syntheticEnvironment,
    PoolClass: RecordingPool,
    listen: false,
  }), (error) => {
    assert.equal(error.code, '08006');
    assert.doesNotMatch(error.message, /sensitive|127\.0\.0\.1/);
    return true;
  });
});
