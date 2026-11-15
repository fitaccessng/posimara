'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertSupportedDatabaseConfiguration } = require('../database-config');

test('SQLite configuration remains selectable without a PostgreSQL URL', () => {
  assert.doesNotThrow(() => assertSupportedDatabaseConfiguration({
    DATABASE_PATH: '/tmp/posimara-test.db',
  }));
  assert.doesNotThrow(() => assertSupportedDatabaseConfiguration({}));
});

test('DATABASE_URL fails closed without echoing the configured URL', () => {
  const url = 'postgresql://test-user:test-password@localhost:5432/posimara_test';
  assert.throws(
    () => assertSupportedDatabaseConfiguration({ DATABASE_URL: url }),
    (error) => {
      assert.match(error.message, /only supports SQLite/);
      assert.doesNotMatch(error.message, /test-password|localhost/);
      return true;
    },
  );
});
