'use strict';

const POSTGRES_MIGRATION_LOCK_ID = 1886214753;

function validateMigrations(migrations) {
  if (!Array.isArray(migrations)) {
    throw new TypeError('PostgreSQL migrations must be an array.');
  }

  const versions = new Set();
  for (const migration of migrations) {
    if (!migration
      || !Number.isSafeInteger(migration.version)
      || migration.version < 1
      || typeof migration.name !== 'string'
      || migration.name.trim().length === 0
      || typeof migration.up !== 'function') {
      throw new TypeError('Each migration must have a positive version, name, and up function.');
    }
    if (versions.has(migration.version)) {
      throw new TypeError('PostgreSQL migration versions must be unique.');
    }
    versions.add(migration.version);
  }
  return [...migrations].sort((a, b) => a.version - b.version);
}

/**
 * Apply the supplied PostgreSQL migrations atomically under a database-level
 * advisory transaction lock. Migration SQL is intentionally provided by the
 * caller: SQLite SQL must never be guessed or mechanically rewritten here.
 */
async function runPostgresMigrations(database, migrations) {
  if (!database || typeof database.transaction !== 'function') {
    throw new TypeError('A PostgreSQL database with transaction support is required.');
  }
  const ordered = validateMigrations(migrations);

  return database.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [POSTGRES_MIGRATION_LOCK_ID]);
    await tx.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version BIGINT PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    const appliedResult = await tx.query(
      'SELECT version FROM schema_migrations ORDER BY version',
    );
    const applied = new Set(appliedResult.rows.map((row) => Number(row.version)));
    const newestSupportedVersion = ordered.at(-1)?.version ?? 0;
    const unsupportedVersion = [...applied].find((version) => version > newestSupportedVersion);
    if (unsupportedVersion !== undefined) {
      throw new Error('PostgreSQL schema is newer than the migrations supported by this application.');
    }
    const newlyApplied = [];

    for (const migration of ordered) {
      if (applied.has(migration.version)) continue;
      await migration.up(tx);
      await tx.query(
        'INSERT INTO schema_migrations (version, name) VALUES ($1, $2)',
        [migration.version, migration.name],
      );
      newlyApplied.push(migration.version);
    }
    return newlyApplied;
  });
}

module.exports = { runPostgresMigrations, validateMigrations };
