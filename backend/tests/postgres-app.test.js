'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { createPostgresApp } = require('../postgres-app');

function initialState() {
  return {
    businesses: new Map(),
    users: new Map(),
    branches: new Map(),
    staff: new Map(),
    bachs: new Map(),
    subscription: null,
    purchases: new Map(),
    webhookEvents: new Map(),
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
    if (normalized.startsWith('select p.features_json,s.status,p.price from business_subscriptions')) {
      return {
        rows: state.subscription ? [{
          ...state.subscription,
          features_json: state.subscription.plan_id === 'free'
            ? ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings']
            : ['staff', 'orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings'],
        }] : [],
        rowCount: state.subscription ? 1 : 0,
      };
    }
    if (normalized.startsWith('select plan_id,status from business_subscriptions')) {
      return {
        rows: state.subscription ? [{
          plan_id: state.subscription.plan_id || 'free',
          status: state.subscription.status,
        }] : [],
        rowCount: state.subscription ? 1 : 0,
      };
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
    if (normalized.startsWith('select account_id,onboarding_status from bachs_business_accounts')) {
      const account = state.bachs.get(values[0]);
      return { rows: account ? [{ ...account }] : [], rowCount: account ? 1 : 0 };
    }
    if (normalized.startsWith('select business_id,capabilities_json from bachs_business_accounts where account_id=$1')) {
      const account = [...state.bachs.values()].find((row) => row.account_id === values[0]);
      return { rows: account ? [{ ...account }] : [], rowCount: account ? 1 : 0 };
    }
    if (normalized.startsWith('select payload_hash from bachs_webhook_events')) {
      const event = state.webhookEvents.get(values[0]);
      return { rows: event ? [{ payload_hash: event.payload_hash }] : [], rowCount: event ? 1 : 0 };
    }
    if (normalized.startsWith('select id from businesses where id=$1 for update')) {
      return { rows: state.businesses.has(values[0]) ? [{ id: values[0] }] : [], rowCount: 1 };
    }
    if (normalized.startsWith('update subscription_purchases set status=\'expired\'')) {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith('select * from subscription_purchases where business_id=$1')) {
      const purchase = [...state.purchases.values()].find((row) => row.business_id === values[0] && row.status === 'pending');
      return { rows: purchase ? [{ ...purchase }] : [], rowCount: purchase ? 1 : 0 };
    }
    if (normalized.startsWith('select id from subscription_purchases where business_id=$1')) {
      const purchase = [...state.purchases.values()].find((row) => row.business_id === values[0] && row.status === 'pending');
      return { rows: purchase ? [{ id: purchase.id }] : [], rowCount: purchase ? 1 : 0 };
    }
    if (normalized.startsWith('select id from subscription_purchases where business_id=$1')) {
      const purchase = [...state.purchases.values()].find((row) => row.business_id === values[0] && row.status === 'pending');
      return { rows: purchase ? [{ id: purchase.id }] : [], rowCount: purchase ? 1 : 0 };
    }
    if (normalized.startsWith('select id,business_id,plan_id,amount,currency,status from subscription_purchases')) {
      const purchase = [...state.purchases.values()].find((row) => row.checkout_id === values[0]);
      return { rows: purchase ? [{ ...purchase }] : [], rowCount: purchase ? 1 : 0 };
    }
    if (normalized.startsWith('select plan_id,status,amount,currency,billing_cycle from subscription_purchases where business_id=$1')) {
      const purchase = [...state.purchases.values()].find((row) => row.business_id === values[0]
        && row.external_reference === values[1]);
      return { rows: purchase ? [{ ...purchase }] : [], rowCount: purchase ? 1 : 0 };
    }
    if (normalized.startsWith('insert into subscription_purchases')) {
      const [id, business_id, plan_id, billing_cycle, amount, external_reference] = values;
      const purchase = {
        id, business_id, plan_id, billing_cycle, amount, currency: 'USD', status: 'pending',
        provider: 'bachs', external_reference, checkout_id: null, checkout_url: null,
        checkout_expires_at: null,
      };
      state.purchases.set(id, purchase);
      return { rows: [{ ...purchase }], rowCount: 1 };
    }
    if (normalized.startsWith('update subscription_purchases set checkout_id=')) {
      const purchase = state.purchases.get(values[3]);
      if (purchase) {
        purchase.checkout_id = values[0];
        purchase.checkout_url = values[1];
        purchase.checkout_expires_at = values[2];
      }
      return { rows: [], rowCount: purchase ? 1 : 0 };
    }
    if (normalized.startsWith('update subscription_purchases set status=\'paid\'')) {
      const purchase = state.purchases.get(values[0]);
      if (purchase) {
        purchase.status = 'paid';
      }
      return { rows: [], rowCount: purchase ? 1 : 0 };
    }
    if (normalized.startsWith('insert into bachs_webhook_events')) {
      const [event_id, payload_hash, event_type] = values;
      state.webhookEvents.set(event_id, { event_id, payload_hash, event_type });
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('update bachs_business_accounts set onboarding_status=')) {
      const account = state.bachs.get(values[1]);
      if (account && account.account_id === values[2]) account.onboarding_status = values[0];
      return { rows: [], rowCount: account ? 1 : 0 };
    }
    if (normalized.startsWith('update bachs_business_accounts set capabilities_json=')) {
      const account = state.bachs.get(values[1]);
      if (account && account.account_id === values[2]) account.capabilities_json = values[0];
      return { rows: [], rowCount: account ? 1 : 0 };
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
      const planId = state.subscription?.plan_id || 'free';
      return {
        rows: [{
          businessId: values[0], planId, status: state.subscription?.status || 'active',
          planName: planId === 'free' ? 'Free' : 'Basic',
          price: state.subscription?.price ?? 0, currency: 'USD', billing_interval: 'month',
          limits: { branches: 1, products: planId === 'free' ? 100 : 500, seats: 2 },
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
      state.subscription = { plan_id: 'free', status: 'active', assignment_source: 'signup', price: 0 };
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('update business_subscriptions')) {
      const freeTier = normalized.includes("set plan_id='free'");
      state.subscription.plan_id = freeTier ? 'free' : values[0];
      state.subscription.status = 'active';
      state.subscription.assignment_source = freeTier ? 'free' : 'paid';
      state.subscription.price = freeTier ? 0 : values[0] === 'pro' ? 10 : 20;
      return { rows: [{ business_id: values[0] }], rowCount: 1 };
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
      const action = normalized.includes("'subscription.paid'") ? 'subscription.paid'
        : normalized.includes("'subscription.checkout.created'") ? 'subscription.checkout.created'
          : normalized.includes("'subscription.free_tier.activated'") ? 'subscription.free_tier.activated'
          : 'business.updated';
      const [id, businessId, actorId, details] = values.length === 3
        ? [values[0], values[1], null, values[2]]
        : values;
      state.audit.push({ id, business_id: businessId, actor_id: actorId, action, details: JSON.parse(details) });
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
    assert.deepEqual(database.state.subscription, {
      plan_id: 'free', status: 'active', assignment_source: 'signup', price: 0,
    });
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
    assert.equal(subscription.body.planId, 'free');
    assert.equal(subscription.body.status, 'active');
    const freeSelection = await jsonRequest(baseUrl, '/api/business/subscription/free-tier', {
      method: 'POST', headers: authorization, body: JSON.stringify({}),
    });
    assert.equal(freeSelection.response.status, 200, JSON.stringify(freeSelection.body));
    assert.equal(freeSelection.body.planId, 'free');
    const offlineSync = await jsonRequest(baseUrl, '/api/offline/sync', {
      method: 'POST',
      headers: authorization,
      body: JSON.stringify({}),
    });
    assert.equal(offlineSync.response.status, 403);
    assert.equal(offlineSync.body.code, 'FEATURE_DISABLED');

    const blockedBusinessProfile = await jsonRequest(baseUrl, '/api/business', { headers: authorization });
    assert.equal(blockedBusinessProfile.response.status, 200);

    const planRestrictedOfflineSync = await jsonRequest(baseUrl, '/api/offline/sync', {
      method: 'POST', headers: authorization, body: JSON.stringify({}),
    });
    assert.equal(planRestrictedOfflineSync.response.status, 403);
    assert.equal(planRestrictedOfflineSync.body.code, 'FEATURE_DISABLED');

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
    assert.deepEqual(
      database.state.audit.find((entry) => entry.action === 'business.updated').details,
      { fields: ['name', 'timezone'] },
    );

    const invalidTimezone = await jsonRequest(baseUrl, '/api/business', {
      method: 'PATCH',
      headers: authorization,
      body: JSON.stringify({ timezone: 'Not/A_Timezone' }),
    });
    assert.equal(invalidTimezone.response.status, 400);
    assert.equal(database.state.audit.filter((entry) => entry.action === 'business.updated').length, 1);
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

test('PostgreSQL signup can purchase a plan and onboard Bachs without entitlement bypasses', async () => {
  const database = new FakeApplicationDatabase();
  const webhookSecret = 'synthetic-bachs-webhook-secret';
  const platformAccountId = 'acct_platform_synthetic';
  const providerCalls = [];
  const environment = {
    NODE_ENV: 'test',
    BACHS_ENV: 'sandbox',
    BACHS_SECRET_KEY: 'sk_sandbox_synthetic',
    BACHS_WEBHOOK_SECRET: webhookSecret,
    BACHS_PLATFORM_ACCOUNT_ID: platformAccountId,
    PUBLIC_APP_URL: 'https://pos.example.test',
  };
  const app = createPostgresApp({
    database,
    jwtSecret: 'synthetic-local-test-jwt-secret',
    env: environment,
    bachsDependencies: {
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async (outbound) => {
        providerCalls.push(outbound);
        if (outbound.url.pathname === '/v1/checkout-sessions') {
          return {
            statusCode: 201,
            body: {
              checkout_id: 'chk_synthetic_plan',
              checkout_url: 'https://checkout.bachs.io/synthetic-plan',
              expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
            },
          };
        }
        if (outbound.url.pathname.endsWith('/account-links')) {
          return { statusCode: 201, body: { url: 'https://connect.bachs.io/onboard/synthetic' } };
        }
        return { statusCode: 404, body: null };
      },
    },
  });

  async function signedRequest(baseUrl, event, signature = true) {
    const rawBody = Buffer.from(JSON.stringify(event));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const digest = createHmac('sha256', webhookSecret)
      .update(timestamp).update('.').update(rawBody).digest('hex');
    return jsonRequest(baseUrl, '/api/webhooks/bachs', {
      method: 'POST',
      headers: {
        ...(signature ? { 'X-Bachs-Signature-V2': `t=${timestamp},v1=${digest}` } : {}),
      },
      body: rawBody,
    });
  }

  try {
    await withServer(app, async (baseUrl) => {
      const registration = await jsonRequest(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          businessName: 'Synthetic Checkout Shop',
          name: 'Synthetic Owner',
          email: 'checkout-owner@example.test',
          password: 'synthetic-password',
        }),
      });
      assert.equal(registration.response.status, 201);
      const authorization = { Authorization: 'Bearer ' + registration.body.token };
      const readiness = await jsonRequest(baseUrl, '/api/business/subscription/checkout-readiness', {
        headers: authorization,
      });
      assert.equal(readiness.response.status, 200, JSON.stringify(readiness.body));
      assert.equal(readiness.body.available, true);
      database.state.users.get(registration.body.user.id).role = 'Manager';
      const managerCheckout = await jsonRequest(baseUrl, '/api/business/subscription/checkout', {
        method: 'POST',
        headers: authorization,
        body: JSON.stringify({ planId: 'pro' }),
      });
      assert.equal(managerCheckout.response.status, 403);
      database.state.users.get(registration.body.user.id).role = 'Owner';

      environment.BACHS_WEBHOOK_SECRET = '';
      const missingWebhookSecret = await jsonRequest(baseUrl, '/api/business/subscription/checkout-readiness', {
        headers: authorization,
      });
      assert.equal(missingWebhookSecret.body.available, false);
      assert.ok(missingWebhookSecret.body.blockers.includes('BACHS_WEBHOOK_SECRET_NOT_CONFIGURED'));
      environment.BACHS_WEBHOOK_SECRET = webhookSecret;
      environment.BACHS_ENV = 'live';
      environment.BACHS_SECRET_KEY = 'sk_live_synthetic';
      environment.BACHS_CHECKOUT_EXPIRY_COMPATIBLE = 'true';
      environment.BACHS_CONNECT_PLATFORM_ACTIVE = 'false';
      const platformReadiness = await jsonRequest(baseUrl, '/api/business/subscription/checkout-readiness', {
        headers: authorization,
      });
      assert.equal(platformReadiness.body.available, true, 'platform checkout does not rely on tenant Connect activation');
      environment.BACHS_CHECKOUT_EXPIRY_COMPATIBLE = 'false';
      const blockedLiveCheckout = await jsonRequest(baseUrl, '/api/business/subscription/checkout', {
        method: 'POST',
        headers: authorization,
        body: JSON.stringify({ planId: 'pro' }),
      });
      assert.equal(blockedLiveCheckout.response.status, 503);
      assert.ok(blockedLiveCheckout.body.blockers.includes('BACHS_CHECKOUT_EXPIRY_NOT_CONFIRMED'));
      assert.equal(providerCalls.length, 0, 'readiness gates prevent provider checkout creation');
      environment.BACHS_ENV = 'sandbox';
      environment.BACHS_SECRET_KEY = 'sk_sandbox_synthetic';
      delete environment.BACHS_CHECKOUT_EXPIRY_COMPATIBLE;
      delete environment.BACHS_CONNECT_PLATFORM_ACTIVE;

      const checkout = await jsonRequest(baseUrl, '/api/business/subscription/checkout', {
        method: 'POST',
        headers: authorization,
        body: JSON.stringify({ planId: 'pro', billingCycle: 'monthly' }),
      });
      assert.equal(checkout.response.status, 200, JSON.stringify(checkout.body));
      assert.equal(checkout.body.checkoutUrl, 'https://checkout.bachs.io/synthetic-plan');
      const pendingPurchase = await jsonRequest(
        baseUrl,
        `/api/business/subscription/purchases/${checkout.body.reference}`,
        { headers: authorization },
      );
      assert.equal(pendingPurchase.response.status, 200);
      assert.equal(pendingPurchase.body.status, 'pending');
      assert.equal(providerCalls[0].url.pathname, '/v1/checkout-sessions');
      assert.equal(providerCalls[0].headers['X-Account-Id'], undefined, 'subscription checkout uses the platform account');
      assert.equal(providerCalls[0].body.pricing.amount, '10.00');
      assert.equal(database.state.subscription.plan_id, 'free');
      assert.equal(database.state.subscription.status, 'active');
      assert.equal(database.state.purchases.get(checkout.body.purchaseId).status, 'pending');
      const freeDuringPendingCheckout = await jsonRequest(baseUrl, '/api/business/subscription/free-tier', {
        method: 'POST', headers: authorization, body: JSON.stringify({}),
      });
      assert.equal(freeDuringPendingCheckout.response.status, 409);
      const repeatedCheckout = await jsonRequest(baseUrl, '/api/business/subscription/checkout', {
        method: 'POST',
        headers: authorization,
        body: JSON.stringify({ planId: 'pro' }),
      });
      assert.equal(repeatedCheckout.response.status, 200);
      assert.equal(repeatedCheckout.body.purchaseId, checkout.body.purchaseId);
      assert.equal(providerCalls.length, 1, 'retries reuse the same idempotent provider checkout session');
      const overlappingCheckout = await jsonRequest(baseUrl, '/api/business/subscription/checkout', {
        method: 'POST',
        headers: authorization,
        body: JSON.stringify({ planId: 'business', billingCycle: 'annual' }),
      });
      assert.equal(overlappingCheckout.response.status, 409);

      const wrongPayment = await signedRequest(baseUrl, {
        id: 'evt_bad_amount',
        type: 'collection.succeeded',
        event_source: 'all',
        organization_id: platformAccountId,
        data: { checkout_id: 'chk_synthetic_plan', status: 'SUCCEEDED', amount: '9.99', currency: 'USD' },
      });
      assert.equal(wrongPayment.response.status, 409, JSON.stringify(wrongPayment.body));
      assert.equal(database.state.subscription.plan_id, 'free');
      assert.equal(database.state.subscription.status, 'active');
      const wrongAccount = await signedRequest(baseUrl, {
        id: 'evt_wrong_platform',
        type: 'collection.succeeded',
        event_source: 'all',
        organization_id: 'acct_untrusted_business',
        data: { checkout_id: 'chk_synthetic_plan', status: 'SUCCEEDED', amount: '10.00', currency: 'USD' },
      });
      assert.equal(wrongAccount.response.status, 409);
      assert.equal(database.state.subscription.plan_id, 'free');
      assert.equal(database.state.subscription.status, 'active');
      const paid = await signedRequest(baseUrl, {
        id: 'evt_paid_plan',
        type: 'collection.succeeded',
        event_source: 'all',
        organization_id: platformAccountId,
        data: { checkout_id: 'chk_synthetic_plan', status: 'SUCCEEDED', amount: '10.00', currency: 'USD' },
      });
      assert.equal(paid.response.status, 200, JSON.stringify(paid.body));
      assert.equal(paid.body.activated, true);
      assert.equal(database.state.subscription.plan_id, 'pro');
      assert.equal(database.state.subscription.status, 'active');
      assert.equal(database.state.purchases.get(checkout.body.purchaseId).status, 'paid');
      const confirmedPurchase = await jsonRequest(
        baseUrl,
        `/api/business/subscription/purchases/${checkout.body.reference}`,
        { headers: authorization },
      );
      assert.equal(confirmedPurchase.response.status, 200);
      assert.equal(confirmedPurchase.body.status, 'paid');
      assert.equal(database.state.purchases.get(checkout.body.purchaseId).external_reference, checkout.body.reference);
      const duplicatePayment = await signedRequest(baseUrl, {
        id: 'evt_paid_plan',
        type: 'collection.succeeded',
        event_source: 'all',
        organization_id: platformAccountId,
        data: { checkout_id: 'chk_synthetic_plan', status: 'SUCCEEDED', amount: '10.00', currency: 'USD' },
      });
      assert.equal(duplicatePayment.body.duplicate, true);

      const account = database.state.bachs.get(registration.body.user.business_id);
      account.account_id = 'acct_business_synthetic';
      account.status = 'active';
      const link = await jsonRequest(baseUrl, '/api/bachs/onboarding-link', {
        method: 'POST',
        headers: authorization,
      });
      assert.equal(link.response.status, 200);
      assert.equal(link.body.url, 'https://connect.bachs.io/onboard/synthetic');
      assert.equal(providerCalls.at(-1).headers['X-Account-Id'], undefined);
      const refreshedLink = await jsonRequest(baseUrl, '/api/bachs/onboarding-refresh', {
        method: 'POST',
        headers: authorization,
      });
      assert.equal(refreshedLink.response.status, 200);

      const invalid = await signedRequest(baseUrl, {
        id: 'evt_untrusted_capability',
        type: 'capability.updated',
        account_id: account.account_id,
        data: { capability: 'ngn_card_collection', status: 'active' },
      }, false);
      assert.equal(invalid.response.status, 401);
      assert.equal(JSON.parse(account.capabilities_json).ngn_card_collection, undefined);
      const accountUpdated = await signedRequest(baseUrl, {
        id: 'evt_account_submitted',
        type: 'account.updated',
        event_source: 'connect',
        account: account.account_id,
        data: { outstanding: [] },
      });
      assert.equal(accountUpdated.response.status, 200);
      assert.equal(database.state.bachs.get(registration.body.user.business_id).onboarding_status, 'submitted');
      const capabilityUpdated = await signedRequest(baseUrl, {
        id: 'evt_capability_active',
        type: 'capability.updated',
        event_source: 'connect',
        account_id: account.account_id,
        data: { capability: 'ngn_card_collection', status: 'active', requested: true },
      });
      assert.equal(capabilityUpdated.response.status, 200);
      const status = await jsonRequest(baseUrl, '/api/bachs/account', { headers: authorization });
      assert.equal(status.response.status, 200);
      assert.equal(status.body.merchantCapabilities.ngn_card_collection.status, 'active');
      assert.equal(status.body.merchantCapabilities.ngn_card_collection.confirmed, true);
      assert.equal(status.body.collectionReady, false, 'sandbox configuration is never advertised as live collection');
    });
  } finally {
    app.locals.bachsService.stop();
  }
});
