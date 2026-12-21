const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHmac, randomUUID } = require('node:crypto');

const databasePath = path.join(os.tmpdir(), `posimara-subscription-${process.pid}-${randomUUID()}.db`);
const webhookSecret = 'test-subscription-webhook-secret';
const platformAccountId = 'acct_posimara_platform_test';
const checkoutCalls = [];
let checkoutFailure = null;

process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = databasePath;
process.env.JWT_SECRET = 'test-subscription-checkout-secret';
process.env.PUBLIC_APP_URL = 'https://pos.example.test';
process.env.BACHS_ENV = 'sandbox';
process.env.BACHS_SECRET_KEY = 'sk_sandbox_subscription-test';
process.env.BACHS_WEBHOOK_SECRET = webhookSecret;
process.env.BACHS_PLATFORM_ACCOUNT_ID = platformAccountId;

const { app, db, configureBachsDependencies } = require('../server');

configureBachsDependencies({
  resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
  transport: async (outbound) => {
    if (outbound.url.pathname !== '/v1/checkout-sessions') return { statusCode: 404, body: null };
    checkoutCalls.push(outbound);
    if (checkoutFailure) {
      const failure = checkoutFailure;
      checkoutFailure = null;
      return {
        statusCode: failure.statusCode,
        body: failure.body,
        headers: { 'x-request-id': failure.requestId },
      };
    }
    return {
      statusCode: 201,
      body: {
        checkout_id: 'chk_platform_subscription_test',
        checkout_url: 'https://checkout.bachs.io/platform-subscription-test',
        status: 'open',
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      },
    };
  },
});

test.after(() => {
  configureBachsDependencies();
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${databasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

async function request(server, route, { token, ...options } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    ...options,
    headers: {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  return { response, body: await response.json().catch(() => null) };
}

async function sendSignedEvent(server, event) {
  const rawBody = Buffer.from(JSON.stringify(event));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', webhookSecret)
    .update(timestamp)
    .update('.')
    .update(rawBody)
    .digest('hex');
  return request(server, '/api/webhooks/bachs', {
    method: 'POST',
    headers: { 'X-Bachs-Signature-V2': `t=${timestamp},v1=${signature}` },
    body: rawBody,
  });
}

test('subscription checkout charges the platform and only activates from a matching signed webhook', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  try {
    const registration = await request(server, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'Subscription Test Shop',
        name: 'Subscription Owner',
        email: `subscription-${randomUUID()}@posimara.test`,
        password: 'SubscriptionTest123!',
      }),
    });
    assert.equal(registration.response.status, 201);
    const { token, user } = registration.body;
    assert.deepEqual(
      db.prepare('SELECT plan_id,status,assignment_source FROM business_subscriptions WHERE business_id=?').get(user.business_id),
      { plan_id: 'free', status: 'active', assignment_source: 'signup' },
      'signup creates an active Free workspace',
    );
    assert.equal(
      db.prepare('SELECT account_id FROM bachs_business_accounts WHERE business_id=?').get(user.business_id).account_id,
      null,
      'a tenant connected account is not required for platform subscription billing',
    );
    const freeProducts = await request(server, '/api/products', { token });
    assert.equal(freeProducts.response.status, 200);
    const freeBusiness = await request(server, '/api/business', { token });
    assert.equal(freeBusiness.response.status, 200);

    const readiness = await request(server, '/api/business/subscription/checkout-readiness', { token });
    assert.equal(readiness.response.status, 200);
    assert.equal(readiness.body.available, true);

    process.env.BACHS_ENV = 'live';
    process.env.BACHS_SECRET_KEY = 'sk_live_subscription-test';
    process.env.BACHS_CHECKOUT_EXPIRY_COMPATIBLE = 'true';
    process.env.BACHS_CONNECT_PLATFORM_ACTIVE = 'false';
    const liveReadiness = await request(server, '/api/business/subscription/checkout-readiness', { token });
    assert.equal(liveReadiness.response.status, 200);
    assert.equal(liveReadiness.body.available, true, 'platform plan checkout does not require the tenant Connect gate');
    process.env.BACHS_ENV = 'sandbox';
    process.env.BACHS_SECRET_KEY = 'sk_sandbox_subscription-test';
    delete process.env.BACHS_CHECKOUT_EXPIRY_COMPATIBLE;
    delete process.env.BACHS_CONNECT_PLATFORM_ACTIVE;

    const checkout = await request(server, '/api/business/subscription/checkout', {
      method: 'POST',
      token,
      body: JSON.stringify({ planId: 'pro', billingCycle: 'monthly' }),
    });
    assert.equal(checkout.response.status, 200, JSON.stringify(checkout.body));
    assert.equal(checkout.body.checkoutUrl, 'https://checkout.bachs.io/platform-subscription-test');
    const pendingPurchase = await request(server, `/api/business/subscription/purchases/${checkout.body.reference}`, { token });
    assert.equal(pendingPurchase.response.status, 200);
    assert.equal(pendingPurchase.body.status, 'pending');
    assert.equal(pendingPurchase.body.planId, 'pro');
    assert.equal(checkoutCalls.length, 1);
    assert.equal(checkoutCalls[0].headers['X-Account-Id'], undefined);
    assert.equal(checkoutCalls[0].body.pricing.currency, 'USD');
    assert.equal(checkoutCalls[0].body.pricing.amount, '10.00');
    assert.equal(checkoutCalls[0].headers['Idempotency-Key'], `bachs-subscription-${checkout.body.purchaseId}`);
    assert.equal(
      db.prepare('SELECT plan_id FROM business_subscriptions WHERE business_id=?').get(user.business_id).plan_id,
      'free',
      'creating a checkout leaves Free active until Bachs confirms payment',
    );
    const freeDuringPendingCheckout = await request(server, '/api/business/subscription/free-tier', {
      method: 'POST', token, body: JSON.stringify({}),
    });
    assert.equal(freeDuringPendingCheckout.response.status, 409);

    const repeatedCheckout = await request(server, '/api/business/subscription/checkout', {
      method: 'POST',
      token,
      body: JSON.stringify({ planId: 'pro', billingCycle: 'monthly' }),
    });
    assert.equal(repeatedCheckout.response.status, 200);
    assert.equal(repeatedCheckout.body.purchaseId, checkout.body.purchaseId);
    assert.equal(checkoutCalls.length, 1, 'retries reuse the existing hosted checkout session');

    const overlappingCheckout = await request(server, '/api/business/subscription/checkout', {
      method: 'POST',
      token,
      body: JSON.stringify({ planId: 'business', billingCycle: 'annual' }),
    });
    assert.equal(overlappingCheckout.response.status, 409);
    assert.equal(checkoutCalls.length, 1, 'a pending checkout prevents opening a second plan purchase');

    const event = {
      id: 'evt_subscription_paid',
      type: 'collection.succeeded',
      event_source: 'all',
      organization_id: platformAccountId,
      data: {
        checkout_id: 'chk_platform_subscription_test',
        status: 'SUCCEEDED',
        amount: '10.00',
        currency: 'USD',
      },
    };
    const wrongAmount = await sendSignedEvent(server, {
      ...event,
      id: 'evt_subscription_wrong_amount',
      data: { ...event.data, amount: '9.99' },
    });
    assert.equal(wrongAmount.response.status, 409);
    assert.equal(
      db.prepare('SELECT plan_id FROM business_subscriptions WHERE business_id=?').get(user.business_id).plan_id,
      'free',
    );

    const paidEvent = await sendSignedEvent(server, event);
    assert.equal(paidEvent.response.status, 200, JSON.stringify(paidEvent.body));
    assert.equal(paidEvent.body.activated, true);
    assert.equal(
      db.prepare('SELECT plan_id FROM business_subscriptions WHERE business_id=?').get(user.business_id).plan_id,
      'pro',
    );
    const confirmedPurchase = await request(server, `/api/business/subscription/purchases/${checkout.body.reference}`, { token });
    assert.equal(confirmedPurchase.response.status, 200);
    assert.equal(confirmedPurchase.body.status, 'paid');
    assert.equal(
      db.prepare('SELECT external_reference FROM subscription_purchases WHERE id=?').get(checkout.body.purchaseId).external_reference,
      checkout.body.reference,
      'the original return reference remains available for secure payment-status checks',
    );
    const activatedProducts = await request(server, '/api/products', { token });
    assert.equal(activatedProducts.response.status, 200);
    assert.equal(
      db.prepare('SELECT status FROM subscription_purchases WHERE id=?').get(checkout.body.purchaseId).status,
      'paid',
    );

    const duplicateEvent = await sendSignedEvent(server, event);
    assert.equal(duplicateEvent.response.status, 200);
    assert.equal(duplicateEvent.body.duplicate, true);

    const freeAfterPaidPlan = await request(server, '/api/business/subscription/free-tier', {
      method: 'POST', token, body: JSON.stringify({}),
    });
    assert.equal(freeAfterPaidPlan.response.status, 200);
    const freeSubscription = await request(server, '/api/business/subscription', { token });
    assert.equal(freeSubscription.body.planId, 'free');
    assert.equal(freeSubscription.body.status, 'active');

    checkoutFailure = {
      statusCode: 422,
      body: { error_code: 'BASE_CURRENCY_NOT_ENABLED', detail: 'private provider detail' },
      requestId: 'bachs-request-test-123',
    };
    const rejectedCheckout = await request(server, '/api/business/subscription/checkout', {
      method: 'POST',
      token,
      body: JSON.stringify({ planId: 'business' }),
    });
    assert.equal(rejectedCheckout.response.status, 502);
    assert.equal(rejectedCheckout.body.code, 'BACHS_PROVIDER_REJECTED_422_BASE_CURRENCY_NOT_ENABLED');
    assert.equal(rejectedCheckout.body.requestId, 'bachs-request-test-123');
    assert.equal(rejectedCheckout.body.message, 'Bachs checkout could not be created. No payment was taken.');
    assert.equal(JSON.stringify(rejectedCheckout.body).includes('private provider detail'), false);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
