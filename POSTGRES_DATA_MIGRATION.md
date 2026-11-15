# Explicit SQLite → PostgreSQL data migration

The importer is an explicit, one-time utility. Neither `start` nor
`start:postgres` copies SQLite data. It opens only the path passed with
`--source`, in read-only mode; validates SQLite integrity, foreign keys, table
names and every source column; then copies the supported schema in dependency
order. It refuses to run if any SQLite table or source column is missing or
unmapped. There is no partial-import option.

## Review a values-free plan

From an interactive terminal, first run:

```sh
npm run migrate:postgres -- --source /absolute/path/to/your-backup.db --plan
```

The plan prints source table names, row counts, source column names and the
source-to-PostgreSQL mapping. It does not print row data, PII, hashes,
credentials, encryption keys, or the database URL. `--plan` does not connect to
PostgreSQL or change either database.

## Perform the migration

1. Make and verify a backup of the SQLite source. Prepare a dedicated empty
   PostgreSQL database; do not point this tool at a shared database.
2. Obtain **rotated** PostgreSQL credentials and the current/destination
   encryption keys from the approved secret manager. Supply them through the
   process environment (`DATABASE_URL`,
   `SQLITE_INTEGRATION_ENCRYPTION_KEY`, and `INTEGRATION_ENCRYPTION_KEY`).
   Do not put credentials in command-line arguments, `.env`, or checked-in
   files. Both encryption keys must be 64 hexadecimal characters.
3. If the source has encrypted integration credentials or bank-account rows,
   both encryption keys are required. The importer decrypts each supported
   ciphertext only in memory and re-encrypts it under the destination key.
   Hashes remain hashes; plaintext credential/account values are not printed.
4. Re-run without `--plan` from an interactive terminal:

   ```sh
   npm run migrate:postgres -- --source /absolute/path/to/your-backup.db
   ```

   You must type `MIGRATE POSIMARA SQLITE TO POSTGRES`. The importer checks that
   the PostgreSQL target is empty before and during the copy, imports data in a
   PostgreSQL transaction, and verifies row counts before commit. PostgreSQL's
   own `schema_migrations` table is excluded from the empty-target check; the
   SQLite migration history is preserved separately in
   `sqlite_source_migrations`.

The command never selects a default source. It does not read `.env`, open a
local database unless its path is explicitly supplied, access remote systems,
or deploy anything. This document does not authorize or perform a migration
against a particular database.

## Current import coverage

The PostgreSQL application schema and importer cover all **42 SQLite tables**
identified in `backend/server.js`, including the SQLite `schema_migrations`
metadata table:

`businesses`, `users`, `branches`, `categories`, `products`, `staff_members`,
`audit_logs`, `customers`, `orders`, `order_items`, `payments`, `receipts`,
`refunds`, `refund_items`, `inventory`, `inventory_movements`,
`schema_migrations`, `business_settings`, `receipt_settings`, `expenses`,
`stock_transfers`, `offline_sync_events`, `integrations`,
`password_reset_tokens`, `contact_submissions`, `suppliers`, `purchases`,
`purchase_items`, `integration_webhook_events`,
`integration_external_mappings`, `integration_sync_events`,
`integration_sync_attempts`, `qr_payment_sessions`, `bachs_business_accounts`,
`bachs_webhook_events`, `bachs_payout_requests`, `staff_branch_assignments`,
`notifications`, `support_tickets`, `system_announcements`, `api_keys`, and
`business_bank_accounts`.

All source columns are mapped, including product variations, website-order
metadata, receipt PDF/share metadata, integration credentials, Bachs data,
offline events, API keys, and hashes. SQLite `schema_migrations` rows are
renamed into `sqlite_source_migrations` so they do not conflict with
PostgreSQL's migration history. `receipt_settings` rows are preserved in their
own target table and also transformed into the legacy `business_settings`
receipt key used by PostgreSQL settings routes; an existing key collision
refuses migration.

`payment_webhook_events` is PostgreSQL-only and has no SQLite source rows to
copy. Source tables or columns added by a future SQLite version are rejected
until an explicit PostgreSQL mapping is implemented. No real local SQLite
database or PostgreSQL server has been used to validate this importer. Synthetic
tests cover the mapping and safeguards but do not replace isolated PostgreSQL
integration tests. Data-import coverage also does not imply full SQLite API
parity in the PostgreSQL application.

The operation does not merge or overwrite populated target data. A failed
copy rolls back imported rows. If a committed migration must be undone, restore
the target from a verified database backup.
