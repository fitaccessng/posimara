'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { mountPostgresReportRoutes } = require('../postgres-report-routes');

class SyntheticDatabase {
  constructor() {
    this.calls = [];
  }

  async query(sql, values = []) {
    const text = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    this.calls.push({ text, values });
    if (text.startsWith('select p.features_json,s.status,p.price from business_subscriptions')) {
      return { rows: [{
        status: 'active',
        price: 5,
        features_json: ['orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings', 'staff', 'suppliers', 'purchases', 'stock_transfers', 'expenses', 'refunds', 'advanced_reports', 'api_keys', 'offline_sync', 'integrations'],
      }] };
    }
    if (text.startsWith('select branch_scope_enabled')) {
      return { rows: [{ branch_scope_enabled: true }] };
    }
    if (text.startsWith('select branch_id from staff_branch_assignments')) {
      return { rows: [{ branch_id: 'branch-a' }] };
    }
    if (text.startsWith('select id from branches where id=')) {
      return { rows: values[0] === 'branch-a' ? [{ id: 'branch-a' }] : [] };
    }
    if (text.includes('from users u join staff_members')) {
      return { rows: [{ id: values[0] === 'member-a' ? 'staff-a' : values[0] }] };
    }
    if (text.startsWith('select 1 from staff_branch_assignments')) {
      return { rows: [{ '?column?': 1 }] };
    }
    if (text.startsWith('select * from inventory') || text.includes('from inventory i join products p')) {
      return {
        rows: [{
          id: 'stock-a', business_id: 'biz-a', product_id: 'product-a', branch_id: 'branch-a',
          quantity: 3, reserved: 1, product_name: 'Synthetic item', sku: 'SYN-1',
          min_stock: 5, selling_price: 1250, cost_price: 500,
        }],
      };
    }
    if (text.includes('from orders o') && text.includes('left join lateral')) {
      return {
        rows: [{
          id: 'order-a', business_id: 'biz-a', branch_id: 'branch-a', cashier_id: 'staff-a',
          order_number: 'SYN-001', source: 'pos', subtotal: 1000, discount: 0, tax: 0, total: 1000,
          payment_status: 'paid', fulfilment_status: 'completed', approved_refunds: 0,
          customer_name: null, cashier_name: 'Synthetic Staff', payment_reference: 'PAY-SYN', payment_id: 'pay-a',
          created_at: '2026-11-15T10:00:00Z',
        }],
      };
    }
    if (text.startsWith('select * from order_items')) {
      return { rows: [{ id: 'line-a', order_id: 'order-a', product_id: 'product-a', quantity: 1, unit_price: 10, total: 10 }] };
    }
    if (text.startsWith('select currency from businesses')) return { rows: [{ currency: 'NGN' }] };
    if (text.startsWith('select id,name,sku from products')) {
      return { rows: [{ id: 'product-a', name: 'Synthetic item', sku: 'SYN-1' }] };
    }
    if (text.startsWith('select id,name,is_active from branches')) {
      return { rows: [{ id: 'branch-a', name: 'Synthetic Branch', is_active: true }] };
    }
    if (text.includes('select coalesce(sum(total),0)::bigint as total from orders')) {
      return { rows: [{ total: 12500 }] };
    }
    if (text.includes('select count(*)::int as count from orders')) return { rows: [{ count: 1 }] };
    if (text.includes('select p.id,p.name,p.sku,p.min_stock')) {
      return { rows: [{ id: 'product-a', name: 'Synthetic item', sku: 'SYN-1', min_stock: 5, selling_price: 1250, cost_price: 500, quantity: 3, reserved: 1 }] };
    }
    if (text.includes('select p.name,sum(oi.quantity)')) {
      return { rows: [{ name: 'Synthetic item', sold_count: 1, revenue: 1000 }] };
    }
    if (text.includes('from branches b left join orders o')) {
      return { rows: [{ branch_id: 'branch-a', name: 'Synthetic Branch', order_count: 1, sales: 1000 }] };
    }
    if (text.includes('from orders o left join users u') && text.includes('group by o.cashier_id')) {
      return { rows: [{ cashier_id: 'staff-a', cashier_name: 'Synthetic Staff', order_count: 1, sales: 1000 }] };
    }
    if (text.startsWith('select a.id,a.actor_id')) {
      return { rows: [{ id: 'audit-a', actor_id: 'staff-a', actor_name: 'Synthetic Staff', action: 'sale.created', details: '{"orderId":"order-a"}', created_at: '2026-11-15T10:00:00Z' }] };
    }
    if (text.startsWith('select a.id,action')) {
      return { rows: [{ id: 'audit-a', action: 'sale.created', details: { orderId: 'order-a' }, created_at: '2026-11-15T10:00:00Z' }] };
    }
    return { rows: [] };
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

async function request(base, route) {
  const response = await fetch(`${base}${route}`, { headers: { Authorization: 'Bearer synthetic' } });
  return { response, body: await response.json() };
}

function testApp(database) {
  const app = express();
  const authRequired = (req, res, next) => {
    req.user = { id: 'staff-a', business_id: 'biz-a', role: 'Owner' };
    next();
  };
  mountPostgresReportRoutes(app, { database, authRequired, requirePermission: () => (req, res, next) => next() });
  return app;
}

test('PostgreSQL dashboard and report aliases return SQLite-compatible money contracts', async () => {
  const database = new SyntheticDatabase();
  await withServer(testApp(database), async (base) => {
    const dashboard = await request(base, '/api/dashboard');
    assert.equal(dashboard.response.status, 200);
    assert.equal(dashboard.body.salesToday, 125);
    assert.equal(dashboard.body.lowStock, 1);
    assert.equal(dashboard.body.lowStockItems[0].cost_price, 5);

    for (const path of ['/api/reports/branches', '/api/reports/branch-performance']) {
      const report = await request(base, path);
      assert.equal(report.response.status, 200);
      assert.equal(report.body[0].sales, 10);
    }
    for (const path of ['/api/reports/cashiers', '/api/reports/cashier-performance']) {
      const report = await request(base, path);
      assert.equal(report.response.status, 200);
      assert.equal(report.body[0].sales, 10);
    }
  });
});

test('PostgreSQL branch/staff route additions respect tenant and assigned-branch boundaries', async () => {
  const database = new SyntheticDatabase();
  await withServer(testApp(database), async (base) => {
    const forbiddenBranch = await request(base, '/api/branches/branch-b/inventory');
    assert.equal(forbiddenBranch.response.status, 404);
    const inventory = await request(base, '/api/branches/branch-a/inventory');
    assert.equal(inventory.response.status, 200);
    assert.equal(inventory.body[0].selling_price, 12.5);

    const sales = await request(base, '/api/branches/branch-a/sales');
    assert.equal(sales.response.status, 200);
    assert.equal(sales.body[0].order_number, 'SYN-001');
    assert.equal(sales.body[0].items[0].total, 0.1);

    const roles = await request(base, '/api/staff/roles');
    assert.equal(roles.response.status, 200);
    assert.equal(roles.body.some((role) => role.name === 'Accountant'), true);
    const activity = await request(base, '/api/staff/activity?limit=1');
    assert.equal(activity.body[0].details.orderId, 'order-a');
    const staffSales = await request(base, '/api/staff/staff-a/sales');
    assert.equal(staffSales.response.status, 200);
    assert.equal(staffSales.body[0].cashier_id, 'staff-a');

    const scopedQueries = database.calls.filter(({ text }) => text.includes('branch_id=any'));
    assert.ok(scopedQueries.length > 0);
    assert.ok(scopedQueries.every(({ values }) => values.some(
      (value) => value === 'branch-a' || (Array.isArray(value) && value.includes('branch-a')),
    )));
  });
});

test('analytics endpoint validates dates and returns a scoped synthetic report', async () => {
  const database = new SyntheticDatabase();
  await withServer(testApp(database), async (base) => {
    const invalid = await request(base, '/api/reports/analytics?from=2026-02-30');
    assert.equal(invalid.response.status, 400);
    const report = await request(base, '/api/reports/analytics?from=2026-11-14&to=2026-11-15&branchId=branch-a');
    assert.equal(report.response.status, 200);
    assert.equal(report.body.period.from, '2026-11-14');
    assert.equal(Array.isArray(report.body.daily), true);
    assert.equal(report.body.inventory.available_units, 0);
  });
});
