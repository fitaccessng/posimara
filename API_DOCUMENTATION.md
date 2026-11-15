# API documentation

## Base URL

Local development uses:

- Backend: http://localhost:3001
- Frontend: http://localhost:5173

## Auth

- POST `/api/auth/login`
- POST `/api/auth/register`

## Products

- GET `/api/products`
- POST `/api/products`

## Orders

- GET `/api/orders`
- POST `/api/orders`

## Payments

- POST `/api/payments/initiate`
- POST `/api/payments/verify`
- POST `/api/qr-payments/create`
- GET `/api/qr-payments/:reference`

## Refunds

- POST `/api/refunds` - create a pending refund request. Optional `returnedItems` entries (`productId`, `quantity`) record items to restock only after approval.
- GET `/api/refunds` - list refunds for the authenticated business.
- PATCH `/api/refunds/:refundId` - transition a pending refund to `approved` or `rejected`. Approval updates payment/order refund status and restocks recorded returned items transactionally.
- Refund approval currently records the internal sandbox state; it does not initiate a transfer through an external payment provider.

## Inventory and customers

- GET `/api/inventory`
- POST `/api/inventory/adjustments`
- GET `/api/customers`
- POST `/api/customers`

## Dashboard and reports

- GET `/api/dashboard`
- GET `/api/reports/sales`

## Health

- GET `/api/health`
