const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHmac } = require('node:crypto');

const databasePath = path.join(os.tmpdir(), `posimara-bachs-${process.pid}-${randomUUID()}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = databasePath;
process.env.JWT_SECRET = 'test-bachs-connect-secret';
process.env.PUBLIC_APP_URL = 'https://pos.example.test';
delete process.env.BACHS_ENV;
delete process.env.BACHS_SECRET_KEY;
delete process.env.BACHS_WEBHOOK_SECRET;
delete process.env.BACHS_PLATFORM_FEE_PERCENT;
delete process.env.BACHS_CONNECT_PLATFORM_ACTIVE;
delete process.env.BACHS_CHECKOUT_EXPIRY_COMPATIBLE;

const {
  app, db, configureBachsDependencies, drainBachsAccountQueue, stopBachsAccountWorker,
} = require('../server');

const webhookSecret = 'test-bachs-webhook-secret';
const transportCalls = [];
let failAccountCreate = true;
let payoutMode = 'success';
let payoutSequence = 0;
const providerPayouts = [];

function providerPayout(outbound) {
  const amount = outbound.body.amount;
  const fee = '10.00';
  const totalDebited = (Number(amount) + Number(fee)).toFixed(2);
  return {
    id: `pay_mock_${++payoutSequence}`,
    status: 'pending',
    amount,
    currency: 'NGN',
    source_currency: 'NGN',
    fee,
    total_debited: totalDebited,
    destination: outbound.body.destination,
    reference: outbound.body.reference,
    failure_reason: null,
    created_at: new Date().toISOString(),
  };
}

configureBachsDependencies({
  resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
  transport: async (outbound) => {
    transportCalls.push(outbound);
    if (outbound.url.pathname.endsWith('/v1/accounts') && failAccountCreate) {
      failAccountCreate = false;
      return { statusCode: 503, body: { message: 'do not expose provider body' } };
    }
    if (outbound.url.pathname.endsWith('/v1/accounts')) {
      return {
        statusCode: 201,
        body: {
          id: 'acct_posimara_test',
          capabilities: {
            ngn_card_collection: { status: 'active', requested: true, status_details: null },
            payouts: { status: 'active', requested: true, status_details: null },
          },
        },
      };
    }
    if (outbound.url.pathname.endsWith('/account-links')) {
      return {
        statusCode: 200,
        body: {
          id: 'alnk_posimara_test',
          type: 'onboarding',
          url: 'https://onboarding.bachs.io/example-link',
          expires_at: '2026-11-11T22:00:00.000Z',
        },
      };
    }
    if (outbound.url.pathname.endsWith('/v1/checkout-sessions')) {
      const checkout = {
        checkout_id: `chk_test_${transportCalls.filter((call) => call.url.pathname.endsWith('/v1/checkout-sessions')).length}`,
        checkout_url: `https://checkout.bachs.io/session-${transportCalls.filter((call) => call.url.pathname.endsWith('/v1/checkout-sessions')).length}`,
        status: 'open',
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      };
      return { statusCode: 201, body: checkout };
    }
    if (outbound.url.pathname === '/v1/balances') {
      return {
        statusCode: 200,
        body: {
          account_id: 'acct_posimara_test',
          balances: [
            { currency: 'NGN', available_balance: '2000.00', pending_balance: '25.00' },
            { currency: 'USD', available_balance: '15.00', pending_balance: '0.00' },
          ],
          total_balance_usd: '20.00',
          pending_settlements_by_day: [{ date: '2026-11-12', currency: 'NGN', total: '25.00' }],
        },
      };
    }
    if (outbound.url.pathname === '/v1/payments') {
      return {
        statusCode: 200,
        body: {
          items: [{
            id: 'chrg_mock_1',
            reference: 'order-123',
            status: 'succeeded',
            amount: '10.01',
            currency: 'NGN',
            transaction_date: '2026-11-11T12:00:00.000Z',
            customer_email: 'must-not-be-returned@example.test',
          }],
          pagination: { limit: 20, offset: 0, returned: 1, total: 1, has_more: false },
        },
      };
    }
    if (outbound.url.pathname === '/v1/payouts/destinations') {
      return {
        statusCode: 200,
        body: {
          destinations: [
            {
              id: 'pd_usable_ngn',
              name: 'Business current account',
              type: 'bank_account',
              currency: 'NGN',
              status: 'approved',
              is_usable: true,
              is_default: false,
              account_name: 'Bachs Shop Limited',
              account_number: '0123456789',
              bank_name: 'Example Bank',
            },
            {
              id: 'pd_pending_ngn',
              name: 'Pending account',
              type: 'bank_account',
              currency: 'NGN',
              status: 'pending_review',
              is_usable: false,
              account_name: 'Bachs Shop Limited',
              account_number: '9999000011',
              bank_name: 'Example Bank',
            },
          ],
          total: 2,
          limit: Number(outbound.url.searchParams.get('limit') || 100),
          offset: Number(outbound.url.searchParams.get('offset') || 0),
        },
      };
    }
    if (outbound.url.pathname === '/v1/payouts' && outbound.method === 'POST') {
      if (payoutMode === 'server_error') {
        return { statusCode: 500, body: { message: 'do not expose provider body' } };
      }
      const payout = providerPayout(outbound);
      providerPayouts.push(payout);
      return { statusCode: 200, body: payout };
    }
    if (outbound.url.pathname === '/v1/payouts' && outbound.method === 'GET') {
      const reference = outbound.url.searchParams.get('reference');
      const matches = providerPayouts.filter((payout) => payout.reference === reference);
      return { statusCode: 200, body: { items: matches, total: matches.length } };
    }
    if (outbound.url.pathname.startsWith('/v1/payouts/pay_mock_') && outbound.method === 'GET') {
      return {
        statusCode: 200,
        body: providerPayouts.find((payout) => payout.id === outbound.url.pathname.split('/').pop()) || null,
      };
    }
    return { statusCode: 404, body: null };
  },
});

test.after(() => {
  stopBachsAccountWorker();
  configureBachsDependencies();
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${databasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

async function request(server, route, { token, headers = {}, ...options } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    ...options,
    headers: {
      ...(options.body !== undefined && !Buffer.isBuffer(options.body) ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });
  return { response, body: await response.json().catch(() => null) };
}

function signV2(secret, timestamp, rawBody, signatures = []) {
  const signature = createHmac('sha256', secret).update(timestamp).update('.').update(rawBody).digest('hex');
  return `t=${timestamp},${signatures.map((value) => `v1=${value}`).concat(`v1=${signature}`).join(',')}`;
}

function signLegacy(secret, timestamp, rawBody) {
  return createHmac('sha256', secret).update(timestamp).update('.').update(rawBody).digest('hex');
}

async function sendSignedBachsEvent(server, event) {
  const rawBody = Buffer.from(JSON.stringify(event));
  const timestamp = String(Math.floor(Date.now() / 1000));
  return request(server, '/api/webhooks/bachs', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Bachs-Signature-V2': signV2(webhookSecret, timestamp, rawBody),
    },
    body: rawBody,
  });
}

test('Bachs Connect provisions asynchronously, creates connected-account checkouts, verifies signed webhooks once, and fails closed on payouts', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  try {
    const ownerEmail = `bachs-${randomUUID()}@posimara.test`;
    const registration = await request(server, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'Bachs Shop',
        name: 'Bachs Owner',
        email: ownerEmail,
        password: 'BachsTest123!',
      }),
    });
    assert.equal(registration.response.status, 201, 'signup succeeds without Bachs credentials');
    db.prepare(
      "UPDATE business_subscriptions SET status='active',assignment_source='paid' WHERE business_id=?"
    ).run(registration.body.user.business_id);
    const ownerToken = registration.body.token;
    const businessId = registration.body.user.business_id;
    const accountBeforeSetup = db.prepare('SELECT * FROM bachs_business_accounts WHERE business_id=?').get(businessId);
    assert.equal(accountBeforeSetup.status, 'pending');
    assert.equal(accountBeforeSetup.attempts, 0);
    assert.match(accountBeforeSetup.idempotency_key, new RegExp(businessId));
    const noProviderDrain = await drainBachsAccountQueue();
    assert.equal(noProviderDrain.processed, 0);
    assert.equal(noProviderDrain.blocked, 1);
    assert.equal(db.prepare('SELECT attempts FROM bachs_business_accounts WHERE business_id=?').get(businessId).attempts, 0);

    process.env.BACHS_ENV = 'sandbox';
    process.env.BACHS_SECRET_KEY = 'sk_sandbox_test-key';
    process.env.BACHS_WEBHOOK_SECRET = webhookSecret;
    const firstProvisionAttempt = await drainBachsAccountQueue();
    assert.equal(firstProvisionAttempt.failed, 1);
    const failedProvision = db.prepare('SELECT * FROM bachs_business_accounts WHERE business_id=?').get(businessId);
    assert.equal(failedProvision.status, 'pending');
    assert.equal(failedProvision.attempts, 1);
    assert.equal(failedProvision.last_error_code, 'BACHS_PROVIDER_REJECTED_503');
    db.prepare('UPDATE bachs_business_accounts SET next_attempt_at=CURRENT_TIMESTAMP WHERE business_id=?').run(businessId);
    const retryProvision = await drainBachsAccountQueue();
    assert.equal(retryProvision.succeeded, 1);
    const provisionCalls = transportCalls.filter((call) => call.url.pathname.endsWith('/v1/accounts'));
    assert.equal(provisionCalls.length, 2);
    assert.equal(provisionCalls[0].headers['Idempotency-Key'], accountBeforeSetup.idempotency_key);
    assert.equal(provisionCalls[1].headers['Idempotency-Key'], accountBeforeSetup.idempotency_key);
    assert.equal(provisionCalls[0].url.origin, 'https://sandbox-api.bachs.io');
    assert.equal(provisionCalls[0].url.pathname, '/v1/accounts');
    assert.deepEqual(provisionCalls[0].body, {
      contact_email: ownerEmail,
      display_name: 'Bachs Shop',
      country: 'NG',
      entity_type: 'company',
      configuration: {
        merchant: {
          capabilities: {
            ngn_card_collection: { requested: true },
            bank_transfer: { requested: true },
          },
        },
        recipient: { capabilities: { payouts: { requested: true } } },
      },
    });
    assert.equal(db.prepare('SELECT account_id FROM bachs_business_accounts WHERE business_id=?').get(businessId).account_id, 'acct_posimara_test');

    const unauthenticatedAccount = await request(server, '/api/bachs/account');
    assert.equal(unauthenticatedAccount.response.status, 401);
    const status = await request(server, '/api/bachs/account', { token: ownerToken });
    assert.equal(status.response.status, 200);
    assert.deepEqual(Object.keys(status.body).sort(), [
      'accountId', 'accountStatus', 'collectionReady', 'configured', 'merchantCapabilities', 'message',
      'onboardingRequired', 'payoutsReady', 'provisioningStatus',
    ].sort());
    assert.equal(status.body.configured, true);
    assert.equal(status.body.provisioningStatus, 'active');
    assert.equal(status.body.accountStatus, 'active');
    assert.equal(status.body.accountId, 'acct_posimara_test');
    assert.equal(status.body.collectionReady, false, 'sandbox mode is not live collection readiness');
    assert.equal(status.body.payoutsReady, false);
    assert.equal(status.body.onboardingRequired, true);
    assert.deepEqual(status.body.merchantCapabilities, {
      ngn_card_collection: { status: 'active', confirmed: false },
      bank_transfer: { status: 'unconfirmed', confirmed: false },
    }, 'account-create response capability values are not confirmation');
    assert.equal(JSON.stringify(status.body).includes('sk_sandbox'), false);

    const accountUpdated = {
      id: 'evt-bachs-account-updated',
      type: 'account.updated',
      organization_id: 'acct_posimara_test',
      data: { account: 'acct_posimara_test', outstanding: [] },
    };
    const accountEvent = await sendSignedBachsEvent(server, accountUpdated);
    assert.equal(accountEvent.response.status, 200);
    assert.equal(accountEvent.body.updated, true);
    assert.equal(db.prepare('SELECT onboarding_status FROM bachs_business_accounts WHERE business_id=?')
      .get(businessId).onboarding_status, 'submitted');
    const accountEventDuplicate = await sendSignedBachsEvent(server, accountUpdated);
    assert.equal(accountEventDuplicate.body.duplicate, true);
    const reusedAccountEventId = await sendSignedBachsEvent(server, {
      ...accountUpdated,
      data: { account: 'acct_posimara_test', outstanding: ['persons.per_example.id_document'] },
    });
    assert.equal(reusedAccountEventId.response.status, 409);
    const accountNeedsInfo = await sendSignedBachsEvent(server, {
      ...accountUpdated,
      id: 'evt-bachs-account-needs-info',
      data: { account: 'acct_posimara_test', outstanding: ['persons.per_example.id_document'] },
    });
    assert.equal(accountNeedsInfo.body.onboardingStatus, 'in_progress');
    const accountSubmittedAgain = await sendSignedBachsEvent(server, {
      ...accountUpdated,
      id: 'evt-bachs-account-submitted-again',
    });
    assert.equal(accountSubmittedAgain.body.onboardingStatus, 'submitted');
    const submittedStatus = await request(server, '/api/bachs/account', { token: ownerToken });
    assert.equal(submittedStatus.body.onboardingRequired, false);
    assert.equal(submittedStatus.body.collectionReady, false, 'account.updated with no outstanding requirements does not enable collection');

    process.env.BACHS_ENV = 'live';
    process.env.BACHS_SECRET_KEY = 'sk_live_test-key';
    const unactivatedLive = await request(server, '/api/bachs/account', { token: ownerToken });
    assert.equal(unactivatedLive.body.collectionReady, false, 'live credentials alone do not enable collection');
    assert.ok(unactivatedLive.body.message.includes('NGN_CARD_COLLECTION_NOT_CONFIRMED'));
    const activeCapabilityEvent = {
      id: 'evt-bachs-capability-active',
      type: 'capability.updated',
      organization_id: 'acct_posimara_test',
      account: 'acct_posimara_test',
      data: {
        account: 'acct_posimara_test',
        capability: 'ngn_card_collection',
        status: 'active',
        requested: true,
      },
    };
    const capabilityEvent = await sendSignedBachsEvent(server, activeCapabilityEvent);
    assert.equal(capabilityEvent.response.status, 200);
    const capabilityEventDuplicate = await sendSignedBachsEvent(server, activeCapabilityEvent);
    assert.equal(capabilityEventDuplicate.body.duplicate, true);
    const activeButGated = await request(server, '/api/bachs/account', { token: ownerToken });
    assert.equal(activeButGated.body.collectionReady, false);
    assert.ok(activeButGated.body.message.includes('BACHS_CONNECT_PLATFORM_NOT_CONFIRMED'));
    const restrictedCapability = await sendSignedBachsEvent(server, {
      ...activeCapabilityEvent,
      id: 'evt-bachs-capability-restricted',
      data: { ...activeCapabilityEvent.data, status: 'restricted' },
    });
    assert.equal(restrictedCapability.response.status, 200);
    const restrictedStatus = await request(server, '/api/bachs/account', { token: ownerToken });
    assert.ok(restrictedStatus.body.message.includes('NGN_CARD_COLLECTION_NOT_CONFIRMED'));
    const capabilityReactivated = await sendSignedBachsEvent(server, {
      ...activeCapabilityEvent,
      id: 'evt-bachs-capability-reactivated',
    });
    assert.equal(capabilityReactivated.response.status, 200);

    const bankTransferPending = await sendSignedBachsEvent(server, {
      id: 'evt-bachs-bank-transfer-pending',
      type: 'capability.updated',
      organization_id: 'acct_posimara_test',
      account: 'acct_posimara_test',
      data: {
        account: 'acct_posimara_test',
        capability: 'bank_transfer',
        status: 'pending',
        requested: true,
      },
    });
    assert.equal(bankTransferPending.response.status, 200);
    const pendingBankTransferProvider = await request(server, '/api/payments/providers', { token: ownerToken });
    const pendingBachs = pendingBankTransferProvider.body.find((provider) => provider.provider === 'bachs');
    assert.deepEqual(pendingBachs.merchantCapabilities.bank_transfer, { status: 'pending', confirmed: true });
    assert.deepEqual(pendingBachs.activeMerchantCapabilities, ['ngn_card_collection'],
      'requested or pending bank transfer is not presented as an available provider capability');
    const bankTransferActive = await sendSignedBachsEvent(server, {
      id: 'evt-bachs-bank-transfer-active',
      type: 'capability.updated',
      organization_id: 'acct_posimara_test',
      account: 'acct_posimara_test',
      data: {
        account: 'acct_posimara_test',
        capability: 'bank_transfer',
        status: 'active',
        requested: true,
      },
    });
    assert.equal(bankTransferActive.response.status, 200);
    const activeBankTransferProvider = await request(server, '/api/payments/providers', { token: ownerToken });
    const activeBachs = activeBankTransferProvider.body.find((provider) => provider.provider === 'bachs');
    assert.deepEqual(activeBachs.activeMerchantCapabilities, ['ngn_card_collection', 'bank_transfer']);
    assert.equal(activeBachs.adapterAvailable, false,
      'active capabilities do not bypass the explicit live collection gates');

    process.env.BACHS_ENV = 'sandbox';
    process.env.BACHS_SECRET_KEY = 'sk_sandbox_test-key';
    const onboarding = await request(server, '/api/bachs/onboarding-link', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(onboarding.response.status, 200);
    assert.deepEqual(onboarding.body, {
      url: 'https://onboarding.bachs.io/example-link',
      expiresAt: '2026-11-11T22:00:00.000Z',
    });
    const onboardingRequest = transportCalls.find((call) => call.url.pathname.endsWith('/account-links'));
    assert.equal(onboardingRequest.body.type, 'onboarding');
    assert.equal(db.prepare('SELECT onboarding_status FROM bachs_business_accounts WHERE business_id=?')
      .get(businessId).onboarding_status, 'submitted', 'a new hosted link does not erase signed onboarding state');

    const product = await request(server, '/api/products', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({
        name: 'Bachs Test Product', description: '', category: 'General',
        sellingPrice: 10.01, costPrice: 3, quantity: 5, minStock: 1,
      }),
    });
    assert.equal(product.response.status, 201);
    const order = await request(server, '/api/orders', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({
        paymentMethod: 'qr',
        items: [{ productId: product.body.id, quantity: 1 }],
      }),
    });
    assert.equal(order.response.status, 201);
    const createdCheckout = await request(server, '/api/qr-payments/create', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({ orderId: order.body.order.id }),
    });
    assert.equal(createdCheckout.response.status, 200, JSON.stringify(createdCheckout.body));
    assert.equal(createdCheckout.body.provider, 'bachs');
    assert.equal(createdCheckout.body.collectionAvailable, false, 'sandbox checkout URLs are not exposed to customer-facing QR routes');
    assert.equal(createdCheckout.body.checkoutUrl, null);
    const checkoutRequest = transportCalls.find((call) => call.url.pathname.endsWith('/v1/checkout-sessions'));
    assert.equal(checkoutRequest.method, 'POST');
    assert.equal(checkoutRequest.headers['X-Account-Id'], 'acct_posimara_test');
    assert.equal(checkoutRequest.headers['Idempotency-Key'], `bachs-checkout-${db.prepare('SELECT id FROM qr_payment_sessions WHERE payment_id=?').get(createdCheckout.body.id).id}`);
    assert.deepEqual(checkoutRequest.body.pricing, { amount: '10.01', currency: 'NGN' });
    assert.equal(checkoutRequest.body.reference, createdCheckout.body.reference);
    assert.equal(Object.hasOwn(checkoutRequest.body, 'amount'), false);
    assert.equal(Object.hasOwn(checkoutRequest.body, 'currency'), false);
    assert.equal(Object.hasOwn(checkoutRequest.body, 'platform_fee'), false, 'default commission is zero');
    const sessionId = checkoutRequest.body.metadata.posimara_qr_session_id;
    assert.equal(checkoutRequest.body.metadata.posimara_order_id, order.body.order.id);
    assert.equal(db.prepare('SELECT id FROM qr_payment_sessions WHERE id=? AND order_id=?').get(sessionId, order.body.order.id).id, sessionId);
    assert.equal(db.prepare('SELECT provider FROM payments WHERE id=?').get(createdCheckout.body.id).provider, 'bachs');

    const publicSummary = await request(server, `/api/public/qr-payments/${new URL(createdCheckout.body.paymentUrl).pathname.split('/').pop()}`);
    assert.equal(publicSummary.response.status, 200);
    assert.equal(publicSummary.body.checkoutUrl, null);
    assert.equal(publicSummary.body.collectionAvailable, false);
    assert.equal(Object.hasOwn(publicSummary.body, 'customer'), false);
    assert.equal(Object.hasOwn(publicSummary.body, 'customerId'), false);

    const checkoutId = db.prepare('SELECT provider_checkout_id FROM qr_payment_sessions WHERE id=?').get(sessionId).provider_checkout_id;
    const validEvent = {
      id: 'evt-bachs-success',
      type: 'checkout.completed',
      event_source: 'connect',
      organization_id: 'acct_posimara_test',
      account: 'acct_posimara_test',
      data: {
        checkout_id: checkoutId,
        status: 'completed',
        payment_status: 'paid',
        amount: '10.01',
        currency: 'NGN',
      },
    };
    const validRaw = Buffer.from(JSON.stringify(validEvent));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const validHeaders = {
      'Content-Type': 'application/json',
      'X-Bachs-Signature-V2': signV2(webhookSecret, timestamp, validRaw, ['0'.repeat(64)]),
    };
    const badSignature = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: { ...validHeaders, 'X-Bachs-Signature-V2': `t=${timestamp},v1=${'0'.repeat(64)}` },
      body: validRaw,
    });
    assert.equal(badSignature.response.status, 401);
    const staleSignature = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bachs-Signature-V2': signV2(webhookSecret, String(Number(timestamp) - 301), validRaw),
      },
      body: validRaw,
    });
    assert.equal(staleSignature.response.status, 401);

    const mismatchRaw = Buffer.from(JSON.stringify({
      ...validEvent,
      id: 'evt-bachs-mismatch',
      data: { ...validEvent.data, amount: '10.02' },
    }));
    const mismatch = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bachs-Timestamp': timestamp,
        'X-Bachs-Signature': signLegacy(webhookSecret, timestamp, mismatchRaw),
      },
      body: mismatchRaw,
    });
    assert.equal(mismatch.response.status, 409);
    assert.equal(db.prepare('SELECT payment_status FROM orders WHERE id=?').get(order.body.order.id).payment_status, 'pending');
    assert.equal(db.prepare('SELECT quantity,reserved FROM inventory WHERE product_id=?').get(product.body.id).quantity, 5);
    const wrongAccountRaw = Buffer.from(JSON.stringify({
      ...validEvent,
      id: 'evt-bachs-wrong-account',
      organization_id: 'acct_someone_else',
      account: 'acct_someone_else',
    }));
    const wrongAccount = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bachs-Signature-V2': signV2(webhookSecret, timestamp, wrongAccountRaw),
      },
      body: wrongAccountRaw,
    });
    assert.equal(wrongAccount.response.status, 409);
    const wrongCheckoutRaw = Buffer.from(JSON.stringify({
      ...validEvent,
      id: 'evt-bachs-wrong-checkout',
      data: { ...validEvent.data, checkout_id: 'chk_not_for_this_order' },
    }));
    const wrongCheckout = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bachs-Signature-V2': signV2(webhookSecret, timestamp, wrongCheckoutRaw),
      },
      body: wrongCheckoutRaw,
    });
    assert.equal(wrongCheckout.response.status, 404);

    const accepted = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: validHeaders,
      body: validRaw,
    });
    assert.equal(accepted.response.status, 200, JSON.stringify(accepted.body));
    assert.equal(accepted.body.completed, true);
    assert.ok(accepted.body.receiptId);
    const qrPaymentDetails = await request(server, `/api/payments/${createdCheckout.body.reference}`, { token: ownerToken });
    assert.equal(qrPaymentDetails.response.status, 200);
    assert.equal(qrPaymentDetails.body.status, 'paid');
    assert.equal(qrPaymentDetails.body.confirmationSource, 'provider_verified');
    assert.equal(qrPaymentDetails.body.order.id, order.body.order.id);
    assert.ok(qrPaymentDetails.body.receiptId);
    const reusedEventRaw = Buffer.from(JSON.stringify({
      ...validEvent,
      type: 'collection.succeeded',
    }));
    const eventIdReuse = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bachs-Signature-V2': signV2(webhookSecret, timestamp, reusedEventRaw),
      },
      body: reusedEventRaw,
    });
    assert.equal(eventIdReuse.response.status, 409, 'an event ID cannot be replayed with a different payload');
    const duplicate = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: validHeaders,
      body: validRaw,
    });
    assert.equal(duplicate.response.status, 200);
    assert.equal(duplicate.body.duplicate, true);
    assert.equal(db.prepare('SELECT payment_status FROM orders WHERE id=?').get(order.body.order.id).payment_status, 'paid');
    assert.deepEqual(db.prepare('SELECT quantity,reserved FROM inventory WHERE product_id=?').get(product.body.id), { quantity: 4, reserved: 0 });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM receipts WHERE order_id=?').get(order.body.order.id).count, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM inventory_movements WHERE product_id=? AND reason='bachs_payment'").get(product.body.id).count, 1);

    process.env.BACHS_PLATFORM_FEE_PERCENT = '2.5';
    process.env.BACHS_ENV = 'live';
    process.env.BACHS_SECRET_KEY = 'sk_live_test-key';
    const liveBeforeEnable = await request(server, '/api/bachs/account', { token: ownerToken });
    assert.equal(liveBeforeEnable.body.collectionReady, false);
    assert.ok(liveBeforeEnable.body.message.includes('BACHS_CONNECT_PLATFORM_NOT_CONFIRMED'));
    assert.ok(liveBeforeEnable.body.message.includes('BACHS_CHECKOUT_EXPIRY_NOT_CONFIRMED'));
    process.env.BACHS_CONNECT_PLATFORM_ACTIVE = 'true';
    process.env.BACHS_CHECKOUT_EXPIRY_COMPATIBLE = 'true';
    const secondOrder = await request(server, '/api/orders', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({
        paymentMethod: 'qr',
        items: [{ productId: product.body.id, quantity: 1 }],
      }),
    });
    const secondCheckout = await request(server, '/api/qr-payments/create', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({ orderId: secondOrder.body.order.id }),
    });
    assert.equal(secondCheckout.response.status, 200);
    assert.equal(secondCheckout.body.collectionAvailable, true);
    assert.equal(secondCheckout.body.checkoutUrl, 'https://checkout.bachs.io/session-2');
    const cashierStatus = await request(server, `/api/qr-payments/${secondCheckout.body.reference}`, { token: ownerToken });
    assert.equal(cashierStatus.body.checkoutUrl, secondCheckout.body.checkoutUrl);
    assert.equal(cashierStatus.body.collectionAvailable, true);
    const livePublicSummary = await request(server, `/api/public/qr-payments/${new URL(secondCheckout.body.paymentUrl).pathname.split('/').pop()}`);
    assert.equal(livePublicSummary.body.checkoutUrl, secondCheckout.body.checkoutUrl);
    assert.equal(livePublicSummary.body.collectionAvailable, true);
    const explicitFeeRequest = transportCalls.filter((call) => call.url.pathname.endsWith('/v1/checkout-sessions')).at(-1);
    assert.equal(explicitFeeRequest.body.pricing.amount, '10.01');
    assert.equal(explicitFeeRequest.body.platform_fee, '0.25');
    assert.equal(explicitFeeRequest.headers['X-Account-Id'], 'acct_posimara_test');

    const secondSessionId = explicitFeeRequest.body.metadata.posimara_qr_session_id;
    const secondCheckoutId = db.prepare('SELECT provider_checkout_id FROM qr_payment_sessions WHERE id=?').get(secondSessionId).provider_checkout_id;
    const collectedRaw = Buffer.from(JSON.stringify({
      id: 'evt-ordering-collection',
      type: 'collection.succeeded',
      event_source: 'connect',
      organization_id: 'acct_posimara_test',
      account: 'acct_posimara_test',
      data: {
        checkout_id: secondCheckoutId, status: 'SUCCEEDED', amount: '10.01', currency: 'NGN',
      },
    }));
    const collectionTimestamp = String(Math.floor(Date.now() / 1000));
    const collected = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bachs-Signature-V2': signV2(webhookSecret, collectionTimestamp, collectedRaw),
      },
      body: collectedRaw,
    });
    assert.equal(collected.response.status, 200);
    assert.equal(collected.body.completed, true, 'collection.succeeded alone is sufficient after amount/account validation');
    const paidFirstRaw = Buffer.from(JSON.stringify({
      id: 'evt-ordering-checkout',
      type: 'checkout.completed',
      event_source: 'connect',
      organization_id: 'acct_posimara_test',
      account: 'acct_posimara_test',
      data: {
        checkout_id: secondCheckoutId, status: 'completed', payment_status: 'paid', amount: '10.01', currency: 'NGN',
      },
    }));
    const paidFirstTimestamp = String(Math.floor(Date.now() / 1000));
    const paidFirst = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bachs-Signature-V2': signV2(webhookSecret, paidFirstTimestamp, paidFirstRaw),
      },
      body: paidFirstRaw,
    });
    assert.equal(paidFirst.response.status, 200);
    assert.equal(paidFirst.body.completed, true, 'checkout.completed arriving second is handled idempotently');
    assert.equal(db.prepare('SELECT quantity,reserved FROM inventory WHERE product_id=?').get(product.body.id).quantity, 3);

    const replaceableOrder = await request(server, '/api/orders', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({
        paymentMethod: 'qr',
        items: [{ productId: product.body.id, quantity: 1 }],
      }),
    });
    assert.equal(replaceableOrder.response.status, 201);
    const firstReplaceableQr = await request(server, '/api/qr-payments/create', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({ orderId: replaceableOrder.body.order.id }),
    });
    assert.equal(firstReplaceableQr.response.status, 200);
    const oldSession = db.prepare(
      'SELECT * FROM qr_payment_sessions WHERE payment_id=?'
    ).get(firstReplaceableQr.body.id);
    const oldPayment = db.prepare('SELECT * FROM payments WHERE id=?').get(oldSession.payment_id);
    db.prepare('UPDATE qr_payment_sessions SET expires_at=? WHERE id=?')
      .run(Math.floor(Date.now() / 1000) - 1, oldSession.id);
    const oldQrToken = new URL(firstReplaceableQr.body.paymentUrl).pathname.split('/').pop();
    const locallyExpiredQr = await request(server, `/api/public/qr-payments/${oldQrToken}`);
    assert.equal(locallyExpiredQr.response.status, 410);
    assert.equal(db.prepare('SELECT status FROM payments WHERE id=?').get(oldPayment.id).status, 'pending',
      'local QR expiry does not falsely cancel a provider payment');
    const blockedReplacement = await request(server, '/api/qr-payments/create', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({ orderId: replaceableOrder.body.order.id }),
    });
    assert.equal(blockedReplacement.response.status, 409);
    assert.equal(blockedReplacement.body.code, 'BACHS_CHECKOUT_STILL_OPEN');
    assert.equal(db.prepare('SELECT status FROM payments WHERE id=?').get(oldPayment.id).status, 'pending');

    db.prepare('UPDATE qr_payment_sessions SET provider_checkout_expires_at=? WHERE id=?')
      .run(Math.floor(Date.now() / 1000) - 1, oldSession.id);
    const safeReplacement = await request(server, '/api/qr-payments/create', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({ orderId: replaceableOrder.body.order.id }),
    });
    assert.equal(safeReplacement.response.status, 200, JSON.stringify(safeReplacement.body));
    const supersededSession = db.prepare(
      'SELECT status,provider_checkout_superseded FROM qr_payment_sessions WHERE id=?'
    ).get(oldSession.id);
    assert.equal(supersededSession.status, 'cancelled');
    assert.equal(supersededSession.provider_checkout_superseded, 1);
    assert.equal(db.prepare('SELECT status FROM payments WHERE id=?').get(oldPayment.id).status, 'cancelled');

    const staleCheckoutEvent = Buffer.from(JSON.stringify({
      id: 'evt-bachs-replaced-checkout',
      type: 'checkout.completed',
      organization_id: 'acct_posimara_test',
      account: 'acct_posimara_test',
      data: {
        checkout_id: oldSession.provider_checkout_id,
        payment_status: 'paid',
        amount: '10.01',
        currency: 'NGN',
      },
    }));
    const staleCheckoutTimestamp = String(Math.floor(Date.now() / 1000));
    const staleCheckoutWebhook = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bachs-Signature-V2': signV2(webhookSecret, staleCheckoutTimestamp, staleCheckoutEvent),
      },
      body: staleCheckoutEvent,
    });
    assert.equal(staleCheckoutWebhook.response.status, 200);
    assert.equal(staleCheckoutWebhook.body.ignored, true);
    assert.equal(db.prepare('SELECT payment_status FROM orders WHERE id=?').get(replaceableOrder.body.order.id).payment_status, 'pending',
      'a replaced checkout cannot complete through a late webhook');

    const freshSession = db.prepare(
      'SELECT * FROM qr_payment_sessions WHERE payment_id=?'
    ).get(safeReplacement.body.id);
    const freshCheckoutEvent = Buffer.from(JSON.stringify({
      id: 'evt-bachs-replacement-checkout',
      type: 'collection.succeeded',
      organization_id: 'acct_posimara_test',
      data: {
        checkout_id: freshSession.provider_checkout_id,
        status: 'SUCCEEDED',
        amount: '10.01',
        currency: 'NGN',
      },
    }));
    const freshCheckoutTimestamp = String(Math.floor(Date.now() / 1000));
    const freshCheckoutWebhook = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bachs-Signature-V2': signV2(webhookSecret, freshCheckoutTimestamp, freshCheckoutEvent),
      },
      body: freshCheckoutEvent,
    });
    assert.equal(freshCheckoutWebhook.response.status, 200);
    assert.equal(freshCheckoutWebhook.body.completed, true);
    assert.equal(db.prepare('SELECT payment_status FROM orders WHERE id=?').get(replaceableOrder.body.order.id).payment_status, 'paid');

    const cardOrder = await request(server, '/api/orders', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({
        paymentMethod: 'card',
        items: [{ productId: product.body.id, quantity: 1 }],
      }),
    });
    assert.equal(cardOrder.response.status, 201);
    const initiatedBachsPayment = await request(server, '/api/payments/initiate', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({
        orderId: cardOrder.body.order.id,
        method: 'card',
        provider: 'bachs',
      }),
    });
    assert.equal(initiatedBachsPayment.response.status, 201, JSON.stringify(initiatedBachsPayment.body));
    assert.equal(initiatedBachsPayment.body.provider, 'bachs');
    assert.equal(initiatedBachsPayment.body.collectionAvailable, true);
    assert.equal(initiatedBachsPayment.body.checkoutUrl, 'https://checkout.bachs.io/session-5');
    const cardCheckoutRequest = transportCalls.filter((call) => call.url.pathname.endsWith('/v1/checkout-sessions')).at(-1);
    assert.equal(cardCheckoutRequest.headers['X-Account-Id'], 'acct_posimara_test');
    const cardCheckoutId = db.prepare(
      'SELECT provider_checkout_id FROM qr_payment_sessions WHERE payment_id=?'
    ).get(db.prepare('SELECT id FROM payments WHERE reference=?').get(initiatedBachsPayment.body.paymentReference).id)
      .provider_checkout_id;
    const cardSuccessRaw = Buffer.from(JSON.stringify({
      id: 'evt-bachs-card-initiate',
      type: 'checkout.completed',
      event_source: 'connect',
      organization_id: 'acct_posimara_test',
      account: 'acct_posimara_test',
      data: { checkout_id: cardCheckoutId, status: 'completed', payment_status: 'paid', amount: '10.01', currency: 'NGN' },
    }));
    const cardSuccessTimestamp = String(Math.floor(Date.now() / 1000));
    const cardSuccess = await request(server, '/api/webhooks/bachs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bachs-Signature-V2': signV2(webhookSecret, cardSuccessTimestamp, cardSuccessRaw),
      },
      body: cardSuccessRaw,
    });
    assert.equal(cardSuccess.response.status, 200);
    assert.equal(cardSuccess.body.completed, true);
    const cardStatus = await request(server, `/api/payments/${initiatedBachsPayment.body.paymentReference}`, { token: ownerToken });
    assert.equal(cardStatus.body.status, 'paid');
    assert.equal(cardStatus.body.receiptId, cardSuccess.body.receiptId);
    assert.equal(cardStatus.body.confirmationSource, 'provider_verified');

    const onlineOrder = await request(server, '/api/orders', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({
        source: 'online',
        paymentMethod: 'card',
        items: [{ productId: product.body.id, quantity: 1 }],
      }),
    });
    assert.equal(onlineOrder.response.status, 201);
    const blockedWebsiteInitiation = await request(server, '/api/payments/initiate', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({ orderId: onlineOrder.body.order.id, method: 'card', provider: 'bachs' }),
    });
    assert.equal(blockedWebsiteInitiation.response.status, 409);
    assert.equal(blockedWebsiteInitiation.body.code, 'WEBSITE_ORDER_COLLECTION_CONFLICT');
    const blockedCashInitiation = await request(server, '/api/payments/initiate', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({ orderId: cardOrder.body.order.id, method: 'cash', provider: 'bachs' }),
    });
    assert.equal(blockedCashInitiation.response.status, 400);

    process.env.BACHS_ENV = 'sandbox';
    process.env.BACHS_SECRET_KEY = 'sk_sandbox_test-key';
    const payoutPayload = {
      requestId: randomUUID(),
      destinationId: 'pd_usable_ngn',
      amount: '1000.00',
      confirm: true,
    };
    const payoutBeforeCapability = await request(server, '/api/bachs/payouts', {
      token: ownerToken, method: 'POST', body: JSON.stringify(payoutPayload),
    });
    assert.equal(payoutBeforeCapability.response.status, 503);
    assert.equal(payoutBeforeCapability.body.blocker, 'RECIPIENT_PAYOUTS_CAPABILITY_NOT_CONFIRMED');
    const activePayoutCapability = await sendSignedBachsEvent(server, {
      id: 'evt-bachs-payout-capability-active',
      type: 'capability.updated',
      organization_id: 'acct_posimara_test',
      account: 'acct_posimara_test',
      data: {
        account: 'acct_posimara_test',
        capability: 'payouts',
        status: 'active',
        requested: true,
      },
    });
    assert.equal(activePayoutCapability.response.status, 200);
    const payouts = await request(server, '/api/payments/bachs/payout-readiness', { token: ownerToken });
    assert.equal(payouts.response.status, 200);
    assert.equal(payouts.body.available, true);
    assert.deepEqual(payouts.body.recipientPayoutCapability, { status: 'active', confirmed: true });

    process.env.BACHS_ENV = 'live';
    process.env.BACHS_SECRET_KEY = 'sk_live_test-key';
    const unsafeLivePayoutReadiness = await request(server, '/api/payments/bachs/payout-readiness', { token: ownerToken });
    assert.equal(unsafeLivePayoutReadiness.body.available, false);
    assert.equal(unsafeLivePayoutReadiness.body.blocker, 'BACHS_SANDBOX_ONLY_OUTSIDE_PRODUCTION');
    process.env.BACHS_ENV = 'sandbox';
    process.env.BACHS_SECRET_KEY = 'sk_sandbox_test-key';

    const balance = await request(server, '/api/bachs/balance', { token: ownerToken });
    assert.equal(balance.response.status, 200);
    assert.equal(balance.body.currency, 'NGN');
    assert.equal(balance.body.available, '2000.00');
    assert.equal(balance.body.pending, '25.00');
    assert.equal(balance.body.canWithdraw, true);
    const balanceRequest = transportCalls.find((call) => call.url.pathname === '/v1/balances');
    assert.equal(balanceRequest.headers['X-Account-Id'], 'acct_posimara_test');
    const transactions = await request(server, '/api/bachs/transactions?limit=10&offset=0', { token: ownerToken });
    assert.equal(transactions.response.status, 200);
    assert.ok(Array.isArray(transactions.body));
    assert.deepEqual(transactions.body[0], {
      id: 'chrg_mock_1',
      reference: 'order-123',
      status: 'succeeded',
      amount: '10.01',
      currency: 'NGN',
      createdAt: '2026-11-11T12:00:00.000Z',
    });
    const paymentListRequest = transportCalls.find((call) => call.url.pathname === '/v1/payments');
    assert.equal(paymentListRequest.headers['X-Account-Id'], 'acct_posimara_test');
    assert.equal(paymentListRequest.url.searchParams.get('limit'), '10');
    assert.equal(paymentListRequest.url.searchParams.get('offset'), '0');
    const destinationList = await request(server, '/api/bachs/payout-destinations', { token: ownerToken });
    assert.equal(destinationList.response.status, 200);
    assert.equal(destinationList.body.destinations.length, 2);
    assert.equal(destinationList.body.destinations[0].isUsable, true);
    assert.equal(destinationList.body.destinations[0].accountName, 'Bachs Shop Limited');
    assert.equal(destinationList.body.destinations[0].accountNumberLast4, '6789');
    assert.equal(Object.hasOwn(destinationList.body.destinations[0], 'account_number'), false);

    const payoutWithoutConfirmation = await request(server, '/api/bachs/payouts', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({ ...payoutPayload, confirm: undefined }),
    });
    assert.equal(payoutWithoutConfirmation.response.status, 400);
    const numericAmount = await request(server, '/api/bachs/payouts', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({ ...payoutPayload, requestId: randomUUID(), amount: 1000 }),
    });
    assert.equal(numericAmount.response.status, 400, 'payout amounts must be exact decimal strings');
    const unusableDestination = await request(server, '/api/bachs/payouts', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({ ...payoutPayload, requestId: randomUUID(), destinationId: 'pd_pending_ngn' }),
    });
    assert.equal(unusableDestination.response.status, 409);

    const payoutAttempt = await request(server, '/api/bachs/payouts', {
      token: ownerToken, method: 'POST', body: JSON.stringify(payoutPayload),
    });
    assert.equal(payoutAttempt.response.status, 201, JSON.stringify(payoutAttempt.body));
    assert.equal(payoutAttempt.body.amount, '1000.00');
    assert.equal(payoutAttempt.body.currency, 'NGN');
    assert.equal(payoutAttempt.body.fee, '10.00');
    assert.equal(payoutAttempt.body.totalDebited, '1010.00');
    assert.equal(payoutAttempt.body.destinationId, 'pd_usable_ngn');
    const payoutRequest = transportCalls.find((call) => call.url.pathname === '/v1/payouts' && call.method === 'POST');
    assert.equal(payoutRequest.headers['X-Account-Id'], 'acct_posimara_test');
    assert.match(payoutRequest.headers['Idempotency-Key'], /^posimara-payout-[a-f0-9]{12}-[0-9a-f-]{36}$/);
    assert.deepEqual(payoutRequest.body, {
      destination: 'pd_usable_ngn',
      amount: '1000.00',
      reference: payoutAttempt.body.reference,
    });
    const payoutCallCount = transportCalls.filter((call) => call.url.pathname === '/v1/payouts' && call.method === 'POST').length;
    const repeatedPayoutIntent = await request(server, '/api/bachs/payouts', {
      token: ownerToken, method: 'POST', body: JSON.stringify(payoutPayload),
    });
    assert.equal(repeatedPayoutIntent.response.status, 200);
    assert.equal(repeatedPayoutIntent.body.id, payoutAttempt.body.id);
    assert.equal(transportCalls.filter((call) => call.url.pathname === '/v1/payouts' && call.method === 'POST').length, payoutCallCount);
    const requestIdReuse = await request(server, '/api/bachs/payouts', {
      token: ownerToken,
      method: 'POST',
      body: JSON.stringify({ ...payoutPayload, amount: '900.00' }),
    });
    assert.equal(requestIdReuse.response.status, 409);

    payoutMode = 'server_error';
    const uncertainRequest = { ...payoutPayload, requestId: randomUUID(), amount: '300.00' };
    const uncertainPayout = await request(server, '/api/bachs/payouts', {
      token: ownerToken, method: 'POST', body: JSON.stringify(uncertainRequest),
    });
    assert.equal(uncertainPayout.response.status, 202);
    assert.equal(uncertainPayout.body.requestStatus, 'unknown');
    assert.equal(uncertainPayout.body.reconciliationRequired, true);
    const uncertainRow = db.prepare('SELECT * FROM bachs_payout_requests WHERE request_id=?')
      .get(uncertainRequest.requestId);
    const uncertainPostCount = transportCalls.filter((call) => call.url.pathname === '/v1/payouts' && call.method === 'POST').length;
    const uncertainRetry = await request(server, '/api/bachs/payouts', {
      token: ownerToken, method: 'POST', body: JSON.stringify(uncertainRequest),
    });
    assert.equal(uncertainRetry.response.status, 202);
    assert.equal(transportCalls.filter((call) => call.url.pathname === '/v1/payouts' && call.method === 'POST').length, uncertainPostCount,
      'an uncertain payout is reconciled, never automatically resubmitted');
    const eventualPayout = providerPayout({
      body: { amount: uncertainRow.amount, destination: uncertainRow.destination_id, reference: uncertainRow.reference },
    });
    providerPayouts.push(eventualPayout);
    const reconciledPayout = await request(server, `/api/bachs/payout-requests/${uncertainRequest.requestId}`, { token: ownerToken });
    assert.equal(reconciledPayout.response.status, 200);
    assert.equal(reconciledPayout.body.id, eventualPayout.id);
    assert.equal(reconciledPayout.body.requestStatus, 'submitted');
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
