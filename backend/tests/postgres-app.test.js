'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPostgresApp } = require('../postgres-app');

function initialState() {
  return {
    businesses: new Map(),
    users: new Map(),
    branches: new Map(),
    staff: new Map(),
    bachs: new Map(),
    audit: [],
  };
}

class FakeApplicationDatabase {
  constructor() {
    this.state = initialState();
  }

  async query(sql, values = []) {
    return this.execute(this.state, sql, values);
  }

  async transaction(callback) {
    const staged = structuredClone(this.state);
    const result = await callback({ query: (sql, values = []) => this.execute(staged, sql, values) });
    this.state = staged;
    return result;
  }

  async execute(state, sql, values) {
    const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    if (normalized.startsWith('select p.features_json,s.status from business_subscriptions')) {
      return { rows: [{ status: 'active', features_json: ['staff', 'orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings'] }], rowCount: 1 };
    }
    if (normalized.startsWith('select id from users where lower(email)')) {
      const email = String(values[0]).toLowerCase();
      const user = [...state.users.values()].find((row) => row.email.toLowerCase() === email);
      return { rows: user ? [{ id: user.id }] : [], rowCount: user ? 1 : 0 };
    }
    if (normalized.startsWith('select * from users where lower(email)')) {
      const email = String(values[0]).toLowerCase();
      const user = [...state.users.values()].find((row) => row.email.toLowerCase() === email);
      return { rows: user ? [{ ...user }] : [], rowCount: user ? 1 : 0 };
    }
    if (normalized.startsWith('select status,account_id,capabilities_json,attempts,last_error_code,onboarding_status from bachs_business_accounts')) {
      const account = state.bachs.get(values[0]);
      return { rows: account ? [{ ...account }] : [], rowCount: account ? 1 : 0 };
    }
    if (normalized === 'select * from users where id = $1') {
      const user = state.users.get(values[0]);
      return { rows: user ? [{ ...user }] : [], rowCount: user ? 1 : 0 };
    }
    if (normalized.startsWith('select id, name, email, phone, address, currency, timezone')) {
      const business = state.businesses.get(values[0]);
      return { rows: business ? [{ ...business }] : [], rowCount: business ? 1 : 0 };
    }
    if (normalized.startsWith('select s.business_id as "businessid",s.plan_id as "planid"')) {
      return {
        rows: [{
          businessId: values[0], planId: 'basic', status: 'active',
          planName: 'Basic', price: 5, currency: 'USD', billing_interval: 'month',
          limits: { branches: 1, products: 500, seats: 2 },
          features: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings'],
        }],
        rowCount: 1,
      };
    }
    if (normalized.startsWith('insert into businesses')) {
      const [id, name, email] = values;
      state.businesses.set(id, {
        id, name, email, phone: '', address: '', currency: 'NGN', timezone: 'Africa/Lagos',
        logo_data_url: null, created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      });
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('insert into business_subscriptions')) {
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('insert into branches')) {
      const [id, businessId] = values;
      state.branches.set(id, { id, business_id: businessId, name: 'Main Branch', address: 'Head Office' });
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('insert into users')) {
      const [id, businessId, name, email, passwordHash] = values;
      if ([...state.users.values()].some((user) => user.email.toLowerCase() === email.toLowerCase())) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }
      state.users.set(id, {
        id, business_id: businessId, name, email, password_hash: passwordHash,
        role: 'Owner', status: 'active', auth_version: 0,
      });
      return { rows: [{ ...state.users.get(id) }], rowCount: 1 };
    }
    if (normalized.startsWith('insert into staff_members')) {
      const [id, businessId, userId] = values;
      state.staff.set(id, { id, business_id: businessId, user_id: userId, role: 'Owner' });
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('insert into bachs_business_accounts')) {
      const [businessId, idempotencyKey] = values;
      state.bachs.set(businessId, {
        business_id: businessId, status: 'pending', account_id: null, idempotency_key: idempotencyKey,
        capabilities_json: '{}', attempts: 0, last_error_code: null, onboarding_status: 'not_started',
      });
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('update bachs_business_accounts') && normalized.includes('returning business_id')) {
      const account = state.bachs.get(values[0]);
      if (!account || account.account_id || !['pending', 'failed'].includes(account.status)) {
        return { rows: [], rowCount: 0 };
      }
      account.status = 'pending';
      account.attempts = 0;
      account.last_error_code = null;
      return { rows: [{ business_id: values[0] }], rowCount: 1 };
    }
    if (normalized.startsWith('update businesses set ')) {
      const assignments = normalized.match(/set (.+), updated_at = current_timestamp where id = \$\d+$/)?.[1];
      const business = state.businesses.get(values.at(-1));
      if (!business || !assignments) return { rows: [], rowCount: 0 };
      assignments.split(', ').forEach((assignment, index) => {
        const column = assignment.split(' = ')[0];
        business[column] = values[index];
      });
      business.updated_at = '2026-01-02T00:00:00.000Z';
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('insert into audit_logs')) {
      const [id, businessId, actorId, details] = values;
      state.audit.push({ id, business_id: businessId, actor_id: actorId, action: 'business.updated', details: JSON.parse(details) });
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in fake database: ${normalized}`);
  }
}

async function withServer(app, callback) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  try {
    await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

async function jsonRequest(baseUrl, path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  return { response, body: await response.json() };
}

test('PostgreSQL auth/business vertical slice registers, authenticates, and updates atomically', async () => {
  const database = new FakeApplicationDatabase();
  const app = createPostgresApp({
    database,
    jwtSecret: 'synthetic-local-test-jwt-secret',
    env: { NODE_ENV: 'test' },
  });

  await withServer(app, async (baseUrl) => {
    const registration = await jsonRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'Synthetic Shop',
        name: 'Test Owner',
        email: 'OWNER@example.test',
        password: 'synthetic-password',
      }),
    });
    assert.equal(registration.response.status, 201);
    assert.equal(registration.body.user.email, 'owner@example.test');
    assert.equal(Object.hasOwn(registration.body.user, 'password_hash'), false);
    assert.equal(database.state.businesses.size, 1);
    assert.equal(database.state.branches.size, 1);
    assert.equal(database.state.staff.size, 1);
    assert.equal(database.state.bachs.size, 1, 'signup atomically queues one connected-account provision');
    const bachsAccount = [...database.state.bachs.values()][0];
    assert.equal(bachsAccount.status, 'pending');
    assert.equal(bachsAccount.idempotency_key, `bachs-account-${registration.body.user.business_id}`);

    const duplicate = await jsonRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'Another Shop',
        name: 'Another Owner',
        email: 'owner@example.test',
        password: 'synthetic-password',
      }),
    });
    assert.equal(duplicate.response.status, 409);

    const login = await jsonRequest(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'OWNER@example.test', password: 'synthetic-password' }),
    });
    assert.equal(login.response.status, 200);
    const authorization = { Authorization: `Bearer ${login.body.token}` };
    const subscription = await jsonRequest(baseUrl, '/api/business/subscription', { headers: authorization });
    assert.equal(subscription.response.status, 200);
    assert.equal(subscription.body.planId, 'basic');
    const offlineSync = await jsonRequest(baseUrl, '/api/offline/sync', {
      method: 'POST',
      headers: authorization,
      body: JSON.stringify({}),
    });
    assert.equal(offlineSync.response.status, 403);
    assert.equal(offlineSync.body.code, 'FEATURE_DISABLED');
    assert.equal(offlineSync.body.feature, 'offline_sync');

    const bachsStatus = await jsonRequest(baseUrl, '/api/bachs/account', { headers: authorization });
    assert.equal(bachsStatus.response.status, 200);
    assert.equal(bachsStatus.body.provisioningStatus, 'pending');
    assert.equal(bachsStatus.body.accountId, null);
    assert.equal(bachsStatus.body.collectionReady, false);
    const retry = await jsonRequest(baseUrl, '/api/payments/bachs/provisioning/retry', {
      method: 'POST', headers: authorization,
    });
    assert.equal(retry.response.status, 202);
    app.locals.bachsService.stop();

    const session = await jsonRequest(baseUrl, '/api/auth/session', { headers: authorization });
    assert.equal(session.response.status, 200);
    assert.equal(session.body.user.id, registration.body.user.id);

    const profile = await jsonRequest(baseUrl, '/api/business', { headers: authorization });
    assert.equal(profile.response.status, 200);
    assert.equal(profile.body.name, 'Synthetic Shop');
    assert.equal(profile.body.logoDataUrl, null);

    const update = await jsonRequest(baseUrl, '/api/business', {
      method: 'PATCH',
      headers: authorization,
      body: JSON.stringify({ name: 'Renamed Shop', timezone: 'Africa/Lagos' }),
    });
    assert.equal(update.response.status, 200);
    assert.equal(update.body.name, 'Renamed Shop');
    assert.deepEqual(database.state.audit[0].details, { fields: ['name', 'timezone'] });

    const invalidTimezone = await jsonRequest(baseUrl, '/api/business', {
      method: 'PATCH',
      headers: authorization,
      body: JSON.stringify({ timezone: 'Not/A_Timezone' }),
    });
    assert.equal(invalidTimezone.response.status, 400);
    assert.equal(database.state.audit.length, 1);
    database.state.users.get(registration.body.user.id).role = 'Manager';
    const nonOwnerBachsStatus = await jsonRequest(baseUrl, '/api/bachs/account', { headers: authorization });
    assert.equal(nonOwnerBachsStatus.response.status, 403);
    const nonOwnerBachsRetry = await jsonRequest(baseUrl, '/api/payments/bachs/provisioning/retry', {
      method: 'POST', headers: authorization,
    });
    assert.equal(nonOwnerBachsRetry.response.status, 403);
  });
});

test('PostgreSQL auth/business routes reject missing sessions and invalid payloads', async () => {
  const app = createPostgresApp({
    database: new FakeApplicationDatabase(),
    jwtSecret: 'synthetic-local-test-jwt-secret',
    env: { NODE_ENV: 'test' },
  });
  await withServer(app, async (baseUrl) => {
    const unauthenticated = await jsonRequest(baseUrl, '/api/business');
    assert.equal(unauthenticated.response.status, 401);

    const invalidRegistration = await jsonRequest(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ businessName: 'x', name: 'x', email: 'bad', password: 'short' }),
    });
    assert.equal(invalidRegistration.response.status, 400);

    const unknownRoute = await jsonRequest(baseUrl, '/api/not-found');
    assert.equal(unknownRoute.response.status, 404);
  });
  app.locals.bachsService.stop();
});
