'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { mountPostgresOfflineRoutes } = require('../postgres-offline-routes');

const user = { id: 'user-1', business_id: 'biz-1' };

class OfflineFakeDatabase {
  constructor() {
    this.state = {
      branches: [
        { id: 'branch-1', business_id: 'biz-1', is_active: true },
        { id: 'branch-2', business_id: 'biz-1', is_active: true },
        { id: 'other-branch', business_id: 'biz-2', is_active: true },
      ],
      customers: [{ id: 'customer-1', business_id: 'biz-1' }],
      products: [
        { id: 'product-1', business_id: 'biz-1', name: 'Widget', status: 'active', selling_price: 325, cost_price: 100, quantity: 10 },
        { id: 'foreign-product', business_id: 'biz-2', name: 'Secret', status: 'active', selling_price: 1, cost_price: 1, quantity: 10 },
      ],
      inventory: [
        { id: 'stock-1', business_id: 'biz-1', product_id: 'product-1', branch_id: 'branch-1', quantity: 7, reserved: 1 },
        { id: 'stock-2', business_id: 'biz-1', product_id: 'product-1', branch_id: 'branch-2', quantity: 5, reserved: 0 },
      ],
      staff: [{ business_id: 'biz-1', user_id: 'user-1', branch_scope_enabled: false }],
      assignments: [],
      orders: [],
      items: [],
      payments: [],
      receipts: [],
      movements: [],
      events: [],
      audit: [],
      paymentMethods: { cash: true },
    };
    this.failOn = null;
    this.queries = [];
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
    const q = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    this.queries.push(q);
    if (this.failOn && q.includes(this.failOn)) throw new Error('synthetic database diagnostic MUST NOT escape');

    if (q.startsWith('select setting_value from business_settings')) {
      return { rows: values[0] === 'biz-1' ? [{ setting_value: state.paymentMethods }] : [] };
    }
    if (q.startsWith('select payload_hash,response_json from offline_sync_events')) {
      const event = state.events.find((row) => row.business_id === values[0]
        && row.user_id === values[1] && row.client_id === values[2]);
      return { rows: event ? [{ payload_hash: event.payload_hash, response_json: event.response_json }] : [] };
    }
    if (q.startsWith('select id from branches where business_id=$1 and is_active=true order by')) {
      return { rows: state.branches.filter((row) => row.business_id === values[0] && row.is_active)
        .sort((a, b) => a.id.localeCompare(b.id)).slice(0, 1).map(({ id }) => ({ id })) };
    }
    if (q.startsWith('select id from branches where id=$1 and business_id=$2 and is_active=true')) {
      const row = state.branches.find((item) => item.id === values[0] && item.business_id === values[1] && item.is_active);
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (q.startsWith('select branch_scope_enabled from staff_members')) {
      const row = state.staff.find((item) => item.business_id === values[0] && item.user_id === values[1]);
      return { rows: row ? [{ branch_scope_enabled: row.branch_scope_enabled }] : [] };
    }
    if (q.startsWith('select branch_id from staff_branch_assignments')) {
      return { rows: state.assignments.filter((row) => row.business_id === values[0] && row.user_id === values[1])
        .map(({ branch_id }) => ({ branch_id })) };
    }
    if (q.startsWith('select id from customers')) {
      const row = state.customers.find((item) => item.id === values[0] && item.business_id === values[1]);
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (q.startsWith('select id,name,selling_price,cost_price,open_market,minimum_price,maximum_price from products')) {
      const row = state.products.find((item) => item.id === values[0]
        && item.business_id === values[1] && item.status === 'active');
      return { rows: row ? [{ ...row }] : [] };
    }
    if (q.startsWith('select * from inventory') && q.includes('for update')) {
      const row = state.inventory.find((item) => item.business_id === values[0]
        && item.product_id === values[1] && item.branch_id === values[2]);
      return { rows: row ? [{ ...row }] : [] };
    }
    if (q.startsWith('insert into orders')) {
      state.orders.push({
        id: values[0], business_id: values[1], branch_id: values[2], cashier_id: values[3],
        customer_id: values[4], order_number: values[5], source: 'offline',
        subtotal: values[6], total: values[6], payment_status: 'paid', fulfilment_status: 'completed',
      });
      return { rows: [] };
    }
    if (q.startsWith('insert into order_items')) {
      state.items.push({
        id: values[0], order_id: values[1], product_id: values[2], product_name: values[3],
        quantity: values[4], unit_price: values[5], total: values[6], unit_cost: values[7],
      });
      return { rows: [] };
    }
    if (q.startsWith('update inventory set quantity=quantity-$1')) {
      const row = state.inventory.find((item) => item.id === values[1]);
      if (!row || row.quantity - row.reserved < values[0]) return { rows: [] };
      row.quantity -= values[0];
      return { rows: [{ id: row.id }] };
    }
    if (q.startsWith('update products set quantity=quantity-$1')) {
      const row = state.products.find((item) => item.id === values[1] && item.business_id === values[2]);
      if (row) row.quantity -= values[0];
      return { rows: [] };
    }
    if (q.startsWith('insert into inventory_movements')) {
      state.movements.push({ business_id: values[1], product_id: values[2], branch_id: values[3], change: values[4] });
      return { rows: [] };
    }
    if (q.startsWith('insert into payments')) {
      state.payments.push({ business_id: values[1], order_id: values[2], reference: values[3], amount: values[4], method: 'cash' });
      return { rows: [] };
    }
    if (q.startsWith('insert into receipts')) {
      state.receipts.push({ id: values[0], business_id: values[1], order_id: values[2], payment_reference: values[4] });
      return { rows: [] };
    }
    if (q.startsWith('insert into offline_sync_events')) {
      if (state.events.some((event) => event.business_id === values[1] && event.user_id === values[2] && event.client_id === values[3])) {
        throw Object.assign(new Error('duplicate key detail'), { code: '23505' });
      }
      state.events.push({
        id: values[0], business_id: values[1], user_id: values[2], client_id: values[3],
        payload_hash: values[4], response_json: values[5],
      });
      return { rows: [] };
    }
    if (q.startsWith('insert into audit_logs')) {
      state.audit.push({
        id: values[0], business_id: values[1], actor_id: values[2],
        action: q.includes("'offline.sync.failed'") ? 'offline.sync.failed' : 'offline.sync.completed',
        details: JSON.parse(values[3] === 'offline.sync.failed' ? values[4] : values[3] === 'offline.sync.completed' ? values[4] : values[3]),
      });
      return { rows: [] };
    }
    if (q.startsWith('select count(*)::int as successful_syncs')) {
      const events = state.events.filter((row) => row.business_id === values[0]);
      return { rows: [{ successful_syncs: events.length, last_sync: null }] };
    }
    if (q.startsWith('select count(*)::int as count from audit_logs')) {
      return { rows: [{ count: state.audit.filter((row) => row.business_id === values[0] && row.action === 'offline.sync.failed').length }] };
    }
    if (q.startsWith('select id,actor_id,details,created_at from audit_logs')) {
      return { rows: state.audit.filter((row) => row.business_id === values[0] && row.action === 'offline.sync.failed')
        .map(({ id, actor_id, details }) => ({ id, actor_id, details, created_at: 'now' })) };
    }
    if (q.startsWith('select client_id,created_at from offline_sync_events')) {
      return { rows: state.events.filter((row) => row.business_id === values[0])
        .map(({ client_id }) => ({ client_id, created_at: 'now' })) };
    }
    if (q.startsWith('select * from orders where business_id=$1 and source=') && q.includes('branch_id=any')) {
      return { rows: state.orders.filter((row) => row.business_id === values[0]
        && row.source === 'offline' && values[1].includes(row.branch_id)) };
    }
    if (q.startsWith('select * from orders where business_id=$1 and source=')) {
      return { rows: state.orders.filter((row) => row.business_id === values[0] && row.source === 'offline') };
    }
    throw new Error(`Unexpected SQL in fake database: ${q}`);
  }
}

function createApp(database, { scoped = false, allowedBranches = [] } = {}) {
  const app = express();
  app.use(express.json());
  const authRequired = (req, res, next) => {
    req.user = user;
    next();
  };
  const requirePermission = () => (req, res, next) => next();
  if (scoped) {
    database.state.staff[0].branch_scope_enabled = true;
    database.state.assignments = allowedBranches.map((branch_id) => ({
      business_id: 'biz-1', user_id: 'user-1', branch_id,
    }));
  }
  mountPostgresOfflineRoutes(app, { database, authRequired, requirePermission });
  return app;
}

async function withApp(app, callback) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const sale = (clientId, overrides = {}) => ({
  clientId,
  orders: [{
    branchId: 'branch-1',
    customerId: 'customer-1',
    items: [{ productId: 'product-1', quantity: 1 }],
    paymentMethod: 'cash',
    ...overrides,
  }],
});

test('sync combines duplicate product lines and creates a cash sale with guarded stock changes', async () => {
  const database = new OfflineFakeDatabase();
  const app = createApp(database);
  await withApp(app, async (base) => {
    const response = await fetch(`${base}/api/offline/sync`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: 'offline-key-0001',
        orders: [{ branchId: 'branch-1', items: [
          { productId: 'product-1', quantity: 2 }, { productId: 'product-1', quantity: 3 },
        ] }],
      }),
    });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.orders[0].total, 16.25);
    assert.equal(database.state.inventory[0].quantity, 2);
    assert.equal(database.state.products[0].quantity, 5);
    assert.equal(database.state.items.length, 1);
    assert.equal(database.state.items[0].quantity, 5);
    assert.equal(database.state.payments[0].method, 'cash');
    assert.equal(database.state.receipts.length, 1);
    assert.equal(database.state.movements[0].change, -5);
    assert.ok(database.queries.some((sql) => sql.includes('for update')));
    assert.equal(database.queries.some((sql) => sql.includes('provider') && sql.includes('http')), false);
  });
});

test('foreign-tenant products and customers are rejected without writes', async () => {
  for (const payload of [
    { clientId: 'offline-foreign-1', orders: [{ branchId: 'branch-1', items: [{ productId: 'foreign-product', quantity: 1 }] }] },
    { clientId: 'offline-foreign-2', orders: [{ branchId: 'branch-1', customerId: 'foreign-customer', items: [{ productId: 'product-1', quantity: 1 }] }] },
  ]) {
    const database = new OfflineFakeDatabase();
    await withApp(createApp(database), async (base) => {
      const response = await fetch(`${base}/api/offline/sync`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      assert.equal(response.status, 404);
      assert.equal(database.state.orders.length, 0);
      assert.equal(database.state.inventory[0].quantity, 7);
    });
  }
});

test('insufficient available stock including reserved units is rejected', async () => {
  const database = new OfflineFakeDatabase();
  await withApp(createApp(database), async (base) => {
    const response = await fetch(`${base}/api/offline/sync`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sale('offline-stock-0001', {
        items: [{ productId: 'product-1', quantity: 7 }],
      })),
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'INSUFFICIENT_STOCK');
    assert.equal(database.state.inventory[0].quantity, 7);
    assert.equal(database.state.orders.length, 0);
  });
});

test('transaction failure rolls back every sale write and returns no database diagnostics', async () => {
  const database = new OfflineFakeDatabase();
  database.failOn = 'insert into payments';
  await withApp(createApp(database), async (base) => {
    const response = await fetch(`${base}/api/offline/sync`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sale('offline-rollback-1')),
    });
    const body = await response.json();
    assert.equal(response.status, 500);
    assert.equal(body.code, 'SYNC_FAILED');
    assert.equal(JSON.stringify(body).includes('synthetic database diagnostic'), false);
    assert.equal(database.state.orders.length, 0);
    assert.equal(database.state.items.length, 0);
    assert.equal(database.state.inventory[0].quantity, 7);
    assert.equal(database.state.events.length, 0);
    assert.equal(database.state.audit[0].details.code, 'SYNC_FAILED');
  });
});

test('same idempotency tuple replays only the exact payload and rejects changed payload', async () => {
  const database = new OfflineFakeDatabase();
  await withApp(createApp(database), async (base) => {
    const send = (payload) => fetch(`${base}/api/offline/sync`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const first = await send(sale('offline-replay-1'));
    const firstBody = await first.json();
    assert.equal(first.status, 201);
    const same = await send(sale('offline-replay-1'));
    assert.equal(same.status, 200);
    assert.equal((await same.json()).replayed, true);
    assert.equal(database.state.orders.length, 1);
    const changed = await send(sale('offline-replay-1', {
      items: [{ productId: 'product-1', quantity: 2 }],
    }));
    assert.equal(changed.status, 409);
    assert.equal((await changed.json()).code, 'IDEMPOTENCY_MISMATCH');
    assert.equal(database.state.orders.length, 1);
    assert.equal(firstBody.orders[0].orderId, database.state.orders[0].id);
  });
});

test('branch scope blocks out-of-scope writes and filters offline sales', async () => {
  const database = new OfflineFakeDatabase();
  database.state.orders.push(
    { id: 'visible', business_id: 'biz-1', branch_id: 'branch-1', source: 'offline' },
    { id: 'hidden', business_id: 'biz-1', branch_id: 'branch-2', source: 'offline' },
  );
  const app = createApp(database, { scoped: true, allowedBranches: ['branch-1'] });
  await withApp(app, async (base) => {
    const denied = await fetch(`${base}/api/offline/sync`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sale('offline-scope-0001', { branchId: 'branch-2' })),
    });
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).code, 'BRANCH_FORBIDDEN');
    const sales = await fetch(`${base}/api/offline/sales`);
    assert.deepEqual((await sales.json()).map((row) => row.id), ['visible']);
  });
});

test('safe error endpoint strips arbitrary legacy diagnostic details', async () => {
  const database = new OfflineFakeDatabase();
  database.state.audit.push({
    id: 'audit-1', business_id: 'biz-1', actor_id: 'user-1', action: 'offline.sync.failed',
    details: { message: 'password=secret; SQL connection string', code: 'SQLSTATE-SECRET', clientId: 'offline-old-0001' },
  });
  await withApp(createApp(database), async (base) => {
    const response = await fetch(`${base}/api/offline/errors`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(body[0].details, { code: 'SYNC_FAILED', clientId: 'offline-old-0001' });
    assert.equal(JSON.stringify(body).includes('secret'), false);
  });
});
