'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPostgresBachsService, isPublicAddress } = require('../postgres-bachs');
const { createPinnedHttpsLookup } = require('../pinned-https-lookup');

test('pinned HTTPS lookup supports Node all-address callbacks and legacy callbacks', () => {
  const lookup = createPinnedHttpsLookup('93.184.216.34');
  let allAddresses;
  lookup('api.bachs.io', { all: true }, (error, addresses) => {
    assert.equal(error, null);
    allAddresses = addresses;
  });
  assert.deepEqual(allAddresses, [{ address: '93.184.216.34', family: 4 }]);

  let singleAddress;
  lookup('api.bachs.io', {}, (error, address, family) => {
    assert.equal(error, null);
    singleAddress = { address, family };
  });
  assert.deepEqual(singleAddress, { address: '93.184.216.34', family: 4 });

  assert.throws(() => createPinnedHttpsLookup('not-an-ip'), /valid pinned IP address/);
});

class QueueDatabase {
  constructor() {
    this.accounts = new Map();
    this.businesses = new Map([['business-1', { name: 'Test Shop', email: 'owner@example.test' }]]);
  }

  async query(sql, values = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    if (normalized.startsWith('update bachs_business_accounts') && normalized.includes('returning business_id')) {
      const due = [...this.accounts.values()].filter((row) => row.account_id === null
        && row.status === 'pending' && row.due !== false);
      due.forEach((row) => {
        row.last_error_code = normalized.includes("last_error_code='bachs_test_transport_required'")
          ? 'BACHS_TEST_TRANSPORT_REQUIRED' : values[0];
      });
      return { rows: due.map((row) => ({ business_id: row.business_id })), rowCount: due.length };
    }
    if (normalized.startsWith('update bachs_business_accounts') && normalized.includes("where status='processing'")) {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith('with candidate as')) {
      const row = [...this.accounts.values()].find((item) => item.account_id === null
        && item.status === 'pending' && item.due !== false);
      if (!row) return { rows: [], rowCount: 0 };
      row.status = 'processing';
      row.attempts += 1;
      return { rows: [{ business_id: row.business_id, idempotency_key: row.idempotency_key, attempts: row.attempts }], rowCount: 1 };
    }
    if (normalized.startsWith('select name,email from businesses')) {
      const business = this.businesses.get(values[0]);
      return { rows: business ? [{ ...business }] : [], rowCount: business ? 1 : 0 };
    }
    if (normalized.startsWith('select status,account_id,capabilities_json,attempts,last_error_code,onboarding_status from bachs_business_accounts')) {
      const row = this.accounts.get(values[0]);
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith('update bachs_business_accounts') && normalized.includes('set account_id=$1')) {
      const row = this.accounts.get(values[2]);
      if (row && row.idempotency_key === values[3]) {
        row.account_id = values[0];
        row.status = 'active';
        row.capabilities_json = values[1];
        row.last_error_code = null;
      }
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith('update bachs_business_accounts') && normalized.includes('set status=$1')) {
      const row = this.accounts.get(values[3]);
      row.status = values[0];
      row.last_error_code = values[1];
      row.next_attempt_at = values[2];
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('update bachs_business_accounts')) return { rows: [], rowCount: 1 };
    throw new Error(`Unexpected SQL in test fake: ${normalized}`);
  }
}

function accountDb() {
  const database = new QueueDatabase();
  database.accounts.set('business-1', {
    business_id: 'business-1',
    account_id: null,
    status: 'pending',
    idempotency_key: 'bachs-account-business-1',
    attempts: 0,
    capabilities_json: '{}',
    last_error_code: null,
    onboarding_status: 'not_started',
  });
  return database;
}

test('PostgreSQL Bachs worker retries with stable idempotency and does not infer readiness from creation', async () => {
  const database = accountDb();
  const env = { NODE_ENV: 'test', BACHS_ENV: 'sandbox', BACHS_SECRET_KEY: 'sk_sandbox_mock-key' };
  const calls = [];
  let rejectFirst = true;
  const service = createPostgresBachsService({
    database,
    env,
    dependencies: {
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async (outbound) => {
        calls.push(outbound);
        if (rejectFirst) {
          rejectFirst = false;
          return { statusCode: 503, body: { message: 'provider detail must not escape' } };
        }
        return {
          statusCode: 201,
          body: { id: 'acct_mock_business', capabilities: { ngn_card_collection: { status: 'active', requested: true } } },
        };
      },
    },
  });
  try {
    const failed = await service.drain({ limit: 1 });
    assert.equal(failed.failed, 1);
    assert.equal(database.accounts.get('business-1').last_error_code, 'BACHS_PROVIDER_REJECTED');
    database.accounts.get('business-1').due = true;
    const succeeded = await service.drain({ limit: 1 });
    assert.equal(succeeded.succeeded, 1);
    assert.equal(database.accounts.get('business-1').account_id, 'acct_mock_business');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url.origin, 'https://sandbox-api.bachs.io');
    assert.equal(calls[0].headers.Authorization, 'Bearer sk_sandbox_mock-key');
    assert.equal(calls[0].headers['Idempotency-Key'], 'bachs-account-business-1');
    assert.equal(calls[1].headers['Idempotency-Key'], calls[0].headers['Idempotency-Key']);
    const status = await service.status('business-1');
    assert.equal(status.collectionReady, false);
    assert.equal(status.merchantCapabilities.ngn_card_collection.confirmed, false);
  } finally {
    service.stop();
  }
});

test('PostgreSQL Bachs worker never sends provider traffic for private DNS answers or absent credentials', async () => {
  const database = accountDb();
  let sends = 0;
  const env = { BACHS_ENV: 'live', BACHS_SECRET_KEY: 'sk_live_mock-key' };
  const service = createPostgresBachsService({
    database,
    env,
    dependencies: {
      resolveHost: async () => [{ address: '127.0.0.1', family: 4 }],
      transport: async () => { sends += 1; return { statusCode: 201, body: { id: 'acct_nope' } }; },
    },
  });
  try {
    const blocked = await service.drain({ limit: 1 });
    assert.equal(blocked.failed, 1);
    assert.equal(database.accounts.get('business-1').last_error_code, 'BACHS_DNS_BLOCKED');
    assert.equal(sends, 0);

    database.accounts.get('business-1').status = 'pending';
    env.BACHS_SECRET_KEY = '';
    const missingConfig = await service.drain({ limit: 1 });
    assert.equal(missingConfig.processed, 0);
    assert.equal(missingConfig.blocked, 1);
    assert.equal(database.accounts.get('business-1').last_error_code, 'BACHS_CREDENTIALS_NOT_CONFIGURED');
  } finally {
    service.stop();
  }
  assert.equal(isPublicAddress('10.0.0.1'), false);
  assert.equal(isPublicAddress('93.184.216.34'), true);
});

test('PostgreSQL tests cannot fall through to the real Bachs transport', async () => {
  const database = accountDb();
  const service = createPostgresBachsService({
    database,
    env: { NODE_ENV: 'test', BACHS_ENV: 'sandbox', BACHS_SECRET_KEY: 'sk_sandbox_mock-key' },
  });
  const result = await service.drain();
  assert.equal(result.processed, 0);
  assert.equal(result.blocked, 1);
  assert.equal(database.accounts.get('business-1').last_error_code, 'BACHS_TEST_TRANSPORT_REQUIRED');
  service.stop();
});
