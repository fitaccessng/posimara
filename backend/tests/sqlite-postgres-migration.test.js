'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const Database = require('better-sqlite3');
const { encryptAccountNumber, decryptAccountNumber } = require('../postgres-payment-routes');
const {
  CONFIRMATION, TABLES, analyzeSource, assertCompleteSource, assertTargetEmpty, migrationCoverage,
  runSqlitePostgresMigration, formatCliError, MigrationUserError, safeIdentifier, main,
} = require('../migrate-sqlite-to-postgres');
const { PLAN_CATALOG } = require('../plan-catalog');

const OLD_KEY = '11'.repeat(32);
const NEW_KEY = '22'.repeat(32);
const ENV = {
  SQLITE_INTEGRATION_ENCRYPTION_KEY: OLD_KEY,
  INTEGRATION_ENCRYPTION_KEY: NEW_KEY,
};

function encryptedJson(value, keyHex) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return JSON.stringify({
    version: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  });
}

function decryptedJson(envelopeText, keyHex) {
  const envelope = JSON.parse(envelopeText);
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), Buffer.from(envelope.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  return JSON.parse(Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8'));
}

const IDS = {
  businesses: 'biz-synthetic',
  users: 'user-synthetic',
  branches: 'branch-synthetic',
  products: 'product-synthetic',
  orders: 'order-synthetic',
  payments: 'payment-synthetic',
  suppliers: 'supplier-synthetic',
  purchases: 'purchase-synthetic',
  integrations: 'integration-synthetic',
  integration_sync_events: 'sync-event-synthetic',
};

function foreignValue(column) {
  if (column === 'business_id') return IDS.businesses;
  if (column === 'user_id' || ['created_by', 'actor_id', 'cashier_id', 'requested_by',
    'resolved_by', 'received_by', 'creator_id', 'revoked_by', 'staff_id'].includes(column)) return IDS.users;
  if (column === 'branch_id' || column === 'from_branch_id' || column === 'to_branch_id') return IDS.branches;
  if (column === 'product_id' || column === 'parent_product_id') return column === 'parent_product_id' ? null : IDS.products;
  if (column === 'order_id') return IDS.orders;
  if (column === 'payment_id') return IDS.payments;
  if (column === 'supplier_id') return IDS.suppliers;
  if (column === 'purchase_id') return IDS.purchases;
  if (column === 'integration_id') return IDS.integrations;
  if (column === 'event_id') return IDS['integration_sync_events'];
  return undefined;
}

function syntheticValue(mapping, column) {
  const foreign = foreignValue(column);
  if (foreign !== undefined) return foreign;
  if (column === 'id') return IDS[mapping.source] || `id-${mapping.source}`;
  if (column === 'version') return '1';
  if (['expires_at', 'provider_checkout_expires_at', 'share_expires_at'].includes(column)
    && ['password_reset_tokens', 'qr_payment_sessions', 'receipts'].includes(mapping.source)) return '1798761600';
  if (column.endsWith('_at')) return '2026-01-01 00:00:00';
  if (column === 'expense_date') return '2026-01-01';
  if (['is_active', 'branch_scope_enabled', 'restock', 'show_tax', 'open_market',
    'provider_checkout_attempted', 'provider_checkout_superseded'].includes(column)) return '1';
  if (['auth_version', 'attempt', 'attempts', 'status_code', 'creator_auth_version',
    'amount', 'total', 'total_cost', 'quantity', 'received_quantity', 'unit_cost',
    'selling_price', 'cost_price', 'min_stock', 'minimum_price', 'maximum_price', 'subtotal', 'discount', 'tax',
    'reserved', 'change', 'fee', 'total_debited', 'available_balance_at_request',
    'share_expires_at'].includes(column)) return '1';
  if (['details', 'setting_value', 'metadata'].includes(column)) {
    return column === 'setting_value' ? '{"enabled":false}' : '{}';
  }
  if (column.endsWith('_json')) return '{}';
  if (column === 'setting_key') return 'tax';
  if (column === 'status') {
    if (mapping.source === 'products' || mapping.source === 'branches'
      || mapping.source === 'staff_members' || mapping.source === 'suppliers') return 'active';
    if (mapping.source === 'integrations') return 'configured';
    if (mapping.source === 'integration_sync_events' || mapping.source === 'qr_payment_sessions') return 'pending';
    if (mapping.source === 'bachs_payout_requests') return 'submitting';
    if (mapping.source === 'support_tickets') return 'open';
    return 'completed';
  }
  if (column === 'payment_status') return 'paid';
  if (column === 'fulfilment_status') return 'completed';
  if (column === 'source') return 'pos';
  if (column === 'role') return 'Owner';
  if (column === 'plan_id') return 'basic';
  if (column === 'assignment_source') return 'manual';
  if (column === 'email' || column.endsWith('_email')) return `${mapping.source}@example.test`;
  if (column === 'password_hash') return 'synthetic-password-hash';
  if (column === 'token_hash' || column.endsWith('_hash')) return 'synthetic-hash';
  if (column === 'credentials_encrypted') return encryptedJson({ accessToken: 'synthetic-secret' }, OLD_KEY);
  if (column === 'account_number_encrypted') {
    return encryptAccountNumber('1234567890', { INTEGRATION_ENCRYPTION_KEY: OLD_KEY });
  }
  if (column === 'account_number_last4') return '7890';
  if (column === 'currency') return 'NGN';
  if (column === 'name' || column === 'business_name') return `Synthetic ${mapping.source}`;
  if (column === 'provider') return 'manual';
  if (column === 'method') return 'cash';
  if (column === 'setting_key') return 'tax';
  if (column === 'show_tax') return '1';
  if (column === 'restock') return '1';
  return `synthetic-${mapping.source}-${column}`;
}

function sourceFixture({
  omitTable = null,
  omitColumn = null,
  extraTable = false,
  seedRows = true,
} = {}) {
  const source = new Database(':memory:');
  source.exec('PRAGMA foreign_keys=ON');
  for (const mapping of TABLES) {
    if (mapping.source === omitTable) continue;
    const columns = mapping.sourceColumns.filter((column) => (
      !(omitColumn && omitColumn.table === mapping.source && omitColumn.column === column)
    ));
    const definitions = columns.map((column) => {
      if (mapping.source === 'businesses' && column === 'id') return '"id" TEXT PRIMARY KEY';
      if (mapping.source === 'users' && column === 'business_id') {
        return `"${column}" TEXT NOT NULL REFERENCES businesses(id)`;
      }
      return `"${column}" TEXT`;
    });
    source.exec(`CREATE TABLE "${mapping.source}" (${definitions.join(',')})`);
  }
  if (extraTable) source.exec('CREATE TABLE future_table (id TEXT)');

  if (seedRows) {
    for (const mapping of TABLES) {
      if (mapping.source === omitTable) continue;
      const columns = mapping.sourceColumns.filter((column) => (
        !(omitColumn && omitColumn.table === mapping.source && omitColumn.column === column)
      ));
      const values = columns.map((column) => syntheticValue(mapping, column));
      const placeholders = columns.map(() => '?').join(',');
      source.prepare(
        `INSERT INTO "${mapping.source}" (${columns.map((column) => `"${column}"`).join(',')}) VALUES (${placeholders})`,
      ).run(...values);
    }
  }
  return source;
}

class SyntheticPostgres {
  constructor({ failOnInsert = null } = {}) {
    this.state = { tables: new Map(), versions: [] };
    this.failOnInsert = failOnInsert;
  }

  async query(sql, values = []) { return this.exec(this.state, sql, values); }

  async transaction(callback) {
    const staged = structuredClone(this.state);
    const result = await callback({ query: (sql, values = []) => this.exec(staged, sql, values) });
    this.state = staged;
    return result;
  }

  async exec(state, sql, values) {
    const q = sql.replace(/\s+/g, ' ').trim();
    const lower = q.toLowerCase();
    if (lower.startsWith('create table')) {
      const match = q.match(/create table(?: if not exists)?\s+([a-z_]+)/i);
      if (match && !state.tables.has(match[1])) state.tables.set(match[1], []);
      return { rows: [], rowCount: 0 };
    }
    if (lower.startsWith('select version from schema_migrations')) {
      return { rows: state.versions.map((version) => ({ version: String(version) })), rowCount: state.versions.length };
    }
    if (lower.startsWith('insert into schema_migrations')) {
      state.versions.push(Number(values[0]));
      state.tables.set('schema_migrations', state.versions.map((version) => ({ version })));
      return { rows: [], rowCount: 1 };
    }
    if (lower.startsWith('select table_schema,table_name from information_schema.tables')) {
      const rows = [...state.tables.keys()].map((table_name) => ({ table_schema: 'public', table_name }));
      return { rows, rowCount: rows.length };
    }
    const countMatch = q.match(/select count\(\*\)::bigint as count from "([^"]+)"\."([^"]+)"/i);
    if (countMatch) {
      const rows = state.tables.get(countMatch[2]) || [];
      return { rows: [{ count: rows.length }], rowCount: 1 };
    }
    if (lower.startsWith('insert into "public".')) {
      const match = q.match(/^insert into "public"\."([^"]+)" \(([^)]+)\) values /i);
      if (!match) throw new Error('Unexpected synthetic INSERT.');
      const table = match[1];
      if (table === this.failOnInsert) throw new Error('synthetic target insert failure');
      const columns = [...match[2].matchAll(/"([^"]+)"/g)].map((item) => item[1]);
      const rows = state.tables.get(table) || [];
      for (let offset = 0; offset < values.length; offset += columns.length) {
        const row = {};
        columns.forEach((column, index) => { row[column] = values[offset + index]; });
        rows.push(row);
      }
      state.tables.set(table, rows);
      return { rows: [], rowCount: values.length / columns.length };
    }
    return { rows: [], rowCount: 0 };
  }
}

test('one-time import covers all 43 application tables and re-encrypts credentials', async () => {
  const source = sourceFixture();
  const database = new SyntheticPostgres();
  try {
    const result = await runSqlitePostgresMigration({
      source, database, confirmation: CONFIRMATION, env: ENV,
    });
    assert.equal(result.ok, true);
    assert.equal(result.rowsCopied, 43);
    assert.equal(result.partial, false);
    assert.equal(result.coverage.migrated.length, 43);
    assert.deepEqual(result.coverage.missingTables, []);
    assert.deepEqual(result.coverage.remainingSourceTables, []);
    assert.deepEqual(result.coverage.missingColumns, []);
    assert.deepEqual(result.coverage.remainingSourceColumns, []);
    assert.equal(database.state.tables.get('sqlite_source_migrations')[0].source_version, '1');
    assert.equal(database.state.tables.get('products')[0].variation_value, 'synthetic-products-variation_value');
    assert.equal(database.state.tables.get('orders')[0].external_order_id, 'synthetic-orders-external_order_id');
    assert.equal(database.state.tables.get('receipts')[0].share_token_hash, 'synthetic-hash');
    assert.equal(database.state.tables.get('business_subscriptions')[0].plan_id, 'basic');

    const settings = database.state.tables.get('business_settings');
    assert.equal(settings.length, 2);
    assert.deepEqual(JSON.parse(settings.find((row) => row.setting_key === 'receipt').setting_value), {
      businessName: 'Synthetic receipt_settings',
      address: 'synthetic-receipt_settings-address',
      phone: 'synthetic-receipt_settings-phone',
      email: 'receipt_settings@example.test',
      header: 'synthetic-receipt_settings-header',
      footer: 'synthetic-receipt_settings-footer',
      showTax: true,
    });

    const migratedBank = database.state.tables.get('business_bank_accounts')[0];
    assert.equal(migratedBank.account_number_encrypted.includes('1234567890'), false);
    assert.equal(decryptAccountNumber(migratedBank.account_number_encrypted, { INTEGRATION_ENCRYPTION_KEY: NEW_KEY }), '1234567890');
    const migratedCredentials = database.state.tables.get('integrations')[0].credentials_encrypted;
    assert.notEqual(migratedCredentials, source.prepare('SELECT credentials_encrypted FROM integrations').get().credentials_encrypted);
    assert.deepEqual(decryptedJson(migratedCredentials, NEW_KEY), { accessToken: 'synthetic-secret' });
    assert.ok(!JSON.stringify(result).includes('1234567890'));
    assert.ok(!JSON.stringify(result).includes('Synthetic users'));
  } finally { source.close(); }
});

test('coverage preflight refuses every missing or unmapped source table and column', () => {
  const missingBusinessSource = sourceFixture({ omitTable: 'businesses', seedRows: false });
  try {
    const plan = analyzeSource(missingBusinessSource, ENV);
    assert.throws(() => assertCompleteSource(plan), /missing tables: businesses/);
  } finally { missingBusinessSource.close(); }

  const missingTableSource = sourceFixture({ omitTable: 'notifications' });
  try {
    const plan = analyzeSource(missingTableSource, ENV);
    assert.throws(() => assertCompleteSource(plan), /missing tables: notifications/);
  } finally { missingTableSource.close(); }

  const missingColumnSource = sourceFixture({
    omitColumn: { table: 'products', column: 'variation_value' },
  });
  try {
    const plan = analyzeSource(missingColumnSource, ENV);
    assert.throws(() => assertCompleteSource(plan), /products\.variation_value/);
  } finally { missingColumnSource.close(); }

  const missingCredentialColumn = sourceFixture({
    omitColumn: { table: 'integrations', column: 'credentials_encrypted' },
  });
  try {
    const plan = analyzeSource(missingCredentialColumn, ENV);
    assert.throws(() => assertCompleteSource(plan), /integrations\.credentials_encrypted/);
  } finally { missingCredentialColumn.close(); }

  const extraTableSource = sourceFixture({ extraTable: true });
  try {
    const plan = analyzeSource(extraTableSource, ENV);
    assert.throws(() => assertCompleteSource(plan), /unsupported tables: future_table/);
  } finally { extraTableSource.close(); }
});

test('migration refuses missing key material, occupied target, and wrong typed confirmation', async () => {
  const source = sourceFixture();
  try {
    const noKeys = new SyntheticPostgres();
    await assert.rejects(runSqlitePostgresMigration({
      source, database: noKeys, confirmation: CONFIRMATION, env: {},
    }), /SQLITE_INTEGRATION_ENCRYPTION_KEY/);
    assert.equal(noKeys.state.versions.length, 0);

    const occupied = new SyntheticPostgres();
    occupied.state.tables.set('businesses', [{ id: 'existing-target-row' }]);
    await assert.rejects(runSqlitePostgresMigration({
      source, database: occupied, confirmation: CONFIRMATION, env: ENV,
    }), /target is not empty/);

    const empty = new SyntheticPostgres();
    await assert.rejects(runSqlitePostgresMigration({
      source, database: empty, confirmation: 'yes', env: ENV,
    }), /Typed migration confirmation is required/);
    assert.equal(empty.state.versions.length, 0);
  } finally { source.close(); }
});

test('SQLite foreign-key violations and target write failures abort without committing imported rows', async () => {
  const orphaned = sourceFixture();
  orphaned.pragma('foreign_keys = OFF');
  orphaned.prepare("UPDATE users SET business_id='missing-business'").run();
  const unusedTarget = new SyntheticPostgres();
  try {
    await assert.rejects(runSqlitePostgresMigration({
      source: orphaned, database: unusedTarget, confirmation: CONFIRMATION, env: ENV,
    }), /foreign-key check failed/);
    assert.equal(unusedTarget.state.versions.length, 0);
  } finally { orphaned.close(); }

  const source = sourceFixture();
  const failingTarget = new SyntheticPostgres({ failOnInsert: 'orders' });
  try {
    await assert.rejects(runSqlitePostgresMigration({
      source, database: failingTarget, confirmation: CONFIRMATION, env: ENV,
    }), /synthetic target insert failure/);
    assert.equal(failingTarget.state.tables.get('businesses').length, 0);
  } finally { source.close(); }
});

test('SQLite-to-PostgreSQL import accepts legacy sources without plans and only allows the canonical seeded target catalog', async () => {
  const legacySource = sourceFixture({ omitTable: 'business_subscriptions' });
  try {
    legacySource.exec('CREATE TABLE plan_catalog (id TEXT PRIMARY KEY)');
    const plan = analyzeSource(legacySource, ENV);
    assertCompleteSource(plan);
    assert.deepEqual(plan.missingTables, []);
    assert.deepEqual(plan.unsupportedTables, []);
  } finally { legacySource.close(); }

  const targetCatalog = [...PLAN_CATALOG].sort((a, b) => a.id.localeCompare(b.id)).map((plan) => ({
    id: plan.id,
    name: plan.name,
    price: plan.price,
    currency: plan.currency,
    billing_interval: plan.interval,
    limits_json: plan.limits,
    features_json: plan.features,
  }));
  const query = async (sql) => {
    if (/SELECT COUNT\(\*\)::bigint AS count FROM "public"\."plan_catalog"/i.test(sql)) {
      return { rows: [{ count: targetCatalog.length }] };
    }
    if (/FROM public\.plan_catalog/i.test(sql)) return { rows: targetCatalog };
    throw new Error('Unexpected catalog validation query');
  };
  await assertTargetEmpty({ query }, [{ table_schema: 'public', table_name: 'plan_catalog' }]);
  await assert.rejects(assertTargetEmpty({
    query: async (sql) => {
      if (/SELECT COUNT\(\*\)::bigint AS count FROM "public"\."plan_catalog"/i.test(sql)) {
        return { rows: [{ count: targetCatalog.length }] };
      }
      if (/FROM public\.plan_catalog/i.test(sql)) {
        return { rows: targetCatalog.map((row) => row.id === 'basic' ? { ...row, price: 999 } : row) };
      }
      throw new Error('Unexpected catalog validation query');
    },
  }, [{ table_schema: 'public', table_name: 'plan_catalog' }]), /target is not empty/);
});

test('coverage plan metadata is values-free and lists source-to-target column mappings', () => {
  const source = sourceFixture();
  try {
    const plan = analyzeSource(source, ENV);
    const coverage = migrationCoverage(plan);
    assert.equal(coverage.migrated.length, TABLES.length);
    assert.deepEqual(
      coverage.migrated.find((entry) => entry.sourceTable === 'schema_migrations').targetColumns,
      ['source_version', 'applied_at'],
    );
    assert.ok(!JSON.stringify(coverage).includes('synthetic'));
  } finally { source.close(); }
});

test('CLI error formatting preserves classified messages and withholds unexpected diagnostics', () => {
  const safe = new MigrationUserError('SOURCE_FILE', 'SQLite source path is inaccessible.');
  assert.equal(formatCliError(safe), 'SOURCE_FILE: SQLite source path is inaccessible.');

  const diagnostic = new Error(
    'failed opening /private/business.db; SQL: SELECT * FROM users; password=hunter2; row=PII',
  );
  const formatted = formatCliError(diagnostic);
  assert.equal(formatted, 'UNEXPECTED: migration stopped; diagnostic details were withheld.');
  for (const secret of ['/private/business.db', 'SELECT *', 'hunter2', 'PII']) {
    assert.ok(!formatted.includes(secret));
  }
});

test('CLI reports a classified source-file error without echoing the supplied path', async () => {
  const originalError = console.error;
  const output = [];
  console.error = (message) => output.push(String(message));
  try {
    const exitCode = await main(['--source', '/private/secret/posimara-business.db'], {});
    assert.equal(exitCode, 1);
  } finally {
    console.error = originalError;
  }
  assert.equal(output.length, 1);
  assert.ok(output[0].includes('SOURCE_FILE: SQLite source path is inaccessible.'));
  assert.ok(!output[0].includes('/private/secret/posimara-business.db'));
});

test('plan and schema errors sanitize unexpected database identifiers', () => {
  const source = sourceFixture();
  try {
    source.exec('CREATE TABLE "/private/credential.db" (secret TEXT)');
    const plan = analyzeSource(source, ENV);
    const output = JSON.stringify({
      sourceTables: plan.tables.map(({ table, rows }) => ({ table: safeIdentifier(table), rows })),
      coverage: migrationCoverage(plan),
    });
    assert.ok(!output.includes('/private/credential.db'));
    assert.throws(() => assertCompleteSource(plan), (error) => {
      const formatted = formatCliError(error);
      assert.ok(!formatted.includes('/private/credential.db'));
      assert.ok(formatted.includes('[unsupported identifier]'));
      return true;
    });
  } finally { source.close(); }
});
