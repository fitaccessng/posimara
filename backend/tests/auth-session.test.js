const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const testDatabasePath = path.join(os.tmpdir(), `posimara-auth-session-${process.pid}-${randomUUID()}.db`);
process.env.DATABASE_PATH = testDatabasePath;
process.env.JWT_SECRET = 'test-auth-session-secret';
const jwt = require('jsonwebtoken');
const { app, db } = require('../server');

test.after(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${testDatabasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

async function request(server, path, options = {}) {
  const { headers = {}, ...rest } = options;
  const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
  const body = await response.json().catch(() => null);
  return { response, body };
}

test('auth session returns the authenticated user and rejects invalid, expired, and revoked tokens', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    for (const route of ['/api/products', '/api/customers', '/api/orders', '/api/settings']) {
      const protectedResponse = await request(server, route);
      assert.equal(protectedResponse.response.status, 401, `${route} must require authentication`);
    }

    const registration = await request(server, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'Session Test Shop',
        name: 'Session Test Owner',
        email: `session-${randomUUID()}@posimara.test`,
        password: 'SessionTest123!',
      }),
    });
    assert.equal(registration.response.status, 201);
    const businessId = registration.body.user.business_id;
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM businesses WHERE id = ?').get(businessId).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM branches WHERE business_id = ?').get(businessId).count, 1);
    for (const table of ['categories', 'products', 'customers', 'orders']) {
      assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE business_id = ?`).get(businessId).count, 0,
        `registration must not insert sample ${table}`);
    }

    const validSession = await request(server, '/api/auth/session', {
      headers: { Authorization: `Bearer ${registration.body.token}` },
    });
    assert.equal(validSession.response.status, 200);
    assert.deepEqual(validSession.body, { user: registration.body.user });
    assert.equal(Object.hasOwn(validSession.body.user, 'password_hash'), false);

    const invalidSession = await request(server, '/api/auth/session', {
      headers: { Authorization: 'Bearer not-a-valid-jwt' },
    });
    assert.equal(invalidSession.response.status, 401);

    const expiredToken = jwt.sign(
      { id: registration.body.user.id },
      process.env.JWT_SECRET,
      { expiresIn: -1 },
    );
    const expiredSession = await request(server, '/api/auth/session', {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(expiredSession.response.status, 401);

    db.prepare('UPDATE users SET auth_version = auth_version + 1 WHERE id = ?').run(registration.body.user.id);
    const revokedSession = await request(server, '/api/auth/session', {
      headers: { Authorization: `Bearer ${registration.body.token}` },
    });
    assert.equal(revokedSession.response.status, 401);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
