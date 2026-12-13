'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createPostgresDatabase,
  PostgresDatabaseError,
  validateConnectionString,
} = require('../postgres-database');
const { runPostgresMigrations } = require('../postgres-migrations');

function fakePoolClass({ failQuery } = {}) {
  const calls = [];
  class FakePool {
    constructor(options) {
      this.options = options;
      this.ended = false;
    }

    async query(text, values) {
      calls.push(['pool.query', text.trim(), values]);
      const failure = typeof failQuery === 'function' ? failQuery(text) : failQuery;
      if (failure) throw failure;
      return { rows: [] };
    }

    async connect() {
      return {
        query: async (text, values) => {
          calls.push(['client.query', text.trim(), values]);
          const failure = typeof failQuery === 'function' ? failQuery(text) : failQuery;
          if (failure) throw failure;
          if (text.includes('SELECT version FROM schema_migrations')) {
            return { rows: [{ version: '1' }] };
          }
          return { rows: [] };
        },
        release: (discard) => calls.push(['release', Boolean(discard)]),
      };
    }

    async end() {
      this.ended = true;
      calls.push(['end']);
    }
  }
  return { FakePool, calls };
}

test('PostgreSQL URL validation rejects unsupported and malformed URLs without echoing input', () => {
  assert.doesNotThrow(() => validateConnectionString('postgresql://user:secret@localhost:5432/pos'));
  for (const value of ['not-a-url', 'sqlite:///tmp/app.db', 'postgres://localhost/']) {
    assert.throws(() => validateConnectionString(value), (error) => {
      assert.doesNotMatch(error.message, /secret|localhost|not-a-url/);
      return true;
    });
  }
});

test('PostgreSQL query errors are sanitized', async () => {
  const { FakePool } = fakePoolClass({
    failQuery: Object.assign(new Error('password leaked by driver'), { code: '28P01' }),
  });

  const database = createPostgresDatabase({
    connectionString: 'postgres://user:secret@localhost:5432/pos',
    PoolClass: FakePool,
  });
  await assert.rejects(database.query('SELECT 1'), (error) => {
    assert.ok(error instanceof PostgresDatabaseError);
    assert.equal(error.code, '28P01');
    assert.doesNotMatch(error.message, /password|secret|localhost/);
    return true;
  });
});

test('PostgreSQL quota trigger details survive driver sanitization as a safe machine code', () => {
  const error = new PostgresDatabaseError(
    'transaction query',
    Object.assign(new Error('PIM_QUOTA:branches'), { code: '23514' }),
  );
  assert.equal(error.message, 'PostgreSQL transaction query failed.');
  assert.equal(error.quota, 'branches');
  const unsafe = new PostgresDatabaseError(
    'transaction query',
    Object.assign(new Error('private data'), { code: '23514' }),
  );
  assert.equal(unsafe.quota, undefined);
  assert.doesNotMatch(unsafe.message, /private data/);
});

test('PostgreSQL transaction commits and always releases its checked-out client', async () => {
  const { FakePool, calls } = fakePoolClass();
  const database = createPostgresDatabase({
    connectionString: 'postgres://user:secret@localhost:5432/pos',
    PoolClass: FakePool,
  });
  const result = await database.transaction(async (tx) => {
    await tx.query('UPDATE products SET quantity = $1 WHERE id = $2', [4, 'product']);
    return 'committed';
  });

  assert.equal(result, 'committed');
  assert.deepEqual(calls.map((call) => call[1]), [
    'BEGIN',
    'UPDATE products SET quantity = $1 WHERE id = $2',
    'COMMIT',
    false,
  ]);
});

test('PostgreSQL transaction rolls back without leaking the underlying error', async () => {
  const { FakePool, calls } = fakePoolClass({
    failQuery: (text) => text.startsWith('UPDATE')
      ? Object.assign(new Error('password leaked by driver'), { code: '28P01' })
      : null,
  });
  const database = createPostgresDatabase({
    connectionString: 'postgres://user:secret@localhost:5432/pos',
    PoolClass: FakePool,
  });
  await assert.rejects(database.transaction(async (tx) => {
    await tx.query('UPDATE products SET quantity = $1', [4]);
    throw new Error('sensitive backend details');
  }), (error) => {
    assert.ok(error instanceof PostgresDatabaseError);
    assert.doesNotMatch(error.message, /sensitive|secret/);
    return true;
  });
  assert.ok(calls.some((call) => call[1] === 'ROLLBACK'));
  assert.ok(calls.some((call) => call[0] === 'release'));
});

test('PostgreSQL transaction preserves application errors while rolling back', async () => {
  const { FakePool, calls } = fakePoolClass();
  const database = createPostgresDatabase({
    connectionString: 'postgres://user:secret@localhost:5432/pos',
    PoolClass: FakePool,
  });
  const applicationError = new Error('Insufficient stock.');
  await assert.rejects(database.transaction(async () => {
    throw applicationError;
  }), (error) => error === applicationError);
  assert.ok(calls.some((call) => call[1] === 'ROLLBACK'));
});

test('PostgreSQL migration runner locks, applies only pending migrations, and tracks versions', async () => {
  const { FakePool, calls } = fakePoolClass();
  const database = createPostgresDatabase({
    connectionString: 'postgres://user:secret@localhost:5432/pos',
    PoolClass: FakePool,
  });
  const applied = await runPostgresMigrations(database, [
    {
      version: 2,
      name: 'add-index',
      up: async (tx) => tx.query('CREATE INDEX products_name_idx ON products (name)'),
    },
    {
      version: 1,
      name: 'base',
      up: async (tx) => tx.query('CREATE TABLE products (id TEXT PRIMARY KEY)'),
    },
  ]);

  assert.deepEqual(applied, [2]);
  assert.ok(calls.some((call) => call[1] === 'SELECT pg_advisory_xact_lock($1)'));
  assert.ok(calls.some((call) => call[1] === 'CREATE TABLE IF NOT EXISTS schema_migrations (\n        version BIGINT PRIMARY KEY,\n        name TEXT NOT NULL,\n        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP\n      )'));
  assert.ok(!calls.some((call) => call[1] === 'CREATE TABLE products (id TEXT PRIMARY KEY)'));
  assert.ok(calls.some((call) => call[1] === 'CREATE INDEX products_name_idx ON products (name)'));
});

test('PostgreSQL migration runner rejects duplicate versions before opening a transaction', async () => {
  let transactions = 0;
  await assert.rejects(runPostgresMigrations({
    transaction: async () => { transactions += 1; },
  }, [
    { version: 1, name: 'first', up: async () => {} },
    { version: 1, name: 'duplicate', up: async () => {} },
  ]), /versions must be unique/);
  assert.equal(transactions, 0);
});
