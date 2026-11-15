'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createHash } = require('node:crypto');
const { mountPostgresTenantRoutes, validPublicAppUrl } = require('../postgres-tenant-routes');

const businessId = 'biz-a';
const otherBusinessId = 'biz-b';
const userId = 'user-a';
const otherUserId = 'user-b';

function seedState() {
  const receipt = {
    id: 'receipt-a', business_id: businessId, order_id: 'order-a',
    receipt_number: 'RCPT-001', payment_reference: 'pay-ref-a', pdf_url: null,
    created_at: '2026-01-01T10:00:00.000Z',
  };
  const order = {
    id: 'order-a', business_id: businessId, order_number: 'ORD-001',
    customer_id: 'customer-private', subtotal: 2500, discount: 0, tax: 0, total: 2500,
    payment_status: 'paid', created_at: '2026-01-01T10:00:00.000Z',
  };
  const business = {
    id: businessId, name: 'Business A', address: 'A street', phone: '111',
    email: 'a@example.test', currency: 'NGN', logo_data_url: null,
  };
  return {
    receipts: [receipt, {
      ...receipt, id: 'receipt-other', business_id: otherBusinessId,
      order_id: 'order-other', receipt_number: 'OTHER',
    }],
    orders: [order, { ...order, id: 'order-other', business_id: otherBusinessId, customer_id: 'customer-other' }],
    businesses: [business, { ...business, id: otherBusinessId, name: 'Business B' }],
    receiptSettings: [],
    payments: [{
      business_id: businessId, order_id: 'order-a', reference: 'pay-ref-a',
      status: 'paid', method: 'cash',
    }],
    items: [{
      id: 'item-a', order_id: 'order-a', product_id: 'product-private', product_name: 'Tea',
      quantity: 1, unit_price: 2500, total: 2500, created_at: '2026-01-01T10:00:00.000Z',
    }],
    notifications: [
      { id: 'notif-a', business_id: businessId, user_id: userId, category: 'sales', type: 'sale', title: 'Sale', message: 'A', resource_type: null, resource_id: null, read_at: null, dismissed_at: null, created_at: '2026-01-01T10:00:00.000Z' },
      { id: 'notif-other-user', business_id: businessId, user_id: otherUserId, category: 'sales', type: 'sale', title: 'Private', message: 'B', read_at: null, dismissed_at: null, created_at: '2026-01-02T10:00:00.000Z' },
      { id: 'notif-other-business', business_id: otherBusinessId, user_id: userId, category: 'sales', type: 'sale', title: 'Private', message: 'C', read_at: null, dismissed_at: null, created_at: '2026-01-03T10:00:00.000Z' },
    ],
    tickets: [
      { id: 'ticket-a', business_id: businessId, user_id: userId, subject: 'Issue A', message: 'Long enough issue description', status: 'open', staff_response: '', created_at: '2026-01-01T10:00:00.000Z', updated_at: '2026-01-01T10:00:00.000Z' },
      { id: 'ticket-b', business_id: businessId, user_id: otherUserId, subject: 'Issue B', message: 'Another issue description', status: 'open', staff_response: '', created_at: '2026-01-01T10:00:00.000Z', updated_at: '2026-01-01T10:00:00.000Z' },
      { id: 'ticket-c', business_id: otherBusinessId, user_id: userId, subject: 'Issue C', message: 'Another issue description', status: 'open', staff_response: '', created_at: '2026-01-01T10:00:00.000Z', updated_at: '2026-01-01T10:00:00.000Z' },
    ],
    announcements: [],
    audit: [],
  };
}

class TenantFakeDatabase {
  constructor({ failOnAudit = false, failOnQuery = false } = {}) {
    this.state = seedState();
    this.failOnAudit = failOnAudit;
    this.failOnQuery = failOnQuery;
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
    if (this.failOnQuery) throw new Error('synthetic database failure');
    if (normalized.startsWith('select r.id,r.business_id')) {
      let rows = state.receipts.filter((receipt) => {
        const order = state.orders.find((candidate) => candidate.id === receipt.order_id
          && candidate.business_id === receipt.business_id);
        const business = state.businesses.find((candidate) => candidate.id === receipt.business_id);
        return Boolean(order && business);
      });
      if (normalized.includes('where r.id=$1 and r.business_id=$2')) {
        rows = rows.filter((receipt) => receipt.id === values[0] && receipt.business_id === values[1]);
      } else {
        rows = rows.filter((receipt) => receipt.business_id === values[0]);
        rows.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
        rows = rows.slice(0, 500);
      }
      return { rows: rows.map((receipt) => {
        const order = state.orders.find((candidate) => candidate.id === receipt.order_id);
        const business = state.businesses.find((candidate) => candidate.id === receipt.business_id);
        const settings = state.receiptSettings.find((candidate) => candidate.business_id === receipt.business_id) || {};
        const payment = state.payments.find((candidate) => candidate.business_id === receipt.business_id
          && candidate.order_id === receipt.order_id && candidate.reference === receipt.payment_reference);
        return {
          ...receipt, order_number: order.order_number, customer_id: order.customer_id,
          subtotal: order.subtotal, discount: order.discount, tax: order.tax, total: order.total,
          order_payment_status: order.payment_status, order_date: order.created_at,
          currency: business.currency, business_logo_data_url: business.logo_data_url,
          business_name: settings.business_name || business.name, address: settings.address || business.address,
          phone: settings.phone || business.phone, email: settings.email || business.email,
          header: settings.header, footer: settings.footer, show_tax: settings.show_tax ?? true,
          transaction_reference: payment?.reference, payment_method: payment?.method,
          payment_status: payment?.status || order.payment_status,
        };
      }), rowCount: rows.length };
    }
    if (normalized.startsWith('select oi.* from order_items')) {
      let rows = state.items.filter((item) => item.order_id === values[0]
        && state.orders.some((order) => order.id === item.order_id && order.business_id === values[1]));
      if (normalized.includes('any($2::text[])')) {
        rows = state.items.filter((item) => values[1].includes(item.order_id)
          && state.orders.some((order) => order.id === item.order_id && order.business_id === values[0]));
      }
      rows.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (normalized.startsWith('select id,business_id from receipts')) {
      const row = state.receipts.find((receipt) => receipt.share_token_hash === values[0]
        && Number(receipt.share_expires_at) > Math.floor(Date.now() / 1000));
      return { rows: row ? [{ id: row.id, business_id: row.business_id }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith('select id from receipts where id=$1 and business_id=$2 for update')) {
      const row = state.receipts.find((receipt) => receipt.id === values[0] && receipt.business_id === values[1]);
      return { rows: row ? [{ id: row.id }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith('update receipts set share_token_hash')) {
      const row = state.receipts.find((receipt) => receipt.id === values[2] && receipt.business_id === values[3]);
      if (row) Object.assign(row, { share_token_hash: values[0], share_expires_at: values[1] });
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith('select id,category,type,title,message,resource_type')) {
      const rows = state.notifications.filter((item) => item.business_id === values[0]
        && item.user_id === values[1] && item.dismissed_at === null)
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
        .slice(0, values[2]).map(({ id, category, type, title, message, resource_type, resource_id, read_at, created_at }) => ({
          id, category, type, title, message, resource_type, resource_id, read_at, created_at,
        }));
      return { rows, rowCount: rows.length };
    }
    if (normalized.startsWith('select count(*)::integer as count from notifications')) {
      const count = state.notifications.filter((item) => item.business_id === values[0]
        && item.user_id === values[1] && item.dismissed_at === null && item.read_at === null).length;
      return { rows: [{ count }], rowCount: 1 };
    }
    if (normalized.startsWith('update notifications set read_at=coalesce(read_at,current_timestamp),dismissed_at')) {
      const row = state.notifications.find((item) => item.id === values[0] && item.business_id === values[1]
        && item.user_id === values[2] && item.dismissed_at === null);
      if (row) { row.read_at ||= 'now'; row.dismissed_at = 'now'; }
      return { rows: row ? [{ id: row.id }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith('update notifications set read_at=coalesce(read_at,current_timestamp) where id=$1')) {
      const row = state.notifications.find((item) => item.id === values[0] && item.business_id === values[1]
        && item.user_id === values[2] && item.dismissed_at === null);
      if (row) row.read_at ||= 'now';
      return { rows: row ? [{ id: row.id }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith('update notifications set read_at=coalesce(read_at,current_timestamp) where business_id')) {
      const rows = state.notifications.filter((item) => item.business_id === values[0]
        && item.user_id === values[1] && item.dismissed_at === null && item.read_at === null);
      rows.forEach((row) => { row.read_at = 'now'; });
      return { rows: rows.map(({ id }) => ({ id })), rowCount: rows.length };
    }
    if (normalized.startsWith('select id,subject,message,status,staff_response,created_at,updated_at from support_tickets')) {
      let rows = state.tickets.filter((ticket) => ticket.business_id === values[0]);
      if (normalized.includes('and user_id=$2')) rows = rows.filter((ticket) => ticket.user_id === values[1]);
      rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      rows = rows.slice(0, 100).map(({ id, subject, message, status, staff_response, created_at, updated_at }) => ({
        id, subject, message, status, staff_response, created_at, updated_at,
      }));
      return { rows, rowCount: rows.length };
    }
    if (normalized.startsWith('insert into support_tickets')) {
      const [id, business_id, user_id, subject, message] = values;
      const ticket = { id, business_id, user_id, subject, message, status: 'open', staff_response: '', created_at: 'now', updated_at: 'now' };
      state.tickets.push(ticket);
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('update support_tickets set status')) {
      const [status, response, id, business] = values;
      const ticket = state.tickets.find((row) => row.id === id && row.business_id === business);
      if (!ticket) return { rows: [], rowCount: 0 };
      ticket.status = status;
      if (response !== null) ticket.staff_response = response;
      ticket.updated_at = 'now';
      return { rows: [{ id }], rowCount: 1 };
    }
    if (normalized.startsWith('select id,subject,message,status,staff_response,created_at,updated_at from support_tickets where id=')) {
      const ticket = state.tickets.find((row) => row.id === values[0] && row.business_id === values[1]);
      return { rows: ticket ? [{
        id: ticket.id, subject: ticket.subject, message: ticket.message, status: ticket.status,
        staff_response: ticket.staff_response, created_at: ticket.created_at, updated_at: ticket.updated_at,
      }] : [], rowCount: ticket ? 1 : 0 };
    }
    if (normalized.startsWith('select id,title,message,severity,expires_at,created_at from system_announcements')) {
      return { rows: state.announcements.filter((row) => row.business_id === values[0]), rowCount: 0 };
    }
    if (normalized.startsWith('insert into system_announcements')) {
      const [id, business_id, title, message, severity, expires_at, created_by] = values;
      const announcement = { id, business_id, title, message, severity, expires_at, created_by, created_at: 'now' };
      state.announcements.push(announcement);
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('select id,title,message,severity,expires_at,created_at from system_announcements where id=')) {
      const row = state.announcements.find((item) => item.id === values[0] && item.business_id === values[1]);
      return { rows: row ? [{ id: row.id, title: row.title, message: row.message, severity: row.severity, expires_at: row.expires_at, created_at: row.created_at }] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith('insert into audit_logs')) {
      if (this.failOnAudit) throw new Error('synthetic audit failure');
      const [id, business_id, actor_id, action, details] = values;
      state.audit.push({ id, business_id, actor_id, action, details: JSON.parse(details) });
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in fake database: ${normalized}`);
  }
}

function createTestApp(database, { env = { PUBLIC_APP_URL: 'https://pos.example.test' } } = {}) {
  const app = express();
  app.use(express.json());
  const authRequired = (req, res, next) => {
    const admin = req.headers['x-role'] === 'Owner';
    req.user = {
      id: req.headers['x-user'] || userId,
      business_id: req.headers['x-business'] || businessId,
      role: admin ? 'Owner' : 'Cashier',
    };
    next();
  };
  const requirePermission = () => (req, res, next) => next();
  mountPostgresTenantRoutes(app, { database, authRequired, requirePermission, env });
  return app;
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

test('receipt queries stay tenant-scoped, and sharing stores only a hash', async () => {
  const database = new TenantFakeDatabase();
  await withServer(createTestApp(database), async (baseUrl) => {
    const listResponse = await fetch(`${baseUrl}/api/receipts`);
    assert.equal(listResponse.status, 200);
    const receipts = await listResponse.json();
    assert.deepEqual(receipts.map((receipt) => receipt.id), ['receipt-a']);
    assert.equal(receipts[0].items[0].product_id, 'product-private');

    assert.equal((await fetch(`${baseUrl}/api/receipts/receipt-other`)).status, 404);
    const shared = await fetch(`${baseUrl}/api/receipts/receipt-a/share`, { method: 'POST' });
    assert.equal(shared.status, 200);
    const response = await shared.json();
    const token = new URL(response.url).pathname.split('/').at(-1);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(database.state.receipts.find((row) => row.id === 'receipt-a').share_token_hash,
      createHash('sha256').update(token).digest('hex'));
    assert.equal(database.state.receipts.find((row) => row.id === 'receipt-a').share_token_hash.includes(token), false);
    assert.equal(database.state.audit.at(-1).action, 'receipt.shared');

    const publicResponse = await fetch(`${baseUrl}/api/public/receipts/${token}`);
    assert.equal(publicResponse.status, 200);
    assert.equal(publicResponse.headers.get('cache-control'), 'no-store');
    const publicReceipt = await publicResponse.json();
    assert.equal(Object.hasOwn(publicReceipt, 'business_id'), false);
    assert.equal(Object.hasOwn(publicReceipt, 'customer_id'), false);
    assert.equal(publicReceipt.business_name, 'Business A');

    const expiredToken = 'A'.repeat(43);
    database.state.receipts[0].share_token_hash = createHash('sha256').update(expiredToken).digest('hex');
    database.state.receipts[0].share_expires_at = Math.floor(Date.now() / 1000) - 1;
    const expired = await fetch(`${baseUrl}/api/public/receipts/${expiredToken}`);
    assert.equal(expired.status, 404);
    assert.equal(expired.headers.get('cache-control'), 'no-store');
  });
});

test('receipt sharing rejects invalid URL configuration and unpaid sales', async () => {
  const database = new TenantFakeDatabase();
  await withServer(createTestApp(database, { env: { PUBLIC_APP_URL: 'http://pos.example.test', NODE_ENV: 'production' } }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/receipts/receipt-a/share`, { method: 'POST' });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'PUBLIC_APP_URL_NOT_CONFIGURED');
  });
  assert.equal(validPublicAppUrl({ PUBLIC_APP_URL: 'https://user:pass@example.test' }), null);
  assert.equal(validPublicAppUrl({ PUBLIC_APP_URL: 'https://example.test/?x=1' }), null);
  assert.equal(validPublicAppUrl({ PUBLIC_APP_URL: 'https://example.test/path///' }), 'https://example.test/path');

  database.state.payments[0].status = 'pending';
  await withServer(createTestApp(database), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/receipts/receipt-a/share`, { method: 'POST' });
    assert.equal(response.status, 409);
  });
});

test('notifications are scoped to both current user and business', async () => {
  const database = new TenantFakeDatabase();
  await withServer(createTestApp(database), async (baseUrl) => {
    const inbox = await fetch(`${baseUrl}/api/notifications?limit=999`);
    const data = await inbox.json();
    assert.deepEqual(data.notifications.map((row) => row.id), ['notif-a']);
    assert.equal(data.unreadCount, 1);
    assert.equal((await fetch(`${baseUrl}/api/notifications/notif-other-user`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'dismiss' }),
    })).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/notifications/notif-a`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'read', ignored: true }),
    })).status, 400);
    const readAll = await fetch(`${baseUrl}/api/notifications/read-all`, { method: 'POST' });
    assert.deepEqual(await readAll.json(), { updated: 1 });
    assert.equal(database.state.notifications.find((row) => row.id === 'notif-other-user').read_at, null);
    assert.equal(database.state.audit.at(-1).action, 'notification.read_all');
  });
});

test('support tickets and announcements validate payloads and enforce tenant/user visibility', async () => {
  const database = new TenantFakeDatabase();
  await withServer(createTestApp(database), async (baseUrl) => {
    const tickets = await fetch(`${baseUrl}/api/support/tickets`);
    assert.deepEqual((await tickets.json()).map((row) => row.id), ['ticket-a']);

    const invalid = await fetch(`${baseUrl}/api/support/tickets`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject: 'x', message: 'short', extra: true }),
    });
    assert.equal(invalid.status, 400);
    const createdResponse = await fetch(`${baseUrl}/api/support/tickets`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject: ' Printer issue ', message: ' The printer does not work. ' }),
    });
    assert.equal(createdResponse.status, 201);
    assert.equal(database.state.tickets.at(-1).business_id, businessId);
    assert.equal(database.state.tickets.at(-1).user_id, userId);

    const ownerTickets = await fetch(`${baseUrl}/api/support/tickets`, { headers: { 'x-role': 'Owner' } });
    assert.equal((await ownerTickets.json()).length, 3);

    const crossBusinessUpdate = await fetch(`${baseUrl}/api/support/tickets/ticket-c`, {
      method: 'PATCH', headers: { 'x-role': 'Owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'resolved' }),
    });
    assert.equal(crossBusinessUpdate.status, 404);

    const announcement = await fetch(`${baseUrl}/api/announcements`, {
      method: 'POST', headers: { 'x-role': 'Owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'System notice', message: 'Service window tonight', severity: 'warning' }),
    });
    assert.equal(announcement.status, 201);
    assert.equal(database.state.announcements[0].business_id, businessId);
    assert.equal(database.state.announcements[0].created_by, userId);
    assert.equal(database.state.audit.at(-1).action, 'system.announcement.created');
    const extraField = await fetch(`${baseUrl}/api/announcements`, {
      method: 'POST', headers: { 'x-role': 'Owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Valid title', message: 'Valid message', extra: 'no' }),
    });
    assert.equal(extraField.status, 400);
  });
});

test('database and audit failures fail safely and roll back transactional writes', async () => {
  const database = new TenantFakeDatabase({ failOnAudit: true });
  await withServer(createTestApp(database), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/support/tickets`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject: 'Printer issue', message: 'The printer does not work.' }),
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { message: 'Internal server error' });
    assert.equal(database.state.tickets.length, 3);
    assert.equal(database.state.audit.length, 0);
  });
});

test('malformed public tokens and database errors return safe failures', async () => {
  const database = new TenantFakeDatabase();
  await withServer(createTestApp(database), async (baseUrl) => {
    const invalidToken = await fetch(`${baseUrl}/api/public/receipts/not-a-token`);
    assert.equal(invalidToken.status, 404);
    assert.equal(invalidToken.headers.get('cache-control'), 'no-store');
    database.failOnQuery = true;
    const dbError = await fetch(`${baseUrl}/api/receipts`);
    assert.equal(dbError.status, 500);
    assert.deepEqual(await dbError.json(), { message: 'Internal server error' });
  });
});
