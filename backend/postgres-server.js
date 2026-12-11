'use strict';

const { createPostgresDatabase } = require('./postgres-database');
const { runPostgresMigrations } = require('./postgres-migrations');
const { APPLICATION_MIGRATIONS } = require('./postgres-application-migrations');
const { createPostgresApp } = require('./postgres-app');
const { createPostgresBachsService } = require('./postgres-bachs');

async function startPostgresServer({
  env = process.env,
  PoolClass,
  listen = true,
  logger = console,
} = {}) {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required for the PostgreSQL application.');
  }
  if (!env.JWT_SECRET) {
    throw new Error('JWT_SECRET must be configured before starting the backend.');
  }
  if (env.NODE_ENV === 'production'
    && (env.JWT_SECRET.length < 32 || env.JWT_SECRET.toLowerCase().startsWith('replace-with-'))) {
    throw new Error('Production JWT_SECRET must be at least 32 characters and cannot be the example placeholder.');
  }

  const database = createPostgresDatabase({
    connectionString: env.DATABASE_URL,
    ...(PoolClass ? { PoolClass } : {}),
  });
  const bachs = createPostgresBachsService({ database, env });
  let server = null;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      bachs.stop();
      if (server) {
        await new Promise((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        });
      }
    } finally {
      await database.close();
    }
  };

  try {
    await database.query('SELECT 1');
    await runPostgresMigrations(database, APPLICATION_MIGRATIONS);
    const app = createPostgresApp({ database, jwtSecret: env.JWT_SECRET, env, bachsService: bachs });

    if (listen) {
      const port = Number(env.PORT || 3001);
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error('PORT must be a valid TCP port.');
      }
      server = await new Promise((resolve, reject) => {
        const listeningServer = app.listen(port, '0.0.0.0');
        listeningServer.once('listening', () => resolve(listeningServer));
        listeningServer.once('error', reject);
      });
      logger.info?.(`PostgreSQL API listening on port ${server.address().port}`);
      if (env.SKIP_BACKGROUND_WORKERS !== '1') bachs.start();
    }

    return { app, server, database, bachs, close };
  } catch (error) {
    bachs.stop();
    await database.close().catch(() => {});
    throw error;
  }
}

if (require.main === module) {
  startPostgresServer().then(({ server, close }) => {
    if (!server) return;
    let shuttingDown = false;
    const shutdown = () => {
      if (shuttingDown) return;
      shuttingDown = true;
      close().then(() => process.exit(0)).catch(() => process.exit(1));
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }).catch(() => {
    // Never print driver errors: connection and SQL details may be sensitive.
    console.error('PostgreSQL application startup failed.');
    process.exitCode = 1;
  });
}

module.exports = { startPostgresServer };
