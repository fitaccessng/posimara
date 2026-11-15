# Inventory system

Inventory is modeled in SQLite via `products` and `inventory` tables. Sales lower the available quantity and record inventory movement reasons. Adjustments can be created through `/api/inventory/adjustments`.

The stock model supports low-stock monitoring and inventory reconciliation for future multi-branch use.
