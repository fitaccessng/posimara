# Database schema

The development database is SQLite and is created at `backend/data/posimara.db`.

Core tables include:

- businesses
- users
- branches
- categories
- products
- customers
- orders
- order_items
- payments
- refunds
- refund_items
- receipts
- inventory
- inventory_movements

The database schema and migrations are initialized in `backend/server.js`. Initialization does not insert business data; registration creates the first business, owner, and branch. No seed script is provided.
