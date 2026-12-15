'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createPostgresApp } = require('../postgres-app');

const secret = 'synthetic-local-pos-route-secret';

class PosFakeDatabase {
  constructor() {
    this.state = {
      users: new Map([['user-1', {
        id: 'user-1', business_id: 'biz-1', name: 'Owner', email: 'owner@example.test',
        role: 'Owner', status: 'active', auth_version: 0,
      }]]),
      branches: new Map([['branch-1', {
        id: 'branch-1', business_id: 'biz-1', name: 'Main', address: '',
        contact_name: '', phone: '', email: '', is_active: true,
      }]]),
      products: new Map(),
      inventory: new Map(),
      categories: new Map(),
      staff: new Map(),
      assignments: [],
      orders: new Map(),
      orderItems: [],
      payments: [],
      receipts: [],
      movements: [],
      audit: [],
    };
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
    this.lastSql = q;
    if (q.startsWith('select p.features_json,s.status,p.price from business_subscriptions')) {
      return { rows: [{ status: 'active', price: 5, features_json: ['staff', 'orders', 'products', 'inventory', 'customers', 'payments', 'reports', 'branches', 'settings'] }], rowCount: 1 };
    }
    if (q === 'select * from users where id = $1') {
      const row = state.users.get(values[0]);
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select setting_value from business_settings')) return { rows: [], rowCount: 0 };
    if (q.startsWith('select branch_scope_enabled from staff_members')) return { rows: [{ branch_scope_enabled: false }], rowCount: 1 };
    if (q.startsWith('select id from branches where business_id=$1 and is_active=true and id=any')) {
      return { rows: values[1].filter((id) => state.branches.get(id)?.business_id === values[0] && state.branches.get(id)?.is_active).map((id) => ({ id })), rowCount: values[1].length };
    }
    if (q.startsWith('select * from branches where business_id=$1 order by')) {
      const rows = [...state.branches.values()].filter((row) => row.business_id === values[0]);
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('select id,name from branches where business_id=$1 and is_active=true')) {
      const rows = [...state.branches.values()].filter((row) => row.business_id === values[0] && row.is_active);
      return { rows: rows.map(({ id, name }) => ({ id, name })), rowCount: rows.length };
    }
    if (q.startsWith('select u.id,u.business_id,u.name')) {
      const rows = [...state.staff.values()].map((staff) => {
        const user = state.users.get(staff.user_id);
        return { ...user, staff_member_id: staff.id, branch_scope_enabled: staff.branch_scope_enabled };
      });
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('select b.id,b.name from staff_branch_assignments')) {
      const rows = state.assignments.filter((a) => a.business_id === values[0] && a.user_id === values[1])
        .map((a) => ({ id: a.branch_id, name: state.branches.get(a.branch_id)?.name }));
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('insert into branches')) {
      const [id, businessId, name, address, contactName, phone, email] = values;
      const row = { id, business_id: businessId, name, address, contact_name: contactName, phone, email, is_active: true };
      state.branches.set(id, row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (q.startsWith('insert into categories')) {
      const [id, businessId, name] = values;
      if ([...state.categories.values()].some((row) => row.business_id === businessId && row.name.toLowerCase() === name.toLowerCase())) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }
      const row = { id, business_id: businessId, name };
      state.categories.set(id, row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (q.startsWith('select * from categories where id=$1 and business_id=$2')) {
      const row = state.categories.get(values[0]);
      return { rows: row?.business_id === values[1] ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select id from categories where business_id=$1 and lower(name)=lower($2) and id<>$3')) {
      const row = [...state.categories.values()].find((item) => item.business_id === values[0]
        && item.name.toLowerCase() === values[1].toLowerCase() && item.id !== values[2]);
      return { rows: row ? [{ id: row.id }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select count(*)::int as count from products where business_id=$1 and category=$2')) {
      const count = [...state.products.values()].filter((p) => p.business_id === values[0] && p.category === values[1]).length;
      return { rows: [{ count }], rowCount: 1 };
    }
    if (q.startsWith('select c.*,count(p.id)::int as product_count')) {
      const rows = [...state.categories.values()].filter((c) => c.business_id === values[0])
        .map((c) => ({ ...c, product_count: [...state.products.values()].filter((p) => p.business_id === c.business_id && p.category === c.name).length }));
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('update products set category=$1')) {
      for (const product of state.products.values()) if (product.business_id === values[1] && product.category === values[2]) product.category = values[0];
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('update categories set name=$1')) {
      const row = state.categories.get(values[1]);
      if (row) row.name = values[0];
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('delete from categories')) {
      const row = state.categories.get(values[0]);
      if (row?.business_id === values[1]) state.categories.delete(values[0]);
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select id from branches where business_id=$1 and is_active=true order by')) {
      return { rows: [...state.branches.values()].filter((row) => row.business_id === values[0] && row.is_active).slice(0, 1).map(({ id }) => ({ id })), rowCount: 1 };
    }
    if (q.startsWith('select * from branches where id=$1 and business_id=$2 and is_active=true')) {
      const row = state.branches.get(values[0]);
      return { rows: row?.business_id === values[1] && row.is_active ? [{ id: row.id }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select id from branches where id=$1 and business_id=$2 and is_active=true')) {
      const row = state.branches.get(values[0]);
      return { rows: row?.business_id === values[1] && row.is_active ? [{ id: row.id }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select * from products where id=$1 and business_id=$2')) {
      const row = state.products.get(values[0]);
      return { rows: row?.business_id === values[1] ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select id from products where business_id=$1 and id=$2 for update')) {
      const row = state.products.get(values[1]);
      return { rows: row?.business_id === values[0] ? [{ id: row.id }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select i.* from inventory') || q.startsWith('select i.*,p.name as product_name')) {
      const rows = [...state.inventory.values()].filter((row) => row.business_id === values[0]
        && (!values[1] || row.branch_id === values[1]));
      return { rows: rows.map((row) => ({ ...row })), rowCount: rows.length };
    }
    if (q.startsWith('select * from inventory where business_id=$1 and product_id=$2 and branch_id=$3 for update')) {
      const row = [...state.inventory.values()].find((item) => item.business_id === values[0]
        && item.product_id === values[1] && item.branch_id === values[2]);
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select * from orders where id=$1 and business_id=$2 for update')) {
      const row = state.orders.get(values[0]);
      return { rows: row?.business_id === values[1] ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select * from orders where id=$1 and business_id=$2')) {
      const row = state.orders.get(values[0]);
      return { rows: row?.business_id === values[1] ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select * from orders where business_id=$1 order by')) {
      const rows = [...state.orders.values()].filter((row) => row.business_id === values[0]);
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('select product_id,quantity from order_items where order_id=$1')) {
      const rows = state.orderItems.filter((row) => row.order_id === values[0]);
      return { rows: rows.map(({ product_id, quantity }) => ({ product_id, quantity })), rowCount: rows.length };
    }
    if (q.startsWith('select * from order_items where order_id=$1')) {
      const rows = state.orderItems.filter((row) => row.order_id === values[0]);
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('select id,reference,method,provider,status from payments where order_id=$1')) {
      const row = state.payments.find((payment) => payment.order_id === values[0]);
      return { rows: row ? [{ id: row.id, reference: row.reference, method: row.method, provider: row.provider, status: row.status }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('select p.*,coalesce(i.quantity-i.reserved')) {
      const pattern = values[2]?.replaceAll('%', '').toLowerCase();
      const rows = [...state.products.values()].filter((p) => p.business_id === values[0]
        && (values[3] || p.status === 'active')
        && (!pattern || [p.name, p.sku, p.barcode].some((v) => v.toLowerCase().includes(pattern))))
        .map((p) => ({
          ...p,
          available_quantity: [...state.inventory.values()]
            .filter((i) => i.product_id === p.id && i.branch_id === values[1])
            .reduce((sum, i) => sum + i.quantity - i.reserved, 0),
        }));
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('insert into users')) {
      const [id, businessId, name, email, passwordHash, role] = values;
      if ([...state.users.values()].some((u) => u.email.toLowerCase() === email.toLowerCase())) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }
      const row = { id, business_id: businessId, name, email, password_hash: passwordHash, role: role || 'Owner', status: 'active', auth_version: 0 };
      state.users.set(id, row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (q.startsWith('insert into staff_members')) {
      const [id, businessId, userId, role, createdBy, branchScope] = values;
      state.staff.set(userId, { id, business_id: businessId, user_id: userId, role, created_by: createdBy, branch_scope_enabled: branchScope });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('insert into staff_branch_assignments')) {
      state.assignments.push({ business_id: values[0], user_id: values[1], branch_id: values[2] });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('insert into products')) {
      const [id, businessId, branchId, name, description, sku, barcode, category, image, imagesJson, price, cost,
        quantity, minStock, openMarket, minimumPrice, maximumPrice] = values;
      if ([...state.products.values()].some((p) => p.business_id === businessId && (p.sku.toLowerCase() === sku.toLowerCase() || p.barcode === barcode))) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }
      const row = {
        id, business_id: businessId, branch_id: branchId, name, description, sku, barcode, category, image, images_json: imagesJson,
        selling_price: price, cost_price: cost, quantity, min_stock: minStock, status: 'active',
        open_market: openMarket, minimum_price: minimumPrice, maximum_price: maximumPrice,
      };
      state.products.set(id, row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (q.startsWith('insert into inventory (id,business_id,product_id,branch_id,quantity,reserved)')) {
      const [id, businessId, productId, branchId, quantity] = values;
      const row = { id, business_id: businessId, product_id: productId, branch_id: branchId, quantity, reserved: 0 };
      state.inventory.set(id, row);
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('insert into inventory_movements')) {
      state.movements.push({ sql: q, values });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('insert into audit_logs')) {
      state.audit.push({ action: values[3], details: JSON.parse(values[4]) });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('update inventory set quantity=$1')) {
      const row = [...state.inventory.values()].find((item) => item.id === values[1]);
      if (row) row.quantity = values[0];
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('update products set quantity=quantity+$1')) {
      const row = state.products.get(values[1]);
      if (row) row.quantity += values[0];
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('update products set quantity=quantity-$1')) {
      const row = state.products.get(values[1]);
      if (row) row.quantity -= values[0];
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('update products set') && q.includes(' returning *')) {
      const row = state.products.get(values[values.length - 2]);
      if (!row || row.business_id !== values[values.length - 1]) return { rows: [], rowCount: 0 };
      const assignments = q.slice('update products set '.length).split(',updated_at=')[0].split(',');
      for (const [index, assignment] of assignments.entries()) {
        const [column] = assignment.split('=');
        row[column] = values[index];
      }
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (q.startsWith('update inventory set quantity=quantity-$1')) {
      const row = [...state.inventory.values()].find((item) => item.id === values[1]);
      if (row) row.quantity -= values[0];
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('update inventory set reserved=reserved+$1')) {
      const row = [...state.inventory.values()].find((item) => item.id === values[1]);
      if (row) row.reserved += values[0];
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('update inventory set reserved=reserved-$1')) {
      const row = [...state.inventory.values()].find((item) => item.id === values[1]);
      if (row) row.reserved -= values[0];
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('insert into orders')) {
      const [id, businessId, branchId, cashierId, customerId, orderNumber, source, subtotal, discount, tax, total] = values;
      state.orders.set(id, {
        id, business_id: businessId, branch_id: branchId, cashier_id: cashierId, customer_id: customerId,
        order_number: orderNumber, source, subtotal, discount, tax, total,
        payment_status: 'pending', fulfilment_status: 'pending',
      });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('insert into order_items')) {
      const [id, order_id, product_id, product_name, quantity, unit_price, total, unit_cost] = values;
      state.orderItems.push({ id, order_id, product_id, product_name, quantity, unit_price, total, unit_cost });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('insert into payments')) {
      const [id, business_id, order_id, reference, provider, method, amount, status] = values;
      state.payments.push({ id, business_id, order_id, reference, provider, method, amount, status });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith('update orders set payment_status=$1')) {
      const row = state.orders.get(values[2]);
      if (row) { row.payment_status = values[0]; row.fulfilment_status = values[1]; }
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('update orders set fulfilment_status=$1')) {
      const row = state.orders.get(values[1]);
      if (row) row.fulfilment_status = values[0];
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('insert into receipts')) {
      state.receipts.push({ values });
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in fake database: ${q}`);
  }
}

async function withHttpApp(app, callback) {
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

test('PostgreSQL branch/staff/catalog/inventory/checkout/order routes persist transactionally', async () => {
  const database = new PosFakeDatabase();
  const app = createPostgresApp({ database, jwtSecret: secret, env: { NODE_ENV: 'test' } });
  const token = jwt.sign({ id: 'user-1', business_id: 'biz-1', role: 'Owner', auth_version: 0 }, secret);

  await withHttpApp(app, async (baseUrl) => {
    const call = async (path, method = 'GET', body) => {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { response, body: await response.json().catch(() => null) };
    };

    const branch = await call('/api/branches', 'POST', {
      name: 'Second Branch', address: 'Somewhere', phone: '555-0100', email: '',
    });
    assert.equal(branch.response.status, 201);
    const branches = await call('/api/branches');
    assert.equal(branches.body.length, 2);
    const checkoutConfig = await call('/api/checkout/config');
    assert.equal(checkoutConfig.body.tax.enabled, false);
    const checkoutBranches = await call('/api/checkout/branches');
    assert.equal(checkoutBranches.response.status, 200);
    assert.equal(checkoutBranches.body.defaultBranchId, 'branch-1');

    const staff = await call('/api/staff', 'POST', {
      name: 'Cashier User', email: 'cashier@example.test', password: 'synthetic-password',
      role: 'Cashier', branchIds: ['branch-1'],
    });
    assert.equal(staff.response.status, 201);
    assert.equal(staff.body.role, 'Cashier');
    const staffList = await call('/api/staff');
    assert.ok(staffList.body.some((user) => user.email === 'cashier@example.test'));

    const category = await call('/api/categories', 'POST', { name: 'Drinks' });
    assert.equal(category.response.status, 201);
    const categories = await call('/api/categories');
    assert.equal(categories.body[0].name, 'Drinks');

    const created = await call('/api/products', 'POST', {
      name: 'Coffee', sku: 'COF-1', barcode: '12345', category: 'Drinks',
      sellingPrice: 3.5, costPrice: 1.25, quantity: 4, minStock: 1,
      images: ['https://images.example.test/coffee.png', 'https://images.example.test/coffee-side.png'],
    });
    assert.equal(created.response.status, 201);
    assert.equal(created.body.selling_price, 3.5);
    assert.deepEqual(created.body.images, [
      'https://images.example.test/coffee.png', 'https://images.example.test/coffee-side.png',
    ]);

    const listed = await call('/api/products?q=cof');
    assert.equal(listed.response.status, 200);
    assert.equal(listed.body.length, 1);
    assert.equal(listed.body[0].available_quantity, 4);
    assert.deepEqual(listed.body[0].images, created.body.images);

    const updatedImages = await call(`/api/products/${created.body.id}`, 'PATCH', {
      images: ['https://images.example.test/coffee-back.png'],
    });
    assert.equal(updatedImages.response.status, 200);
    assert.equal(updatedImages.body.image, 'https://images.example.test/coffee-back.png');
    assert.deepEqual(updatedImages.body.images, ['https://images.example.test/coffee-back.png']);

    const renamedCategory = await call(`/api/categories/${category.body.id}`, 'PATCH', { name: 'Beverages' });
    assert.equal(renamedCategory.response.status, 200);
    assert.equal(database.state.products.get(created.body.id).category, 'Beverages');
    const deleteInUse = await call(`/api/categories/${category.body.id}`, 'DELETE');
    assert.equal(deleteInUse.response.status, 409);

    const adjusted = await call('/api/inventory/adjustments', 'POST', {
      productId: created.body.id, quantity: 1, reason: 'restock',
    });
    assert.equal(adjusted.response.status, 200);
    assert.equal(adjusted.body.quantity, 5);

    const order = await call('/api/orders', 'POST', {
      items: [{ productId: created.body.id, quantity: 2 }],
      paymentMethod: 'cash',
    });
    assert.equal(order.response.status, 201, `${JSON.stringify(order.body)} | ${database.lastSql}`);
    assert.equal(order.body.order.total, 700);
    assert.equal(order.body.order.payment_status, 'paid');
    assert.ok(order.body.receipt);
    assert.equal([...database.state.inventory.values()][0].quantity, 3);
    assert.equal(database.state.products.get(created.body.id).quantity, 3);
    assert.equal(database.state.orders.size, 1);
    assert.equal(database.state.orderItems.length, 1);

    const pending = await call('/api/orders', 'POST', {
      items: [{ productId: created.body.id, quantity: 1 }],
      paymentMethod: 'card',
    });
    assert.equal(pending.response.status, 201);
    assert.equal([...database.state.inventory.values()][0].reserved, 1);

    const cancelled = await call(`/api/orders/${pending.body.order.id}/fulfilment`, 'PATCH', { status: 'cancelled' });
    assert.equal(cancelled.response.status, 200);
    assert.equal(cancelled.body.fulfilment_status, 'cancelled');
    assert.equal([...database.state.inventory.values()][0].reserved, 0);

    const orders = await call('/api/orders');
    assert.equal(orders.response.status, 200);
    assert.equal(orders.body.length, 2);

    const insufficient = await call('/api/orders', 'POST', {
      items: [{ productId: created.body.id, quantity: 99 }],
      paymentMethod: 'cash',
    });
    assert.equal(insufficient.response.status, 409);
    assert.equal(database.state.orders.size, 2, 'failed checkout must roll back order writes');
    assert.equal([...database.state.inventory.values()][0].quantity, 3);

    const market = await call('/api/products', 'POST', {
      name: 'Open-market item', sku: 'MARKET-1', barcode: 'MARKET-BAR-1',
      sellingPrice: 10, costPrice: 4, quantity: 3, minStock: 1,
      openMarket: true, minimumPrice: 5, maximumPrice: 15,
    });
    assert.equal(market.response.status, 201);
    assert.equal(market.body.minimum_price, 5);
    assert.equal(market.body.maximum_price, 15);
    assert.equal(market.body.open_market, true);

    const updatedMarket = await call(`/api/products/${market.body.id}`, 'PATCH', {
      sellingPrice: 11, minimumPrice: 6, maximumPrice: 16,
    });
    assert.equal(updatedMarket.response.status, 200);
    assert.equal(updatedMarket.body.minimum_price, 6);
    assert.equal(updatedMarket.body.maximum_price, 16);

    const marketSale = await call('/api/orders', 'POST', {
      items: [{ productId: market.body.id, quantity: 1, unitPrice: 12.5 }],
      paymentMethod: 'cash',
    });
    assert.equal(marketSale.response.status, 201);
    assert.equal(database.state.orderItems.at(-1).unit_price, 1250);

    const outsideRange = await call('/api/orders', 'POST', {
      items: [{ productId: market.body.id, quantity: 1, unitPrice: 17 }],
      paymentMethod: 'cash',
    });
    assert.equal(outsideRange.response.status, 400);
  });
});
