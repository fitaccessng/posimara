'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const express = require('express');
const { mountPostgresApiKeyRoutes, ROLE_PERMISSIONS } = require('../postgres-api-key-routes');

class ApiKeyFakeDatabase {
  constructor() {
    this.users = new Map([
      ['owner-1', { id: 'owner-1', business_id: 'biz-1', role: 'Owner', status: 'active', auth_version: 0 }],
      ['owner-2', { id: 'owner-2', business_id: 'biz-1', role: 'Owner', status: 'active', auth_version: 0 }],
      ['owner-3', { id: 'owner-3', business_id: 'biz-2', role: 'Owner', status: 'active', auth_version: 0 }],
    ]);
    this.keys = new Map();
    this.audits = [];
    this.failReads = false;
  }

  async query(sql, values = []) {
    return this.exec(sql, values);
  }

  async transaction(callback) {
    return callback({ query: (sql, values = []) => this.exec(sql, values) });
  }

  async exec(sql, values) {
    const query = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    if (this.failReads && query.startsWith('select k.id as api_key_id')) {
      throw new Error('synthetic database failure must not leak');
    }

    if (query.startsWith('select k.id as api_key_id')) {
      const rows = [...this.keys.values()]
        .filter((key) => key.business_id === values[0] && key.creator_id === values[1] && !key.revoked_at)
        .map((key) => {
          const creator = this.users.get(key.creator_id);
          return {
            api_key_id: key.id,
            api_key_business_id: key.business_id,
            creator_id: key.creator_id,
            creator_role: key.creator_role,
            permissions_hash: key.permissions_hash,
            creator_auth_version: key.creator_auth_version,
            creator_business_id: creator?.business_id,
            creator_current_role: creator?.role,
            creator_status: creator?.status,
            current_auth_version: creator?.auth_version,
          };
        });
      return { rows, rowCount: rows.length };
    }
    if (query.startsWith('select id,name,prefix,created_at,last_used_at,revoked_at')) {
      const rows = [...this.keys.values()]
        .filter((key) => key.business_id === values[0] && key.creator_id === values[1])
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
        .map(({ id, name, prefix, created_at, last_used_at, revoked_at }) => ({
          id, name, prefix, created_at, last_used_at, revoked_at,
        }));
      return { rows, rowCount: rows.length };
    }
    if (query.startsWith('insert into api_keys')) {
      const [id, business_id, creator_id, name, token_hash, creator_role, permissions_hash,
        creator_auth_version, expires_at, prefix] = values;
      const row = {
        id, business_id, creator_id, name, token_hash, creator_role, permissions_hash,
        creator_auth_version, expires_at, prefix, created_at: new Date().toISOString(),
        last_used_at: null, revoked_at: null, revoked_by: null, revocation_reason: null,
      };
      this.keys.set(id, row);
      return { rows: [{ id, name, prefix, created_at: row.created_at }], rowCount: 1 };
    }
    if (query.startsWith('insert into audit_logs')) {
      this.audits.push({
        business_id: values[1],
        actor_id: values[2],
        action: values[3],
        details: JSON.parse(values[4]),
      });
      return { rows: [], rowCount: 1 };
    }
    if (query.startsWith('select id from api_keys')) {
      const key = this.keys.get(values[0]);
      return {
        rows: key && key.business_id === values[1] && key.creator_id === values[2] ? [{ id: key.id }] : [],
        rowCount: key && key.business_id === values[1] && key.creator_id === values[2] ? 1 : 0,
      };
    }
    if (query.startsWith('update api_keys')) {
      const [reasonOrActor, id, businessId, creatorId] = values;
      const key = this.keys.get(id);
      if (!key || key.business_id !== businessId || key.creator_id !== creatorId || key.revoked_at) {
        return { rows: [], rowCount: 0 };
      }
      key.revoked_at = new Date().toISOString();
      if (query.includes("revocation_reason='manual'")) {
        key.revoked_by = reasonOrActor;
        key.revocation_reason = 'manual';
      } else {
        key.revocation_reason = reasonOrActor;
      }
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in synthetic test: ${query}`);
  }
}

async function startServer(database) {
  const app = express();
  app.use(express.json());
  const authRequired = (req, res, next) => {
    const userId = (req.headers.authorization || '').replace(/^Bearer /, '');
    const user = database.users.get(userId);
    if (!user) return res.status(401).json({ message: 'Authentication required' });
    req.user = { ...user };
    return next();
  };
  const requirePermission = (permission) => (req, res, next) => {
    if (permission !== 'settings.manage' || req.user.role === 'Cashier') {
      return res.status(403).json({ message: 'Permission denied' });
    }
    return next();
  };
  mountPostgresApiKeyRoutes(app, { database, authRequired, requirePermission });
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
    request: async (method, path, userId, body) => {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${userId}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    },
  };
}

test('PostgreSQL API-key routes create, isolate, invalidate, revoke, and safely serialize keys', async (t) => {
  const database = new ApiKeyFakeDatabase();
  const server = await startServer(database);
  t.after(() => server.close());

  const created = await server.request('POST', '/api/developer-keys', 'owner-1', { name: 'CI integration' });
  assert.equal(created.status, 201);
  assert.match(created.body.secret, /^pim_live_[A-Za-z0-9_-]{43}$/);
  assert.equal(JSON.stringify(created.body).split(created.body.secret).length - 1, 1);
  const keyId = created.body.key.id;
  const stored = database.keys.get(keyId);
  assert.equal(stored.token_hash, createHash('sha256').update(created.body.secret).digest('hex'));
  assert.equal(stored.token_hash.includes(created.body.secret), false);
  assert.equal(JSON.stringify(stored).includes(created.body.secret), false);
  assert.equal(Date.parse(stored.expires_at) - Date.now() > 89 * 24 * 60 * 60 * 1000, true);
  assert.equal(Date.parse(stored.expires_at) - Date.now() <= 90 * 24 * 60 * 60 * 1000, true);
  assert.equal(database.audits.at(-1).action, 'api_key.created');

  const listed = await server.request('GET', '/api/api-keys', 'owner-1');
  assert.equal(listed.status, 200);
  assert.deepEqual(Object.keys(listed.body.keys[0]).sort(), ['createdAt', 'id', 'lastUsedAt', 'name', 'prefix']);
  assert.equal(JSON.stringify(listed.body).includes(created.body.secret), false);
  assert.equal(JSON.stringify(listed.body).includes(stored.token_hash), false);

  assert.deepEqual((await server.request('GET', '/api/developer-keys', 'owner-2')).body.keys, []);
  assert.equal((await server.request('DELETE', `/api/developer-keys/${keyId}`, 'owner-2')).status, 404);
  assert.equal((await server.request('POST', `/api/api-keys/${keyId}/revoke`, 'owner-3')).status, 404);
  assert.equal((await server.request('DELETE', `/api/developer-keys/${keyId}`, 'owner-1')).status, 200);
  assert.equal((await server.request('POST', `/api/api-keys/${keyId}/revoke`, 'owner-1')).status, 200);
  assert.equal(database.audits.filter((entry) => entry.action === 'api_key.revoked').length, 1);
  assert.equal(database.keys.get(keyId).revocation_reason, 'manual');

  const roleKey = await server.request('POST', '/api/api-keys', 'owner-1', { name: 'Role change' });
  const roleStored = database.keys.get(roleKey.body.key.id);
  database.users.get('owner-1').role = 'Manager';
  await server.request('GET', '/api/developer-keys', 'owner-1');
  assert.equal(roleStored.revocation_reason, 'creator_role_or_permissions_changed');

  database.users.get('owner-1').role = 'Owner';
  const permissionKey = await server.request('POST', '/api/developer-keys', 'owner-1', { name: 'Permission change' });
  const permissionStored = database.keys.get(permissionKey.body.key.id);
  ROLE_PERMISSIONS.Owner.push('synthetic.permission');
  await server.request('GET', '/api/developer-keys', 'owner-1');
  ROLE_PERMISSIONS.Owner.pop();
  assert.equal(permissionStored.revocation_reason, 'creator_role_or_permissions_changed');

  const authKey = await server.request('POST', '/api/developer-keys', 'owner-1', { name: 'Credential change' });
  const authStored = database.keys.get(authKey.body.key.id);
  database.users.get('owner-1').auth_version += 1;
  await server.request('GET', '/api/developer-keys', 'owner-1');
  assert.equal(authStored.revocation_reason, 'creator_credentials_changed');

  const statusKey = await server.request('POST', '/api/developer-keys', 'owner-1', { name: 'Disabled creator' });
  const statusStored = database.keys.get(statusKey.body.key.id);
  database.users.get('owner-1').status = 'inactive';
  await server.request('GET', '/api/developer-keys', 'owner-1');
  assert.equal(statusStored.revocation_reason, 'creator_disabled');
  database.users.get('owner-1').status = 'active';

  const movedKey = await server.request('POST', '/api/developer-keys', 'owner-1', { name: 'Tenant move' });
  const movedStored = database.keys.get(movedKey.body.key.id);
  database.users.get('owner-1').business_id = 'biz-moved';
  assert.equal(movedStored.revoked_at, null);
  assert.equal(database.audits.filter((entry) => entry.action === 'api_key.invalidated').length, 4);

  const invalid = await server.request('POST', '/api/developer-keys', 'owner-1', { name: 'x', secret: 'must-not-echo' });
  assert.equal(invalid.status, 400);
  assert.equal(JSON.stringify(invalid.body).includes('must-not-echo'), false);
  database.failReads = true;
  const failure = await server.request('GET', '/api/developer-keys', 'owner-1');
  assert.equal(failure.status, 500);
  assert.deepEqual(failure.body, { message: 'Internal server error' });
});
