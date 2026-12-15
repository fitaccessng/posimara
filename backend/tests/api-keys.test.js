const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const databasePath = path.join(os.tmpdir(), `posimara-api-keys-${process.pid}-${randomUUID()}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = databasePath;
process.env.JWT_SECRET = 'test-api-key-secret';
const { app, db, generateToken } = require('../server');

test.after(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${databasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

async function request(server, route, options = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  return { response, body: await response.json().catch(() => null) };
}

async function createStaff(server, ownerAuth, role, branchIds, label) {
  const result = await request(server, '/api/staff', {
    method: 'POST', headers: ownerAuth,
    body: JSON.stringify({
      name: `${label} User`, email: `${label.toLowerCase().replaceAll(' ', '-')}-${randomUUID()}@posimara.test`,
      password: 'ApiKeyStaff123!', role, branchIds,
    }),
  });
  assert.equal(result.response.status, 201, JSON.stringify(result.body));
  return result.body.user;
}

async function login(server, email) {
  const result = await request(server, '/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email, password: 'ApiKeyStaff123!' }),
  });
  assert.equal(result.response.status, 200);
  return result.body.token;
}

test('API keys reveal once, inherit live account permissions and branch scope, and revoke safely', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const registration = await request(server, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'API Key Test Shop', name: 'API Key Owner',
        email: `api-key-owner-${randomUUID()}@posimara.test`, password: 'ApiKeyOwner123!',
      }),
    });
    assert.equal(registration.response.status, 201);
    const businessId = registration.body.user.business_id;
    db.prepare("UPDATE business_subscriptions SET plan_id='business',status='active',assignment_source='paid' WHERE business_id=?").run(businessId);
    const ownerAuth = { Authorization: `Bearer ${registration.body.token}` };
    const mainBranch = db.prepare('SELECT id FROM branches WHERE business_id = ?').get(businessId);
    const secondBranch = await request(server, '/api/branches', {
      method: 'POST', headers: ownerAuth, body: JSON.stringify({ name: 'API Key Other Branch' }),
    });
    assert.equal(secondBranch.response.status, 201);
    const product = await request(server, '/api/products', {
      method: 'POST', headers: ownerAuth,
      body: JSON.stringify({ name: 'API Key Inventory', sellingPrice: 10, costPrice: 5, quantity: 4 }),
    });
    assert.equal(product.response.status, 201);

    const manager = await createStaff(server, ownerAuth, 'Manager', [mainBranch.id], 'Scoped Manager');
    const managerToken = await login(server, manager.email);
    const managerAuth = { Authorization: `Bearer ${managerToken}` };
    const cashierId = randomUUID();
    db.prepare('INSERT INTO users (id,business_id,name,email,password_hash,role) VALUES (?,?,?,?,?,?)')
      .run(cashierId, businessId, 'API Key Cashier', `${cashierId}@posimara.test`, 'not-used', 'Cashier');
    const cashierAuth = { Authorization: `Bearer ${generateToken({ id: cashierId, business_id: businessId, role: 'Cashier' })}` };
    assert.equal((await request(server, '/api/developer-keys', {
      method: 'POST', headers: cashierAuth, body: JSON.stringify({ name: 'Denied Key' }),
    })).response.status, 403);
    const managerKeyResult = await request(server, '/api/developer-keys', {
      method: 'POST', headers: managerAuth,
      body: JSON.stringify({ name: 'Branch-limited client' }),
    });
    assert.equal(managerKeyResult.response.status, 201);
    assert.match(managerKeyResult.body.secret, /^pim_live_[A-Za-z0-9_-]{43}$/);
    const managerKey = managerKeyResult.body.key;
    assert.equal(managerKey.name, 'Branch-limited client');
    assert.equal(db.prepare('SELECT version FROM schema_migrations WHERE version = 23').get().version, 23);
    assert.equal(db.prepare('SELECT version FROM schema_migrations WHERE version = 24').get().version, 24);
    assert.equal(db.prepare('SELECT token_hash FROM api_keys WHERE id = ?').get(managerKey.id).token_hash,
      createHash('sha256').update(managerKeyResult.body.secret).digest('hex'));
    assert.equal(db.prepare('SELECT token_hash FROM api_keys WHERE id = ?').get(managerKey.id).token_hash.includes(managerKeyResult.body.secret), false);
    const creationAudit = db.prepare("SELECT details FROM audit_logs WHERE action = 'api_key.created' ORDER BY rowid DESC LIMIT 1").get();
    assert.equal(creationAudit.details.includes(managerKeyResult.body.secret), false);
    const listed = await request(server, '/api/developer-keys', { headers: managerAuth });
    assert.equal(listed.response.status, 200);
    assert.equal(listed.body.keys[0].secret, undefined, 'list never reveals credentials again');
    assert.deepEqual(Object.keys(listed.body.keys[0]).sort(), [
      'id', 'name', 'prefix', 'createdAt', 'lastUsedAt',
    ].sort());
    assert.equal((await request(server, '/api/developer-keys', { headers: ownerAuth })).body.keys
      .some((key) => key.id === managerKey.id), false, 'a business owner only lists their own keys');

    const requestLogs = [];
    const stdoutWrite = process.stdout.write;
    process.stdout.write = function capture(chunk, ...args) {
      requestLogs.push(String(chunk));
      return stdoutWrite.call(this, chunk, ...args);
    };
    let profile;
    try {
      profile = await request(server, '/api/profile', {
        headers: { Authorization: `Bearer ${managerKeyResult.body.secret}` },
      });
    } finally {
      process.stdout.write = stdoutWrite;
    }
    assert.equal(profile.response.status, 200);
    assert.equal(profile.body.id, manager.id);
    assert.ok(requestLogs.every((line) => !line.includes(managerKeyResult.body.secret)), 'request logs must not contain API credentials');
    assert.equal((await request(server, `/api/inventory?branchId=${mainBranch.id}`, {
      headers: { Authorization: `Bearer ${managerKeyResult.body.secret}` },
    })).response.status, 200);
    assert.equal((await request(server, `/api/inventory?branchId=${secondBranch.body.id}`, {
      headers: { Authorization: `Bearer ${managerKeyResult.body.secret}` },
    })).response.status, 403, 'API key retains creator branch restrictions');
    assert.ok(db.prepare('SELECT last_used_at FROM api_keys WHERE id = ?').get(managerKey.id).last_used_at);

    const ownerKeyResult = await request(server, '/api/developer-keys', {
      method: 'POST', headers: ownerAuth, body: JSON.stringify({ name: 'Owner client' }),
    });
    assert.equal(ownerKeyResult.response.status, 201);
    assert.equal((await request(server, '/api/reports/sales', {
      headers: { Authorization: `Bearer ${ownerKeyResult.body.secret}` },
    })).response.status, 200, 'API key inherits creator report permission');
    assert.equal((await request(server, `/api/developer-keys/${managerKey.id}`, {
      method: 'DELETE', headers: ownerAuth,
    })).response.status, 404, 'a different creator cannot revoke this key');
    const revoked = await request(server, `/api/developer-keys/${ownerKeyResult.body.key.id}`, {
      method: 'DELETE', headers: ownerAuth,
    });
    assert.equal(revoked.response.status, 200);
    assert.deepEqual(revoked.body, { message: 'API key revoked' });
    assert.equal((await request(server, '/api/profile', {
      headers: { Authorization: `Bearer ${ownerKeyResult.body.secret}` },
    })).response.status, 401);

    const expiringKey = await request(server, '/api/developer-keys', {
      method: 'POST', headers: ownerAuth, body: JSON.stringify({ name: 'Expired client' }),
    });
    assert.equal(expiringKey.response.status, 201);
    db.prepare('UPDATE api_keys SET expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 1000).toISOString(), expiringKey.body.key.id);
    assert.equal((await request(server, '/api/profile', {
      headers: { Authorization: `Bearer ${expiringKey.body.secret}` },
    })).response.status, 401);
    assert.ok((await request(server, '/api/developer-keys', { headers: ownerAuth })).body.keys
      .some((item) => item.id === expiringKey.body.key.id));

    const managerKeyId = managerKey.id;
    const roleChange = await request(server, `/api/staff/${manager.id}`, {
      method: 'PATCH', headers: ownerAuth, body: JSON.stringify({ role: 'Cashier' }),
    });
    assert.equal(roleChange.response.status, 200);
    assert.equal(db.prepare('SELECT revocation_reason FROM api_keys WHERE id = ?').get(managerKeyId).revocation_reason, 'creator_role_changed');
    assert.equal((await request(server, '/api/profile', {
      headers: { Authorization: `Bearer ${managerKeyResult.body.secret}` },
    })).response.status, 401);

    const otherBusiness = await request(server, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'Other API Key Shop', name: 'Other Owner',
        email: `other-api-key-${randomUUID()}@posimara.test`, password: 'ApiKeyOwner123!',
      }),
    });
    assert.equal(otherBusiness.response.status, 201);
    db.prepare("UPDATE business_subscriptions SET plan_id='business',status='active',assignment_source='paid' WHERE business_id=?")
      .run(otherBusiness.body.user.business_id);
    assert.equal((await request(server, `/api/developer-keys/${managerKeyId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${otherBusiness.body.token}` },
    })).response.status, 404);
    assert.ok(db.prepare("SELECT 1 FROM audit_logs WHERE business_id = ? AND action = 'api_key.created'").get(businessId));
    assert.ok(db.prepare("SELECT 1 FROM audit_logs WHERE business_id = ? AND action = 'api_key.revoked'").get(businessId));
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test('API keys are invalidated when their creator is disabled or stored permissions change', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const registration = await request(server, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'API Key Invalidation Shop', name: 'API Key Admin',
        email: `api-key-admin-${randomUUID()}@posimara.test`, password: 'ApiKeyOwner123!',
      }),
    });
    assert.equal(registration.response.status, 201);
    db.prepare("UPDATE business_subscriptions SET plan_id='business',status='active',assignment_source='paid' WHERE business_id=?")
      .run(registration.body.user.business_id);
    const ownerAuth = { Authorization: `Bearer ${registration.body.token}` };
    const branch = db.prepare('SELECT id FROM branches WHERE business_id = ?').get(registration.body.user.business_id);
    const manager = await createStaff(server, ownerAuth, 'Manager', [branch.id], 'Disabled Manager');
    const managerAuth = { Authorization: `Bearer ${await login(server, manager.email)}` };
    const keyResult = await request(server, '/api/developer-keys', {
      method: 'POST', headers: managerAuth, body: JSON.stringify({ name: 'Disabled account key' }),
    });
    assert.equal(keyResult.response.status, 201);
    const disabled = await request(server, `/api/staff/${manager.id}`, {
      method: 'PATCH', headers: ownerAuth, body: JSON.stringify({ status: 'inactive' }),
    });
    assert.equal(disabled.response.status, 200);
    assert.equal(db.prepare('SELECT revocation_reason FROM api_keys WHERE id = ?').get(keyResult.body.key.id).revocation_reason, 'creator_disabled');
    assert.equal((await request(server, '/api/profile', {
      headers: { Authorization: `Bearer ${keyResult.body.secret}` },
    })).response.status, 401);

    const ownerKey = await request(server, '/api/developer-keys', {
      method: 'POST', headers: ownerAuth, body: JSON.stringify({ name: 'Permission fingerprint key' }),
    });
    assert.equal(ownerKey.response.status, 201);
    db.prepare('UPDATE api_keys SET permissions_hash = ? WHERE id = ?').run('changed-permissions', ownerKey.body.key.id);
    assert.equal((await request(server, '/api/profile', {
      headers: { Authorization: `Bearer ${ownerKey.body.secret}` },
    })).response.status, 401);
    assert.equal(db.prepare('SELECT revocation_reason FROM api_keys WHERE id = ?').get(ownerKey.body.key.id).revocation_reason,
      'creator_role_or_permissions_changed');
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
