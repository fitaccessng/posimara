'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createPostgresApp } = require('../postgres-app');

const secret = 'synthetic-local-operations-test-secret';

class OperationsFakeDatabase {
  constructor() {
    this.state = {
      user: { id: 'user-1', business_id: 'biz-1', role: 'Owner', status: 'active', auth_version: 0 },
      branch: { id: 'branch-1', business_id: 'biz-1', is_active: true },
      branch2: { id: 'branch-2', business_id: 'biz-1', is_active: true },
      product: { id: 'product-1', business_id: 'biz-1', quantity: 3 },
      inventory: { id: 'stock-1', business_id: 'biz-1', product_id: 'product-1', branch_id: 'branch-1', quantity: 3, reserved: 0 },
      destinationInventory: null,
      expenses: [],
      transfers: [],
      transferList: [],
      order: {
        id: 'order-1', business_id: 'biz-1', branch_id: 'branch-1', total: 2000,
        payment_status: 'paid', order_number: 'POS-TEST-1',
      },
      item: { order_id: 'order-1', product_id: 'product-1', quantity: 2, total: 2000, line_total: 2000 },
      payment: { id: 'payment-1', business_id: 'biz-1', order_id: 'order-1', amount: 2000, status: 'paid', reference: 'PAY-1' },
      refunds: new Map(),
      refundItems: [],
      movements: [],
      audit: [],
    };
  }

  async query(sql, values = []) { return this.execute(this.state, sql, values); }

  async transaction(callback) {
    const staged = structuredClone(this.state);
    const result = await callback({ query: (sql, values = []) => this.execute(staged, sql, values) });
    this.state = staged;
    return result;
  }

  async execute(state, sql, values) {
    const q = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    const one = (row) => ({ rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 });
    if (q.startsWith('select p.features_json,s.status,p.price from business_subscriptions')) {
      return { rows: [{ status: 'active', price: 5, features_json: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings', 'staff', 'suppliers', 'purchases', 'stock_transfers', 'expenses', 'refunds', 'advanced_reports', 'api_keys', 'offline_sync', 'integrations'] }], rowCount: 1 };
    }
    if (q === 'select * from users where id = $1') return one(values[0] === state.user.id ? state.user : null);
    if (q.startsWith('select branch_scope_enabled from staff_members')) return { rows: [{ branch_scope_enabled: false }], rowCount: 1 };
    if (q.startsWith('select branch_id from staff_branch_assignments')) return { rows: [], rowCount: 0 };
    if (q.startsWith('select to_char(o.created_at')) {
      return { rows: [{ day: values[1], revenue: 2000, orders: 1 }], rowCount: 1 };
    }
    if (q.startsWith('select to_char(r.updated_at')) {
      return { rows: [{ day: values[1], refunds: 500 }], rowCount: 1 };
    }
    if (q.startsWith('select * from orders where id=$1 and business_id=$2')) {
      return one(values[0] === state.order.id && values[1] === state.order.business_id ? state.order : null);
    }
    if (q.startsWith('select * from payments where id=$1 and business_id=$2')) {
      return one(values[0] === state.payment.id && values[1] === state.payment.business_id ? state.payment : null);
    }
    if (q.startsWith('select * from payments where order_id=$1 and business_id=$2')) {
      return one(values[0] === state.payment.order_id && values[1] === state.payment.business_id ? state.payment : null);
    }
    if (q.startsWith('select coalesce(sum(amount),0)::bigint as amount from refunds')) {
      const rows = [...state.refunds.values()].filter((refund) => refund.payment_id === values[0]
        && (q.includes("status in ('pending','approved')") ? ['pending', 'approved'].includes(refund.status) : refund.status === 'approved'));
      return { rows: [{ amount: rows.reduce((sum, item) => sum + item.amount, 0) }], rowCount: 1 };
    }
    if (q.startsWith('select product_id,sum(quantity)::bigint as quantity,sum(total)::bigint as line_total')) {
      return { rows: [state.item], rowCount: 1 };
    }
    if (q.startsWith('select ri.product_id,sum(ri.quantity)::bigint as quantity')) return { rows: [], rowCount: 0 };
    if (q.startsWith('insert into refunds')) {
      const [id, businessId, orderId, paymentId, amount, reason, requestedBy] = values;
      const refund = { id, business_id: businessId, order_id: orderId, payment_id: paymentId, amount, reason, status: 'pending', requested_by: requestedBy, resolved_by: null };
      state.refunds.set(id, refund);
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('insert into refund_items')) {
      const [id, refundId, productId, quantity, restock] = values;
      state.refundItems.push({ id, refund_id: refundId, product_id: productId, quantity, restock });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('insert into audit_logs')) {
      state.audit.push({ action: values[3], details: JSON.parse(values[4]) });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('select * from refunds where id=$1 and business_id=$2')) {
      const refund = state.refunds.get(values[0]);
      return one(refund?.business_id === values[1] ? refund : null);
    }
    if (q.startsWith('select ri.product_id as "productid"')) {
      return {
        rows: state.refundItems.filter((item) => item.refund_id === values[0]).map((item) => ({
          productId: item.product_id, productName: 'Test Product', quantity: item.quantity, restock: item.restock,
        })),
        rowCount: 1,
      };
    }
    if (q.startsWith('select o.order_number,p.reference as payment_reference')) {
      return { rows: [{ order_number: state.order.order_number, payment_reference: state.payment.reference, requested_by_name: 'Owner', resolved_by_name: null }], rowCount: 1 };
    }
    if (q.startsWith('select product_id,quantity from refund_items')) {
      return {
        rows: state.refundItems.filter((item) => item.refund_id === values[0] && item.restock).map(({ product_id, quantity }) => ({ product_id, quantity })),
        rowCount: 1,
      };
    }
    if (q.startsWith('select * from inventory where business_id=$1 and product_id=$2 and branch_id=$3')) {
      const stock = [state.inventory, state.destinationInventory].find((item) => item
        && values[0] === item.business_id && values[1] === item.product_id && values[2] === item.branch_id);
      return one(stock || null);
    }
    if (q.startsWith('select id from products where id=$1 and business_id=$2')) {
      return one(values[0] === state.product.id && values[1] === state.product.business_id ? state.product : null);
    }
    if (q.startsWith('select id from branches where id=$1 and business_id=$2')) {
      const branch = [state.branch, state.branch2].find((item) => item.id === values[0] && item.business_id === values[1]);
      return one(branch || null);
    }
    if (q.startsWith('select id from products where id=$1 and business_id=$2 for update')) {
      return one(values[0] === state.product.id && values[1] === state.product.business_id ? state.product : null);
    }
    if (q.startsWith('select id from branches where business_id=$1 and is_active=true order by')) {
      return { rows: [{ id: state.branch.id }], rowCount: 1 };
    }
    if (q.startsWith('select id from branches where business_id=$1 and is_active=true')) {
      const ids = values[1];
      return {
        rows: [state.branch, state.branch2].filter((branch) => branch.business_id === values[0] && ids.includes(branch.id)),
        rowCount: 2,
      };
    }
    if (q.startsWith('insert into inventory (id,business_id,product_id,branch_id,quantity,reserved)')) {
      state.destinationInventory = {
        id: values[0], business_id: values[1], product_id: values[2], branch_id: values[3],
        quantity: 0, reserved: 0,
      };
      return one(state.destinationInventory);
    }
    if (q.startsWith('update inventory set quantity=$1')) {
      const stock = [state.inventory, state.destinationInventory].find((item) => item?.id === values[1]);
      stock.quantity = Number(values[0]);
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('update inventory set quantity=quantity+$1')) {
      state.inventory.quantity += Number(values[0]);
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('update products set quantity=quantity-$1')) {
      state.product.quantity -= Number(values[0]);
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('update products set quantity=quantity+$1')) {
      state.product.quantity += Number(values[0]);
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('insert into inventory_movements')) {
      if (values.length === 11) {
        state.movements.push({ change: values[4], reason: values[5] }, { change: values[9], reason: values[10] });
        return { rows: [], rowCount: 2 };
      }
      state.movements.push({ change: values[4], reason: q.includes("'damaged_stock'") ? 'damaged_stock' : 'refund_return', note: values[6] });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('select e.*,b.name as branch_name,u.name as created_by_name')) {
      return { rows: state.expenses.map((expense) => ({ ...expense, branch_name: 'Main', created_by_name: 'Owner' })), rowCount: state.expenses.length };
    }
    if (q.startsWith('insert into expenses')) {
      const [id, business_id, branch_id, created_by, description, category, amount, expense_date] = values;
      state.expenses.push({ id, business_id, branch_id, created_by, description, category, amount, expense_date });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('select e.expense_date as day,e.category,sum(e.amount)')) {
      return { rows: [{ day: '2026-01-02', category: 'rent', total: 2500, count: 1 }], rowCount: 1 };
    }
    if (q.startsWith('select t.*,p.name as product_name,f.name as from_branch_name')) {
      return { rows: state.transferList, rowCount: state.transferList.length };
    }
    if (q.startsWith('insert into stock_transfers')) {
      const [id, business_id, product_id, from_branch_id, to_branch_id, quantity, note, created_by] = values;
      state.transfers.push({ id, business_id, product_id, from_branch_id, to_branch_id, quantity, note, created_by });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('update payments set status=$1')) {
      state.payment.status = values[0];
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('update orders set payment_status=$1')) {
      state.order.payment_status = values[0];
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('update refunds set status=$1')) {
      const refund = state.refunds.get(values[2]);
      refund.status = values[0];
      refund.resolved_by = values[1];
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in operations fake: ${q}`);
  }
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

async function request(baseUrl, route, token, options = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  return { response, body: await response.json().catch(() => null) };
}

test('PostgreSQL return approval and damaged stock mutations are atomic and enforce available stock', async () => {
  const database = new OperationsFakeDatabase();
  const app = createPostgresApp({ database, jwtSecret: secret, env: { NODE_ENV: 'test' } });
  const token = jwt.sign({ id: 'user-1', business_id: 'biz-1', role: 'Owner', auth_version: 0 }, secret);

  await withServer(app, async (baseUrl) => {
    const invalidReturn = await request(baseUrl, '/api/returns', token, {
      method: 'POST',
      body: JSON.stringify({ orderId: 'order-1', returnedItems: [{ productId: 'product-1', quantity: 3, restock: true }] }),
    });
    assert.equal(invalidReturn.response.status, 409);
    assert.equal(database.state.refunds.size, 0);

    const created = await request(baseUrl, '/api/returns', token, {
      method: 'POST',
      body: JSON.stringify({ orderId: 'order-1', reason: 'unopened', returnedItems: [{ productId: 'product-1', quantity: 1, restock: true }] }),
    });
    assert.equal(created.response.status, 201);
    assert.equal(created.body.amount, 10);
    assert.equal(created.body.status, 'pending');

    const approved = await request(baseUrl, `/api/returns/${created.body.id}`, token, {
      method: 'PATCH', body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(approved.response.status, 200);
    assert.equal(approved.body.status, 'approved');
    assert.equal(database.state.inventory.quantity, 4);
    assert.equal(database.state.product.quantity, 4);
    assert.equal(database.state.payment.status, 'partially_refunded');
    assert.equal(database.state.movements[0].reason, 'refund_return');

    const damaged = await request(baseUrl, '/api/inventory/damaged', token, {
      method: 'POST', body: JSON.stringify({ productId: 'product-1', quantity: 5, reason: 'broken' }),
    });
    assert.equal(damaged.response.status, 409);
    assert.equal(database.state.inventory.quantity, 4);
    const damageSuccess = await request(baseUrl, '/api/inventory/damaged', token, {
      method: 'POST', body: JSON.stringify({ productId: 'product-1', quantity: 2, reason: 'broken packaging' }),
    });
    assert.equal(damageSuccess.response.status, 201);
    assert.equal(damageSuccess.body.quantity, 2);
    assert.equal(database.state.product.quantity, 2);
    assert.equal(database.state.movements[1].reason, 'damaged_stock');
    assert.equal(database.state.movements[1].note, 'broken packaging');
    assert.deepEqual(database.state.audit.map((entry) => entry.action), [
      'refund.requested', 'refund.approved', 'inventory.damaged',
    ]);

    const today = new Date().toISOString().slice(0, 10);
    const sales = await request(baseUrl, `/api/reports/sales?from=${today}&to=${today}`, token);
    assert.equal(sales.response.status, 200);
    assert.deepEqual(sales.body, [{ day: today, revenue: 20, refunds: 5, orders: 1, netRevenue: 15 }]);
  });
});

test('PostgreSQL expenses and inventory transfers are validated, scoped, audited, and atomic', async () => {
  const database = new OperationsFakeDatabase();
  const app = createPostgresApp({ database, jwtSecret: secret, env: { NODE_ENV: 'test' } });
  const token = jwt.sign({ id: 'user-1', business_id: 'biz-1', role: 'Owner', auth_version: 0 }, secret);

  await withServer(app, async (baseUrl) => {
    const expense = await request(baseUrl, '/api/expenses', token, {
      method: 'POST',
      body: JSON.stringify({
        description: 'Monthly rent', category: 'Rent', amount: 25,
        expenseDate: '2026-01-02', branchId: 'branch-1',
      }),
    });
    assert.equal(expense.response.status, 201);
    assert.equal(expense.body.amount, 25);
    assert.equal(database.state.expenses[0].amount, 2500);
    assert.equal(database.state.audit[0].action, 'expense.created');

    const invalidExpense = await request(baseUrl, '/api/expenses', token, {
      method: 'POST', body: JSON.stringify({
        description: 'Invalid date', category: 'Rent', amount: 25, expenseDate: '2026-02-31',
      }),
    });
    assert.equal(invalidExpense.response.status, 400);
    assert.equal(database.state.expenses.length, 1);

    const expenses = await request(baseUrl, '/api/expenses', token);
    assert.equal(expenses.response.status, 200);
    assert.equal(expenses.body[0].amount, 25);
    const report = await request(baseUrl, '/api/reports/expenses', token);
    assert.equal(report.response.status, 200);
    assert.deepEqual(report.body, [{ day: '2026-01-02', category: 'rent', total: 25, count: 1 }]);

    const sameBranch = await request(baseUrl, '/api/inventory/transfers', token, {
      method: 'POST',
      body: JSON.stringify({
        productId: 'product-1', fromBranchId: 'branch-1', toBranchId: 'branch-1', quantity: 1,
      }),
    });
    assert.equal(sameBranch.response.status, 400);

    const insufficient = await request(baseUrl, '/api/inventory/transfers', token, {
      method: 'POST',
      body: JSON.stringify({
        productId: 'product-1', fromBranchId: 'branch-1', toBranchId: 'branch-2', quantity: 4,
      }),
    });
    assert.equal(insufficient.response.status, 409);
    assert.equal(database.state.inventory.quantity, 3);
    assert.equal(database.state.transfers.length, 0);

    const transfer = await request(baseUrl, '/api/inventory/transfers', token, {
      method: 'POST',
      body: JSON.stringify({
        productId: 'product-1', fromBranchId: 'branch-1', toBranchId: 'branch-2',
        quantity: 2, note: 'Restock branch',
      }),
    });
    assert.equal(transfer.response.status, 201);
    assert.deepEqual(transfer.body, {
      transferId: database.state.transfers[0].id, sourceQuantity: 1, destinationQuantity: 2,
    });
    assert.equal(database.state.inventory.quantity, 1);
    assert.equal(database.state.destinationInventory.quantity, 2);
    assert.equal(database.state.transfers.length, 1);
    assert.equal(database.state.movements.at(-2).change, -2);
    assert.equal(database.state.movements.at(-1).change, 2);
    assert.equal(database.state.audit.at(-1).action, 'inventory.transferred');
  });
});
