# Payment integration

Cash payments are recorded when an order is submitted. Card and bank-transfer payments can be manually confirmed by an authorized staff member after verifying receipt of funds; this is an audited staff attestation, not provider verification.

Hosted card/QR collection is available only through the Bachs adapter when live collection setup is verified. Payment completion requires a signed provider webhook. Paystack and Stripe are not active adapters, and the API rejects attempts to start payments with those providers. There is no simulated provider checkout or payment-success path in the running application.
