# Payment integration

Cash payments are recorded when an order is submitted. Card and bank-transfer payments can be manually confirmed by an authorized staff member after verifying receipt of funds; this is an audited staff attestation, not provider verification.

Hosted card/QR collection is available only through the Bachs adapter when live collection setup is verified. Payment completion requires a signed provider webhook. Paystack and Stripe are not active adapters, and the API rejects attempts to start payments with those providers. There is no simulated provider checkout or payment-success path in the running application.

## Plan purchases

New workspaces start with a suspended plan and remain unable to use plan-gated features until payment is confirmed. An owner chooses a plan from the subscription/pricing page and is sent to Bachs hosted checkout. The server creates the charge using its platform credentials; the browser redirect is not treated as proof of payment. Only a signed Bachs webhook with the expected checkout, amount, and currency marks the purchase paid and activates the selected plan. The subscription page checks the purchase status on return and shows when verification is still pending.

Configure `BACHS_ENV`, `BACHS_SECRET_KEY`, `BACHS_WEBHOOK_SECRET`, and an HTTPS `PUBLIC_APP_URL` on the server. Production requires live credentials; live checkout also remains blocked until provider checkout expiry behavior has been confirmed and `BACHS_CHECKOUT_EXPIRY_COMPATIBLE=true` is set. Never expose provider credentials to the browser or commit them to the repository. Plan purchases are one-time charges; automatic recurring renewals are not implemented.
