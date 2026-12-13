'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');
const Database = require('better-sqlite3');
const { createPostgresDatabase } = require('./postgres-database');
const { runPostgresMigrations } = require('./postgres-migrations');
const { APPLICATION_MIGRATIONS } = require('./postgres-application-migrations');
const { PLAN_CATALOG } = require('./plan-catalog');
const {
  createCipheriv, createDecipheriv, randomBytes,
} = require('node:crypto');

const CONFIRMATION = 'MIGRATE POSIMARA SQLITE TO POSTGRES';
const TARGET_ADVISORY_LOCK_ID = 1886214754;
const INSERT_BATCH_SIZE = 250;

class MigrationUserError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MigrationUserError';
    this.code = code;
  }
}

function migrationError(code, message) {
  return new MigrationUserError(code, message);
}

function formatCliError(error) {
  if (error instanceof MigrationUserError) {
    return `${error.code}: ${error.message}`;
  }
  return 'UNEXPECTED: migration stopped; diagnostic details were withheld.';
}

function safeIdentifier(value) {
  const identifier = String(value);
  return /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(identifier)
    ? identifier : '[unsupported identifier]';
}

const table = (source, columns, routes, target = source) => {
  const fields = columns.split(' ');
  return { source, target, sourceColumns: fields, columns: fields, routes };
};

const TABLES = [
  table('businesses', 'id name email phone currency timezone created_at updated_at address logo_data_url', ['business.profile', 'auth.register']),
  {
    source: 'business_subscriptions',
    target: 'business_subscriptions',
    sourceColumns: ['business_id', 'plan_id', 'status', 'assignment_source', 'assigned_by', 'created_at', 'updated_at'],
    columns: ['business_id', 'plan_id', 'status', 'assignment_source', 'assigned_by', 'created_at', 'updated_at'],
    routes: ['manual plan assignments'],
    optional: true,
  },
  table('users', 'id business_id name email password_hash role status created_at updated_at auth_version', ['auth', 'staff']),
  table('branches', 'id business_id name address is_active created_at updated_at phone email contact_name', ['branches', 'checkout']),
  table('categories', 'id business_id name created_at updated_at', ['categories']),
  table('products', 'id business_id branch_id name description sku barcode category image selling_price cost_price quantity min_stock status created_at updated_at parent_product_id variation_type variation_value variation_type2 variation_value2 open_market minimum_price maximum_price', ['products', 'checkout', 'inventory']),
  table('staff_members', 'id business_id user_id role status created_by created_at updated_at branch_scope_enabled', ['staff', 'authorization']),
  table('audit_logs', 'id business_id actor_id action details created_at', ['audit']),
  table('customers', 'id business_id name phone email address notes created_at updated_at', ['customers']),
  table('orders', 'id business_id branch_id cashier_id customer_id order_number source subtotal discount tax total payment_status fulfilment_status created_at updated_at website_integration_id external_order_id external_customer_id external_payment_status external_fulfilment_status website_stock_state external_customer_name external_customer_email', ['orders', 'reports.sales']),
  table('order_items', 'id order_id product_id product_name quantity unit_price total created_at unit_cost', ['orders', 'reports.products']),
  table('payments', 'id business_id order_id reference provider method amount status external_reference created_at updated_at', ['payments', 'reports.payments']),
  table('receipts', 'id business_id order_id receipt_number payment_reference pdf_url created_at share_token_hash share_expires_at', ['payment details', 'receipt sharing']),
  table('refunds', 'id business_id order_id payment_id amount reason status created_at updated_at requested_by resolved_by', ['returns', 'reports.refunds']),
  table('refund_items', 'id refund_id product_id quantity created_at restock', ['returns', 'inventory']),
  table('inventory', 'id business_id product_id branch_id quantity reserved created_at updated_at', ['inventory', 'checkout']),
  table('inventory_movements', 'id business_id product_id branch_id change reason created_by note created_at', ['inventory history', 'audit']),
  {
    source: 'schema_migrations',
    target: 'sqlite_source_migrations',
    sourceColumns: ['version', 'applied_at'],
    columns: ['source_version', 'applied_at'],
    routes: ['SQLite source schema metadata'],
  },
  table('business_settings', 'business_id setting_key setting_value updated_at', ['settings', 'checkout']),
  table('receipt_settings', 'business_id business_name address phone email header footer show_tax updated_at', ['settings.receipt']),
  table('expenses', 'id business_id branch_id created_by description category amount expense_date created_at', ['expenses', 'reports']),
  table('stock_transfers', 'id business_id product_id from_branch_id to_branch_id quantity status note created_by created_at', ['inventory transfers']),
  table('offline_sync_events', 'id business_id user_id client_id payload_hash response_json created_at', ['offline sync']),
  table('integrations', 'id business_id provider status metadata updated_at credentials_encrypted', ['integrations']),
  table('password_reset_tokens', 'id user_id token_hash expires_at created_at', ['password reset']),
  table('contact_submissions', 'id name email topic message status created_at', ['contact submissions']),
  table('suppliers', 'id business_id name contact_name email phone address notes status created_at updated_at', ['suppliers', 'purchases']),
  table('purchases', 'id business_id supplier_id branch_id status total_cost notes created_by received_by received_at created_at updated_at', ['purchases']),
  table('purchase_items', 'id purchase_id product_id product_name quantity received_quantity unit_cost created_at', ['purchases']),
  table('integration_webhook_events', 'id business_id integration_id event_id payload_hash created_at', ['integration webhooks']),
  table('integration_external_mappings', 'id business_id integration_id object_type external_id local_id created_at updated_at external_variant_id inventory_item_id', ['integration mappings']),
  table('integration_sync_events', 'id business_id integration_id event_type entity_type entity_id status attempts next_attempt_at last_error created_at updated_at', ['integration sync']),
  table('integration_sync_attempts', 'id event_id attempt result error_code status_code created_at', ['integration sync']),
  table('qr_payment_sessions', 'id business_id branch_id order_id payment_id token_hash status expires_at created_at updated_at provider_checkout_id provider_checkout_url provider_checkout_attempted provider_payment_status provider_collection_status provider_checkout_expires_at provider_checkout_superseded', ['QR payment sessions']),
  table('bachs_business_accounts', 'business_id account_id status idempotency_key capabilities_json attempts next_attempt_at last_error_code updated_at onboarding_status', ['Bachs merchant accounts']),
  table('bachs_webhook_events', 'event_id payload_hash event_type received_at', ['Bachs webhooks']),
  table('bachs_payout_requests', 'id business_id account_id request_id request_hash idempotency_key reference destination_id amount currency available_balance_at_request status provider_payout_id provider_status fee total_debited last_error_code created_at updated_at', ['Bachs payouts']),
  table('staff_branch_assignments', 'business_id user_id branch_id created_at', ['staff branch scoping']),
  table('notifications', 'id business_id user_id category type title message resource_type resource_id dedupe_key read_at dismissed_at created_at', ['notifications']),
  table('support_tickets', 'id business_id user_id subject message status staff_response created_at updated_at', ['support']),
  table('system_announcements', 'id business_id title message severity expires_at created_by created_at', ['announcements']),
  table('api_keys', 'id business_id creator_id name token_hash creator_role permissions_hash creator_auth_version created_at expires_at last_used_at revoked_at revoked_by revocation_reason prefix', ['API keys']),
  table('business_bank_accounts', 'id business_id bank_name account_name account_number_encrypted account_number_last4 currency is_active created_at updated_at', ['settings.bank-accounts', 'payments.transfer-destinations']),
];

function quoteIdentifier(identifier) {
  return `"${String(identifier).replaceAll('"', '""')}"`;
}

function quoteQualified(schema, table) {
  return `${quoteIdentifier(schema)}.${quoteIdentifier(table)}`;
}

function parseJson(value, fallback, strict = false) {
  if (value === null || value === undefined || value === '') return fallback;
  try { return JSON.parse(value); } catch {
    if (strict) throw migrationError('SOURCE_DATA', 'A source JSON setting is invalid; its value was withheld.');
    return value;
  }
}

function toBoolean(value, fallback = false) {
  if (value === null || value === undefined) return fallback;
  if (value === true || value === 1 || value === '1') return true;
  if (value === false || value === 0 || value === '0') return false;
  throw migrationError('SOURCE_DATA', 'A source boolean field has an unsupported value.');
}

function timestampUtc(value) {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'string' || value.trim() === '') {
    throw migrationError('SOURCE_DATA', 'A source timestamp has an unsupported value.');
  }
  const text = value.trim();
  const utcText = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text)
    ? `${text.replace(' ', 'T')}Z` : text;
  const date = new Date(utcText);
  if (Number.isNaN(date.valueOf())) throw migrationError('SOURCE_DATA', 'A source timestamp is invalid.');
  return date.toISOString();
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw migrationError('SOURCE_DATA', 'A source date has an unsupported value.');
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw migrationError('SOURCE_DATA', 'A source date is invalid.');
  }
  return value;
}

function cryptoKey(env, keyName) {
  const value = env[keyName];
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) {
    throw migrationError('ENCRYPTION_CONFIG', `Set ${keyName} in the process environment to migrate encrypted data.`);
  }
  return Buffer.from(value, 'hex');
}

function decryptEncryptedJson(encrypted, key) {
  try {
    const envelope = JSON.parse(encrypted);
    if (envelope.version !== 1) throw migrationError('ENCRYPTION_DATA', 'Unsupported encrypted data version.');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    return JSON.parse(plaintext);
  } catch {
    throw migrationError('ENCRYPTION_DATA', 'Encrypted source data could not be decrypted with the supplied source key.');
  }
}

function encryptJson(value, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return JSON.stringify({
    version: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  });
}

const TIMESTAMP_COLUMNS = {
  businesses: ['created_at', 'updated_at'],
  business_subscriptions: ['created_at', 'updated_at'],
  users: ['created_at', 'updated_at'],
  branches: ['created_at', 'updated_at'],
  categories: ['created_at', 'updated_at'],
  products: ['created_at', 'updated_at'],
  staff_members: ['created_at', 'updated_at'],
  audit_logs: ['created_at'],
  customers: ['created_at', 'updated_at'],
  orders: ['created_at', 'updated_at'],
  order_items: ['created_at'],
  payments: ['created_at', 'updated_at'],
  receipts: ['created_at'],
  refunds: ['created_at', 'updated_at'],
  refund_items: ['created_at'],
  inventory: ['created_at', 'updated_at'],
  inventory_movements: ['created_at'],
  schema_migrations: ['applied_at'],
  business_settings: ['updated_at'],
  receipt_settings: ['updated_at'],
  expenses: ['created_at'],
  stock_transfers: ['created_at'],
  offline_sync_events: ['created_at'],
  integrations: ['updated_at'],
  password_reset_tokens: ['created_at'],
  contact_submissions: ['created_at'],
  suppliers: ['created_at', 'updated_at'],
  purchases: ['received_at', 'created_at', 'updated_at'],
  purchase_items: ['created_at'],
  integration_webhook_events: ['created_at'],
  integration_external_mappings: ['created_at', 'updated_at'],
  integration_sync_events: ['next_attempt_at', 'created_at', 'updated_at'],
  integration_sync_attempts: ['created_at'],
  qr_payment_sessions: ['created_at', 'updated_at'],
  bachs_business_accounts: ['next_attempt_at', 'updated_at'],
  bachs_webhook_events: ['received_at'],
  bachs_payout_requests: ['created_at', 'updated_at'],
  staff_branch_assignments: ['created_at'],
  notifications: ['read_at', 'dismissed_at', 'created_at'],
  support_tickets: ['created_at', 'updated_at'],
  system_announcements: ['expires_at', 'created_at'],
  api_keys: ['created_at', 'expires_at', 'last_used_at', 'revoked_at'],
  business_bank_accounts: ['created_at', 'updated_at'],
};

function normalizedRow(table, row, env) {
  const value = { ...row };
  for (const column of TIMESTAMP_COLUMNS[table] || []) {
    if (Object.hasOwn(value, column)) value[column] = timestampUtc(value[column]);
  }
  if (table === 'businesses') {
    value.phone ??= '';
    value.address ??= '';
    value.currency ??= 'NGN';
    value.timezone ??= 'Africa/Lagos';
  }
  if (table === 'users') value.auth_version ??= 0;
  if (table === 'branches') {
    value.contact_name ??= '';
    value.phone ??= '';
    value.email ??= '';
    value.is_active = toBoolean(value.is_active, true);
  }
  if (table === 'staff_members') {
    value.branch_scope_enabled = toBoolean(value.branch_scope_enabled, false);
  }
  if (table === 'products') {
    value.description ??= '';
    value.sku ??= '';
    value.barcode ??= '';
    value.category ??= 'General';
    value.image ??= '';
    value.min_stock ??= 5;
    value.status ??= 'active';
    value.open_market = toBoolean(value.open_market, false);
    value.minimum_price ??= 0;
    value.maximum_price ??= 0;
  }
  if (table === 'audit_logs') value.details = JSON.stringify(parseJson(value.details, {}));
  if (table === 'business_settings') value.setting_value = JSON.stringify(parseJson(value.setting_value, null, true));
  if (table === 'suppliers') {
    for (const column of ['contact_name', 'email', 'phone', 'address', 'notes']) value[column] ??= '';
    value.status ??= 'active';
  }
  if (table === 'purchases') value.notes ??= '';
  if (table === 'receipt_settings') value.show_tax = toBoolean(value.show_tax, true);
  if (table === 'integrations') {
    value.status ??= 'disconnected';
    value.metadata ??= '{}';
  }
  if (table === 'business_bank_accounts') {
    const sourceKey = cryptoKey(env, 'SQLITE_INTEGRATION_ENCRYPTION_KEY');
    const destinationKey = cryptoKey(env, 'INTEGRATION_ENCRYPTION_KEY');
    const plaintext = decryptEncryptedJson(value.account_number_encrypted, sourceKey);
    if (!plaintext || typeof plaintext.accountNumber !== 'string') {
      throw migrationError('ENCRYPTION_DATA', 'Encrypted source bank-account data has an invalid shape.');
    }
    value.account_number_encrypted = encryptJson(plaintext, destinationKey);
    value.is_active = toBoolean(value.is_active, true);
  }
  if (table === 'integrations' && value.credentials_encrypted) {
    const sourceKey = cryptoKey(env, 'SQLITE_INTEGRATION_ENCRYPTION_KEY');
    const destinationKey = cryptoKey(env, 'INTEGRATION_ENCRYPTION_KEY');
    value.credentials_encrypted = encryptJson(
      decryptEncryptedJson(value.credentials_encrypted, sourceKey),
      destinationKey,
    );
  }
  if (table === 'expenses') value.expense_date = validDate(value.expense_date);
  if (table === 'refund_items') value.restock = toBoolean(value.restock, false);
  if (table === 'qr_payment_sessions') {
    value.provider_checkout_attempted = toBoolean(value.provider_checkout_attempted, false);
    value.provider_checkout_superseded = toBoolean(value.provider_checkout_superseded, false);
  }
  if (table === 'schema_migrations') {
    value.source_version = value.version;
    delete value.version;
  }
  return value;
}

function receiptSettingRow(row) {
  return {
    business_id: row.business_id,
    setting_key: 'receipt',
    setting_value: JSON.stringify({
      businessName: row.business_name,
      address: row.address || '',
      phone: row.phone || '',
      email: row.email || '',
      header: row.header || '',
      footer: row.footer || '',
      showTax: toBoolean(row.show_tax, true),
    }),
    updated_at: timestampUtc(row.updated_at),
  };
}

function sourceTableNames(source) {
  return source.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  ).all().map((row) => row.name);
}

function sourceColumns(source, table) {
  return source.prepare(`PRAGMA table_info(${quoteIdentifier(table)})`).all().map((row) => row.name);
}

function sourceRowCount(source, table, where = null, params = []) {
  const sql = `SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}${where ? ` WHERE ${where}` : ''}`;
  return Number(source.prepare(sql).get(...params).count);
}

function analyzeSource(source, env = process.env) {
  const integrity = source.pragma('integrity_check');
  if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
    throw migrationError('SOURCE_VALIDATION', 'SQLite integrity check failed; source data was not migrated.');
  }
  const fkErrors = source.pragma('foreign_key_check');
  if (fkErrors.length) throw migrationError('SOURCE_VALIDATION', 'SQLite foreign-key check failed; source data was not migrated.');
  const names = sourceTableNames(source);
  const present = new Set(names);
  const rowsByTable = new Map(names.map((table) => [table, sourceRowCount(source, table)]));
  if (present.has('businesses') && !rowsByTable.get('businesses')) {
    throw migrationError('SOURCE_VALIDATION', 'The SQLite source contains no business rows.');
  }
  // The target migration seeds this static catalog from the canonical code
  // definition. It is intentionally not copied from SQLite.
  const mappedNames = new Set([...TABLES.map((mapping) => mapping.source), 'plan_catalog']);
  const columnsByTable = new Map();
  const missingColumns = [];
  const extraColumns = [];
  for (const mapping of TABLES) {
    if (!present.has(mapping.source)) continue;
    const available = sourceColumns(source, mapping.source);
    columnsByTable.set(mapping.source, available);
    const expected = new Set(mapping.sourceColumns);
    for (const column of mapping.sourceColumns) {
      if (!available.includes(column)) missingColumns.push({ table: mapping.source, column });
    }
    for (const column of available) {
      if (!expected.has(column)) extraColumns.push({ table: mapping.source, column });
    }
  }
  const missingTables = TABLES
    .filter((mapping) => !mapping.optional)
    .map((mapping) => mapping.source)
    .filter((name) => !present.has(name));
  const unsupportedTables = names
    .filter((name) => !mappedNames.has(name))
    .map((table) => ({ table, rows: rowsByTable.get(table) }));
  let receiptSettingConflicts = 0;
  const bankRows = rowsByTable.get('business_bank_accounts') || 0;
  const encryptedIntegrationRows = columnsByTable.get('integrations')?.includes('credentials_encrypted')
    ? sourceRowCount(source, 'integrations', 'credentials_encrypted IS NOT NULL') : 0;
  const canCheckReceiptConflicts = columnsByTable.get('receipt_settings')?.includes('business_id')
    && ['business_id', 'setting_key'].every((column) => columnsByTable.get('business_settings')?.includes(column));
  if (canCheckReceiptConflicts) {
    const conflicts = source.prepare(
      `SELECT COUNT(*) AS count FROM receipt_settings r
       JOIN business_settings s ON s.business_id=r.business_id AND s.setting_key='receipt'`,
    ).get();
    receiptSettingConflicts = Number(conflicts.count);
  }
  return {
    tables: names.map((table) => ({ table, rows: rowsByTable.get(table) })),
    rowsByTable,
    present,
    missingTables,
    unsupportedTables,
    missingColumns,
    extraColumns,
    receiptSettingConflicts,
    bankRows,
    encryptedIntegrationRows,
    columnsByTable,
    env,
  };
}

function assertCompleteSource(plan) {
  const issues = [];
  if (plan.missingTables.length) {
    issues.push(`missing tables: ${plan.missingTables.map(safeIdentifier).join(', ')}`);
  }
  if (plan.unsupportedTables.length) {
    issues.push(`unsupported tables: ${plan.unsupportedTables.map(({ table, rows }) => `${safeIdentifier(table)} (${rows} rows)`).join(', ')}`);
  }
  if (plan.missingColumns.length) {
    issues.push(`missing columns: ${plan.missingColumns.map(({ table, column }) => `${safeIdentifier(table)}.${safeIdentifier(column)}`).join(', ')}`);
  }
  if (plan.extraColumns.length) {
    issues.push(`unmapped columns: ${plan.extraColumns.map(({ table, column }) => `${safeIdentifier(table)}.${safeIdentifier(column)}`).join(', ')}`);
  }
  if (plan.receiptSettingConflicts) issues.push('receipt settings collide with a generic setting');
  if (issues.length) {
    throw migrationError('SOURCE_SCHEMA', `SQLite source is not fully covered; migration refused (${issues.join('; ')}).`);
  }
}

function assertEncryptionKeys(plan, env) {
  if (!plan.bankRows && !plan.encryptedIntegrationRows) return;
  cryptoKey(env, 'SQLITE_INTEGRATION_ENCRYPTION_KEY');
  cryptoKey(env, 'INTEGRATION_ENCRYPTION_KEY');
}

function migrationCoverage(plan) {
  return {
    migrated: TABLES.map((mapping) => ({
      sourceTable: safeIdentifier(mapping.source),
      targetTable: safeIdentifier(mapping.target),
      rows: plan.rowsByTable.get(mapping.source) || 0,
      routes: mapping.routes,
      sourceColumns: (plan.columnsByTable.get(mapping.source) || []).map(safeIdentifier),
      mappedSourceColumns: mapping.sourceColumns.map(safeIdentifier),
      targetColumns: mapping.columns.map(safeIdentifier),
    })),
    missingTables: plan.missingTables.map(safeIdentifier),
    remainingSourceTables: plan.unsupportedTables.map(({ table, rows }) => ({
      table: safeIdentifier(table),
      rows,
    })),
    missingColumns: plan.missingColumns.map(({ table, column }) => ({
      table: safeIdentifier(table),
      column: safeIdentifier(column),
    })),
    remainingSourceColumns: plan.extraColumns.map(({ table, column }) => ({
      table: safeIdentifier(table),
      column: safeIdentifier(column),
    })),
  };
}

function prepareInsert(table, columns, rows) {
  const identifier = quoteQualified('public', table);
  const columnSql = columns.map(quoteIdentifier).join(',');
  const values = [];
  const tuples = rows.map((row) => {
    const parameters = columns.map((column) => {
      values.push(row[column] === undefined ? null : row[column]);
      return `$${values.length}`;
    });
    return `(${parameters.join(',')})`;
  });
  return { sql: `INSERT INTO ${identifier} (${columnSql}) VALUES ${tuples.join(',')}`, values };
}

async function insertRows(tx, targetTable, columns, rows) {
  for (let offset = 0; offset < rows.length; offset += INSERT_BATCH_SIZE) {
    const batch = rows.slice(offset, offset + INSERT_BATCH_SIZE);
    const statement = prepareInsert(targetTable, columns, batch);
    await tx.query(statement.sql, statement.values);
  }
}

function sqliteRows(source, table, columns) {
  return source.prepare(`SELECT * FROM ${quoteIdentifier(table)}`).iterate();
}

async function importTable(source, tx, mapping, plan) {
  if (!plan.present.has(mapping.source)) return 0;
  const batch = [];
  let receiptBatch = [];
  let inserted = 0;
  for (const sourceRow of sqliteRows(source, mapping.source)) {
    const row = normalizedRow(mapping.source, sourceRow, plan.env);
    batch.push(row);
    if (mapping.source === 'receipt_settings') {
      receiptBatch.push(receiptSettingRow(row));
      if (receiptBatch.length === INSERT_BATCH_SIZE) {
        await insertRows(
          tx,
          'business_settings',
          ['business_id', 'setting_key', 'setting_value', 'updated_at'],
          receiptBatch,
        );
        receiptBatch = [];
      }
    }
    if (batch.length === INSERT_BATCH_SIZE) {
      await insertRows(tx, mapping.target, mapping.columns, batch);
      inserted += batch.length;
      batch.length = 0;
    }
  }
  if (batch.length) {
    await insertRows(tx, mapping.target, mapping.columns, batch);
    inserted += batch.length;
  }
  if (receiptBatch.length) {
    await insertRows(
      tx,
      'business_settings',
      ['business_id', 'setting_key', 'setting_value', 'updated_at'],
      receiptBatch,
    );
  }
  return inserted;
}

async function listTargetTables(tx) {
  const result = await tx.query(
    `SELECT table_schema,table_name FROM information_schema.tables
     WHERE table_schema NOT IN ('pg_catalog','information_schema') AND table_type='BASE TABLE'
     ORDER BY table_schema,table_name`,
  );
  return result.rows;
}

async function targetTableCount(tx, schema, table) {
  const result = await tx.query(`SELECT COUNT(*)::bigint AS count FROM ${quoteQualified(schema, table)}`);
  return Number(result.rows[0].count);
}

async function assertTargetEmpty(tx, tables) {
  const occupied = [];
  for (const { table_schema: schema, table_name: table } of tables) {
    const count = await targetTableCount(tx, schema, table);
    if (!count || (schema === 'public' && table === 'schema_migrations')) continue;
    if (schema === 'public' && table === 'plan_catalog' && count === PLAN_CATALOG.length) {
      const result = await tx.query(
        `SELECT id,name,price,currency,billing_interval,limits_json,features_json
         FROM public.plan_catalog ORDER BY id`,
      );
      const actual = result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        price: Number(row.price),
        currency: row.currency,
        interval: row.billing_interval,
        limits: typeof row.limits_json === 'string' ? JSON.parse(row.limits_json) : row.limits_json,
        features: typeof row.features_json === 'string' ? JSON.parse(row.features_json) : row.features_json,
      }));
      const expected = [...PLAN_CATALOG].sort((a, b) => a.id.localeCompare(b.id)).map((plan) => ({
        id: plan.id,
        name: plan.name,
        price: plan.price,
        currency: plan.currency,
        interval: plan.interval,
        limits: plan.limits,
        features: plan.features,
      }));
      if (JSON.stringify(actual) === JSON.stringify(expected)) continue;
    }
    occupied.push({ table, rows: count });
  }
  if (occupied.length) {
    throw migrationError(
      'TARGET_NOT_EMPTY',
      `PostgreSQL target is not empty (${occupied.map((item) => safeIdentifier(item.table)).join(', ')}); migration refused.`,
    );
  }
}

async function preflightTarget(database) {
  const tables = await listTargetTables(database);
  await assertTargetEmpty(database, tables);
  return tables;
}

async function runSqlitePostgresMigration({
  source,
  database,
  confirmation,
  env = process.env,
} = {}) {
  if (!source || typeof source.prepare !== 'function' || typeof source.exec !== 'function') {
    throw migrationError('SOURCE_REQUIRED', 'An opened SQLite source is required.');
  }
  if (!database || typeof database.query !== 'function' || typeof database.transaction !== 'function') {
    throw migrationError('TARGET_REQUIRED', 'A PostgreSQL database is required.');
  }
  source.exec('BEGIN');
  let sourceTransaction = true;
  try {
    const plan = analyzeSource(source, env);
    assertCompleteSource(plan);
    assertEncryptionKeys(plan, env);
    if (confirmation !== CONFIRMATION) {
      throw migrationError('CONFIRMATION', 'Typed migration confirmation is required; no target data was changed.');
    }
    await preflightTarget(database);
    await runPostgresMigrations(database, APPLICATION_MIGRATIONS);

    const copiedRows = await database.transaction(async (tx) => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
      await tx.query('SELECT pg_advisory_xact_lock($1)', [TARGET_ADVISORY_LOCK_ID]);
      // Migration snapshots can legitimately contain more resources than the
      // tenant's current plan allows. Enforce quotas for normal writes, not for
      // importing the pre-existing source snapshot.
      await tx.query("SET LOCAL posimara.migration_mode = 'on'");
      const tables = await listTargetTables(tx);
      if (tables.length) {
        const locks = tables.map(({ table_schema: schema, table_name: table }) => quoteQualified(schema, table)).join(',');
        await tx.query(`LOCK TABLE ${locks} IN ACCESS EXCLUSIVE MODE`);
      }
      await assertTargetEmpty(tx, tables);
      const copied = [];
      for (const mapping of TABLES) {
        copied.push({
          sourceTable: mapping.source,
          rows: await importTable(source, tx, mapping, plan),
        });
      }
      for (const entry of copied) {
        const mapping = TABLES.find((item) => item.source === entry.sourceTable);
        const count = await targetTableCount(tx, 'public', mapping.target);
        const compatibilityRows = entry.sourceTable === 'business_settings'
          ? (plan.rowsByTable.get('receipt_settings') || 0) : 0;
        if (count !== entry.rows + compatibilityRows) {
          throw migrationError(
            'ROW_COUNT',
            `PostgreSQL row-count verification failed for ${safeIdentifier(entry.sourceTable)}.`,
          );
        }
      }
      const businessSettingCount = await targetTableCount(tx, 'public', 'business_settings');
      const expectedSettings = (plan.rowsByTable.get('business_settings') || 0)
        + (plan.rowsByTable.get('receipt_settings') || 0);
      if (businessSettingCount !== expectedSettings) {
        throw migrationError('ROW_COUNT', 'PostgreSQL compatibility settings row-count verification failed.');
      }
      return copied;
    });
    source.exec('COMMIT');
    sourceTransaction = false;
    return {
      ok: true,
      rowsCopied: copiedRows.reduce((sum, item) => sum + item.rows, 0),
      copiedTables: copiedRows,
      coverage: migrationCoverage(plan),
      partial: false,
    };
  } catch (error) {
    if (sourceTransaction) {
      try { source.exec('ROLLBACK'); } catch { /* preserve migration failure */ }
    }
    throw error;
  }
}

function parseArguments(argv) {
  let sourcePath = null;
  let planOnly = false;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--source') {
      sourcePath = argv[index + 1];
      index += 1;
    } else if (argv[index] === '--plan') {
      planOnly = true;
    } else if (argv[index] === '--help') {
      return { help: true };
    } else {
      throw migrationError('ARGUMENTS', 'Unsupported command-line option.');
    }
  }
  if (!sourcePath) throw migrationError('ARGUMENTS', 'Pass --source PATH to the SQLite source file.');
  return { sourcePath, planOnly };
}

function openSource(sourcePath) {
  let resolved;
  let stat;
  try {
    resolved = fs.realpathSync(path.resolve(sourcePath));
    stat = fs.statSync(resolved);
  } catch {
    throw migrationError('SOURCE_FILE', 'SQLite source path is inaccessible.');
  }
  if (!stat.isFile() || stat.size === 0) {
    throw migrationError('SOURCE_FILE', 'SQLite source must be a nonempty regular file.');
  }
  try {
    return new Database(resolved, { readonly: true, fileMustExist: true });
  } catch {
    throw migrationError('SOURCE_FILE', 'SQLite source could not be opened read-only.');
  }
}

async function confirmOnTerminal() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw migrationError('CONFIRMATION', 'Migration requires an interactive terminal for typed confirmation.');
  }
  const interfaceHandle = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await interfaceHandle.question(`Type "${CONFIRMATION}" to continue: `);
    if (answer !== CONFIRMATION) {
      throw migrationError('CONFIRMATION', 'Confirmation did not match; no data was migrated.');
    }
    return answer;
  } finally {
    interfaceHandle.close();
  }
}

async function main(argv = process.argv.slice(2), env = process.env) {
  let source;
  let database;
  try {
    const args = parseArguments(argv);
    if (args.help) {
      console.log('Usage: npm run migrate:postgres -- --source PATH [--plan]');
      return 0;
    }
    source = openSource(args.sourcePath);
    const plan = analyzeSource(source, env);
    if (args.planOnly) {
      console.log(JSON.stringify({
        planOnly: true,
        sourceTables: plan.tables.map(({ table, rows }) => ({
          table: safeIdentifier(table),
          rows,
        })),
        coverage: migrationCoverage(plan),
      }, null, 2));
      return 0;
    }
    assertCompleteSource(plan);
    assertEncryptionKeys(plan, env);
    if (!env.DATABASE_URL) {
      throw migrationError('CONFIGURATION', 'DATABASE_URL must be supplied through the process environment.');
    }
    database = createPostgresDatabase({ connectionString: env.DATABASE_URL });
    await preflightTarget(database);
    const confirmation = await confirmOnTerminal();
    const result = await runSqlitePostgresMigration({
      source, database, confirmation, env,
    });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  } catch (error) {
    // Unknown filesystem, SQLite, PostgreSQL, and driver errors may contain paths,
    // SQL, row values, or connection details. Only typed safe errors are printed.
    console.error(`SQLite-to-PostgreSQL migration stopped: ${formatCliError(error)}`);
    return 1;
  } finally {
    try { source?.close(); } catch { /* ignore close errors */ }
    try { await database?.close(); } catch { /* do not print connection details */ }
  }
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; });
}

module.exports = {
  CONFIRMATION,
  TABLES,
  analyzeSource,
  assertCompleteSource,
  assertTargetEmpty,
  migrationCoverage,
  runSqlitePostgresMigration,
  parseArguments,
  normalizedRow,
  MigrationUserError,
  formatCliError,
  safeIdentifier,
  main,
};
