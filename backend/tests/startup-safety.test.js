const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const repositoryRoot = path.join(__dirname, '../..');
const testDatabasePath = path.join(os.tmpdir(), `posimara-production-startup-${process.pid}-${randomUUID()}.db`);
const emptyDevelopmentDatabasePath = path.join(os.tmpdir(), `posimara-development-startup-${process.pid}-${randomUUID()}.db`);
const developmentDatabasePath = path.join(os.tmpdir(), `posimara-development-payment-${process.pid}-${randomUUID()}.db`);
const stagingDatabasePath = path.join(os.tmpdir(), `posimara-staging-auth-${process.pid}-${randomUUID()}.db`);
const productionEnvironment = {
  ...process.env,
  NODE_ENV: 'production',
  JWT_SECRET: 'test-production-startup-secret-with-at-least-thirty-two-characters',
  DATABASE_PATH: testDatabasePath,
};

test.after(() => {
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${testDatabasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    try { fs.unlinkSync(`${emptyDevelopmentDatabasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    try { fs.unlinkSync(`${developmentDatabasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    try { fs.unlinkSync(`${stagingDatabasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

test('backend startup rejects missing or weak production JWT secrets', () => {
  const missingSecret = spawnSync(process.execPath, ['-e', "require('./backend/server')"], {
    cwd: repositoryRoot,
    env: { ...process.env, NODE_ENV: 'development', JWT_SECRET: '' },
    encoding: 'utf8',
  });
  assert.notEqual(missingSecret.status, 0);
  assert.match(missingSecret.stderr, /JWT_SECRET must be configured before starting the backend/);

  const weakProductionSecret = spawnSync(process.execPath, ['-e', "require('./backend/server')"], {
    cwd: repositoryRoot,
    env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: 'short-secret' },
    encoding: 'utf8',
  });
  assert.notEqual(weakProductionSecret.status, 0);
  assert.match(weakProductionSecret.stderr, /Production JWT_SECRET must be at least 32 characters/);

  const exampleProductionSecret = spawnSync(process.execPath, ['-e', "require('./backend/server')"], {
    cwd: repositoryRoot,
    env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: 'replace-with-a-random-secret-at-least-32-characters' },
    encoding: 'utf8',
  });
  assert.notEqual(exampleProductionSecret.status, 0);
  assert.match(exampleProductionSecret.stderr, /cannot be the example placeholder/);
});

test('staging password recovery never exposes a reset token in the API response', () => {
  const recovery = spawnSync(process.execPath, ['-e', `
    const { app, db } = require('./backend/server');
    const server = app.listen(0, '127.0.0.1');
    (async () => {
      try {
        await new Promise((resolve, reject) => {
          server.once('listening', resolve);
          server.once('error', reject);
        });
        const baseUrl = 'http://127.0.0.1:' + server.address().port;
        const registration = await fetch(baseUrl + '/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            businessName: 'Staging Recovery Shop',
            name: 'Staging Recovery Owner',
            email: 'staging-recovery@example.test',
            password: 'StagingRecovery123!',
          }),
        });
        const account = await registration.json();
        const response = await fetch(baseUrl + '/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: account.user.email }),
        });
        process.stdout.write(JSON.stringify({
          status: response.status,
          body: await response.json(),
          storedTokens: db.prepare('SELECT COUNT(*) AS count FROM password_reset_tokens').get().count,
        }));
      } finally {
        await new Promise((resolve) => server.close(resolve));
        db.close();
      }
    })().catch((error) => {
      process.stderr.write(error.stack);
      process.exitCode = 1;
    });
  `], {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      NODE_ENV: 'staging',
      JWT_SECRET: 'test-staging-auth-secret-with-at-least-thirty-two-characters',
      DATABASE_PATH: stagingDatabasePath,
    },
    encoding: 'utf8',
    timeout: 15000,
  });

  assert.equal(recovery.status, 0, recovery.stderr);
  const result = JSON.parse(recovery.stdout.trim().split('\n').at(-1));
  assert.equal(result.status, 202);
  assert.equal(Object.hasOwn(result.body, 'developmentResetToken'), false);
  assert.equal(result.storedTokens, 0, 'staging must not create an undeliverable recovery token');
});

test('startup in production or development creates schema without default business data', () => {
  const startup = spawnSync(process.execPath, ['-e', `
    const { db } = require('./backend/server');
    process.stdout.write(JSON.stringify({
      businesses: db.prepare('SELECT COUNT(*) AS count FROM businesses').get().count,
      users: db.prepare('SELECT COUNT(*) AS count FROM users').get().count,
    }));
    db.close();
  `], { cwd: repositoryRoot, env: productionEnvironment, encoding: 'utf8' });

  assert.equal(startup.status, 0, startup.stderr);
  assert.deepEqual(JSON.parse(startup.stdout), { businesses: 0, users: 0 });

  const developmentStartup = spawnSync(process.execPath, ['-e', `
    const { db } = require('./backend/server');
    process.stdout.write(JSON.stringify({
      businesses: db.prepare('SELECT COUNT(*) AS count FROM businesses').get().count,
      users: db.prepare('SELECT COUNT(*) AS count FROM users').get().count,
    }));
    db.close();
  `], {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      JWT_SECRET: 'test-development-startup-secret',
      DATABASE_PATH: emptyDevelopmentDatabasePath,
    },
    encoding: 'utf8',
  });
  assert.equal(developmentStartup.status, 0, developmentStartup.stderr);
  assert.deepEqual(JSON.parse(developmentStartup.stdout), { businesses: 0, users: 0 });
  assert.equal(require('../../package.json').scripts.seed, undefined, 'no seed command may be exposed');
  assert.equal(fs.existsSync(path.join(repositoryRoot, 'backend/seed.js')), false, 'seed generator must be removed');
});

test('development API cannot initiate or verify a simulated payment', () => {
  const paymentCheck = spawnSync(process.execPath, ['-e', `
    const { app, db } = require('./backend/server');
    const server = app.listen(0, '127.0.0.1');
    const baseUrl = () => 'http://127.0.0.1:' + server.address().port;
    async function request(path, body, token) {
      const response = await fetch(baseUrl() + path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    }
    (async () => {
      try {
        await new Promise((resolve, reject) => {
          server.once('listening', resolve);
          server.once('error', reject);
        });
        const registration = await request('/api/auth/register', {
          businessName: 'Payment Test Shop',
          name: 'Payment Test Owner',
          email: 'payment-test@example.test',
          password: 'PaymentTest123!',
        });
        const token = registration.body.token;
        db.prepare(
          "UPDATE business_subscriptions SET status='active',assignment_source='paid' WHERE business_id=?"
        ).run(registration.body.user.business_id);
        const product = await request('/api/products', {
          name: 'Payment Test Item',
          sellingPrice: 25,
          costPrice: 10,
          quantity: 5,
          minStock: 1,
        }, token);
        const order = await request('/api/orders', {
          paymentMethod: 'card',
          items: [{ productId: product.body.id, quantity: 1 }],
        }, token);
        const payment = await request('/api/payments/initiate', {
          orderId: order.body.order.id,
          method: 'card',
          provider: 'sandbox',
        }, token);
        const state = db.prepare(
          'SELECT o.payment_status AS order_status, p.status AS payment_status, p.provider '
          + 'FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.id = ?'
        ).get(order.body.order.id);
        const verification = await request('/api/payments/verify', {
          paymentReference: state.provider === 'sandbox' ? 'simulated-reference' : 'unverified-reference',
        }, token);
        const sandboxPaymentCount = db.prepare(
          "SELECT COUNT(*) AS count FROM payments WHERE order_id = ? AND provider = 'sandbox'"
        ).get(order.body.order.id).count;
        process.stdout.write(JSON.stringify({
          initiateStatus: payment.status,
          verifyStatus: verification.status,
          paymentStatus: state.payment_status,
          orderStatus: state.order_status,
          sandboxPaymentCount,
        }));
      } finally {
        await new Promise((resolve) => server.close(resolve));
        db.close();
      }
    })().catch((error) => {
      process.stderr.write(error.stack);
      process.exitCode = 1;
    });
  `], {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      JWT_SECRET: 'test-development-payment-secret',
      DATABASE_PATH: developmentDatabasePath,
    },
    encoding: 'utf8',
    timeout: 15000,
  });

  assert.equal(paymentCheck.status, 0, paymentCheck.stderr);
  const paymentResult = paymentCheck.stdout.trim().split('\n').at(-1);
  assert.deepEqual(JSON.parse(paymentResult), {
    initiateStatus: 400,
    verifyStatus: 503,
    paymentStatus: 'pending',
    orderStatus: 'pending',
    sandboxPaymentCount: 0,
  });
});
