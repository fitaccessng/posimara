'use strict';

const { Pool } = require('pg');

const DEFAULT_POOL_SIZE = 10;
const DEFAULT_CONNECTION_TIMEOUT_MS = 5000;

class PostgresDatabaseError extends Error {
  constructor(operation, cause) {
    super(`PostgreSQL ${operation} failed.`);
    this.name = 'PostgresDatabaseError';
    // Keep only machine-readable codes. Raw driver errors can contain details
    // about SQL/data and must not escape through generic request logging.
    if (typeof cause?.code === 'string' && /^[0-9A-Z]{5}$/.test(cause.code)) {
      this.code = cause.code;
    }
    if (cause?.code === '23514') {
      const quota = String(cause.message || '').match(/^PIM_QUOTA:(branches|products|seats)$/);
      if (quota) this.quota = quota[1];
    }
  }
}

function validateConnectionString(connectionString) {
  if (typeof connectionString !== 'string' || connectionString.length === 0) {
    throw new TypeError('A PostgreSQL connection string is required.');
  }

  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new TypeError('DATABASE_URL must be a valid PostgreSQL URL.');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)
    || !parsed.hostname
    || !parsed.pathname
    || parsed.pathname === '/') {
    throw new TypeError('DATABASE_URL must identify a PostgreSQL database.');
  }
}

function createPostgresDatabase({
  connectionString,
  poolOptions = {},
  PoolClass = Pool,
} = {}) {
  validateConnectionString(connectionString);

  const pool = new PoolClass({
    connectionString,
    max: DEFAULT_POOL_SIZE,
    connectionTimeoutMillis: DEFAULT_CONNECTION_TIMEOUT_MS,
    ...poolOptions,
  });
  // Avoid an unhandled EventEmitter error if an idle connection drops. The
  // request/query path reports actionable failures without logging secrets.
  pool.on?.('error', () => {});
  let closed = false;

  async function query(text, values) {
    if (closed) throw new Error('PostgreSQL database is closed.');
    try {
      return await pool.query(text, values);
    } catch (error) {
      throw new PostgresDatabaseError('query', error);
    }
  }

  async function transaction(callback) {
    if (closed) throw new Error('PostgreSQL database is closed.');
    if (typeof callback !== 'function') {
      throw new TypeError('A transaction callback is required.');
    }

    let client;
    let began = false;
    let callbackFailed = false;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      began = true;

      const tx = {
        async query(text, values) {
          try {
            return await client.query(text, values);
          } catch (error) {
            throw new PostgresDatabaseError('transaction query', error);
          }
        },
      };
      let result;
      try {
        result = await callback(tx);
      } catch (error) {
        callbackFailed = true;
        throw error;
      }
      await client.query('COMMIT');
      began = false;
      return result;
    } catch (error) {
      if (began) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Preserve the original operation error; the connection is discarded
          // below if rollback left its state uncertain.
          client.release(true);
          client = null;
        }
      }
      if (callbackFailed || error instanceof PostgresDatabaseError) throw error;
      throw new PostgresDatabaseError('transaction', error);
    } finally {
      if (client) client.release();
    }
  }

  async function close() {
    if (closed) return;
    closed = true;
    try {
      await pool.end();
    } catch (error) {
      throw new PostgresDatabaseError('pool shutdown', error);
    }
  }

  return Object.freeze({ query, transaction, close });
}

module.exports = {
  PostgresDatabaseError,
  createPostgresDatabase,
  validateConnectionString,
};
