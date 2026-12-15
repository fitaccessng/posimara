'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createPostgresApp } = require('../postgres-app');

const jwtSecret = 'synthetic-account-route-test-secret';

class AccountFakeDatabase {
  constructor() {
    this.state = {
      users: new Map([
        ['owner-1', { id: 'owner-1', business_id: 'biz-1', name: 'Owner', email: 'owner@example.test', role: 'Owner', status: 'active', auth_version: 0 }],
        ['cashier-1', { id: 'cashier-1', business_id: 'biz-1', name: 'Cashier', email: 'cashier@example.test', role: 'Cashier', status: 'active', auth_version: 0 }],
      ]),
      staff: new Map([
        ['cashier-1', { id: 'staff-1', user_id: 'cashier-1', business_id: 'biz-1', role: 'Cashier', status: 'active', branch_scope_enabled: false }],
      ]),
      branches: new Map([['branch-1', { id: 'branch-1', name: 'Main', business_id: 'biz-1', is_active: true }]]),
      assignments: [],
      customers: new Map(),
      settings: new Map(),
      audits: [],
      business: { id: 'biz-1', name: 'Test Business', email: 'business@example.test', phone: '555-0100' },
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
    if (q.startsWith('select p.features_json,s.status,p.price from business_subscriptions')) {
      return { rows: [{ status: 'active', price: 5, features_json: ['staff', 'orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings'] }], rowCount: 1 };
    }
    if (q === 'select * from users where id = $1') {
      const row = state.users.get(values[0]);
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select branch_scope_enabled from staff_members')) return { rows: [{ branch_scope_enabled: false }], rowCount: 1 };
    if (q.startsWith('select u.id,u.role,s.id as staff_member_id')) {
      const user = [...state.users.values()].find((row) => row.business_id === values[1] && (row.id === values[0] || state.staff.get(row.id)?.id === values[0]));
      const staff = user && state.staff.get(user.id);
      return { rows: user && staff ? [{ id: user.id, role: user.role, staff_member_id: staff.id }] : [], rowCount: user && staff ? 1 : 0 };
    }
    if (q.startsWith('select u.id,u.business_id,u.name,u.email,u.role,u.status')) {
      const user = state.users.get(values[0]);
      const staff = user && state.staff.get(user.id);
      return { rows: user && staff ? [{ ...user, staff_member_id: staff.id, branch_scope_enabled: staff.branch_scope_enabled }] : [], rowCount: user && staff ? 1 : 0 };
    }
    if (q.startsWith('select id from branches where business_id=$1 and is_active=true and id=any')) {
      const rows = values[1].filter((id) => state.branches.get(id)?.business_id === values[0] && state.branches.get(id)?.is_active);
      return { rows: rows.map((id) => ({ id })), rowCount: rows.length };
    }
    if (q.startsWith('update users set role=$1')) {
      const row = state.users.get(values[1]);
      if (row) row.role = values[0];
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('update staff_members set role=$1')) {
      const row = state.staff.get(values[1]);
      if (row) row.role = values[0];
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('delete from staff_branch_assignments')) {
      state.assignments = state.assignments.filter((row) => row.user_id !== values[0] || row.business_id !== values[1]);
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('insert into staff_branch_assignments')) {
      state.assignments.push({ business_id: values[0], user_id: values[1], branch_id: values[2] });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('update staff_members set branch_scope_enabled')) {
      const row = state.staff.get(values[1]);
      if (row) row.branch_scope_enabled = values[0];
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('insert into audit_logs')) {
      state.audits.push({ action: values[3], details: JSON.parse(values[4]) });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('select setting_value from business_settings')) {
      const value = state.settings.get(values[1]);
      return { rows: value === undefined ? [] : [{ setting_value: value }], rowCount: value === undefined ? 0 : 1 };
    }
    if (q.startsWith('select name,email,phone from businesses')) {
      return { rows: [{ name: state.business.name, email: state.business.email, phone: state.business.phone }], rowCount: 1 };
    }
    if (q.startsWith('insert into business_settings')) {
      if (q.includes("values ($1,'receipt',$2::jsonb)")) state.settings.set('receipt', JSON.parse(values[1]));
      else state.settings.set(values[1], JSON.parse(values[2]));
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('insert into customers')) {
      const [id, business_id, name, phone, email, address, notes] = values;
      const row = { id, business_id, name, phone, email, address, notes, order_count: 0, total_spend: 0 };
      state.customers.set(id, row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (q.startsWith('update customers set')) {
      const assignments = q.match(/set (.+),updated_at=/)?.[1]?.split(',');
      const row = state.customers.get(values.at(-2));
      if (!row || row.business_id !== values.at(-1)) return { rows: [], rowCount: 0 };
      assignments.forEach((assignment, i) => { row[assignment.split('=')[0]] = values[i]; });
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (q.startsWith('select c.*') && q.includes('where c.id=$1')) {
      const row = state.customers.get(values[0]);
      return { rows: row?.business_id === values[1] ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select c.*')) return { rows: [], rowCount: 0 };
    if (q.startsWith('select id,action,details,created_at from audit_logs')) return { rows: [], rowCount: 0 };
    throw new Error(`Unexpected SQL in account test double: ${q}`);
  }
}

test('PostgreSQL customer updates, staff branch assignments, and settings are scoped and transactional', async () => {
  const database = new AccountFakeDatabase();
  const app = createPostgresApp({ database, jwtSecret, env: { NODE_ENV: 'test' } });
  const token = jwt.sign({ id: 'owner-1', business_id: 'biz-1', role: 'Owner', auth_version: 0 }, jwtSecret);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  try {
    const call = async (path, method = 'GET', body) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { response, body: await response.json().catch(() => null) };
    };

    const customer = await call('/api/customers', 'POST', { name: 'Walk-in', phone: '555-0101' });
    assert.equal(customer.response.status, 201);
    const updatedCustomer = await call(`/api/customers/${customer.body.id}`, 'PATCH', { name: 'Regular Customer' });
    assert.equal(updatedCustomer.response.status, 200);
    assert.equal(updatedCustomer.body.name, 'Regular Customer');

    const staff = await call('/api/staff/staff-1', 'PATCH', { role: 'Cashier', branchIds: ['branch-1'] });
    assert.equal(staff.response.status, 200);
    assert.equal(database.state.staff.get('cashier-1').branch_scope_enabled, true);
    assert.deepEqual(database.state.assignments.map((row) => row.branch_id), ['branch-1']);

    const tax = await call('/api/settings/tax', 'PUT', { enabled: true, rate: 7.5, mode: 'exclusive', label: 'VAT' });
    assert.equal(tax.response.status, 200);
    const storedTax = await call('/api/settings/tax');
    assert.deepEqual(storedTax.body, { enabled: true, rate: 7.5, mode: 'exclusive', label: 'VAT' });

    const notifications = { sales: true, lowStock: false, refunds: true, pendingPayments: true, system: false };
    assert.deepEqual((await call('/api/settings/notifications', 'PUT', notifications)).body, notifications);
    assert.deepEqual((await call('/api/settings/notifications')).body, notifications);
    const receipt = await call('/api/settings/receipt', 'PUT', {
      businessName: 'Test Receipt', address: 'Main Street', showTax: false,
    });
    assert.equal(receipt.response.status, 200);
    assert.equal(receipt.body.business_name, 'Test Receipt');
    assert.equal(receipt.body.show_tax, false);
    const savedReceipt = await call('/api/settings/receipt');
    assert.equal(savedReceipt.body.business_name, 'Test Receipt');

    const invalidMethods = await call('/api/settings/payment-methods', 'PUT', { cash: false, card: false, transfer: false, qr: false });
    assert.equal(invalidMethods.response.status, 400);
    assert.ok(database.state.audits.length >= 3);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
