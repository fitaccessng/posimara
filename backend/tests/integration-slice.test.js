const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHmac } = require('node:crypto');

const databasePath = path.join(os.tmpdir(), `posimara-integrations-${process.pid}-${randomUUID()}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = databasePath;
process.env.JWT_SECRET = 'test-integration-slice-secret';
process.env.INTEGRATION_ENCRYPTION_KEY = 'a'.repeat(64);

const {
  app, db, configureIntegrationDependencies, drainIntegrationSyncQueue, stopIntegrationSyncWorker,
} = require('../server');

async function request(server, route, { token, headers = {}, ...options } = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    ...options,
    headers: {
      ...(options.body === undefined || Buffer.isBuffer(options.body) ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });
  return { response, body: await response.json().catch(() => null) };
}

async function register(server, suffix) {
  const result = await request(server, '/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      businessName: `Integration Shop ${suffix}`,
      name: `Integration Owner ${suffix}`,
      email: `integration-${suffix}-${Date.now()}@posimara.test`,
      password: 'IntegrationTest123!',
    }),
  });
  assert.equal(result.response.status, 201);
  return result.body;
}

function signature(secret, timestamp, body) {
  return `sha256=${createHmac('sha256', secret).update(timestamp).update('.').update(body).digest('hex')}`;
}

test.after(() => {
  stopIntegrationSyncWorker();
  configureIntegrationDependencies();
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${databasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

test('connectors encrypt credentials, enforce ownership and permissions, perform safe smoke tests, and verify webhooks', async () => {
  assert.ok(db.prepare('SELECT version FROM schema_migrations WHERE version=9').get(), 'additive commerce migrations applied');
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='integration_sync_attempts'").get());
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  try {
    const owner = await register(server, 'owner');
    const secondOwner = await register(server, 'second');
    db.prepare("UPDATE business_subscriptions SET plan_id='business',status='active',assignment_source='paid' WHERE business_id IN (?,?)")
      .run(owner.user.business_id, secondOwner.user.business_id);
    const unauthenticated = await request(server, '/api/integrations');
    assert.equal(unauthenticated.response.status, 401);

    const cashier = await request(server, '/api/staff', {
      token: owner.token,
      method: 'POST',
      body: JSON.stringify({
        name: 'Integration Cashier',
        email: `integration-cashier-${Date.now()}@posimara.test`,
        password: 'CashierTest123!',
        role: 'Cashier',
      }),
    });
    assert.equal(cashier.response.status, 201);
    const cashierLogin = await request(server, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: cashier.body.user.email, password: 'CashierTest123!' }),
    });
    assert.equal(cashierLogin.response.status, 200);
    const forbidden = await request(server, '/api/integrations/custom', {
      token: cashierLogin.body.token,
      method: 'PUT',
      body: JSON.stringify({
        baseUrl: 'https://custom.posimara-integration.com',
        credentials: { token: 'custom-token', webhookSecret: 'a-custom-webhook-secret' },
      }),
    });
    assert.equal(forbidden.response.status, 403);

    const noKey = process.env.INTEGRATION_ENCRYPTION_KEY;
    delete process.env.INTEGRATION_ENCRYPTION_KEY;
    const keyMissing = await request(server, '/api/integrations/custom', {
      token: owner.token,
      method: 'PUT',
      body: JSON.stringify({
        baseUrl: 'https://custom.posimara-integration.com',
        credentials: { token: 'custom-token', webhookSecret: 'a-custom-webhook-secret' },
      }),
    });
    assert.equal(keyMissing.response.status, 503);
    process.env.INTEGRATION_ENCRYPTION_KEY = noKey;

    let resolvedAddress = '93.184.216.34';
    const requests = [];
    configureIntegrationDependencies({
      resolveHost: async () => [{ address: resolvedAddress, family: 4 }],
      transport: async (outbound) => {
        requests.push(outbound);
        if (outbound.url.hostname === 'failure.posimara-integration.com') throw new Error('upstream leaked-token-test');
        if (outbound.method !== 'GET' && outbound.method !== 'undefined') {
          if (outbound.url.hostname.includes('woo.')) return { statusCode: 200, body: { id: 'woo-product-remote' } };
          if (outbound.url.hostname === 'store.myshopify.com') return { statusCode: 200, body: { product: { id: 'shopify-product-remote' } } };
          return { statusCode: 200, body: { id: 'custom-product-remote' } };
        }
        return { statusCode: 200 };
      },
    });

    const configs = [
      {
        provider: 'woocommerce',
        baseUrl: 'https://woo.posimara-integration.com',
        credentials: {
          consumerKey: 'ck_example_secret',
          consumerSecret: 'cs_example_secret',
          webhookSecret: 'woocommerce-webhook-secret',
        },
      },
      {
        provider: 'shopify',
        baseUrl: 'https://store.myshopify.com',
        credentials: {
          accessToken: 'shpat_example_secret',
          webhookSecret: 'shopify-webhook-secret',
        },
      },
      {
        provider: 'custom',
        baseUrl: 'https://custom.posimara-integration.com',
        credentials: {
          token: 'custom-example-secret',
          webhookSecret: 'custom-webhook-secret',
        },
      },
    ];
    const configured = {};
    for (const config of configs) {
      const { provider, ...configPayload } = config;
      const saved = await request(server, `/api/integrations/${config.provider}`, {
        token: owner.token,
        method: 'PUT',
        body: JSON.stringify(configPayload),
      });
      assert.equal(saved.response.status, 200);
      assert.equal(saved.body.status, 'configured');
      configured[config.provider] = saved.body;

      const rawRecord = db.prepare(
        'SELECT credentials_encrypted FROM integrations WHERE id = ?'
      ).get(saved.body.integrationId);
      assert.ok(rawRecord.credentials_encrypted);
      for (const secret of Object.values(config.credentials)) {
        assert.equal(rawRecord.credentials_encrypted.includes(secret), false, 'credential must not be stored in plaintext');
      }

      const tested = await request(server, `/api/integrations/${config.provider}/test`, {
        token: owner.token,
        method: 'POST',
        body: JSON.stringify({}),
      });
      assert.equal(tested.response.status, 200);
      assert.equal(tested.body.status, 'connected');
    }
    assert.equal(requests[0].url.pathname, '/wp-json/wc/v3/system_status');
    assert.equal(requests[0].headers.Authorization, `Basic ${Buffer.from('ck_example_secret:cs_example_secret').toString('base64')}`);
    assert.equal(requests[1].url.pathname, '/admin/api/2026-10/shop.json');
    assert.equal(requests[1].headers['X-Shopify-Access-Token'], 'shpat_example_secret');
    assert.equal(requests[2].url.pathname, '/health');
    assert.equal(requests[2].headers.Authorization, 'Bearer custom-example-secret');

    const ownList = await request(server, '/api/integrations', { token: owner.token });
    assert.equal(ownList.response.status, 200);
    assert.equal(ownList.body.integrations.length, 3);
    assert.equal(JSON.stringify(ownList.body).includes('example_secret'), false);
    const secondList = await request(server, '/api/integrations', { token: secondOwner.token });
    assert.deepEqual(secondList.body.integrations, []);
    const secondTest = await request(server, '/api/integrations/custom/test', {
      token: secondOwner.token, method: 'POST', body: JSON.stringify({}),
    });
    assert.equal(secondTest.response.status, 409);

    const invalidUrls = [
      'http://woo.posimara-integration.com',
      'https://user:password@woo.posimara-integration.com',
      'https://127.0.0.1',
      'https://[::1]',
      'https://woo.posimara-integration.com/private/path',
      'https://woo.posimara-integration.com?next=posimara-integration.com',
    ];
    for (const baseUrl of invalidUrls) {
      const invalid = await request(server, '/api/integrations/custom', {
        token: owner.token,
        method: 'PUT',
        body: JSON.stringify({
          baseUrl,
          credentials: { token: 'custom-secret', webhookSecret: 'custom-webhook-secret' },
        }),
      });
      assert.equal(invalid.response.status, 400, baseUrl);
    }

    const dnsBlockedConfig = await request(server, '/api/integrations/custom', {
      token: owner.token,
      method: 'PUT',
      body: JSON.stringify({
        baseUrl: 'https://private-dns.posimara-integration.com',
        credentials: { token: 'private-target-secret', webhookSecret: 'custom-webhook-secret' },
      }),
    });
    assert.equal(dnsBlockedConfig.response.status, 200);
    resolvedAddress = '10.20.30.40';
    const callCountBeforeBlocked = requests.length;
    const dnsBlockedTest = await request(server, '/api/integrations/custom/test', {
      token: owner.token, method: 'POST', body: JSON.stringify({}),
    });
    assert.equal(dnsBlockedTest.response.status, 400);
    assert.equal(dnsBlockedTest.body.code, 'SSRF_BLOCKED');
    assert.equal(requests.length, callCountBeforeBlocked, 'transport must not contact a private DNS target');

    resolvedAddress = '93.184.216.34';
    const failingConfig = await request(server, '/api/integrations/custom', {
      token: owner.token,
      method: 'PUT',
      body: JSON.stringify({
        baseUrl: 'https://failure.posimara-integration.com',
        credentials: { token: 'must-not-leak', webhookSecret: 'custom-webhook-secret' },
      }),
    });
    const failedTest = await request(server, '/api/integrations/custom/test', {
      token: owner.token, method: 'POST', body: JSON.stringify({}),
    });
    assert.equal(failingConfig.response.status, 200);
    assert.equal(failedTest.response.status, 502);
    assert.equal(JSON.stringify(failedTest.body).includes('must-not-leak'), false);
    assert.equal(JSON.stringify(failedTest.body).includes('upstream leaked-token-test'), false);
    assert.ok((await request(server, '/api/integrations/history', { token: owner.token })).body
      .some((row) => row.action === 'integration.connection_test_failed'));

    const customConfig = await request(server, '/api/integrations/custom', {
      token: owner.token,
      method: 'PUT',
      body: JSON.stringify({
        baseUrl: configs[2].baseUrl,
        credentials: configs[2].credentials,
      }),
    });
    assert.equal(customConfig.response.status, 200);
    const businessId = owner.user.business_id;
    const branchId = db.prepare('SELECT id FROM branches WHERE business_id=? ORDER BY created_at LIMIT 1').get(businessId).id;
    const localProductId = randomUUID();
    db.prepare(
      `INSERT INTO products(id,business_id,branch_id,name,description,sku,selling_price,cost_price,quantity,status)
       VALUES(?,?,?,?,?,?,?,?,?,?)`
    ).run(localProductId, businessId, branchId, 'POS-owned product', 'POS description', 'POS-SKU', 1250, 500, 10, 'active');
    db.prepare('INSERT INTO inventory(id,business_id,product_id,branch_id,quantity,reserved) VALUES(?,?,?,?,?,?)')
      .run(randomUUID(), businessId, localProductId, branchId, 10, 0);
    const mapProduct = await request(server, '/api/integrations/custom/mappings', {
      token: owner.token, method: 'PUT',
      body: JSON.stringify({ objectType: 'product', externalId: 'website-product-99', localId: localProductId }),
    });
    assert.equal(mapProduct.response.status, 200);
    for (const [provider, externalId] of [['woocommerce', 'woo-product-99'], ['shopify', 'shopify-product-99']]) {
      const mapped = await request(server, `/api/integrations/${provider}/mappings`, {
        token: owner.token, method: 'PUT',
        body: JSON.stringify({ objectType: 'product', externalId, localId: localProductId }),
      });
      assert.equal(mapped.response.status, 200);
    }
    const webhookBody = Buffer.from(JSON.stringify({
      id: 'website-order-123', customer: { id: 'website-customer-42', name: 'Web Customer', email: 'web@example.test' }, status: 'pending',
      line_items: [{ product_id: 'website-product-99', quantity: 2 }],
      name: 'must not overwrite POS product', sku: 'website-sku', quantity: 999,
    }));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const webhookPath = `/api/integrations/webhooks/custom/${customConfig.body.integrationId}`;
    const webhookHeaders = {
      'Content-Type': 'application/json',
      'X-Posimara-Timestamp': timestamp,
      'X-Posimara-Event-Id': 'evt-order-123',
      'X-Posimara-Signature': signature(configs[2].credentials.webhookSecret, timestamp, webhookBody),
    };
    const invalidSignature = await request(server, webhookPath, {
      method: 'POST',
      headers: { ...webhookHeaders, 'X-Posimara-Signature': 'sha256=' + '0'.repeat(64) },
      body: webhookBody,
    });
    assert.equal(invalidSignature.response.status, 401);

    const webhook = await request(server, webhookPath, {
      method: 'POST', headers: webhookHeaders, body: webhookBody,
    });
    assert.equal(webhook.response.status, 200, JSON.stringify(webhook.body));
    assert.equal(webhook.body.synchronized, true);
    assert.equal(webhook.body.duplicateOrder, false);
    const websiteOrder = db.prepare('SELECT * FROM orders WHERE id=?').get(webhook.body.orderId);
    assert.equal(websiteOrder.source, 'online');
    assert.equal(websiteOrder.external_order_id, 'website-order-123');
    assert.equal(websiteOrder.external_customer_id, 'website-customer-42');
    assert.equal(websiteOrder.external_customer_name, 'Web Customer');
    assert.equal(websiteOrder.external_customer_email, 'web@example.test');
    assert.equal(websiteOrder.payment_status, 'pending');
    assert.equal(websiteOrder.website_stock_state, 'reserved');
    assert.equal(db.prepare('SELECT quantity,reserved FROM inventory WHERE product_id=?').get(localProductId).reserved, 2);
    const posProduct = db.prepare('SELECT name,sku,quantity FROM products WHERE id=?').get(localProductId);
    assert.equal(posProduct.name, 'POS-owned product');
    assert.equal(posProduct.sku, 'POS-SKU');
    assert.equal(posProduct.quantity, 10);
    assert.equal(db.prepare(
      "SELECT COUNT(DISTINCT integration_id) AS count FROM integration_sync_events WHERE entity_type='product' AND entity_id=?"
    ).get(localProductId).count, 3, 'POS product/inventory writes enqueue all connected integrations');
    const conflictingSameOrder = Buffer.from(JSON.stringify({
      id: 'website-order-123', status: 'pending', line_items: [{ product_id: 'website-product-99', quantity: 1 }],
    }));
    const reusedEvent = await request(server, webhookPath, {
      method: 'POST',
      headers: {
        ...webhookHeaders,
        'X-Posimara-Signature': signature(configs[2].credentials.webhookSecret, timestamp, conflictingSameOrder),
      },
      body: conflictingSameOrder,
    });
    assert.equal(reusedEvent.response.status, 409);

    const posOrderId = randomUUID();
    db.prepare(
      `INSERT INTO orders(id,business_id,branch_id,order_number,source,subtotal,total,payment_status,fulfilment_status)
       VALUES(?,?,?,'TRIGGER-TEST','pos',0,0,'pending','pending')`
    ).run(posOrderId, businessId, branchId);
    db.prepare(
      `INSERT INTO payments(id,business_id,order_id,reference,provider,method,amount,status)
       VALUES(?,?,?,'TRIGGER-TEST-PAY','manual','cash',0,'pending')`
    ).run(randomUUID(), businessId, posOrderId);
    db.prepare("UPDATE payments SET status='paid' WHERE order_id=?").run(posOrderId);
    db.prepare("UPDATE orders SET payment_status='paid',fulfilment_status='completed' WHERE id=?").run(posOrderId);
    for (const provider of ['woocommerce', 'shopify', 'custom']) {
      const integrationId = configured[provider].integrationId;
      assert.ok(db.prepare(
        "SELECT id FROM integration_sync_events WHERE integration_id=? AND entity_id=? AND event_type='payment.upsert' LIMIT 1"
      ).get(integrationId, posOrderId));
      assert.ok(db.prepare(
        "SELECT id FROM integration_sync_events WHERE integration_id=? AND entity_id=? AND event_type='fulfilment.upsert' LIMIT 1"
      ).get(integrationId, posOrderId));
    }
    const stockBeforeRollback = db.prepare('SELECT quantity,reserved FROM inventory WHERE product_id=?').get(localProductId);
    const unavailableBody = Buffer.from(JSON.stringify({
      id: 'website-order-unavailable', status: 'pending',
      line_items: [{ product_id: 'website-product-99', quantity: 999 }],
    }));
    const unavailableTimestamp = String(Math.floor(Date.now() / 1000));
    const unavailable = await request(server, webhookPath, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', 'X-Posimara-Timestamp': unavailableTimestamp,
        'X-Posimara-Event-Id': 'evt-stock-rollback',
        'X-Posimara-Signature': signature(configs[2].credentials.webhookSecret, unavailableTimestamp, unavailableBody),
      },
      body: unavailableBody,
    });
    assert.equal(unavailable.response.status, 409);
    assert.deepEqual(db.prepare('SELECT quantity,reserved FROM inventory WHERE product_id=?').get(localProductId), stockBeforeRollback);
    assert.equal(db.prepare('SELECT id FROM orders WHERE website_integration_id=? AND external_order_id=?')
      .get(customConfig.body.integrationId, 'website-order-unavailable'), undefined);
    assert.equal(db.prepare('SELECT id FROM integration_webhook_events WHERE integration_id=? AND event_id=?')
      .get(customConfig.body.integrationId, 'evt-stock-rollback'), undefined);
    const replay = await request(server, webhookPath, {
      method: 'POST', headers: webhookHeaders, body: webhookBody,
    });
    assert.equal(replay.response.status, 200);
    assert.equal(replay.body.duplicate, true);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM orders WHERE website_integration_id=?').get(customConfig.body.integrationId).count, 1);

    const paidBody = Buffer.from(JSON.stringify({
      id: 'website-order-123', customer: { id: 'website-customer-42' }, financial_status: 'paid',
      fulfillment_status: 'fulfilled', line_items: [{ product_id: 'website-product-99', quantity: 2 }],
    }));
    const paidTimestamp = String(Math.floor(Date.now() / 1000));
    const paidEvent = await request(server, webhookPath, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Posimara-Timestamp': paidTimestamp, 'X-Posimara-Event-Id': 'evt-order-paid',
        'X-Posimara-Signature': signature(configs[2].credentials.webhookSecret, paidTimestamp, paidBody),
      },
      body: paidBody,
    });
    assert.equal(paidEvent.response.status, 200, JSON.stringify(paidEvent.body));
    assert.equal(paidEvent.body.duplicateOrder, true);
    assert.equal(db.prepare('SELECT quantity,reserved FROM inventory WHERE product_id=?').get(localProductId).quantity, 8);
    assert.equal(db.prepare('SELECT quantity,reserved FROM inventory WHERE product_id=?').get(localProductId).reserved, 0);
    assert.equal(db.prepare('SELECT payment_status,fulfilment_status FROM orders WHERE id=?').get(websiteOrder.id).payment_status, 'paid');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM receipts WHERE order_id=?').get(websiteOrder.id).count, 1,
      'a signed website payment creates a linked digital receipt');
    const websiteReceipt = db.prepare('SELECT payment_reference FROM receipts WHERE order_id=?').get(websiteOrder.id);
    assert.equal(db.prepare('SELECT status FROM payments WHERE order_id=?').get(websiteOrder.id).status, 'paid');
    assert.equal(db.prepare('SELECT reference FROM payments WHERE order_id=?').get(websiteOrder.id).reference, websiteReceipt.payment_reference);
    const websiteNotifications = await request(server, '/api/notifications', { token: owner.token });
    assert.ok(websiteNotifications.body.notifications.some((item) => item.resource_id === websiteOrder.id && item.type === 'website_sale_paid'));

    const wooBody = Buffer.from(JSON.stringify({
      id: 'woo-order-1', status: 'pending', line_items: [{ product_id: 'woo-product-99', quantity: 1 }],
    }));
    const woo = await request(server, `/api/integrations/webhooks/woocommerce/${configured.woocommerce.integrationId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', 'X-WC-Webhook-Delivery-ID': 'woo-delivery-1',
        'X-WC-Webhook-Signature': createHmac('sha256', configs[0].credentials.webhookSecret).update(wooBody).digest('base64'),
      },
      body: wooBody,
    });
    assert.equal(woo.response.status, 200, JSON.stringify(woo.body));
    const shopifyBody = Buffer.from(JSON.stringify({
      id: 7001, financial_status: 'paid', fulfillment_status: 'fulfilled',
      customer: { id: 9001 }, line_items: [{ product_id: 'shopify-product-99', quantity: 1 }],
    }));
    const shopify = await request(server, `/api/integrations/webhooks/shopify/${configured.shopify.integrationId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', 'X-Shopify-Webhook-Id': 'shopify-delivery-1',
        'X-Shopify-Hmac-Sha256': createHmac('sha256', configs[1].credentials.webhookSecret).update(shopifyBody).digest('base64'),
      },
      body: shopifyBody,
    });
    assert.equal(shopify.response.status, 200, JSON.stringify(shopify.body));

    const pendingWebsiteBody = Buffer.from(JSON.stringify({
      id: 'website-order-cancel-test', status: 'pending',
      line_items: [{ product_id: 'website-product-99', quantity: 1 }],
    }));
    const pendingWebsiteTimestamp = String(Math.floor(Date.now() / 1000));
    const pendingWebsite = await request(server, webhookPath, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Posimara-Timestamp': pendingWebsiteTimestamp,
        'X-Posimara-Event-Id': 'evt-order-cancel-test',
        'X-Posimara-Signature': signature(configs[2].credentials.webhookSecret, pendingWebsiteTimestamp, pendingWebsiteBody),
      },
      body: pendingWebsiteBody,
    });
    assert.equal(pendingWebsite.response.status, 200);
    const cancelledWebsiteOrder = await request(server, `/api/orders/${pendingWebsite.body.orderId}/fulfilment`, {
      token: owner.token, method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }),
    });
    assert.equal(cancelledWebsiteOrder.response.status, 200);
    assert.equal(cancelledWebsiteOrder.body.fulfilment_status, 'cancelled');
    assert.equal(cancelledWebsiteOrder.body.sales_channel, 'custom');
    assert.equal(db.prepare('SELECT reserved FROM inventory WHERE product_id=?').get(localProductId).reserved, 1);
    assert.ok(db.prepare(
      "SELECT id FROM integration_sync_events WHERE integration_id=? AND entity_id=? AND event_type='fulfilment.upsert' LIMIT 1"
    ).get(customConfig.body.integrationId, pendingWebsite.body.orderId), 'POS fulfilment changes queue an update to the originating store');

    // A worker attempt and retry use the same local-only mocked transport as the smoke tests.
    const retryEventId = randomUUID();
    db.prepare(
      `INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
       VALUES(?,?,?,'product.upsert','product',?)`
    ).run(retryEventId, businessId, customConfig.body.integrationId, localProductId);
    const earlierEvents = db.prepare(
      `UPDATE integration_sync_events SET status='succeeded' WHERE status='pending' AND id!=?`
    ).run(retryEventId);
    assert.ok(earlierEvents.changes >= 0);
    const realTransport = requests.length;
    let failOnce = true;
    const workerRequests = [];
    configureIntegrationDependencies({
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async (outbound) => {
        workerRequests.push(outbound);
        if (outbound.url.hostname === 'custom.posimara-integration.com' && failOnce) {
          failOnce = false;
          throw new Error('never expose response details');
        }
        if (outbound.url.hostname.includes('woo.')) return { statusCode: 200, body: { id: 'woo-product-worker' } };
        if (outbound.url.hostname === 'store.myshopify.com') {
          if (outbound.url.pathname.endsWith('/locations.json')) {
            return { statusCode: 200, body: { locations: [{ id: 501, active: true }] } };
          }
          if (outbound.url.pathname.endsWith('/inventory_levels/set.json')) {
            return { statusCode: 200, body: { inventory_level: { available: outbound.body.available } } };
          }
          return {
            statusCode: 200,
            body: { product: { id: 601, variants: [{ id: 602, inventory_item_id: 603 }] } },
          };
        }
        return { statusCode: 200, body: { id: 'custom-product-remote' } };
      },
    });
    const firstDrain = await drainIntegrationSyncQueue({ limit: 1 });
    assert.equal(firstDrain.failed, 1);
    let queueRow = db.prepare('SELECT * FROM integration_sync_events WHERE id=?').get(retryEventId);
    assert.equal(queueRow.status, 'pending');
    assert.equal(queueRow.attempts, 1);
    assert.equal(queueRow.last_error, 'SYNC_FAILED');
    assert.equal(JSON.stringify(queueRow).includes('never expose'), false);
    db.prepare("UPDATE integration_sync_events SET next_attempt_at=CURRENT_TIMESTAMP WHERE id=?").run(retryEventId);
    const secondDrain = await drainIntegrationSyncQueue({ limit: 1 });
    assert.equal(secondDrain.succeeded, 1);
    queueRow = db.prepare('SELECT * FROM integration_sync_events WHERE id=?').get(retryEventId);
    assert.equal(queueRow.status, 'succeeded');
    assert.equal(queueRow.attempts, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM integration_sync_attempts WHERE event_id=?').get(retryEventId).count, 2);
    assert.ok(requests.length >= realTransport);
    const providerEvents = [];
    for (const provider of ['woocommerce', 'shopify']) {
      const eventId = randomUUID();
      db.prepare(
        `INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
         VALUES(?,?,?,'product.upsert','product',?)`
      ).run(eventId, businessId, configured[provider].integrationId, localProductId);
      providerEvents.push(eventId);
    }
    const providerDrain = await drainIntegrationSyncQueue({ limit: 2 });
    assert.equal(providerDrain.succeeded, 2);
    assert.ok(providerEvents.every((id) => db.prepare('SELECT status FROM integration_sync_events WHERE id=?').get(id).status === 'succeeded'));
    assert.ok(workerRequests.some((entry) => entry.url.pathname === '/wp-json/wc/v3/products/woo-product-99'
      && entry.method === 'PUT' && entry.headers.Authorization.startsWith('Basic ')));
    assert.ok(workerRequests.some((entry) => entry.url.pathname === '/admin/api/2026-10/products/shopify-product-99.json'
      && entry.method === 'PUT' && entry.headers['X-Shopify-Access-Token'] === 'shpat_example_secret'));
    assert.ok(workerRequests.some((entry) => entry.url.pathname.endsWith('/inventory_levels/set.json')
      && entry.body.inventory_item_id === 603 && entry.body.location_id === 501));

    db.prepare(
      "UPDATE integration_sync_events SET status='succeeded' WHERE integration_id=? AND status IN ('pending','processing')"
    ).run(customConfig.body.integrationId);
    const catalogSync = await request(server, '/api/integrations/custom/sync', {
      token: owner.token, method: 'POST', body: JSON.stringify({}),
    });
    assert.equal(catalogSync.response.status, 202);
    assert.equal(catalogSync.body.queued, 1, 'manual catalog sync queues existing active products');
    const queuedSync = db.prepare(
      "SELECT id FROM integration_sync_events WHERE integration_id=? AND status='pending' ORDER BY created_at DESC LIMIT 1"
    ).get(customConfig.body.integrationId);
    assert.ok(queuedSync);
    db.prepare("UPDATE integration_sync_events SET status='failed',attempts=8,last_error='PROVIDER_REJECTED' WHERE id=?")
      .run(queuedSync.id);
    db.prepare(
      "INSERT INTO integration_sync_attempts(id,event_id,attempt,result,error_code,status_code) VALUES(?,?,8,'failed','PROVIDER_REJECTED',503)"
    ).run(randomUUID(), queuedSync.id);
    const retrySync = await request(server, '/api/integrations/custom/retry-failed', {
      token: owner.token, method: 'POST', body: JSON.stringify({}),
    });
    assert.equal(retrySync.response.status, 202);
    assert.equal(retrySync.body.retried, 1);
    const syncHistory = await request(server, '/api/integrations/sync-history?provider=custom&status=pending', { token: owner.token });
    assert.equal(syncHistory.response.status, 200);
    const historyRecord = syncHistory.body.events.find((event) => event.id === queuedSync.id);
    assert.equal(historyRecord.attemptCount, 0);
    assert.equal(historyRecord.attemptHistory.length, 1);
    db.prepare("UPDATE integration_sync_events SET status='succeeded' WHERE id=?").run(queuedSync.id);

    const conflictingBody = Buffer.from(JSON.stringify({
      id: 'different-order-id', status: 'pending', line_items: [{ product_id: 'website-product-99', quantity: 1 }],
    }));
    const conflict = await request(server, webhookPath, {
      method: 'POST',
      headers: {
        ...webhookHeaders,
        'X-Posimara-Signature': signature(configs[2].credentials.webhookSecret, timestamp, conflictingBody),
      },
      body: conflictingBody,
    });
    assert.equal(conflict.response.status, 409);
    const staleTimestamp = String(Math.floor(Date.now() / 1000) - 600);
    const stale = await request(server, webhookPath, {
      method: 'POST',
      headers: {
        ...webhookHeaders,
        'X-Posimara-Timestamp': staleTimestamp,
        'X-Posimara-Signature': signature(configs[2].credentials.webhookSecret, staleTimestamp, webhookBody),
      },
      body: webhookBody,
    });
    assert.equal(stale.response.status, 401);
    assert.equal(db.prepare(
      'SELECT business_id FROM integration_webhook_events WHERE integration_id = ? AND event_id = ?'
    ).get(customConfig.body.integrationId, 'evt-order-123').business_id, owner.user.business_id);
    assert.equal(db.prepare(
      'SELECT COUNT(*) AS count FROM integration_webhook_events WHERE business_id = ?'
    ).get(secondOwner.user.business_id).count, 0);
    const crossBusinessMap = await request(server, '/api/integrations/custom/mappings', {
      token: secondOwner.token, method: 'PUT',
      body: JSON.stringify({ objectType: 'product', externalId: 'foreign-id', localId: localProductId }),
    });
    assert.equal(crossBusinessMap.response.status, 404);
    db.prepare('UPDATE products SET name=name || ? WHERE id=?').run(' pending sync', localProductId);
    assert.ok(db.prepare(
      "SELECT id FROM integration_sync_events WHERE integration_id=? AND status='pending' LIMIT 1"
    ).get(customConfig.body.integrationId));
    const disconnect = await request(server, `/api/integrations/custom/disconnect`, {
      token: owner.token, method: 'POST', body: JSON.stringify({}),
    });
    assert.equal(disconnect.response.status, 200);
    assert.equal(db.prepare(
      "SELECT COUNT(*) AS count FROM integration_sync_events WHERE integration_id=? AND status='pending'"
    ).get(customConfig.body.integrationId).count, 0);
    const pendingBeforeDisconnectedMutation = db.prepare(
      "SELECT COUNT(*) AS count FROM integration_sync_events WHERE integration_id=? AND status='pending'"
    ).get(customConfig.body.integrationId).count;
    db.prepare('UPDATE products SET name=name || ? WHERE id=?').run(' updated', localProductId);
    assert.equal(db.prepare(
      "SELECT COUNT(*) AS count FROM integration_sync_events WHERE integration_id=? AND status='pending'"
    ).get(customConfig.body.integrationId).count, pendingBeforeDisconnectedMutation);
    const rejectedAfterDisconnect = await request(server, webhookPath, {
      method: 'POST', headers: webhookHeaders, body: webhookBody,
    });
    assert.equal(rejectedAfterDisconnect.response.status, 404);
    assert.ok((await request(server, '/api/integrations/history', { token: owner.token })).body
      .some((row) => row.action === 'integration.website_order_received'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
