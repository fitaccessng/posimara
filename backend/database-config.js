'use strict';

/**
 * Keep database selection explicit. The current server uses synchronous
 * better-sqlite3 calls throughout its request handlers; silently ignoring a
 * PostgreSQL URL would create/use a different SQLite database instead.
 */
function assertSupportedDatabaseConfiguration(env = process.env) {
  if (env.DATABASE_URL) {
    throw new Error(
      'DATABASE_URL is configured, but this backend build only supports SQLite. '
      + 'Refusing to start against a different database than the configured URL.',
    );
  }
}

module.exports = { assertSupportedDatabaseConfiguration };
