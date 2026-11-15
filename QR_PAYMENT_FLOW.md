# QR payment flow

1. Create an order.
2. Generate a QR payment reference.
3. Backend records the pending order payment status.
4. QR payload is returned as a data URL.
5. The customer or cashier can validate the reference and mark a payment as successful via `/api/payments/verify`.

This scaffold is designed to be extended to a real gateway integration.
