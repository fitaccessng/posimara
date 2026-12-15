'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { createPostgresApp } = require('../postgres-app');

const JWT_SECRET = 'synthetic-payment-route-jwt-secret';
const WEBHOOK_SECRET = 'synthetic-only-webhook-secret';
const ENC_KEY = 'ab'.repeat(32);

function paymentRow({ id, orderId, provider, method, amount, reference, status = 'pending' }) {
  return {
    id, business_id: 'biz-1', order_id: orderId, provider, method, amount, reference, status,
    external_reference: null, created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

class PaymentFakeDatabase {
  constructor() {
    this.state = {
      user: { id: 'owner-1', business_id: 'biz-1', name: 'Owner', role: 'Owner', status: 'active', auth_version: 0 },
      branch: { id: 'branch-1', business_id: 'biz-1' },
      business: { id: 'biz-1', currency: 'NGN' },
      orders: new Map([
        ['order-1', { id: 'order-1', business_id: 'biz-1', branch_id: 'branch-1', source: 'pos', order_number: 'POS-1', payment_status: 'pending', fulfilment_status: 'pending', total: 2500, subtotal: 2500, discount: 0, tax: 0 }],
        ['order-2', { id: 'order-2', business_id: 'biz-1', branch_id: 'branch-1', source: 'pos', order_number: 'POS-2', payment_status: 'pending', fulfilment_status: 'pending', total: 1500, subtotal: 1500, discount: 0, tax: 0 }],
      ]),
      items: [
        { id: 'item-1', order_id: 'order-1', product_id: 'product-1', product_name: 'Synthetic item', quantity: 2, unit_price: 1250, total: 2500 },
        { id: 'item-2', order_id: 'order-2', product_id: 'product-1', product_name: 'Synthetic item', quantity: 1, unit_price: 1500, total: 1500 },
      ],
      products: new Map([['product-1', { id: 'product-1', business_id: 'biz-1', quantity: 5 }]]),
      inventory: new Map([['stock-1', { id: 'stock-1', business_id: 'biz-1', product_id: 'product-1', branch_id: 'branch-1', quantity: 5, reserved: 3 }]]),
      payments: new Map([
        ['manual-2', paymentRow({ id: 'manual-2', orderId: 'order-2', provider: 'manual', method: 'card', amount: 1500, reference: 'PAY-MANUAL-2' })],
      ]),
      receipts: new Map(),
      settings: new Map(),
      accounts: new Map(),
      events: new Map(),
      movements: [],
      audits: [],
    };
  }

  async query(sql, values = []) { return this.exec(this.state, sql, values); }
  async transaction(callback) {
    const staged = structuredClone(this.state);
    const result = await callback({ query: (sql, values = []) => this.exec(staged, sql, values) });
    this.state = staged;
    return result;
  }

  async exec(state, sql, values) {
    const q = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    const result = (rows = []) => ({ rows: rows.map((row) => ({ ...row })), rowCount: rows.length });
    if (q.startsWith('select p.features_json,s.status,p.price from business_subscriptions')) {
      return result([{
        status: 'active',
        price: 5,
        features_json: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings', 'staff', 'suppliers', 'purchases', 'stock_transfers', 'expenses', 'refunds', 'advanced_reports', 'api_keys', 'offline_sync', 'integrations'],
      }]);
    }
    const paymentById = (id) => state.payments.get(id);
    if (q === 'select * from users where id = $1') return result(values[0] === state.user.id ? [state.user] : []);
    if (q.startsWith('select branch_scope_enabled from staff_members')) return result([{ branch_scope_enabled: false }]);
    if (q.startsWith('select setting_value from business_settings')) {
      const value = state.settings.get(values[1]);
      return result(value === undefined ? [] : [{ setting_value: value }]);
    }
    if (q.startsWith('select * from orders where id=$1 and business_id=$2')) {
      const row = state.orders.get(values[0]);
      return result(row?.business_id === values[1] ? [row] : []);
    }
    if (q.startsWith('select * from payments where reference=$1')) {
      const row = [...state.payments.values()].find((item) => item.reference === values[0]);
      return result(row ? [row] : []);
    }
    if (q.startsWith('select * from payments where reference=$1 and business_id=$2')) {
      const row = [...state.payments.values()].find((item) => item.reference === values[0] && item.business_id === values[1]);
      return result(row ? [row] : []);
    }
    if (q.startsWith("select * from payments where business_id=$1 and order_id=$2 and provider='mock'")) {
      const row = [...state.payments.values()].find((item) => item.business_id === values[0]
        && item.order_id === values[1] && item.provider === 'mock' && item.method === values[2] && item.status === 'pending');
      return result(row ? [row] : []);
    }
    if (q.startsWith("select * from payments where order_id=$1 and business_id=$2 and provider='manual'")) {
      const row = [...state.payments.values()].filter((item) => item.order_id === values[0]
        && item.business_id === values[1] && item.provider === 'manual' && item.method === values[2])
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      return result(row ? [row] : []);
    }
    if (q.startsWith('select * from payments where id=$1 and business_id=$2')) {
      const row = paymentById(values[0]);
      return result(row?.business_id === values[1] ? [row] : []);
    }
    if (q.startsWith('select * from order_items where order_id=$1')) {
      return result(state.items.filter((item) => item.order_id === values[0]));
    }
    if (q.startsWith('select * from inventory where business_id=$1 and product_id=$2 and branch_id=$3')) {
      const row = [...state.inventory.values()].find((item) => item.business_id === values[0]
        && item.product_id === values[1] && item.branch_id === values[2]);
      return result(row ? [row] : []);
    }
    if (q.startsWith('update payments set status=\'cancelled\'')) {
      for (const payment of state.payments.values()) {
        if (payment.business_id === values[0] && payment.order_id === values[1] && payment.status === 'pending') payment.status = 'cancelled';
      }
      return result();
    }
    if (q.startsWith('insert into payments')) {
      const isMock = q.includes("'mock'");
      const [id, businessId, orderId, reference, providerOrMethod, methodOrAmount, amountValue] = values;
      const provider = isMock ? 'mock' : providerOrMethod;
      const method = isMock ? providerOrMethod : methodOrAmount;
      const amount = isMock ? methodOrAmount : amountValue;
      const row = paymentRow({ id, orderId, provider, method, amount, reference });
      row.business_id = businessId;
      state.payments.set(id, row);
      return result([row]);
    }
    if (q.startsWith("update payments set status='paid'")) {
      const [externalReference, id, businessId] = values;
      const row = state.payments.get(id);
      if (!row || row.business_id !== businessId || row.status !== 'pending') return result();
      row.status = 'paid';
      row.external_reference = externalReference;
      return result([row]);
    }
    if (q.startsWith('update inventory set quantity=quantity-$1,reserved=reserved-$1')) {
      const row = state.inventory.get(values[1]);
      row.quantity -= Number(values[0]);
      row.reserved -= Number(values[0]);
      return result();
    }
    if (q.startsWith('update products set quantity=quantity-$1')) {
      state.products.get(values[1]).quantity -= Number(values[0]);
      return result();
    }
    if (q.startsWith('insert into inventory_movements')) {
      state.movements.push({ change: values[4], reason: values[5] });
      return result();
    }
    if (q.startsWith("update orders set payment_status='paid'")) {
      const row = state.orders.get(values[0]);
      if (row?.business_id === values[1] && row.payment_status === 'pending') {
        row.payment_status = 'paid';
        row.fulfilment_status = 'completed';
      }
      return result();
    }
    if (q.startsWith('select * from receipts where business_id=$1 and order_id=$2')) {
      const row = state.receipts.get(values[1]);
      return result(row?.business_id === values[0] ? [row] : []);
    }
    if (q.startsWith('insert into receipts')) {
      const [id, businessId, orderId, receiptNumber, paymentReference] = values;
      const row = { id, business_id: businessId, order_id: orderId, receipt_number: receiptNumber, payment_reference: paymentReference };
      state.receipts.set(orderId, row);
      return result([row]);
    }
    if (q.startsWith('insert into audit_logs')) {
      state.audits.push({ action: values[3], details: JSON.parse(values[4]) });
      return result();
    }
    if (q.startsWith('select payload_hash from payment_webhook_events')) {
      const key = `${values[0]}:${values[1]}:${values[2]}`;
      const row = state.events.get(key);
      return result(row ? [row] : []);
    }
    if (q.startsWith('insert into payment_webhook_events')) {
      const [id, businessId, eventId, payloadHash, paymentId] = values;
      const provider = 'mock';
      const key = `${businessId}:${provider}:${eventId}`;
      if (state.events.has(key)) return result();
      state.events.set(key, { id, business_id: businessId, provider, event_id: eventId, payload_hash: payloadHash, payment_id: paymentId });
      return result([{ id }]);
    }
    if (q.startsWith('update payment_webhook_events')) return result();
    if (q.startsWith('select id,bank_name,account_name,account_number_encrypted')) {
      const rows = [...state.accounts.values()].filter((row) => row.business_id === values[0]
        && (!q.includes('and is_active=true') || row.is_active));
      return result(rows);
    }
    if (q.startsWith('insert into business_bank_accounts')) {
      const [id, businessId, bankName, accountName, encrypted, last4, currency] = values;
      const row = {
        id, business_id: businessId, bank_name: bankName, account_name: accountName,
        account_number_encrypted: encrypted, account_number_last4: last4, currency,
        is_active: true, created_at: '2026-01-01T00:00:00.000Z',
      };
      state.accounts.set(id, row);
      return result([row]);
    }
    if (q.startsWith('delete from business_bank_accounts')) {
      const row = state.accounts.get(values[0]);
      if (!row || row.business_id !== values[1]) return result();
      state.accounts.delete(values[0]);
      return result([{ id: values[0] }]);
    }
    if (q.startsWith('select p.*,o.order_number')) {
      const reference = values[1];
      const payment = [...state.payments.values()].find((p) => p.business_id === values[0]
        && (p.reference === reference || p.id === reference || p.order_id === reference
          || state.orders.get(p.order_id)?.order_number === reference));
      if (!payment) return result();
      const order = state.orders.get(payment.order_id);
      return result([{
        ...payment, order_number: order.order_number, order_payment_status: order.payment_status,
        fulfilment_status: order.fulfilment_status, branch_id: order.branch_id, source: order.source,
        subtotal: order.subtotal, discount: order.discount, tax: order.tax, total: order.total,
        customer_name: null, currency: 'NGN', branch_name: 'Main',
        receipt_id: state.receipts.get(order.id)?.id || null,
        receipt_number: state.receipts.get(order.id)?.receipt_number || null,
      }]);
    }
    if (q.startsWith('select product_id,product_name,quantity,unit_price,total from order_items')) {
      return result(state.items.filter((item) => item.order_id === values[0]));
    }
    if (q.startsWith('select id,amount,reason,status,created_at,updated_at from refunds')) return result();
    throw new Error(`Unexpected SQL in payment fake: ${q}`);
  }
}

function setup({ nodeEnv = 'test', encryptionKey = ENC_KEY } = {}) {
  const database = new PaymentFakeDatabase();
  const env = {
    NODE_ENV: nodeEnv, INTEGRATION_ENCRYPTION_KEY: encryptionKey,
    POSTGRES_TEST_WEBHOOK_SECRET: WEBHOOK_SECRET,
  };
  const app = createPostgresApp({ database, jwtSecret: JWT_SECRET, env });
  const token = jwt.sign({ id: 'owner-1', business_id: 'biz-1', role: 'Owner', auth_version: 0 }, JWT_SECRET);
  return { database, app, token };
}

async function withServer(app, callback) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  try { await callback(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

async function call(baseUrl, route, token, body, extraHeaders = {}) {
  const raw = body === undefined ? undefined : JSON.stringify(body);
  const response = await fetch(`${baseUrl}${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(raw ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    ...(raw ? { body: raw } : {}),
  });
  return { response, body: await response.json().catch(() => null), raw };
}

test('payment initiation, details, provider listing, manual confirmation and verification remain synthetic-only', async () => {
  const { database, app, token } = setup();
  await withServer(app, async (baseUrl) => {
    const initiated = await call(baseUrl, '/api/payments/initiate', token, {
      orderId: 'order-1', method: 'card', provider: 'mock',
    });
    assert.equal(initiated.response.status, 201);
    assert.equal(initiated.body.testOnly, true);
    assert.equal(initiated.body.amount, 25);
    const repeated = await call(baseUrl, '/api/payments/initiate', token, {
      orderId: 'order-1', method: 'card', provider: 'mock',
    });
    assert.equal(repeated.response.status, 200);
    assert.equal(repeated.body.alreadyInitiated, true);
    assert.equal([...database.state.payments.values()].filter((row) => row.provider === 'mock').length, 1);

    const providers = await call(baseUrl, '/api/payments/providers', token);
    assert.equal(providers.body.find((row) => row.provider === 'paystack').configured, false);
    assert.equal(providers.body.find((row) => row.provider === 'mock').status, 'test_only');

    const detail = await call(baseUrl, `/api/payments/${initiated.body.paymentReference}`, token);
    assert.equal(detail.response.status, 200);
    assert.equal(detail.body.order.orderNumber, 'POS-1');
    assert.equal(detail.body.order.items[0].productId, 'product-1');
    assert.equal(detail.body.confirmationSource, 'awaiting_confirmation');

    const mismatched = await call(baseUrl, '/api/payments/verify', token, {
      paymentReference: initiated.body.paymentReference, amount: 1,
    });
    assert.equal(mismatched.response.status, 400);
    const verified = await call(baseUrl, '/api/payments/verify', token, {
      paymentReference: initiated.body.paymentReference, amount: 25,
    });
    assert.equal(verified.response.status, 200);
    assert.equal(verified.body.status, 'paid');
    assert.equal(database.state.inventory.get('stock-1').quantity, 3);
    assert.equal(database.state.inventory.get('stock-1').reserved, 1);

    const confirmed = await call(baseUrl, '/api/payments/manual-confirm', token, {
      orderId: 'order-2', method: 'card', externalReference: 'SYNTHETIC-REF',
    });
    assert.equal(confirmed.response.status, 200);
    assert.equal(confirmed.body.status, 'paid');
    assert.equal(database.state.payments.get('manual-2').external_reference, 'SYNTHETIC-REF');
    assert.equal(database.state.inventory.get('stock-1').quantity, 2);
    assert.equal(database.state.inventory.get('stock-1').reserved, 0);

    const production = setup({ nodeEnv: 'production' });
    const productionServer = production.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => productionServer.once('listening', resolve));
    try {
      const blocked = await call(`http://127.0.0.1:${productionServer.address().port}`, '/api/payments/initiate', production.token, {
        orderId: 'order-1', method: 'card', provider: 'mock',
      });
      assert.equal(blocked.response.status, 503);
      assert.equal(production.database.state.payments.size, 1);
    } finally {
      await new Promise((resolve, reject) => productionServer.close((error) => error ? reject(error) : resolve()));
    }
  });
});

test('a pending mock payment can be safely switched to another enabled method', async () => {
  const { database, app, token } = setup();
  await withServer(app, async (baseUrl) => {
    const card = await call(baseUrl, '/api/payments/initiate', token, {
      orderId: 'order-1', method: 'card', provider: 'mock',
    });
    assert.equal(card.response.status, 201);

    const transfer = await call(baseUrl, '/api/payments/initiate', token, {
      orderId: 'order-1', method: 'transfer', provider: 'mock',
    });
    assert.equal(transfer.response.status, 201);
    const payments = [...database.state.payments.values()].filter((row) => row.order_id === 'order-1');
    assert.equal(payments.find((row) => row.reference === card.body.paymentReference).status, 'cancelled');
    assert.equal(payments.find((row) => row.reference === transfer.body.paymentReference).status, 'pending');

    const repeatedTransfer = await call(baseUrl, '/api/payments/initiate', token, {
      orderId: 'order-1', method: 'transfer', provider: 'mock',
    });
    assert.equal(repeatedTransfer.response.status, 200);
    assert.equal(repeatedTransfer.body.alreadyInitiated, true);
  });
});

test('mock webhooks require a synthetic HMAC, are replay-safe, and provider webhooks are disabled', async () => {
  const { database, app, token } = setup();
  await withServer(app, async (baseUrl) => {
    const initiated = await call(baseUrl, '/api/payments/initiate', token, {
      orderId: 'order-1', method: 'card', provider: 'mock',
    });
    const event = { eventId: 'evt-synthetic-1', paymentReference: initiated.body.paymentReference, status: 'paid' };
    const raw = JSON.stringify(event);
    const signature = createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');
    const invalid = await call(baseUrl, '/api/payments/mock/webhook', null, event, {
      'x-posimara-mock-signature': '00'.repeat(32),
    });
    assert.equal(invalid.response.status, 401);

    const accepted = await call(baseUrl, '/api/payments/mock/webhook', null, event, {
      'x-posimara-mock-signature': signature,
    });
    assert.equal(accepted.response.status, 200);
    assert.equal(accepted.body.completed, true);
    assert.equal(accepted.body.duplicate, false);

    const replay = await call(baseUrl, '/api/payments/mock/webhook', null, event, {
      'x-posimara-mock-signature': signature,
    });
    assert.equal(replay.response.status, 200);
    assert.equal(replay.body.duplicate, true);
    assert.equal(database.state.inventory.get('stock-1').quantity, 3);

    const reusedEvent = { ...event, externalReference: 'different-body' };
    const reusedRaw = JSON.stringify(reusedEvent);
    const reusedSignature = createHmac('sha256', WEBHOOK_SECRET).update(reusedRaw).digest('hex');
    const reused = await call(baseUrl, '/api/payments/mock/webhook', null, reusedEvent, {
      'x-posimara-mock-signature': reusedSignature,
    });
    assert.equal(reused.response.status, 409);

    const disabled = await call(baseUrl, '/api/payments/bachs/webhook', null, event);
    assert.equal(disabled.response.status, 503);
  });
});

test('bank transfer destinations are encrypted at rest and remain business-scoped', async () => {
  const { database, app, token } = setup();
  await withServer(app, async (baseUrl) => {
    const created = await call(baseUrl, '/api/settings/bank-accounts', token, {
      bankName: 'Synthetic Bank', accountName: 'Demo Holder', accountNumber: '1234567890', currency: 'NGN',
    });
    assert.equal(created.response.status, 201);
    assert.equal(created.body.accountNumber, '1234567890');
    const stored = database.state.accounts.get(created.body.id);
    assert.equal(stored.account_number_last4, '7890');
    assert.equal(stored.account_number_encrypted.includes('1234567890'), false);

    const accounts = await call(baseUrl, '/api/settings/bank-accounts', token);
    assert.equal(accounts.body[0].accountNumber, '1234567890');
    const destinations = await call(baseUrl, '/api/payments/transfer-destinations', token);
    assert.equal(destinations.body[0].accountNumber, '1234567890');

    const removed = await fetch(`${baseUrl}/api/settings/bank-accounts/${created.body.id}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(removed.status, 204);
    assert.equal(database.state.accounts.size, 0);

    const noKey = setup({ encryptionKey: null });
    const noKeyServer = noKey.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => noKeyServer.once('listening', resolve));
    try {
      const rejected = await call(`http://127.0.0.1:${noKeyServer.address().port}`, '/api/settings/bank-accounts', noKey.token, {
        bankName: 'Synthetic Bank', accountName: 'Demo Holder', accountNumber: '1234567890', currency: 'NGN',
      });
      assert.equal(rejected.response.status, 503);
      assert.equal(noKey.database.state.accounts.size, 0);
    } finally {
      await new Promise((resolve, reject) => noKeyServer.close((error) => error ? reject(error) : resolve()));
    }
  });
});
