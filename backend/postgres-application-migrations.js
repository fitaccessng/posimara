'use strict';

const { PLAN_CATALOG } = require('./plan-catalog');

const APPLICATION_MIGRATIONS = [
  {
    version: 1,
    name: 'auth-business-foundation',
    async up(tx) {
      await tx.query(`
        CREATE TABLE businesses (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT,
          phone TEXT NOT NULL DEFAULT '',
          address TEXT NOT NULL DEFAULT '',
          currency TEXT NOT NULL DEFAULT 'NGN',
          timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
          logo_data_url TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          name TEXT NOT NULL,
          email TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'Owner',
          status TEXT NOT NULL DEFAULT 'active',
          auth_version INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query('CREATE UNIQUE INDEX users_email_lower_unique ON users (lower(email))');
      await tx.query(`
        CREATE TABLE branches (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          name TEXT NOT NULL,
          address TEXT,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(`
        CREATE TABLE staff_members (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          user_id TEXT NOT NULL REFERENCES users(id),
          role TEXT NOT NULL DEFAULT 'Cashier',
          status TEXT NOT NULL DEFAULT 'active',
          created_by TEXT REFERENCES users(id),
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (business_id, user_id)
        )
      `);
      await tx.query(`
        CREATE TABLE audit_logs (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          actor_id TEXT REFERENCES users(id),
          action TEXT NOT NULL,
          details JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(
        'CREATE INDEX audit_logs_business_created_idx ON audit_logs (business_id, created_at DESC)',
      );
    },
  },
  {
    version: 2,
    name: 'catalog-branches-inventory-orders',
    async up(tx) {
      await tx.query("ALTER TABLE branches ADD COLUMN IF NOT EXISTS contact_name TEXT NOT NULL DEFAULT ''");
      await tx.query("ALTER TABLE branches ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT ''");
      await tx.query("ALTER TABLE branches ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT ''");
      await tx.query("ALTER TABLE staff_members ADD COLUMN IF NOT EXISTS branch_scope_enabled BOOLEAN NOT NULL DEFAULT FALSE");
      await tx.query(`
        CREATE TABLE staff_branch_assignments (
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (user_id, branch_id)
        )
      `);
      await tx.query(`
        CREATE TABLE categories (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query('CREATE UNIQUE INDEX categories_business_name_lower_unique ON categories (business_id, lower(name))');
      await tx.query(`
        CREATE TABLE products (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          branch_id TEXT REFERENCES branches(id),
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          sku TEXT NOT NULL,
          barcode TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'General',
          image TEXT NOT NULL DEFAULT '',
          selling_price BIGINT NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
          cost_price BIGINT NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
          quantity BIGINT NOT NULL DEFAULT 0 CHECK (quantity >= 0),
          min_stock BIGINT NOT NULL DEFAULT 5 CHECK (min_stock >= 0),
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query("CREATE UNIQUE INDEX products_business_sku_lower_unique ON products (business_id, lower(sku)) WHERE sku <> ''");
      await tx.query("CREATE UNIQUE INDEX products_business_barcode_unique ON products (business_id, barcode) WHERE barcode <> ''");
      await tx.query('CREATE INDEX products_business_name_idx ON products (business_id, name)');
      await tx.query(`
        CREATE TABLE inventory (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          product_id TEXT NOT NULL REFERENCES products(id),
          branch_id TEXT REFERENCES branches(id),
          quantity BIGINT NOT NULL DEFAULT 0 CHECK (quantity >= 0),
          reserved BIGINT NOT NULL DEFAULT 0 CHECK (reserved >= 0),
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (business_id, product_id, branch_id)
        )
      `);
      await tx.query(`
        CREATE TABLE inventory_movements (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          product_id TEXT NOT NULL REFERENCES products(id),
          branch_id TEXT REFERENCES branches(id),
          change BIGINT NOT NULL,
          reason TEXT,
          created_by TEXT REFERENCES users(id),
          note TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(`
        CREATE TABLE customers (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          phone TEXT,
          email TEXT,
          address TEXT,
          notes TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(`
        CREATE TABLE orders (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          branch_id TEXT REFERENCES branches(id),
          cashier_id TEXT REFERENCES users(id),
          customer_id TEXT REFERENCES customers(id),
          order_number TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'pos',
          subtotal BIGINT NOT NULL DEFAULT 0,
          discount BIGINT NOT NULL DEFAULT 0,
          tax BIGINT NOT NULL DEFAULT 0,
          total BIGINT NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'pending',
          fulfilment_status TEXT NOT NULL DEFAULT 'pending',
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(`
        CREATE TABLE order_items (
          id TEXT PRIMARY KEY,
          order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          product_id TEXT NOT NULL REFERENCES products(id),
          product_name TEXT NOT NULL,
          quantity BIGINT NOT NULL CHECK (quantity > 0),
          unit_price BIGINT NOT NULL,
          total BIGINT NOT NULL,
          unit_cost BIGINT NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(`
        CREATE TABLE payments (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          order_id TEXT NOT NULL REFERENCES orders(id),
          reference TEXT NOT NULL UNIQUE,
          provider TEXT NOT NULL DEFAULT 'manual',
          method TEXT NOT NULL,
          amount BIGINT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          external_reference TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(`
        CREATE TABLE receipts (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          order_id TEXT NOT NULL REFERENCES orders(id),
          receipt_number TEXT NOT NULL,
          payment_reference TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query('CREATE INDEX orders_business_created_idx ON orders (business_id, created_at DESC)');
      await tx.query('CREATE INDEX inventory_business_branch_idx ON inventory (business_id, branch_id)');
      await tx.query('CREATE INDEX inventory_movements_product_created_idx ON inventory_movements (business_id, product_id, created_at DESC)');
      await tx.query('CREATE INDEX order_items_order_idx ON order_items (order_id)');
    },
  },
  {
    version: 3,
    name: 'settings-suppliers-purchases-refunds',
    async up(tx) {
      await tx.query(`
        CREATE TABLE business_settings (
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          setting_key TEXT NOT NULL,
          setting_value JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (business_id, setting_key)
        )
      `);
      await tx.query(`
        CREATE TABLE suppliers (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          contact_name TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '',
          phone TEXT NOT NULL DEFAULT '',
          address TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query('CREATE UNIQUE INDEX suppliers_business_name_lower_unique ON suppliers (business_id,lower(name))');
      await tx.query(`
        CREATE TABLE purchases (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          supplier_id TEXT NOT NULL REFERENCES suppliers(id),
          branch_id TEXT NOT NULL REFERENCES branches(id),
          status TEXT NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered','received')),
          total_cost BIGINT NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
          notes TEXT NOT NULL DEFAULT '',
          created_by TEXT REFERENCES users(id),
          received_by TEXT REFERENCES users(id),
          received_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(`
        CREATE TABLE purchase_items (
          id TEXT PRIMARY KEY,
          purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
          product_id TEXT NOT NULL REFERENCES products(id),
          product_name TEXT NOT NULL,
          quantity BIGINT NOT NULL CHECK (quantity > 0),
          received_quantity BIGINT NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
          unit_cost BIGINT NOT NULL CHECK (unit_cost >= 0),
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (purchase_id,product_id),
          CHECK (received_quantity <= quantity)
        )
      `);
      await tx.query('CREATE INDEX purchases_business_created_idx ON purchases (business_id,created_at DESC)');
      await tx.query(`
        CREATE TABLE refunds (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          order_id TEXT NOT NULL REFERENCES orders(id),
          payment_id TEXT REFERENCES payments(id),
          amount BIGINT NOT NULL DEFAULT 0 CHECK (amount >= 0),
          reason TEXT,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
          requested_by TEXT REFERENCES users(id),
          resolved_by TEXT REFERENCES users(id),
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(`
        CREATE TABLE refund_items (
          id TEXT PRIMARY KEY,
          refund_id TEXT NOT NULL REFERENCES refunds(id) ON DELETE CASCADE,
          product_id TEXT NOT NULL REFERENCES products(id),
          quantity BIGINT NOT NULL CHECK (quantity > 0),
          restock BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (refund_id,product_id)
        )
      `);
      await tx.query('CREATE INDEX refunds_business_created_idx ON refunds (business_id,created_at DESC)');
    },
  },
  {
    version: 4,
    name: 'customer-payment-refund-query-indexes',
    async up(tx) {
      await tx.query('CREATE INDEX customers_business_created_idx ON customers (business_id,created_at DESC)');
      await tx.query('CREATE INDEX orders_customer_created_idx ON orders (business_id,customer_id,created_at DESC)');
      await tx.query('CREATE INDEX payments_business_created_idx ON payments (business_id,created_at DESC)');
      await tx.query('CREATE INDEX payments_order_created_idx ON payments (business_id,order_id,created_at DESC)');
      await tx.query('CREATE INDEX refunds_payment_status_idx ON refunds (payment_id,status)');
      await tx.query('CREATE INDEX refund_items_refund_product_idx ON refund_items (refund_id,product_id)');
      await tx.query('CREATE INDEX inventory_movements_business_reason_created_idx ON inventory_movements (business_id,reason,created_at DESC)');
    },
  },
  {
    version: 5,
    name: 'encrypted-transfer-destinations-and-webhook-idempotency',
    async up(tx) {
      await tx.query(`
        CREATE TABLE business_bank_accounts (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          bank_name TEXT NOT NULL,
          account_name TEXT NOT NULL,
          account_number_encrypted TEXT NOT NULL,
          account_number_last4 TEXT NOT NULL CHECK (account_number_last4 ~ '^[0-9]{4}$'),
          currency TEXT NOT NULL DEFAULT 'NGN' CHECK (currency ~ '^[A-Z]{3}$'),
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query('CREATE INDEX business_bank_accounts_business_created_idx ON business_bank_accounts (business_id,created_at DESC)');
      await tx.query(`
        CREATE TABLE payment_webhook_events (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          provider TEXT NOT NULL,
          event_id TEXT NOT NULL,
          payload_hash CHAR(64) NOT NULL,
          payment_id TEXT NOT NULL REFERENCES payments(id),
          received_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          processed_at TIMESTAMPTZ,
          UNIQUE (business_id,provider,event_id)
        )
      `);
      await tx.query('CREATE INDEX payment_webhook_events_payment_idx ON payment_webhook_events (payment_id,received_at DESC)');
    },
  },
  {
    version: 6,
    name: 'transfer-destination-updated-timestamp',
    async up(tx) {
      await tx.query(
        'ALTER TABLE business_bank_accounts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP',
      );
    },
  },
  {
    version: 7,
    name: 'full-sqlite-application-data-schema',
    async up(tx) {
      await tx.query(`
        CREATE TABLE receipt_settings (
          business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
          business_name TEXT NOT NULL DEFAULT '',
          address TEXT NOT NULL DEFAULT '',
          phone TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '',
          header TEXT NOT NULL DEFAULT '',
          footer TEXT NOT NULL DEFAULT '',
          show_tax BOOLEAN NOT NULL DEFAULT TRUE,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(`
        CREATE TABLE expenses (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          branch_id TEXT REFERENCES branches(id),
          created_by TEXT REFERENCES users(id),
          description TEXT NOT NULL,
          category TEXT NOT NULL,
          amount BIGINT NOT NULL CHECK (amount > 0),
          expense_date DATE NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query('CREATE INDEX idx_expenses_business_date ON expenses (business_id,expense_date)');
      await tx.query(`
        CREATE TABLE stock_transfers (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          product_id TEXT NOT NULL REFERENCES products(id),
          from_branch_id TEXT NOT NULL REFERENCES branches(id),
          to_branch_id TEXT NOT NULL REFERENCES branches(id),
          quantity BIGINT NOT NULL CHECK (quantity > 0),
          status TEXT NOT NULL DEFAULT 'completed',
          note TEXT NOT NULL DEFAULT '',
          created_by TEXT REFERENCES users(id),
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(`
        CREATE TABLE offline_sync_events (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          user_id TEXT NOT NULL REFERENCES users(id),
          client_id TEXT NOT NULL,
          payload_hash TEXT NOT NULL,
          response_json TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (business_id,user_id,client_id)
        )
      `);
      await tx.query(`
        CREATE TABLE integrations (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          provider TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'disconnected',
          metadata TEXT NOT NULL DEFAULT '{}',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          credentials_encrypted TEXT,
          UNIQUE (business_id,provider)
        )
      `);
      await tx.query(`
        CREATE TABLE password_reset_tokens (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id),
          token_hash TEXT NOT NULL UNIQUE,
          expires_at BIGINT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query('CREATE INDEX idx_reset_tokens_user ON password_reset_tokens (user_id)');
      await tx.query(`
        CREATE TABLE contact_submissions (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL,
          topic TEXT NOT NULL DEFAULT '',
          message TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'new',
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query('CREATE INDEX idx_contact_submissions_created ON contact_submissions (created_at)');
      await tx.query(`
        CREATE TABLE integration_webhook_events (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          integration_id TEXT NOT NULL REFERENCES integrations(id),
          event_id TEXT NOT NULL,
          payload_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (integration_id,event_id)
        )
      `);
      await tx.query('CREATE INDEX idx_integration_webhooks_business_created ON integration_webhook_events (business_id,created_at)');
      await tx.query(`
        CREATE TABLE integration_external_mappings (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          integration_id TEXT NOT NULL REFERENCES integrations(id),
          object_type TEXT NOT NULL CHECK (object_type IN ('product','order')),
          external_id TEXT NOT NULL,
          local_id TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          external_variant_id TEXT,
          inventory_item_id TEXT,
          UNIQUE (integration_id,object_type,external_id),
          UNIQUE (integration_id,object_type,local_id)
        )
      `);
      await tx.query('CREATE INDEX idx_integration_mappings_business ON integration_external_mappings (business_id,integration_id,object_type)');
      await tx.query(`
        CREATE TABLE integration_sync_events (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          integration_id TEXT NOT NULL REFERENCES integrations(id),
          event_type TEXT NOT NULL,
          entity_type TEXT NOT NULL CHECK (entity_type IN ('product','inventory','order','payment')),
          entity_id TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','succeeded','failed','cancelled')),
          attempts INTEGER NOT NULL DEFAULT 0,
          next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          last_error TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query('CREATE INDEX idx_integration_sync_due ON integration_sync_events (status,next_attempt_at,created_at)');
      await tx.query(`
        CREATE TABLE integration_sync_attempts (
          id TEXT PRIMARY KEY,
          event_id TEXT NOT NULL REFERENCES integration_sync_events(id) ON DELETE CASCADE,
          attempt INTEGER NOT NULL,
          result TEXT NOT NULL CHECK (result IN ('succeeded','failed','cancelled')),
          error_code TEXT,
          status_code INTEGER,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query(`
        CREATE TABLE qr_payment_sessions (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          branch_id TEXT NOT NULL REFERENCES branches(id),
          order_id TEXT NOT NULL REFERENCES orders(id),
          payment_id TEXT NOT NULL UNIQUE REFERENCES payments(id),
          token_hash TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','cancelled','completed')),
          expires_at BIGINT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          provider_checkout_id TEXT,
          provider_checkout_url TEXT,
          provider_checkout_attempted BOOLEAN NOT NULL DEFAULT FALSE,
          provider_payment_status TEXT,
          provider_collection_status TEXT,
          provider_checkout_expires_at BIGINT,
          provider_checkout_superseded BOOLEAN NOT NULL DEFAULT FALSE
        )
      `);
      await tx.query('CREATE INDEX idx_qr_payment_sessions_order_status ON qr_payment_sessions (business_id,order_id,status)');
      await tx.query(`
        CREATE TABLE bachs_business_accounts (
          business_id TEXT PRIMARY KEY REFERENCES businesses(id),
          account_id TEXT UNIQUE,
          status TEXT NOT NULL DEFAULT 'pending',
          idempotency_key TEXT NOT NULL UNIQUE,
          capabilities_json TEXT NOT NULL DEFAULT '{}',
          attempts INTEGER NOT NULL DEFAULT 0,
          next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          last_error_code TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          onboarding_status TEXT NOT NULL DEFAULT 'not_started'
        )
      `);
      await tx.query('CREATE INDEX idx_bachs_accounts_due ON bachs_business_accounts (status,next_attempt_at)');
      await tx.query(`
        CREATE TABLE bachs_webhook_events (
          event_id TEXT PRIMARY KEY,
          payload_hash TEXT NOT NULL,
          event_type TEXT NOT NULL,
          received_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query('CREATE INDEX idx_bachs_webhook_received ON bachs_webhook_events (received_at)');
      await tx.query(`
        CREATE TABLE bachs_payout_requests (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          account_id TEXT NOT NULL,
          request_id TEXT NOT NULL,
          request_hash TEXT NOT NULL,
          idempotency_key TEXT NOT NULL UNIQUE,
          reference TEXT NOT NULL,
          destination_id TEXT NOT NULL,
          amount TEXT NOT NULL,
          currency TEXT NOT NULL,
          available_balance_at_request TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('submitting','unknown','submitted','failed')),
          provider_payout_id TEXT,
          provider_status TEXT,
          fee TEXT,
          total_debited TEXT,
          last_error_code TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (business_id,request_id),
          UNIQUE (account_id,reference)
        )
      `);
      await tx.query('CREATE INDEX idx_bachs_payout_requests_recent ON bachs_payout_requests (business_id,created_at DESC)');
      await tx.query(`
        CREATE TABLE notifications (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          category TEXT NOT NULL CHECK (category IN ('sales','lowStock','refunds','pendingPayments','system')),
          type TEXT NOT NULL,
          title TEXT NOT NULL,
          message TEXT NOT NULL,
          resource_type TEXT,
          resource_id TEXT,
          dedupe_key TEXT NOT NULL,
          read_at TIMESTAMPTZ,
          dismissed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (user_id,dedupe_key)
        )
      `);
      await tx.query('CREATE INDEX idx_notifications_user_inbox ON notifications (user_id,business_id,dismissed_at,created_at DESC)');
      await tx.query(`
        CREATE TABLE support_tickets (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          subject TEXT NOT NULL,
          message TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
          staff_response TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query('CREATE INDEX idx_support_tickets_business_user ON support_tickets (business_id,user_id,updated_at DESC)');
      await tx.query(`
        CREATE TABLE system_announcements (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          message TEXT NOT NULL,
          severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','critical')),
          expires_at TIMESTAMPTZ,
          created_by TEXT NOT NULL REFERENCES users(id),
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await tx.query('CREATE INDEX idx_system_announcements_business_created ON system_announcements (business_id,created_at DESC)');
      await tx.query(`
        CREATE TABLE api_keys (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
          creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          creator_role TEXT NOT NULL,
          permissions_hash TEXT NOT NULL,
          creator_auth_version INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          expires_at TIMESTAMPTZ NOT NULL,
          last_used_at TIMESTAMPTZ,
          revoked_at TIMESTAMPTZ,
          revoked_by TEXT REFERENCES users(id),
          revocation_reason TEXT,
          prefix TEXT NOT NULL DEFAULT ''
        )
      `);
      await tx.query('CREATE INDEX idx_api_keys_business_created ON api_keys (business_id,created_at DESC)');
      await tx.query('CREATE INDEX idx_api_keys_creator_active ON api_keys (creator_id,revoked_at)');

      await tx.query('ALTER TABLE products ADD COLUMN parent_product_id TEXT REFERENCES products(id) DEFERRABLE INITIALLY DEFERRED');
      await tx.query('ALTER TABLE products ADD COLUMN variation_type TEXT');
      await tx.query('ALTER TABLE products ADD COLUMN variation_value TEXT');
      await tx.query('ALTER TABLE products ADD COLUMN variation_type2 TEXT');
      await tx.query('ALTER TABLE products ADD COLUMN variation_value2 TEXT');
      await tx.query('CREATE INDEX idx_products_parent_variations ON products (business_id,parent_product_id,status)');
      await tx.query(`
        CREATE UNIQUE INDEX idx_products_unique_parent_variation
        ON products (business_id,parent_product_id,variation_type,lower(variation_value),
                     COALESCE(variation_type2,''),COALESCE(lower(variation_value2),''))
        WHERE parent_product_id IS NOT NULL
      `);

      await tx.query('ALTER TABLE orders ADD COLUMN website_integration_id TEXT');
      await tx.query('ALTER TABLE orders ADD COLUMN external_order_id TEXT');
      await tx.query('ALTER TABLE orders ADD COLUMN external_customer_id TEXT');
      await tx.query('ALTER TABLE orders ADD COLUMN external_payment_status TEXT');
      await tx.query('ALTER TABLE orders ADD COLUMN external_fulfilment_status TEXT');
      await tx.query("ALTER TABLE orders ADD COLUMN website_stock_state TEXT NOT NULL DEFAULT 'none'");
      await tx.query('ALTER TABLE orders ADD COLUMN external_customer_name TEXT');
      await tx.query('ALTER TABLE orders ADD COLUMN external_customer_email TEXT');
      await tx.query(`
        CREATE UNIQUE INDEX idx_orders_website_external ON orders (website_integration_id,external_order_id)
        WHERE website_integration_id IS NOT NULL AND external_order_id IS NOT NULL
      `);

      await tx.query('ALTER TABLE receipts ADD COLUMN pdf_url TEXT');
      await tx.query('ALTER TABLE receipts ADD COLUMN share_token_hash TEXT');
      await tx.query('ALTER TABLE receipts ADD COLUMN share_expires_at BIGINT');
      await tx.query('CREATE UNIQUE INDEX idx_receipts_share_token_hash ON receipts (share_token_hash) WHERE share_token_hash IS NOT NULL');

      await tx.query(`
        CREATE TABLE sqlite_source_migrations (
          source_version BIGINT PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL
        )
      `);
    },
  },
  {
    version: 8,
    name: 'open-market-product-prices',
    async up(tx) {
      await tx.query('ALTER TABLE products ADD COLUMN open_market BOOLEAN NOT NULL DEFAULT FALSE');
      await tx.query('ALTER TABLE products ADD COLUMN minimum_price BIGINT NOT NULL DEFAULT 0 CHECK (minimum_price >= 0)');
      await tx.query('ALTER TABLE products ADD COLUMN maximum_price BIGINT NOT NULL DEFAULT 0 CHECK (maximum_price >= 0)');
    },
  },
  {
    version: 9,
    name: 'queue-bachs-accounts-for-existing-businesses',
    async up(tx) {
      await tx.query(`
        INSERT INTO bachs_business_accounts (business_id,status,idempotency_key)
        SELECT id,'pending','bachs-account-' || id FROM businesses
        ON CONFLICT DO NOTHING
      `);
    },
  },
  {
    version: 10,
    name: 'manual-plans-and-transactional-quotas',
    async up(tx) {
      await tx.query(`
        CREATE TABLE plan_catalog (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          price INTEGER NOT NULL,
          currency TEXT NOT NULL DEFAULT 'USD',
          billing_interval TEXT NOT NULL DEFAULT 'month',
          limits_json JSONB NOT NULL,
          features_json JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE business_subscriptions (
          business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
          plan_id TEXT NOT NULL REFERENCES plan_catalog(id),
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
          assignment_source TEXT NOT NULL DEFAULT 'manual',
          assigned_by TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX business_subscriptions_plan_idx ON business_subscriptions(plan_id)
      `);
      for (const plan of PLAN_CATALOG) {
        await tx.query(
          `INSERT INTO plan_catalog (id,name,price,currency,billing_interval,limits_json,features_json)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
          [
            plan.id, plan.name, plan.price, plan.currency, plan.interval,
            JSON.stringify(plan.limits), JSON.stringify(plan.features),
          ],
        );
      }
      await tx.query(`
        INSERT INTO business_subscriptions (business_id,plan_id,status,assignment_source)
        SELECT id,'basic','suspended','signup' FROM businesses ON CONFLICT (business_id) DO NOTHING;
        CREATE FUNCTION enforce_business_plan_quota() RETURNS trigger AS $$
        DECLARE
          quota_limit INTEGER;
          current_count BIGINT;
          quota_kind TEXT;
        BEGIN
          IF current_setting('posimara.migration_mode', TRUE) = 'on' THEN
            RETURN NEW;
          END IF;
          IF TG_TABLE_NAME = 'branches' THEN
            IF TG_OP = 'INSERT' AND NEW.is_active THEN quota_kind := 'branches';
            ELSIF TG_OP = 'UPDATE' AND NEW.is_active AND NOT OLD.is_active THEN quota_kind := 'branches';
            ELSE RETURN NEW; END IF;
          ELSIF TG_TABLE_NAME = 'users' THEN
            IF TG_OP = 'INSERT' AND NEW.status = 'active' THEN quota_kind := 'seats';
            ELSIF TG_OP = 'UPDATE' AND NEW.status = 'active' AND OLD.status <> 'active' THEN quota_kind := 'seats';
            ELSE RETURN NEW; END IF;
          ELSIF TG_TABLE_NAME = 'products' THEN
            IF TG_OP = 'INSERT' AND NEW.status = 'active' THEN quota_kind := 'products';
            ELSIF TG_OP = 'UPDATE' AND NEW.status = 'active' AND OLD.status <> 'active' THEN quota_kind := 'products';
            ELSE RETURN NEW; END IF;
          ELSE RETURN NEW;
          END IF;
          PERFORM 1 FROM businesses WHERE id=NEW.business_id FOR UPDATE;
          SELECT (p.limits_json->>quota_kind)::INTEGER INTO quota_limit
            FROM business_subscriptions s JOIN plan_catalog p ON p.id=s.plan_id
            WHERE s.business_id=NEW.business_id AND s.status='active';
          IF quota_kind='branches' THEN
            SELECT COUNT(*) INTO current_count FROM branches
              WHERE business_id=NEW.business_id AND is_active=TRUE;
          ELSIF quota_kind='seats' THEN
            SELECT COUNT(*) INTO current_count FROM users
              WHERE business_id=NEW.business_id AND status='active';
          ELSE
            SELECT COUNT(*) INTO current_count FROM products
              WHERE business_id=NEW.business_id AND status='active';
          END IF;
          IF current_count >= COALESCE(quota_limit,
            CASE quota_kind WHEN 'branches' THEN 1 WHEN 'seats' THEN 2 ELSE 500 END) THEN
            RAISE EXCEPTION 'PIM_QUOTA:%', quota_kind USING ERRCODE='23514';
          END IF;
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER plan_quota_branches BEFORE INSERT OR UPDATE ON branches
          FOR EACH ROW EXECUTE FUNCTION enforce_business_plan_quota();
        CREATE TRIGGER plan_quota_users BEFORE INSERT OR UPDATE ON users
          FOR EACH ROW EXECUTE FUNCTION enforce_business_plan_quota();
        CREATE TRIGGER plan_quota_products BEFORE INSERT OR UPDATE ON products
          FOR EACH ROW EXECUTE FUNCTION enforce_business_plan_quota();
      `);
    },
  },
  {
    version: 11,
    name: 'require-paid-plan-before-business-actions',
    async up(tx) {
      await tx.query(`
        UPDATE business_subscriptions
        SET status='suspended',assignment_source='signup',updated_at=CURRENT_TIMESTAMP
        WHERE plan_id='basic' AND status='active'
          AND assignment_source='manual' AND assigned_by IS NULL
      `);
    },
  },
  {
    version: 12,
    name: 'multiple-product-images',
    async up(tx) {
      await tx.query("ALTER TABLE products ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]'");
      await tx.query(`
        UPDATE products
        SET images_json=json_build_array(image)::text
        WHERE image IS NOT NULL AND image<>'' AND images_json='[]'
      `);
    },
  },
  {
    version: 13,
    name: 'paid-plan-checkout-purchases',
    async up(tx) {
      await tx.query(`
        CREATE TABLE subscription_purchases (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES businesses(id),
          plan_id TEXT NOT NULL REFERENCES plan_catalog(id),
          billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly','annual')),
          amount BIGINT NOT NULL CHECK (amount > 0),
          currency TEXT NOT NULL DEFAULT 'USD',
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending','paid','cancelled','expired')),
          provider TEXT NOT NULL DEFAULT 'bachs',
          checkout_id TEXT UNIQUE,
          checkout_url TEXT,
          checkout_expires_at BIGINT,
          external_reference TEXT NOT NULL UNIQUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX subscription_purchases_business_created_idx
          ON subscription_purchases (business_id,created_at DESC);
        CREATE UNIQUE INDEX subscription_purchases_one_pending_per_business_idx
          ON subscription_purchases (business_id) WHERE status='pending';
      `);
    },
  },
  {
    version: 14,
    name: 'free-plan-and-active-signup-tier',
    async up(tx) {
      const freePlan = PLAN_CATALOG.find((plan) => plan.id === 'free');
      await tx.query(
        `INSERT INTO plan_catalog (id,name,price,currency,billing_interval,limits_json,features_json)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)
         ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,price=EXCLUDED.price,
           currency=EXCLUDED.currency,billing_interval=EXCLUDED.billing_interval,
           limits_json=EXCLUDED.limits_json,features_json=EXCLUDED.features_json,
           updated_at=CURRENT_TIMESTAMP`,
        [
          freePlan.id, freePlan.name, freePlan.price, freePlan.currency, freePlan.interval,
          JSON.stringify(freePlan.limits), JSON.stringify(freePlan.features),
        ],
      );
      await tx.query(`
        UPDATE business_subscriptions s
        SET plan_id='free',status='active',updated_at=CURRENT_TIMESTAMP
        WHERE s.assignment_source='signup' AND s.plan_id='basic'
          AND NOT EXISTS (
            SELECT 1 FROM subscription_purchases p
            WHERE p.business_id=s.business_id AND p.status IN ('pending','paid')
          )
      `);
    },
  },
  {
    version: 15,
    name: 'activate-legacy-signups-on-free-plan',
    async up(tx) {
      await tx.query(`
        UPDATE business_subscriptions
        SET plan_id='free',status='active',updated_at=CURRENT_TIMESTAMP
        WHERE assignment_source='signup' AND plan_id='basic'
      `);
    },
  },
  {
    version: 16,
    name: 'expire-orphaned-subscription-checkouts',
    async up(tx) {
      await tx.query(`
        UPDATE subscription_purchases
        SET status='expired',updated_at=CURRENT_TIMESTAMP
        WHERE status='pending' AND checkout_id IS NULL
      `);
    },
  },
];

module.exports = { APPLICATION_MIGRATIONS };
