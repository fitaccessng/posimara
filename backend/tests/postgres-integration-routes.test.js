'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mountPostgresIntegrationRoutes } = require('../postgres-integration-routes');

class FakeDatabase {
  constructor() {
    this.integrations = [
      {
        id: 'integration-1', business_id: 'biz-1', provider: 'woocommerce', status: 'configured',
        metadata: JSON.stringify({ baseUrl: 'https://store.com/' }),
        credentials_encrypted: JSON.stringify({ ciphertext: 'SYNTHETIC_SECRET_MUST_NOT_LEAK' }),
        updated_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'integration-2', business_id: 'biz-2', provider: 'woocommerce', status: 'configured',
        metadata: '{}', credentials_encrypted: 'OTHER_TENANT_SECRET', updated_at: '2026-01-01T00:00:00Z',
      },
    ];
    this.products = [
      { id: 'product-1', business_id: 'biz-1', status: 'active' },
      { id: 'product-2', business_id: 'biz-1', status: 'active' },
      { id: 'foreign-product', business_id: 'biz-2', status: 'active' },
    ];
    this.orders = [{ id: 'order-1', business_id: 'biz-1' }, { id: 'foreign-order', business_id: 'biz-2' }];
    this.events = [
      { id: 'pending-1', business_id: 'biz-1', integration_id: 'integration-1', entity_type: 'product', entity_id: 'product-1', status: 'pending', attempts: 2 },
      { id: 'failed-1', business_id: 'biz-1', integration_id: 'integration-1', entity_type: 'product', entity_id: 'product-2', status: 'failed', attempts: 3, last_error: 'synthetic failure' },
      { id: 'foreign-failed', business_id: 'biz-2', integration_id: 'integration-2', entity_type: 'product', entity_id: 'foreign-product', status: 'failed', attempts: 1 },
    ];
    this.mappings = [];
    this.audit = [];
  }

  async query(sql, values = []) { return this.execute(this, sql, values); }

  async transaction(callback) {
    return callback({ query: (sql, values = []) => this.execute(this, sql, values) });
  }

  async execute(state, sql, values) {
    const q = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    const result = (rows = [], rowCount = rows.length) => ({ rows, rowCount });
    if (q.startsWith('select i.id,i.provider,i.status,i.metadata')) {
      return result(state.integrations.filter((i) => i.business_id === values[0] && values[1].includes(i.provider))
        .map((i) => ({
          id: i.id, provider: i.provider, status: i.status, metadata: i.metadata,
          credentials_encrypted: i.credentials_encrypted, updated_at: i.updated_at,
          pending_count: state.events.filter((e) => e.business_id === i.business_id && e.integration_id === i.id && ['pending', 'processing'].includes(e.status)).length,
          failed_count: state.events.filter((e) => e.business_id === i.business_id && e.integration_id === i.id && e.status === 'failed').length,
        })));
    }
    if (q.startsWith('select id,provider,status,metadata,credentials_encrypted,updated_at from integrations')) {
      const integration = state.integrations.find((i) => i.business_id === values[0] && i.provider === values[1]);
      return result(integration ? [{ ...integration }] : []);
    }
    if (q.startsWith('select count(*) filter (where status')) {
      const events = state.events.filter((e) => e.business_id === values[0] && e.integration_id === values[1]);
      return result([{
        pending_count: events.filter((e) => ['pending', 'processing'].includes(e.status)).length,
        failed_count: events.filter((e) => e.status === 'failed').length,
      }]);
    }
    if (q.startsWith('select p.id from products p')) {
      const ids = state.events.filter((e) => e.business_id === values[0] && e.integration_id === values[1]
        && e.entity_type === 'product' && ['pending', 'processing'].includes(e.status)).map((e) => e.entity_id);
      return result(state.products.filter((p) => p.business_id === values[0] && p.status === 'active' && !ids.includes(p.id))
        .map((p) => ({ id: p.id })));
    }
    if (q.startsWith('select id from products where id=$1 and business_id=$2')
      || q.startsWith('select id from orders where id=$1 and business_id=$2')) {
      const entities = q.includes('from products') ? state.products : state.orders;
      const entity = entities.find((e) => e.id === values[0] && e.business_id === values[1]);
      return result(entity ? [{ id: entity.id }] : []);
    }
    if (q.startsWith('select id from integration_external_mappings')) {
      const conflict = state.mappings.find((m) => m.business_id === values[0] && m.integration_id === values[1]
        && m.object_type === values[2] && (m.external_id === values[3] || m.local_id === values[4])
        && m.local_id !== values[4]);
      return result(conflict ? [{ id: conflict.id }] : []);
    }
    if (q.startsWith('insert into integration_external_mappings')) {
      const [id, business_id, integration_id, object_type, external_id, local_id] = values;
      const existing = state.mappings.find((m) => m.integration_id === integration_id
        && m.object_type === object_type && m.local_id === local_id);
      if (existing) Object.assign(existing, { external_id });
      else state.mappings.push({ id, business_id, integration_id, object_type, external_id, local_id });
      return result([], 1);
    }
    if (q.startsWith('select object_type as "objecttype"')) {
      return result(state.mappings.filter((m) => m.business_id === values[0] && m.integration_id === values[1])
        .map(({ object_type, external_id, local_id }) => ({ objectType: object_type, externalId: external_id, localId: local_id })));
    }
    if (q.startsWith('insert into integration_sync_events')) {
      const [id, business_id, integration_id, entity_id] = values;
      const entity_type = 'product';
      state.events.push({ id, business_id, integration_id, entity_type, entity_id, status: 'pending', attempts: 0 });
      return result([], 1);
    }
    if (q.startsWith('update integration_sync_events set status=\'pending\'')) {
      const events = state.events.filter((e) => e.business_id === values[0] && e.integration_id === values[1] && e.status === 'failed');
      for (const event of events) Object.assign(event, { status: 'pending', attempts: 0, last_error: null });
      return result([], events.length);
    }
    if (q.startsWith('insert into audit_logs')) {
      state.audit.push({ business_id: values[1], action: values[3], details: JSON.parse(values[4]) });
      return result([], 1);
    }
    if (q.startsWith('update integrations set metadata=')) {
      const integration = state.integrations.find((i) => i.id === values[1] && i.business_id === values[2]);
      if (integration) integration.metadata = values[0];
      return result([], integration ? 1 : 0);
    }
    if (q.startsWith('select e.id,e.integration_id as "integrationid"')) {
      const events = state.events.filter((e) => e.business_id === values[0]);
      return result(events.map((e) => ({
        id: e.id, integrationId: e.integration_id,
        provider: state.integrations.find((i) => i.id === e.integration_id)?.provider,
        eventType: 'product.upsert', entityType: e.entity_type, entityId: e.entity_id,
        status: e.status, attemptCount: e.attempts, nextAttemptAt: null, lastError: e.last_error || null,
        createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
      })).filter((e) => (!values[1] || e.provider === values[1]) && (!values[2] || e.status === values[2])).slice(0, values[3]));
    }
    if (q.startsWith('select a.event_id as "eventid"')) return result([]);
    throw new Error(`Unexpected fake database query: ${q}`);
  }
}

function setup() {
  const app = {
    routes: [],
    get(path, ...handlers) { this.routes.push({ method: 'GET', path, handlers }); },
    put(path, ...handlers) { this.routes.push({ method: 'PUT', path, handlers }); },
    post(path, ...handlers) { this.routes.push({ method: 'POST', path, handlers }); },
  };
  const authRequired = (_req, _res, next) => next();
  const permissionMiddleware = (_req, _res, next) => next();
  const requirePermission = (permission) => {
    assert.equal(permission, 'settings.manage');
    return permissionMiddleware;
  };
  const database = new FakeDatabase();
  mountPostgresIntegrationRoutes(app, { database, authRequired, requirePermission });
  return { app, database, authRequired, permissionMiddleware };
}

async function request(context, method, path, { params = {}, query = {}, body = {} } = {}) {
  const route = context.app.routes.find((item) => item.method === method && item.path === path);
  assert.ok(route, `${method} ${path} should be registered`);
  const res = {
    statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(bodyValue) { this.body = bodyValue; return this; },
  };
  const req = { user: { id: 'user-1', business_id: 'biz-1' }, params, query, body };
  await route.handlers.at(-1)(req, res);
  return res;
}

test('all endpoints are mounted behind supplied authentication and settings permission middleware', () => {
  const context = setup();
  for (const route of context.app.routes) {
    assert.equal(route.handlers[0], context.authRequired);
    assert.equal(route.handlers[1], context.permissionMiddleware);
  }
});

test('integration list/details are tenant scoped and never reveal credential envelopes', async () => {
  const context = setup();
  const list = await request(context, 'GET', '/api/integrations');
  assert.equal(list.statusCode, 200);
  assert.deepEqual(list.body.integrations.map((i) => i.integrationId), ['integration-1']);
  assert.equal(list.body.integrations[0].configured, true);
  assert.equal(JSON.stringify(list.body).includes('SYNTHETIC_SECRET'), false);

  const details = await request(context, 'GET', '/api/integrations/:provider', { params: { provider: 'woocommerce' } });
  assert.equal(details.statusCode, 200);
  assert.equal(details.body.baseUrl, 'https://store.com/');
  assert.equal(JSON.stringify(details.body).includes('credentials_encrypted'), false);
  const missing = await request(context, 'GET', '/api/integrations/:provider', { params: { provider: 'shopify' } });
  assert.equal(missing.statusCode, 404);
});

test('metadata updates accept only safe metadata and never accept or return secrets', async () => {
  const context = setup();
  const updated = await request(context, 'PUT', '/api/integrations/:provider/metadata', {
    params: { provider: 'woocommerce' }, body: { baseUrl: 'https://new-store.com/' },
  });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.body.baseUrl, 'https://new-store.com/');
  const invalid = await request(context, 'PUT', '/api/integrations/:provider/metadata', {
    params: { provider: 'woocommerce' }, body: { baseUrl: 'https://new-store.com/', token: 'secret' },
  });
  assert.equal(invalid.statusCode, 400);
  assert.equal(JSON.stringify(updated.body).includes('secret'), false);
  assert.equal(context.database.integrations[0].credentials_encrypted.includes('SYNTHETIC_SECRET'), true);
});

test('mapping validation, tenant checks, uniqueness and updates follow mapping constraints', async () => {
  const context = setup();
  const invalid = await request(context, 'PUT', '/api/integrations/:provider/mappings', {
    params: { provider: 'woocommerce' }, body: { objectType: 'payment', externalId: 'e1', localId: 'product-1' },
  });
  assert.equal(invalid.statusCode, 400);
  const foreign = await request(context, 'PUT', '/api/integrations/:provider/mappings', {
    params: { provider: 'woocommerce' }, body: { objectType: 'product', externalId: 'e1', localId: 'foreign-product' },
  });
  assert.equal(foreign.statusCode, 404);
  const first = await request(context, 'PUT', '/api/integrations/:provider/mappings', {
    params: { provider: 'woocommerce' }, body: { objectType: 'product', externalId: 'external-1', localId: 'product-1' },
  });
  assert.equal(first.statusCode, 200);
  const second = await request(context, 'PUT', '/api/integrations/:provider/mappings', {
    params: { provider: 'woocommerce' }, body: { objectType: 'product', externalId: 'external-2', localId: 'product-2' },
  });
  assert.equal(second.statusCode, 200);
  const collision = await request(context, 'PUT', '/api/integrations/:provider/mappings', {
    params: { provider: 'woocommerce' }, body: { objectType: 'product', externalId: 'external-1', localId: 'product-2' },
  });
  assert.equal(collision.statusCode, 409);
  const mappings = await request(context, 'GET', '/api/integrations/:provider/mappings', {
    params: { provider: 'woocommerce' },
  });
  assert.equal(mappings.body.mappings.length, 2);
  assert.equal(mappings.body.mappings.some((m) => m.localId === 'foreign-product'), false);
});

test('explicit sync queues idempotently and does not claim provider sync has completed', async () => {
  const context = setup();
  const first = await request(context, 'POST', '/api/integrations/:provider/sync', { params: { provider: 'woocommerce' } });
  assert.equal(first.statusCode, 202);
  assert.equal(first.body.queued, 1);
  assert.equal(first.body.status, 'queued');
  assert.match(first.body.message, /provider transport is not available/);
  const second = await request(context, 'POST', '/api/integrations/:provider/sync', { params: { provider: 'woocommerce' } });
  assert.equal(second.statusCode, 202);
  assert.equal(second.body.queued, 0);
  assert.equal(context.database.events.filter((e) => e.business_id === 'biz-1' && e.status === 'pending').length, 2);
});

test('connect and provider-test operations clearly report unavailable transport', async () => {
  const context = setup();
  for (const path of ['/api/integrations/:provider/connect', '/api/integrations/:provider/test']) {
    const response = await request(context, 'POST', path, { params: { provider: 'woocommerce' } });
    assert.equal(response.statusCode, 503);
    assert.equal(response.body.code, 'PROVIDER_TRANSPORT_UNAVAILABLE');
  }
});

test('retry only requeues this tenant integration failed events; history remains tenant scoped', async () => {
  const context = setup();
  const retried = await request(context, 'POST', '/api/integrations/:provider/retry-failed', {
    params: { provider: 'woocommerce' },
  });
  assert.equal(retried.statusCode, 202);
  assert.equal(retried.body.retried, 1);
  assert.equal(retried.body.status, 'queued');
  assert.equal(context.database.events.find((e) => e.id === 'failed-1').status, 'pending');
  assert.equal(context.database.events.find((e) => e.id === 'foreign-failed').status, 'failed');

  const history = await request(context, 'GET', '/api/integrations/sync-history', { query: { limit: '100' } });
  assert.equal(history.statusCode, 200);
  assert.equal(history.body.events.some((event) => event.id === 'foreign-failed'), false);
});
