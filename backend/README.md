# POS.IMARA backend

The backend is an Express API backed by SQLite. Integration connector settings are
scoped to the authenticated user's business and require `settings.manage`.

## Plans and entitlements

The manually assigned monthly plans are Basic ($5: 1 branch, 500 active products,
2 active seats), Pro ($10: 3 branches, 2,000 products, 10 seats), and Business
($20: 10 branches, 10,000 products, 50 seats). New and migrated businesses use
Basic. Recurring billing and automated payment/renewal handling are not integrated.
Platform-admin plan assignment is available only in the SQLite app; PostgreSQL has
no platform-admin authentication/API and exposes no tenant-side assignment path.
Tenant endpoints enforce plan features and creation/reactivation quotas. See
`PLATFORM_ADMIN.md` for the feature matrix and authenticated admin API.

## Product variations

Product variations are business- and branch-scoped. A variation has its own product
ID, SKU, barcode, selling/cost prices, and inventory rows. Its parent product's
quantity is not changed by variation stock adjustments or sales. Existing products
remain unchanged. The additive SQLite migration 25 adds the parent/option fields;
startup applies it without rebuilding existing product data.

All routes below require a bearer access token. Listing requires `products.view`;
create, update, and delete require `products.manage`. The optional `branchId`
selects the branch whose live inventory is returned or adjusted; otherwise the
business's default branch is used. Branch permissions are enforced.

```http
GET /api/products/{productId}/variations
GET /api/products/{productId}/variations?branchId={branchId}&includeInactive=true
```

Returns an array (inactive records are omitted unless `includeInactive=true` and
the caller has `products.manage`). Each row includes the variant product fields,
`parentProductId`, `optionType` (`size`, `color`, or `pack`), `optionValue`,
branch-specific `quantity`, and `available_quantity` (`quantity - reserved`).
Price values use the same major currency units as other product API responses.

Create a variation:

```http
POST /api/products/{productId}/variations
Content-Type: application/json

{
  "optionType": "size",
  "optionValue": "Large",
  "sku": "SHIRT-L",
  "barcode": "1234567890123",
  "sellingPrice": 45.5,
  "costPrice": 22,
  "quantity": 10,
  "minStock": 2,
  "branchId": "optional-branch-id"
}
```

`sku`, `barcode`, and `minStock` are optional; unique identifiers are generated
when omitted and minimum stock defaults to the parent product's threshold. The
`201` response is the created variation object. Non-zero initial stock creates an
`inventory_movements` entry with reason `variation_initial_stock`, and creation is
recorded in the business audit log.

```http
PATCH /api/products/{productId}/variations/{variationId}
Content-Type: application/json

{"sellingPrice": 47, "quantity": 12, "branchId": "optional-branch-id"}
```

PATCH accepts any non-empty subset of `optionType`, `optionValue`, `sku`, `barcode`,
`sellingPrice`, `costPrice`, `quantity`, `minStock`, and `status` (`active` or
`inactive`), plus optional `branchId`. Quantity is the desired physical stock for
that branch, not a delta. The API records the delta as a
`variation_adjustment` inventory movement and writes an audit event. It rejects
stock below reservations for pending orders; negative/invalid quantities and
duplicate option/SKU/barcode values are rejected.

```http
DELETE /api/products/{productId}/variations/{variationId}
```

Returns `204 No Content` and deactivates the variation instead of deleting it, so
past order items and inventory history remain intact. Deactivated variants cannot
be sold and are omitted from the default list.

Variations are represented by their own product IDs in existing order contracts.
To sell one, pass the variation's `id` as an order item's `productId`:

```json
{"paymentMethod":"cash","items":[{"productId":"variation-id","quantity":2}]}
```

The existing order/payment flows then decrement or reserve the variation's
branch inventory, update its own product quantity, and write normal sale/payment
inventory movements. The parent product quantity is not decremented. As with
standard products, the POS must load the variation ID from the variations API to
use it at checkout.

## Website connectors (configuration and connection tests)

Set `INTEGRATION_ENCRYPTION_KEY` to a persistent, randomly generated 32-byte key
encoded as exactly 64 hexadecimal characters (for example, generate one with
`openssl rand -hex 32`). Keep it in the deployment secret manager; do not commit
it or rotate it without a credential migration plan. The API refuses to save
connector secrets or customer-facing bank transfer accounts if this key is missing
or invalid. Connector credentials and bank account numbers are stored as
AES-256-GCM ciphertext. Bank numbers are returned only to authenticated staff
allowed to view payments or manage settings; account numbers are never written to
audit details.

Supported `provider` values: `woocommerce`, `shopify`, and `custom`.

Configure or replace a connector with:

```http
PUT /api/integrations/{provider}
Authorization: Bearer <session-token>
Content-Type: application/json
```

WooCommerce payload:

```json
{
  "baseUrl": "https://store.example-shop.com",
  "credentials": {
    "consumerKey": "ck_...",
    "consumerSecret": "cs_...",
    "webhookSecret": "a-provider-webhook-signing-secret"
  }
}
```

Shopify payload:

```json
{
  "baseUrl": "https://store-name.myshopify.com",
  "credentials": {
    "accessToken": "shpat_...",
    "webhookSecret": "a-provider-webhook-signing-secret"
  }
}
```

Custom REST payload:

```json
{
  "baseUrl": "https://api.example-shop.com",
  "credentials": {
    "token": "a-bearer-token",
    "webhookSecret": "a-provider-webhook-signing-secret"
  }
}
```

`baseUrl` must be a public HTTPS origin with no URL credentials, path, query, or
fragment. Loopback, private, link-local, reserved, and local/test hostnames are
rejected. DNS answers are checked before each request and the validated address
is pinned for the HTTPS connection. Connection tests have an 8-second timeout,
do not follow redirects, and do not expose upstream response bodies.

Run an outbound authentication smoke test with:

```http
POST /api/integrations/{provider}/test
Authorization: Bearer <session-token>
```

`POST /api/integrations/{provider}/connect` remains an alias for the saved
connector test. The tests issue read-only GET requests:

- WooCommerce: `/wp-json/wc/v3/system_status`, using HTTP Basic auth from the
  consumer key and secret.
- Shopify: `/admin/api/2026-10/shop.json`, using `X-Shopify-Access-Token`.
- Custom: `/health`, using `Authorization: Bearer <token>`. This is the custom
  connector's required health-check contract; the endpoint must return 2xx.

Configuration returns `status: "configured"`; a successful smoke test returns
`status: "connected"`. Failed tests set status to `error` and return a sanitized
error code. `GET /api/integrations` returns only provider, status, base URL,
configuration state, update time, and the integration ID. `GET
/api/integrations/history` returns business-scoped configuration, test, and
webhook audit events.

## Website orders, mappings, and synchronization

The configured website URL is the destination for outbound catalog, stock,
order, payment, and fulfilment changes. The POS remains the source of truth for
catalog and inventory: inbound webhook product data and website stock values are
never applied to local products or inventory.

Map external product IDs to POS products using the business-scoped endpoint:

```http
PUT /api/integrations/{provider}/mappings
Authorization: ******
Content-Type: application/json

{"objectType":"product","externalId":"website-product-id","localId":"pos-product-uuid"}
```

External IDs are unique per integration and object type. `GET
/api/integrations/{provider}/mappings` lists the mappings. Mappings are not
automatically guessed from names or SKUs. Map products that already exist in the
store before running the catalogue sync; an unmapped POS product is published as
a new store listing.

Inbound order webhook endpoint:

```http
POST /api/integrations/webhooks/{provider}/{integrationId}
Content-Type: application/json
```

Provider-native authentication headers:

- WooCommerce: `X-WC-Webhook-Delivery-ID` and `X-WC-Webhook-Signature`
  (base64 HMAC-SHA256 of the exact raw body).
- Shopify: `X-Shopify-Webhook-Id` and `X-Shopify-Hmac-Sha256` (base64
  HMAC-SHA256 of the exact raw body).
- Custom: `X-Posimara-Timestamp`, `X-Posimara-Event-Id`, and
  `X-Posimara-Signature: sha256=<hex>`. The HMAC input is
  `timestamp + "." + rawBody`; timestamps are limited to five minutes.

WooCommerce and Shopify payloads must be order objects with `id` and
`line_items` containing `product_id` and positive integer `quantity`. Custom
payloads use the same fields (either directly or inside `order`), with optional
`customer.id`, `payment_status`, and `fulfilment_status`. Provider-native
financial and fulfilment status fields are recognized. Price and product
attributes are always taken from POS.IMARA, not the webhook. Integration/event
IDs and external order IDs are both deduplicated; a conflicting reuse of a
delivery ID returns `409`. Invalid mappings return `422`, and insufficient
stock returns `409` without committing the order, event receipt, or inventory
changes.

Reservation follows the existing POS payment rule: cash/paid orders decrement
on-hand stock immediately; unpaid website orders reserve stock until payment is
confirmed. On a subsequent paid webhook the reservation is converted into a
stock decrement. Failed/cancelled unpaid orders release their reservation.
Reservations are branch-scoped to the first active POS branch. Website customer
IDs, names, and email addresses are preserved on the order; customer records are
not created automatically.
Refund notifications update payment status but do not automatically add stock
back for an already committed/fulfilled order; record physical returns through
the POS inventory/returns workflow.

POS changes enqueue durable outbox events. The unref'ed worker retries at most
eight times with capped exponential backoff; attempt rows retain sanitized
error codes/statuses only. `POST /api/integrations/{provider}/sync` queues a
catalogue publish for active products. `GET /api/integrations/sync-history`
returns event states and sanitized attempt history; failed jobs may be requeued
with `POST /api/integrations/{provider}/retry-failed`. `POST
/api/integrations/{provider}/disconnect` disables new jobs, cancels pending work,
and rejects later webhooks. Managers may update an order's fulfilment through
`PATCH /api/orders/{orderId}/fulfilment`; website-origin changes are queued for
the originating connector.

WooCommerce uses REST product/order endpoints; Shopify uses REST product,
inventory-level, and order endpoints; custom connectors use bearer-authenticated
`POST`/`PUT /products`, `/orders` and `GET /health`. Product name, description,
price, SKU, barcode (where supported), image URL, availability, and inventory
are published when present. Shopify inventory is published to the first active
store location. Product variations and per-variant stock are not yet modeled.
Actual provider permissions, store-specific custom API contracts, provider-side
webhook registration, website tax/shipping/discount/refund synchronization, and
multi-location stock allocation must be configured or reconciled outside this
backend. POS tax and discounts are handled separately by the checkout policy
below. No live
provider account is used by the test suite, so authentication, provider API-version
compatibility, and real-store response behavior remain unverified without credentials.

## POS checkout and QR payment sessions

The authenticated POS catalog returns current branch-available stock. Barcode
and SKU searches are resolved against that catalog, while `POST /api/orders`
re-reads each product's price and branch inventory in a transaction. Fixed-price
products accept product IDs and quantities only. Open-market items additionally
require a `unitPrice` within the product's configured minimum and maximum; the
server enforces those bounds and calculates the order totals.

`GET /api/checkout/config` returns the business tax policy and whether the
authenticated role may discount. Save a tax policy with
`PUT /api/settings/tax`:

```json
{
  "value": {
    "enabled": true,
    "rate": 7.5,
    "mode": "exclusive",
    "label": "VAT"
  }
}
```

Tax is disabled unless a business explicitly enables it. Rates must be between
0 and 100. Exclusive tax is added to the discounted subtotal; inclusive tax is
extracted from the discounted listed price. Owner, Administrator, and Manager
roles may send an order discount (`{"type":"percent","value":10}` or
`{"type":"fixed","value":500}`); other roles are denied. The server calculates
and stores every amount in minor currency units, and the order response,
receipt, payment, and reports use those stored totals.

Owners and users with `settings.manage` can enable or disable cash, card, bank
transfer, and QR tenders for new POS orders:

```http
GET /api/settings/payment-methods
PUT /api/settings/payment-methods
Authorization: ******
Content-Type: application/json

{"cash":true,"card":true,"transfer":true,"qr":false}
```

At least one tender must remain enabled. `GET /api/checkout/config` returns the
enabled methods for the cashier UI, and `POST /api/orders` rejects a disabled
method server-side. Enabling a tender does not configure or activate a payment
provider; non-cash tenders remain pending until an audited manual confirmation
or a supported provider verifies payment.

The authenticated `GET /api/payments` ledger accepts `q`, `status`, `method`,
`limit`, and `offset` filters and returns payment records with order links and
pagination. `GET /api/payments/{reference}` returns an individual payment with
its associated order items, receipt, confirmation source, and refund history.
Refund requests and approvals continue through `/api/refunds`; a paid status
from an external card terminal or bank transfer is explicitly a staff
attestation, not provider settlement.

Receipts are created only after a sale is paid and are linked to the order and
payment reference. Authenticated `GET /api/receipts` and
`GET /api/receipts/{receiptId}` include business contact information, itemized
prices, subtotal, discount, tax, total, payment method, and transaction link.
Staff with `orders.view` can create a share link:

```http
POST /api/receipts/{receiptId}/share
```

Set `PUBLIC_APP_URL` to the public frontend origin. The response includes a
`/receipt/{token}` URL and a QR image data URL encoding that receipt link; the
link expires in 30 days. Tokens contain 256 bits of randomness; only their
SHA-256 hashes and expiration timestamps are stored. Creating a replacement
link invalidates the previous one. The public
`GET /api/public/receipts/{token}` endpoint is read-only and omits customer
identifiers. The frontend can show the QR code, print/save as PDF through the
browser, or download a standalone HTML receipt.

Refund request, approval, rejection, and history endpoints require
`refunds.manage`. Requests reserve the remaining payment amount and selected
item quantities. `amount` may be omitted when returned items are supplied; the
backend calculates the maximum from the order total and selected item
quantities. Explicit amounts support partial refunds and cannot exceed that
item-based maximum or the unreserved payment balance. Each return item can set
`restock: true`; inventory is updated only after approval and only for items
explicitly marked resalable. Requesting and resolving staff are included in the
refund record. Approval updates the internal payment/order ledger, but does not
move money through a payment provider; gateway refund execution and settlement
reconciliation are not implemented.

For QR sessions, configure `PUBLIC_APP_URL` to the app's public origin (for
local development, `http://localhost:5173`; production must use the deployed
HTTPS origin). `POST /api/orders` with `paymentMethod: "qr"` creates a pending
order and reserves stock. Then authenticated `POST /api/qr-payments/create`
creates a 15-minute session and QR image. The QR contains only a 256-bit
unguessable capability URL (`/pay/{token}`); only its SHA-256 hash is stored.
Reissuing without a provider checkout attempt invalidates prior links; once a
provider checkout has been attempted, replacement is blocked. The public
`GET /api/public/qr-payments/{token}` endpoint returns a read-only order
summary, without customer data, and cannot confirm payment. The authenticated
`GET /api/qr-payments/{reference}` endpoint lets the POS refresh the payment
state and receipt link.

## Bachs.io Connect (private beta; activation gated)

Each POS.IMARA business is provisioned with its own connected account. Checkout
uses direct charges on that account, so the merchant is merchant of record.
POS.IMARA's platform commission is **zero by default**. Set
`BACHS_PLATFORM_FEE_PERCENT` only when a commission has been
explicitly agreed and configured; a non-zero fee is sent as a decimal-string
minor-unit-derived `platform_fee`. The environment setting is server-only and
is never stored in SQLite or returned to clients.

Configure these server environment variables:

```text
BACHS_ENV=sandbox                 # sandbox or live
BACHS_SECRET_KEY=sk_sandbox_...   # sandbox key for sandbox; sk_live_... for live
BACHS_WEBHOOK_SECRET=...          # signing secret configured for the webhook
PUBLIC_APP_URL=https://pos.example.com
# BACHS_PLATFORM_FEE_PERCENT=0    # optional; default is zero
BACHS_CONNECT_PLATFORM_ACTIVE=false # live collection only; enable after Connect is active
BACHS_CHECKOUT_EXPIRY_COMPATIBLE=false # live collection only; enable after checkout expiry is contract-confirmed
```

Sandbox API requests use the documented base
`https://sandbox-api.bachs.io`; live requests use `https://api.bachs.io`.
The backend rejects an environment/key-prefix mismatch. Provider credentials
are not persisted in the database, client responses, or audit details. Signup
does not call Bachs or depend on its availability: it writes a durable,
business-scoped provisioning job. A background worker retries with capped
backoff and stable business-specific `Idempotency-Key`; an owner can inspect
status and queue a retry:

The PostgreSQL API now writes the same durable, business-scoped queue row in
the signup transaction and runs the retrying worker when the PostgreSQL server
starts. Its owner-only `GET /api/bachs/account`,
`POST /api/payments/bachs/provisioning/retry`, and onboarding-link routes cover
account setup only. PostgreSQL does not yet process signed Bachs webhooks, so
onboarding/capability confirmation, live collection readiness, and payout
operations are not available there. The asynchronous account-create response
never enables collection by itself.

The Bachs API key needs `connected_accounts:write` for provisioning, plus
`balance:read`, `payments:read`, `payouts:read`, and `payouts:write` for the
account views and withdrawals. Account creation uses the documented
direct-merchant setup: `contact_email`,
`display_name`, `country: "NG"`, `entity_type: "company"`, and nested requests
for `merchant.capabilities.ngn_card_collection` and
`merchant.capabilities.bank_transfer`, plus
`recipient.capabilities.payouts`. The connected-account ID is read from the
documented top-level `id` response field. Signed `account.updated` and
`capability.updated` Connect webhooks update onboarding and capability state;
account creation response values alone do not confirm collection readiness.

```http
GET  /api/bachs/account
POST /api/bachs/onboarding-link
GET  /api/bachs/balance
GET  /api/bachs/transactions
GET  /api/bachs/payout-destinations
GET  /api/payments/bachs/payout-readiness
POST /api/bachs/payouts
GET  /api/bachs/payout-requests/{requestId}

# Compatibility aliases:
GET  /api/payments/bachs/status
POST /api/payments/bachs/provisioning/retry
POST /api/payments/bachs/onboarding-link
```

These endpoints are authenticated and owner-only. `GET /api/bachs/account`
returns:

```json
{
  "configured": true,
  "provisioningStatus": "active",
  "accountStatus": "active",
  "accountId": "acct_...",
  "collectionReady": false,
  "payoutsReady": false,
  "merchantCapabilities": {
    "ngn_card_collection": {"status":"unconfirmed","confirmed":false},
    "bank_transfer": {"status":"unconfirmed","confirmed":false}
  },
  "onboardingRequired": true,
  "message": "..."
}
```

`accountId` is `null` until created. A signed `account.updated` event records
`in_progress` or `submitted` from `data.outstanding`. An empty list means the
requirements were submitted, not that collection is active. Only a signed
`capability.updated` event with `data.capability: "ngn_card_collection"` and
`data.status: "active"` confirms Nigerian card collection; a later restricted
event disables it again. The hosted onboarding return URL is only a cue and does
not update status. `POST /api/bachs/onboarding-link` uses
`type: "onboarding"` and accepts `{}`; it returns
`{"url":"https://...","expiresAt":"..."}` when the provider includes an expiry.

`GET /api/payments/providers` reports Bachs `merchantCapabilities` as
`{capability: {status, confirmed}}` and `activeMerchantCapabilities` as the
capability names confirmed active by signed Connect events. A requested or
pending capability is not listed as active. `ngn_card_collection` remains the
collection-readiness gate; an active `bank_transfer` capability is reported
factually so the hosted Bachs checkout can offer that rail when Bachs makes it
eligible. POS cash, card, and manual external bank-transfer flows remain
separate payment options and are not evidence of Bachs capability availability.
The hosted checkout itself remains authoritative for which provider rails it
offers.

The owner-only balance route calls `GET /v1/balances` with `X-Account-Id` and
returns decimal strings without converting to floating-point amounts:

```json
{
  "accountId": "acct_...",
  "balances": [
    {"currency":"NGN","availableBalance":"482500.00","pendingBalance":"125000.00"}
  ],
  "totalBalanceUsd":"1620.45",
  "pendingSettlementsByDay":[{"date":"2026-11-12","currency":"NGN","total":"125000.00"}],
  "currency":"NGN",
  "available":"482500.00",
  "pending":"125000.00",
  "canWithdraw":true,
  "payoutBlocker":null
}
```

`canWithdraw` is true only when the signed payout capability and safe key
environment are ready, the selected business currency has a positive available
balance, and the first destination page contains a usable destination in that
currency. The destination list remains the source of truth for owner selection;
every payout rechecks the selected destination immediately before submission.

`GET /api/bachs/transactions?limit=20&offset=0` calls the documented,
account-scoped `GET /v1/payments`; it returns a recent-activity array with only
`id`, `reference`, `status`, `amount`, `currency`, and `createdAt` (no customer
details). `GET /api/bachs/payout-destinations?limit=100&offset=0` lists the
connected account's destinations and returns:

```json
{
  "accountId":"acct_...",
  "destinations":[{
    "id":"pd_...",
    "name":"Business current account",
    "type":"bank_account",
    "currency":"NGN",
    "status":"approved",
    "isUsable":true,
    "isDefault":false,
    "accountName":"Bachs Shop Limited",
    "accountNumberLast4":"6789",
    "bankName":"Example Bank",
    "statusReason":null
  }],
  "pagination":{"total":1,"limit":100,"offset":0,"returned":1,"hasMore":false}
}
```

The UI must let the owner select a destination; POS.IMARA does not infer a
default or create destinations. Full bank/account numbers are never returned.
Before every withdrawal the server re-fetches the account-scoped list and
requires the selected destination's `is_usable: true`.
`GET /api/payments/bachs/payout-readiness` returns
`{"available":true,"environment":"sandbox","recipientPayoutCapability":{"status":"active","confirmed":true},"destinationSelectionRequired":true,"confirmationRequired":true,"blocker":null}` when the capability and environment are ready; it does not select a destination for the owner.

Payouts require a signed `capability.updated` event confirming `payouts` is
`active`. Live keys are accepted for payout only in production; non-production
processes are restricted to sandbox keys. The strict owner-only request is:

```http
POST /api/bachs/payouts
Content-Type: application/json

{"requestId":"<new UUID per confirmed withdrawal>","destinationId":"pd_...","amount":"1250.00","confirm":true}
```

`amount` is an exact decimal string at the destination currency's precision
(supported ISO currencies only); cross-currency payouts/quotes are not enabled.
The provider debits its fee on top of the amount. Same-currency payout creation
does not provide a pre-debit quote, so POS.IMARA checks that the amount itself
does not exceed the current available balance and validates the provider's
returned `fee` and `total_debited` when present, including that the total does
not exceed the preflight available balance. `fee` and `totalDebited` are `null`
when Bachs does not return them. The result includes:
`requestId`, `id`, `status`, `requestStatus`, `amount`, `currency`,
`sourceCurrency`, `availableBalanceAtRequest`, `fee`, `totalDebited`,
`destinationId`, and `reference`. Amounts and fees remain decimal strings.

The server persists the intent, unique provider idempotency key, and reference
before sending `POST /v1/payouts`. Repeating the same `requestId` and body does
not submit another payout; reusing it for different details returns `409`.
On a timeout or 5xx, the backend makes only a read-only reconciliation request
to `GET /v1/payouts?reference=...`; it never resubmits automatically. An
uncertain result is `202` with `requestStatus: "unknown"` and
`reconciliationRequired: true`. `GET
/api/bachs/payout-requests/{requestId}` checks the same unique reference and
refreshes known payout IDs. If the provider cannot establish the result, the
request remains unknown; do not create a replacement withdrawal until the
original outcome is resolved.

The onboarding link is requested from the documented
`POST /v1/accounts/{account_id}/account-links` endpoint. A connected account
being created does not mean onboarding, capabilities, or live payments are
approved. Collection is enabled only when the server config, account, public
return origin, webhook secret, and explicit `ngn_card_collection` capability
confirmed by a signed capability event all pass the readiness gate.
`GET /api/payments/providers` reports that gate without exposing credentials.
Plan checkout is charged to the POS.IMARA platform account: the backend uses its
platform API key and intentionally omits `X-Account-Id`. It does not depend on a
tenant's connected account or collection capability. The subscription page checks
`GET /api/business/subscription/checkout-readiness` before enabling payment;
readiness requires valid Bachs credentials, a webhook secret, and `PUBLIC_APP_URL`.
Live plan checkout additionally requires
`BACHS_CHECKOUT_EXPIRY_COMPATIBLE=true` after Bachs confirms reliable per-checkout
expiry. `BACHS_CONNECT_PLATFORM_ACTIVE` is a separate gate for tenant Connect
collection, not platform plan purchases. Do not enable gates just to suppress a
503 response. The current plan purchase is a one-time platform charge that
activates the chosen entitlement only after a signed, amount-matched webhook. It
does not create an automatically renewing Bachs subscription; recurring billing
requires recurring catalog products and renewal/cancellation handling, which are
not implemented.

For an eligible pending QR order, `POST /api/qr-payments/create` creates the
provider-hosted session using `POST /v1/checkout-sessions`, `X-Account-Id:
acct_...`, and a stable QR-session idempotency key. Per the Checkout guide, the
raw order price is sent as `pricing: {"amount":"...","currency":"NGN"}` (not
top-level amount/currency), and the POS payment reference uses `reference`;
metadata retains order/payment/QR-session IDs. The amount is a decimal string
derived only from the order's integer minor-unit total. The
customer-visible QR remains a random 256-bit capability URL; only its hash is
stored. The public QR lookup remains read-only and PII-free and exposes only the
hosted checkout URL for that exact active session. Redirects and cashier polling
never confirm payment. Responses use the documented `checkout_id`,
`checkout_url`, and `expires_at` fields. Local QR expiry does not cancel the
pending payment. If a hosted checkout may still accept payment, reissue is
blocked and the existing payment remains pending. Reissue is permitted only
when the expiry gate is enabled and that checkout's recorded provider expiry
has passed; the old session is then superseded and late webhooks cannot complete
it. An indeterminate create timeout or missing expiry remains blocked because
the provider may still collect.
The authenticated create response, authenticated `GET
/api/qr-payments/{reference}` status response, and public QR summary expose
`checkoutUrl` and `collectionAvailable` only when `BACHS_ENV=live`, the matching
`sk_live_` key and webhook secret are configured, the active capability was
confirmed by a signed Connect event, and both `BACHS_CONNECT_PLATFORM_ACTIVE`
and `BACHS_CHECKOUT_EXPIRY_COMPATIBLE` are explicitly true. Otherwise the URL
is `null` and availability is `false`; sandbox checkout URLs are never exposed
to the QR UI.

The authenticated `POST /api/payments/initiate` also accepts
`{"orderId":"...","method":"card","provider":"bachs"}` (or `method:"qr"`) for
pending POS-origin orders when live Bachs collection is ready. It uses that same
business's connected account, exact stored order total, provider checkout ID,
stable idempotency key, signed webhook mapping, reserved-stock completion, and
receipt transaction. Success is `201` with `orderId`, `paymentReference`,
`amount`, `status`, `provider`, `checkoutUrl`, `collectionAvailable`, and
`expiresAt`. `GET /api/payments/{paymentReference}` returns authenticated
payment status and checkout availability.

Bachs initiation explicitly rejects cash (physical cash cannot be provider
settled), and does not enable transfer or USSD collection. Existing manual
card/transfer confirmation remains an audited staff attestation, not a Bachs
payment. Bachs initiation also rejects website-origin orders: their original
store checkout may still be active, and this backend cannot safely cancel or
replace it. WooCommerce/Shopify/custom signed order webhooks may report a
website payment as paid according to that store's provider; that state is not a
Bachs connected-account settlement. Website checkout routing to Bachs remains
an external integration gap and must be designed with the store connector
before enabling it.

Subscribe the Bachs endpoint to the `account.updated`, `capability.updated`,
`checkout.completed`, and `collection.succeeded` events with `event_source:
"connect"` (or `all`) and deliver them to either
`POST /api/webhooks/bachs` or `POST /api/payments/bachs/webhook`. The handler
verifies `X-Bachs-Signature-V2` (`t=...,v1=...`, including multiple `v1`
signatures) or legacy `X-Bachs-Timestamp` / `X-Bachs-Signature` with
HMAC-SHA256 over `timestamp + "." + exact_raw_body`, timing-safe comparison,
and a five-minute timestamp window. Event IDs are deduplicated; reused IDs with
different bodies, wrong connected accounts, checkout IDs, amounts, or currencies
are rejected. `checkout.completed` completes payment only when the matching checkout has
`payment_status=paid`; `collection.succeeded` is also an accepted success event.
Either event may arrive first or be delivered without the other; both are
independently validated against the connected account, exact checkout mapping,
amount, and currency before payment completion.
Only then does one SQLite transaction mark payment/order paid, consume reserved
stock, add an inventory movement, complete the QR session, and create one
receipt. The old `/api/payments/verify` endpoint remains test-only.

Balance, payment-list, destination-list, and payout calls use the documented
account-scoped provider APIs. Payout is an irreversible debit with no cancel
endpoint: it remains gated on a signed active recipient `payouts` capability,
a fresh usable account-owned destination, explicit owner confirmation, exact
amount validation, available-balance preflight, and durable unique
idempotency/reconciliation state. In particular, Nigerian card collection
(`ngn_card_collection`) and recipient payouts are separate capabilities; neither
is inferred from account creation.

Bachs describes the service as private beta. Account creation, account links,
direct charges, raw checkout pricing, checkout response fields, and Connect
event shapes follow the current published guides. Live account/capability
approval and confirmation of reliable provider checkout expiry/cancellation
remain external blockers. Keep both live collection gates false until verified. A provider
checkout can remain payable after the local 15-minute QR expires; the backend
keeps its payment pending and blocks replacement until that provider checkout
is confirmed expired.

## Tests

Run the backend tests with:

```sh
npm test --prefix backend
```

Integration test cases inject DNS and outbound transport dependencies; they do
not contact external providers. Bachs tests also mock account provisioning,
hosted checkout, signed Connect account/capability updates, event ordering,
deduplication, default-off live gates, expiry-gated QR reissue and stale-webhook
rejection, and payout gating; no real Bachs account or secret is used.

## Catalog, inventory, purchases, returns, and reports

- `POST /api/products` keeps the camelCase `{ name, sellingPrice, costPrice,
  quantity, minStock? }` contract and also accepts `selling_price`/`price`,
  `cost_price`/`cost`, `initialStock`/`initial_stock`/`stock`, and `min_stock`.
  Numeric strings from form-based catalog clients are normalized before validation.
  Set `openMarket: true` with `minimumPrice` and `maximumPrice` to allow a
  checkout price between those bounds. Product image uploads accept PNG, JPEG,
  or WebP files up to 512 KB.
- `POST /api/inventory/adjustments` accepts `{ productId, branchId?, quantity,
  reason? }`, where `quantity` is a signed delta. `quantityDelta` and `change` are
  accepted aliases. A successful adjustment updates branch inventory and the catalog
  total, writes an inventory movement, and records an audit event transactionally.
- `POST /api/inventory/damaged` accepts `{ productId, branchId?, quantity, reason? }`
  with positive damaged-unit `quantity`; it subtracts stock and creates a durable
  `damaged_stock` movement and `inventory.damaged` audit event.
  `GET /api/inventory/damaged?branchId=...&limit=100` lists damage movements
  (limit 1–200). These routes require authentication and enforce business and branch
  access plus the appropriate inventory permission.
- Inventory route contracts (all require `Authorization: Bearer <token>`):
  - `GET /api/inventory/history?productId=...&branchId=...&limit=100&before=...`
    requires `inventory.view`; all query fields are optional. `limit` is 1–200
    (default 100), and `before` is an exclusive `created_at` timestamp cursor.
    Response is an array of movement objects:
    `{ id, business_id, product_id, branch_id, change, reason, note, created_by,
    created_at, product_name, actor_name, branch_name }`. `change` is signed;
    damage movements have `reason: "damaged_stock"` and `note` containing the
    submitted damage description.
  - `GET /api/inventory/damaged?branchId=...&limit=100` requires `inventory.view`
    and returns the same movement object shape, filtered to `damaged_stock`.
    `branchId` is optional and `limit` is 1–200 (default 100).
  - `POST /api/inventory/damaged` requires `inventory.adjust` and accepts
    `{ productId, branchId?, quantity, reason? }`; `quantity` is a positive integer
    count to remove and `reason` defaults to `"damaged stock"`. A successful
    response is HTTP 201:
    `{ message: "Damaged stock recorded", productId, branchId, quantity,
    damagedQuantity }`, where `quantity` is the resulting on-hand stock.
  - There is no `/api/inventory/returns` route. Returns use the existing
    order/refund workflow at `POST /api/returns`, `GET /api/returns`, and
    `PATCH /api/returns/:refundId` (also available under `/api/refunds`).
    These routes require `refunds.manage`. POST accepts
    `{ orderId, paymentId?, reason?, amount?, returnedItems? }`; `amount` is a
    positive decimal money amount, and each `returnedItems` entry is
    `{ productId, quantity, restock? }`. Amount may be omitted when returned
    items determine it; it is required when no items are included. POST returns
    HTTP 201 with a return object:
    `{ id, business_id, order_id, payment_id, amount, reason, status,
    created_at, updated_at, requested_by, resolved_by, order_number,
    payment_reference, requested_by_name, resolved_by_name, returnedItems }`.
    `returnedItems` entries are `{ productId, productName, quantity, restock }`.
    GET returns an array of the same objects. PATCH accepts
    `{ status: "approved" | "rejected" }` and returns the updated object.
    Approval applies restocking only to items marked `restock: true`.
- `GET /api/purchases/:purchaseId` returns the complete purchase header and `items`
  array with product identifiers/names, ordered and received quantities, and unit
  costs. Item properties are available in the established snake_case and camelCase
  forms.
- `/api/returns` aliases the existing persisted refund workflow:
  `POST /api/returns` accepts `{ orderId, paymentId?, reason?, amount?,
  returnedItems? }`, with return entries `{ productId, quantity, restock? }`.
  The request remains pending until `PATCH /api/returns/:refundId` with
  `{ status: "approved" | "rejected" }`. Restocking, order/payment state changes,
  and audit records are persisted together. `/api/refunds` remains supported.
- `GET /api/reports/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD&branchId=...&productId=...&staffId=...`
  is the composite, live report. All filters are optional; the default period is
  the last 30 calendar days through today, and the maximum range is 366 days.
  The response shape is:

  ```json
  {
    "currency": "NGN",
    "period": { "from": "2026-01-01", "to": "2026-01-30" },
    "filters": {
      "branches": [{ "id": "branch-id", "name": "Main", "is_active": 1 }],
      "products": [{ "id": "product-id", "name": "Item", "sku": "SKU-1" }],
      "staff": [{ "id": "user-id", "name": "Cashier" }]
    },
    "summary": {
      "gross_sales": 0, "transaction_count": 0, "pending_count": 0,
      "cancelled_count": 0, "approved_refunds": 0, "net_revenue": 0,
      "average_transaction": 0, "cost_of_goods": 0, "gross_profit": 0,
      "expenses": 0, "net_profit": 0
    },
    "daily": [{ "day": "2026-01-01", "gross_sales": 0, "refunds": 0,
      "net_sales": 0, "transactions": 0 }],
    "products": [{ "product_id": "product-id", "name": "Item", "sku": "SKU-1",
      "cost_price": 0, "sold_count": 0, "revenue": 0, "cost_of_goods": 0,
      "last_sold_at": null, "gross_profit": 0 }],
    "inventory": { "units": 0, "reserved_units": 0, "available_units": 0,
      "value_at_cost": 0, "low_stock_lines": 0, "rows": [] },
    "payments": [{ "method": "cash", "status": "paid", "count": 0, "amount": 0 }],
    "branches": [{ "branch_id": "branch-id", "name": "Main",
      "transaction_count": 0, "gross_sales": 0 }],
    "staff": [{ "staff_id": "user-id", "staff_name": "Cashier",
      "transaction_count": 0, "gross_sales": 0 }],
    "refunds": [{ "status": "approved", "count": 0, "amount": 0 }],
    "transactions": [],
    "transactions_truncated": false
  }
  ```

  Money values are decimal numbers in the business currency. `transactions` rows
  contain `id`, `order_number`, `created_at`, `source`, `payment_status`,
  `fulfilment_status`, `total`, `branch_name`, `staff_name`, `customer_name`,
  `approved_refunds`, and `net_total`; the collection is capped at 1,000.

- `GET /api/reports/sales` (alias `/api/reports/revenue`) returns a daily sales
  collection. Optional `from`, `to`, `branchId`, `productId`, and `staffId`
  filters use the same validation and business/branch scoping as analytics. It
  defaults to the last seven calendar days and returns one row per day:
  `[{ "day": "2026-01-01", "revenue": 0, "refunds": 0, "orders": 0,
  "netRevenue": 0 }]`. Money values are decimal numbers.

- Distinct report endpoints return live JSON with the following shapes:
  - `/api/reports/profit-and-loss` (alias `/api/reports/profit-loss`):
    `{ revenue, refunds, netRevenue, costOfGoods, expenses, grossProfit, netProfit }`.
  - `/api/reports/products` (aliases `/api/reports/best-selling-products`,
    `/api/reports/best-sellers`): array of
    `{ product_id, name, sold_count, revenue }`.
  - `/api/reports/payments`: array of
    `{ method, provider, status, count, total }`.
  - `/api/reports/cashiers` (alias `/api/reports/cashier-performance`): array of
    `{ cashier_id, cashier_name, order_count, sales }`.
  - `/api/reports/branches` (alias `/api/reports/branch-performance`): array of
    `{ branch_id, name, order_count, sales }`.
  - `/api/reports/inventory`: array of
    `{ product_id, name, branch_id, branch_name, quantity, reserved, min_stock }`.
  - `/api/reports/refunds`: array of `{ status, count, total }`.
  - `/api/reports/expenses`: array of `{ day, category, total, count }`.

All `/api/reports/*` endpoints require authentication and `reports.view`, and
their data is constrained to the authenticated user's business. The analytics
and sales endpoints also enforce branch access for scoped staff accounts.

## Public API keys

API-key management requires `settings.manage`; Manager, Administrator, and
Owner roles currently have this permission. Operations are rate limited. Keys
inherit the creator's current role, permissions, business and branch access.
The creator alone can list and revoke their own keys. Role changes and account
deactivation revoke keys. Permission-map and credential-version changes
invalidate keys on next use or list request. Branch assignments are read live.

- `POST /api/developer-keys` accepts `{ "name": "Warehouse integration" }`.
  Name is required (2–100 characters). HTTP 201 reveals the raw secret once:
  ```json
  {
    "key": {
      "id": "key-id",
      "name": "Warehouse integration",
      "prefix": "pim_live_abcdefgh",
      "createdAt": "timestamp"
    },
    "secret": "pim_live_abcdefgh..."
  }
  ```
- `GET /api/developer-keys` returns only the caller's key metadata:
  ```json
  {
    "keys": [{
      "id": "key-id",
      "name": "Warehouse integration",
      "prefix": "pim_live_abcdefgh",
      "createdAt": "timestamp",
      "lastUsedAt": null,
      "revokedAt": null
    }]
  }
  ```
  `revokedAt` is omitted until revoked. List and revoke responses never contain
  the secret or its hash.
- `DELETE /api/developer-keys/:id` revokes a caller-owned key and returns
  `{ "message": "API key revoked" }`. Unknown, other-business, or other-creator
  IDs return 404. Repeated revocation is idempotent.

`/api/api-keys` and `POST /api/api-keys/:keyId/revoke` remain compatibility
aliases with the same permissions, creator-only scope, and response contracts.
Keys expire after 90 days. They contain 256 bits of random entropy; only their
SHA-256 hashes are stored. Secrets are not written to audit details, list
responses, or request logs. Send secrets in the bearer authorization header,
never in a URL. Keys use the existing authentication and permission pipeline.
