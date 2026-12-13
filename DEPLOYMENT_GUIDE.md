# Deployment guide

1. Set a strong `JWT_SECRET`. The SQLite server reads `backend/.env`; PostgreSQL commands read `DATABASE_URL`, `JWT_SECRET`, and other settings from the process environment.
2. The default backend (`npm start`) uses SQLite and provisions its schema without inserting business data or resetting records. Set `DATABASE_PATH` when a non-default SQLite file is needed. It rejects `DATABASE_URL` rather than silently using SQLite.
3. The PostgreSQL API is a separate, limited application entry point. Start it with `npm run start:postgres`; it checks connectivity and applies PostgreSQL migrations before listening. The root command forwards to `backend/start:postgres`. Set the deployment's startup command explicitly; `npm start` still selects SQLite.
4. Build the frontend with `npm run build`.
5. Serve the built frontend or use a host configured for static assets. Register the first owner through the application.

For an all-in-one Node deployment, set `NODE_ENV=production`; the backend serves
the built `frontend/dist` files and routes frontend paths to the application
shell. Build the frontend before starting the backend. Keep the SQLite database
on persistent storage by setting `DATABASE_PATH` to a durable volume path. On
DockHive, use a persistent Pod for this SQLite deployment rather than app
hosting, which does not preserve local database files.

Use HTTPS and keep secrets out of source control.

Set `CORS_ORIGINS` to a comma-separated list of the exact HTTPS origins used
to open the frontend, including each custom domain and the hosting provider's
app URL. Missing origins can cause browser asset and API requests to fail.

There is no sample-data seed command or default owner account. Review and back up any pre-existing database before making manual data changes; do not wipe it as part of deployment.

## PostgreSQL support and SQLite data migration

PostgreSQL support is wired through an explicit API entry point (`npm run
start:postgres`). It includes asynchronous queries, transactions, versioned
PostgreSQL schema migrations, and the partial route set listed by
`GET /api/capabilities`. Receipt lookup/sharing, catalog variations/barcodes,
cash-only offline sale sync, and some tenant/admin routes are included.
Integrations only store metadata/mappings/history and queue sync requests; they
do not connect to providers or perform synchronization. The SQLite API remains
the default and is not silently redirected to PostgreSQL.

The PostgreSQL API is **not yet full feature parity** with the SQLite backend.
Dashboard and several reports, many settings/admin routes, non-cash offline
workflows, provider-backed payments, production webhooks, integration
transports/workers, and Bachs payout operations remain unavailable. Passing
synthetic tests does not establish compatibility with a real PostgreSQL server.
Do not deploy the full POS product on PostgreSQL until the remaining routes are
ported and the PostgreSQL suite has been run against an isolated PostgreSQL
instance.

Existing SQLite data can be migrated with the explicit, one-time importer:

```sh
npm run migrate:postgres -- --source /absolute/path/to/your-backup.db --plan
npm run migrate:postgres -- --source /absolute/path/to/your-backup.db
```

The plan is values-free and does not connect to PostgreSQL. The import requires
a dedicated empty target, rotated credentials supplied through the process
environment, an interactive typed confirmation, and a verified source backup.
It is not automatic at startup. See
[SQLite-to-PostgreSQL migration instructions](./POSTGRES_DATA_MIGRATION.md)
for encryption-key requirements, safeguards, and table coverage. No local or
hosted database was accessed to validate this repository change.
