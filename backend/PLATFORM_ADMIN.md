# Internal platform-admin backend

Platform administration is isolated from tenant users and API keys. Admins are
created only by the first-admin bootstrap CLI; there is no public admin
registration endpoint and no default admin account.

## Bootstrap

Run this locally against the backend's configured SQLite database:

```sh
npm --prefix backend run platform-admin:bootstrap
```

The command uses `backend/.env` (or the process environment), refuses
`NODE_ENV=production` and `DATABASE_URL`, requires an interactive TTY, validates
the email, prompts for a hidden password twice, and permits exactly one initial
admin. Passwords must be at least 12 characters. Never put an admin password in
an environment variable, command argument, shell history, or source file.
Subsequent admins are not provisioned by this bootstrap command.

For the production DockHive Pod, use the guarded one-time `platform-admin:bootstrap-pod`
command only after deploying the admin API. It accepts a temporary payload containing
the admin identity and a bcrypt password hash, requires the Pod's production SQLite
path, deletes the payload before creating the first admin, and refuses if any admin
already exists. Never copy a plaintext password to the Pod or put it in a command,
environment variable, or file.

## Authentication

`POST /api/platform/auth/login` accepts `{ "email": "...", "password": "..." }`
and returns:

```json
{
  "admin": { "id": "...", "email": "...", "name": "...", "status": "active", "created_at": "..." },
  "token": "<short-lived platform-admin bearer token>"
}
```

Send the token as `Authorization: Bearer <token>`. Tokens carry a distinct
`platform_admin` token type, expire after 8 hours, and are not accepted by
tenant routes. Tenant-user tokens and API keys are not accepted by platform
routes. `GET /api/platform/auth/session` returns `{ "admin": { ... } }`.
`POST /api/platform/auth/logout` returns `{ "ok": true }` and revokes all current
admin sessions by advancing the admin auth version.

## API contract

All routes below other than login require a platform-admin bearer token.
The documented routes are reachable under the requested `/api/platform-admin`
prefix; `/api/platform` is retained as a compatibility alias for the initial
MVP.

| Route | Contract |
| --- | --- |
| `GET /api/platform/overview` | Global business/user/branch/order/revenue/payment/refund/product/inventory/support-ticket counts. Monetary totals are integer cents. Business status is not in the existing schema, so no active-business metric is fabricated. |
| `GET /api/platform/businesses?q=&page=&limit=` | `{ items, pagination: { page, limit, total } }`; business directory with user/branch/order counts. |
| `GET /api/platform/users?q=&page=&limit=` | Same pagination envelope; excludes password hashes and credentials. |
| `GET /api/platform/branches?q=&page=&limit=` | Same pagination envelope. |
| `GET /api/platform/operations/summary` | Global paid sales, order, payment, refund, product, and tracked inventory totals sourced from existing tables. |
| `GET /api/platform/operations/orders?q=&page=&limit=` | Paginated global order directory including business/branch, amounts, payment and fulfilment states. |
| `GET /api/platform/operations/payments?q=&page=&limit=` | Paginated global payment directory, including order and provider references. |
| `GET /api/platform/operations/refunds?q=&page=&limit=` | Paginated global refunds directory. |
| `GET /api/platform/operations/products?q=&page=&limit=` | Paginated global products directory with stock and pricing fields. |
| `GET /api/platform/operations/inventory?q=&page=&limit=` | Paginated global inventory by product and branch. |
| `GET /api/platform/businesses/:businessId/activity?page=&limit=` | Tenant audit log entries for that business, with pagination. |
| `GET /api/platform/features` | `{ features: [{ feature_key, name, description, default_enabled }] }`. |
| `GET /api/platform/features/overrides?page=&limit=` | Paginated entitlement overrides. |
| `PUT /api/platform/features/:featureKey/overrides` | Body: `{ scope, scopeId, enabled, reason, expiresAt?, limits? }`; `scope` is `business`, `user`, or `branch`. Upserts the override; reason and expiry are retained and the change is audited. |
| `DELETE /api/platform/features/:featureKey/overrides/:scope/:scopeId` | Removes one override and audits the change. |
| `GET /api/platform/support/tickets?q=&status=&page=&limit=` | Paginated existing support tickets. |
| `PATCH /api/platform/support/tickets/:ticketId` | Body supports `{ status?, staffResponse? }`; audited. |
| `GET /api/platform/announcements?q=&page=&limit=` | Read-only paginated view of existing tenant announcements. |
| `GET /api/platform/audit?page=&limit=` | Paginated platform-admin audit log. |
| `GET /api/platform/health` | Authenticated database health check. |
| `GET /api/platform/capabilities` | Declares implemented and schema-unsupported platform capabilities. |
| `GET /api/platform/subscriptions` | `501 { available: false, capability: "subscriptions", message }`; no subscription schema exists. |
| `GET /api/platform/plans` | `501 { available: false, capability: "plans", message }`; no plan schema exists. |

Directories use `q` for global matching and cap `limit` at 100. Feature
entitlements are resolved branch, then user, then business, then catalog
default; expired overrides are ignored. Permission middleware applies the
catalog features to corresponding tenant operations and returns
`403 { "message": "...", "code": "FEATURE_DISABLED", "feature": "..." }` when
disabled. The override's `limits` object is stored and returned for policy
metadata; this foundation does not invent resource quotas without defined
product-specific quota semantics.

Subscriptions/plans do not exist in the current database schema. Existing
announcements are tenant-scoped and require a tenant user creator, so the
platform API exposes a read-only global directory rather than falsifying a
tenant creator. No platform settings API is claimed. These limitations are
also returned by `/api/platform/capabilities`.
