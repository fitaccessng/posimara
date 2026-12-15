'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mountPostgresCatalogRoutes } = require('../postgres-catalog-routes');

class CatalogFakeDatabase {
  constructor() {
    this.state = {
      products: [
        {
          id: 'parent-1', business_id: 'biz-1', name: 'Tee', description: 'Cotton tee',
          sku: 'TEE', barcode: 'PARENT-BAR', category: 'Clothing',
          image: 'https://images.example.test/tee.png',
          images_json: JSON.stringify(['https://images.example.test/tee.png', 'https://images.example.test/tee-side.png']),
          selling_price: 2500, cost_price: 1000, quantity: 0, min_stock: 3,
          status: 'active', parent_product_id: null,
        },
      ],
      branches: [
        { id: 'branch-1', business_id: 'biz-1', is_active: true },
        { id: 'branch-2', business_id: 'biz-2', is_active: true },
      ],
      stock: [],
      movements: [],
      audit: [],
      scoped: false,
      assignments: [],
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
    const rows = (items) => ({ rows: items, rowCount: items.length });
    if (q.startsWith('select branch_scope_enabled from staff_members')) {
      return rows([{ branch_scope_enabled: state.scoped }]);
    }
    if (q.startsWith('select branch_id from staff_branch_assignments')) {
      return rows(state.assignments.map((branch_id) => ({ branch_id })));
    }
    if (q.startsWith('select id from branches where business_id=$1 and is_active=true order by')) {
      return rows(state.branches.filter((branch) => branch.business_id === values[0] && branch.is_active).slice(0, 1));
    }
    if (q.startsWith('select id from branches where id=$1 and business_id=$2')) {
      return rows(state.branches.filter((branch) => branch.id === values[0] && branch.business_id === values[1]
        && (!q.includes('is_active=true') || branch.is_active)));
    }
    if (q.startsWith('select id from products where id=$1 and business_id=$2 and parent_product_id is null')) {
      return rows(state.products.filter((p) => p.id === values[0] && p.business_id === values[1] && p.parent_product_id === null));
    }
    if (q.startsWith('select * from products where id=$1 and business_id=$2')) {
      return rows(state.products.filter((p) => p.id === values[0] && p.business_id === values[1] && p.parent_product_id === null));
    }
    if (q.startsWith('select id from products where business_id=$1 and parent_product_id=$2')) {
      return rows(state.products.filter((p) => p.business_id === values[0] && p.parent_product_id === values[1]
        && (!q.includes("status='active'") || p.status === 'active')));
    }
    if (q.startsWith('select v.*,i.quantity as stock_quantity')) {
      const product = state.products.find((p) => p.id === values[0] && p.business_id === values[1] && p.parent_product_id);
      if (!product) return rows([]);
      const stock = state.stock.find((item) => item.product_id === product.id && item.business_id === values[1] && item.branch_id === values[2]);
      return rows([{ ...product, stock_quantity: stock?.quantity ?? null, stock_reserved: stock?.reserved ?? null }]);
    }
    if (q.startsWith('select p.id as parent_id,p.name as parent_name')) {
      const parent = state.products.find((p) => p.id === values[0] && p.business_id === values[1] && p.parent_product_id === null);
      const variation = state.products.find((p) => p.id === values[2] && p.business_id === values[1] && p.parent_product_id === values[0]);
      return rows(parent && variation ? [{ ...variation, parent_id: parent.id, parent_name: parent.name, parent_status: parent.status }] : []);
    }
    if (q.startsWith('select id,variation_type,variation_value,variation_type2,variation_value2 from products')) {
      return rows(state.products.filter((p) => p.business_id === values[0] && p.parent_product_id === values[1]
        && (!values[2] || p.id !== values[2])));
    }
    if (q.startsWith('select id from products where business_id=$1 and lower(sku)')) {
      const sku = values[1].toLowerCase();
      return rows(state.products.filter((p) => p.business_id === values[0] && p.sku.toLowerCase() === sku && p.id !== values[2]));
    }
    if (q.startsWith('select id from products where business_id=$1 and barcode=$2')) {
      return rows(state.products.filter((p) => p.business_id === values[0] && p.barcode === values[1] && p.id !== values[2]));
    }
    if (q.startsWith('insert into products (id,business_id,branch_id,name,description,sku,barcode,category,image,')) {
      const [id, business_id, branch_id, name, description, sku, barcode, category, image, images_json,
        selling_price, cost_price, quantity, min_stock, parent_product_id,
        variation_type, variation_value, variation_type2, variation_value2] = values;
      state.products.push({
        id, business_id, branch_id, name, description, sku, barcode, category, image, images_json,
        selling_price, cost_price, quantity, min_stock, status: 'active', parent_product_id,
        variation_type, variation_value, variation_type2, variation_value2,
      });
      return rows([]);
    }
    if (q.startsWith('insert into inventory (id,business_id,product_id,branch_id,quantity,reserved)')) {
      const [id, business_id, product_id, branch_id, quantity, reserved] = values;
      state.stock.push({ id, business_id, product_id, branch_id, quantity, reserved });
      return rows([]);
    }
    if (q.startsWith('select * from inventory where business_id=$1 and product_id=$2 and branch_id=$3')) {
      return rows(state.stock.filter((item) => item.business_id === values[0] && item.product_id === values[1] && item.branch_id === values[2]));
    }
    if (q.startsWith('update inventory set quantity=$1')) {
      const stock = state.stock.find((item) => item.id === values[1]);
      stock.quantity = values[0];
      return rows([]);
    }
    if (q.startsWith('update products set quantity=$1')) {
      const product = state.products.find((item) => item.id === values[1] && item.business_id === values[2]);
      product.quantity = values[0];
      return rows([]);
    }
    if (q.startsWith('update products set name=$1')) {
      const product = state.products.find((item) => item.id === values[1] && item.business_id === values[2]);
      product.name = values[0];
      return rows([]);
    }
    if (q.startsWith('update products set status=\'inactive\'')) {
      const product = state.products.find((item) => item.id === values[0] && item.business_id === values[1]);
      if (product) product.status = 'inactive';
      return rows(product ? [{ id: product.id }] : []);
    }
    if (q.startsWith('update products set barcode=$1')) {
      if (state.products.some((p) => p.business_id === values[2] && p.barcode === values[0] && p.id !== values[1])) {
        throw Object.assign(new Error('duplicate key detail'), { code: '23505' });
      }
      const product = state.products.find((p) => p.id === values[1] && p.business_id === values[2]);
      if (!product) return rows([]);
      product.barcode = values[0];
      return rows([{ product_id: product.id, name: product.name, sku: product.sku, barcode: product.barcode }]);
    }
    if (q.startsWith('update products set') && q.includes('where id=$')) {
      const product = state.products.find((item) => item.id === values.at(-2) && item.business_id === values.at(-1));
      if (!product) return rows([]);
      const columns = [...q.matchAll(/([a-z_]+)=\$\d+/g)].map((match) => match[1]);
      columns.forEach((column, index) => { product[column] = values[index]; });
      return rows([]);
    }
    if (q.startsWith('insert into inventory_movements')) {
      state.movements.push({ product_id: values[2], change: values[4], reason: q.includes('variation_initial_stock') ? 'variation_initial_stock' : 'variation_adjustment' });
      return rows([]);
    }
    if (q.startsWith('insert into audit_logs')) {
      state.audit.push({ action: values[3], details: JSON.parse(values[4]) });
      return rows([]);
    }
    if (q.startsWith('select id as product_id,name,sku,barcode from products')) {
      return rows(state.products.filter((p) => p.business_id === values[0]).map((p) => ({
        product_id: p.id, name: p.name, sku: p.sku, barcode: p.barcode,
      })));
    }
    if (q.startsWith('select id from products where id=$1 and business_id=$2')) {
      return rows(state.products.filter((p) => p.id === values[0] && p.business_id === values[1]));
    }
    throw new Error(`Unexpected catalog test SQL: ${q}`);
  }
}

function setup() {
  const routes = [];
  const app = {};
  for (const method of ['get', 'post', 'patch', 'delete']) {
    app[method] = (path, ...handlers) => routes.push({ method: method.toUpperCase(), path, handlers });
  }
  const authRequired = (_req, _res, next) => next();
  const allow = (_req, _res, next) => next();
  const requirePermission = () => allow;
  const database = new CatalogFakeDatabase();
  mountPostgresCatalogRoutes(app, { database, authRequired, requirePermission });
  return { routes, database };
}

async function request(context, method, path, { params = {}, query = {}, body = {}, role = 'Owner' } = {}) {
  const route = context.routes.find((item) => item.method === method && item.path === path);
  assert.ok(route, `${method} ${path} registered`);
  const response = {
    statusCode: 200, body: undefined, ended: false,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end() { this.ended = true; return this; },
  };
  await route.handlers.at(-1)({
    user: { id: 'user-1', business_id: 'biz-1', role },
    params, query, body,
  }, response);
  return response;
}

const createPayload = (overrides = {}) => ({
  optionType: 'size', optionValue: 'Small',
  sellingPrice: 25, costPrice: 10, quantity: 5, sku: 'TEE-S', barcode: 'TEE-S-BAR',
  ...overrides,
});

test('variation CRUD preserves branch inventory, validates duplicate options, and audits mutations', async () => {
  const context = setup();
  const created = await request(context, 'POST', '/api/products/:productId/variations', {
    params: { productId: 'parent-1' }, body: createPayload(),
  });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.parent_product_id, 'parent-1');
  assert.equal(created.body.quantity, 5);
  assert.equal(created.body.selling_price, 25);
  assert.deepEqual(created.body.images, [
    'https://images.example.test/tee.png', 'https://images.example.test/tee-side.png',
  ]);
  assert.equal(context.database.state.stock[0].quantity, 5);

  const duplicate = await request(context, 'POST', '/api/products/:productId/variations', {
    params: { productId: 'parent-1' }, body: createPayload({ optionValue: 'small' }),
  });
  assert.equal(duplicate.statusCode, 409, JSON.stringify(duplicate.body));

  const listed = await request(context, 'GET', '/api/products/:productId/variations', {
    params: { productId: 'parent-1' },
  });
  assert.equal(listed.statusCode, 200);
  assert.equal(listed.body.length, 1);

  context.database.state.stock[0].reserved = 4;
  const belowReserved = await request(context, 'PATCH', '/api/products/:productId/variations/:variationId', {
    params: { productId: 'parent-1', variationId: created.body.id },
    body: { quantity: 3 },
  });
  assert.equal(belowReserved.statusCode, 409);
  assert.equal(context.database.state.stock[0].quantity, 5);

  const update = await request(context, 'PATCH', '/api/products/:productId/variations/:variationId', {
    params: { productId: 'parent-1', variationId: created.body.id },
    body: { quantity: 6, optionValue: 'Medium' },
  });
  assert.equal(update.statusCode, 200);
  assert.equal(update.body.optionValue, 'Medium');
  assert.equal(update.body.quantity, 6);
  assert.equal(context.database.state.products[1].quantity, 6);
  assert.ok(context.database.state.audit.some((row) => row.action === 'product.variation_updated'));

  const deleted = await request(context, 'DELETE', '/api/products/:productId/variations/:variationId', {
    params: { productId: 'parent-1', variationId: created.body.id },
  });
  assert.equal(deleted.statusCode, 204);
  assert.equal(context.database.state.products[1].status, 'inactive');
});

test('barcode routes are business scoped and reject duplicate barcode assignments', async () => {
  const context = setup();
  const list = await request(context, 'GET', '/api/barcodes');
  assert.deepEqual(list.body, [{ product_id: 'parent-1', name: 'Tee', sku: 'TEE', barcode: 'PARENT-BAR' }]);
  context.database.state.products.push({
    id: 'other-1', business_id: 'biz-1', name: 'Other', sku: 'OTHER',
    barcode: 'TAKEN-BAR', parent_product_id: null,
  });

  const duplicate = await request(context, 'PATCH', '/api/products/:productId/barcode', {
    params: { productId: 'parent-1' }, body: { barcode: 'TAKEN-BAR' },
  });
  assert.equal(duplicate.statusCode, 409, JSON.stringify(duplicate.body));

  const updated = await request(context, 'PATCH', '/api/products/:productId/barcode', {
    params: { productId: 'parent-1' }, body: { barcode: 'PARENT-BAR-2' },
  });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.body.barcode, 'PARENT-BAR-2');
  assert.equal(context.database.state.audit.at(-1).action, 'product.barcode_updated');

  const missing = await request(context, 'PATCH', '/api/products/:productId/barcode', {
    params: { productId: 'foreign-product' }, body: { barcode: 'FOREIGN-BAR' },
  });
  assert.equal(missing.statusCode, 404);
});
