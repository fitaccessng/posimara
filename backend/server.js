const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const morgan = require('morgan');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const QRCode = require('qrcode');
const Database = require('better-sqlite3');
const { randomUUID, createHash, randomBytes } = require('crypto');
const { PLAN_CATALOG, QUOTA_CODES } = require('./plan-catalog');
const {
  createCipheriv, createDecipheriv, createHmac, timingSafeEqual,
} = require('crypto');
const dns = require('node:dns/promises');
const https = require('node:https');
const net = require('node:net');
const { z } = require('zod');
const { mountFrontend } = require('./frontend');
const {
  isValidProductImage,
  isValidProductImages,
  normalizeProductImages,
  productImagesFromRow,
  serializeProductImages,
  MAX_PRODUCT_IMAGES,
} = require('./product-validation');
const { createPinnedHttpsLookup } = require('./pinned-https-lookup');
const {
  ensurePlatformSchema, effectiveFeature, enforceFeature, installPlatformAdminRoutes,
} = require('./platform-admin');
// Tests provide their own isolated environment. In particular, never load a
// developer's local .env while running the test suite.
if (process.env.NODE_ENV !== 'test' && process.env.SKIP_DOTENV !== '1') {
  require('dotenv').config({ path: path.join(__dirname, '.env') });
}
const { assertSupportedDatabaseConfiguration } = require('./database-config');
assertSupportedDatabaseConfiguration();

const app = express();
const PORT = Number(process.env.PORT || 3001);
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET must be configured before starting the backend.');
}
if (process.env.NODE_ENV === 'production'
  && (JWT_SECRET.length < 32 || JWT_SECRET.toLowerCase().startsWith('replace-with-'))) {
  throw new Error('Production JWT_SECRET must be at least 32 characters and cannot be the example placeholder.');
}
if (process.env.INTEGRATION_ENCRYPTION_KEY
  && !/^[a-f0-9]{64}$/i.test(process.env.INTEGRATION_ENCRYPTION_KEY)) {
  throw new Error('INTEGRATION_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes).');
}
const WEBHOOK_MAX_AGE_SECONDS = 5 * 60;
const API_KEY_PREFIX = 'pim_live_';
const BULK_PRODUCTS_JSON_LIMIT = '16mb';
const INTEGRATION_TIMEOUT_MS = 8000;
const INTEGRATION_MAX_ATTEMPTS = 8;
const INTEGRATION_RETRY_BASE_MS = 30 * 1000;
const INTEGRATION_RETRY_MAX_MS = 6 * 60 * 60 * 1000;
const BACHS_MAX_ATTEMPTS = 8;
const BACHS_RETRY_BASE_MS = 30 * 1000;
const BACHS_RETRY_MAX_MS = 6 * 60 * 60 * 1000;
const integrationProviders = ['woocommerce', 'shopify', 'custom'];
let integrationDependencies = {
  resolveHost: (hostname) => dns.lookup(hostname, { all: true, verbatim: true }),
  transport: null,
};
let integrationWorkerTimer = null;
let integrationDrainActive = false;
let bachsDependencies = {
  resolveHost: (hostname) => dns.lookup(hostname, { all: true, verbatim: true }),
  transport: null,
};
let bachsWorkerTimer = null;
let bachsDrainActive = false;
const dataDir = path.join(__dirname, 'data');
const allowedOrigins = (process.env.CORS_ORIGINS || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5173,http://127.0.0.1:5173'))
  .split(',').map((origin) => origin.trim()).filter(Boolean);
const authRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
const resetRequestRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const resetCompletionRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
const contactRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const integrationWebhookRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false });
const integrationTestRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const bachsSetupRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
const bachsPayoutRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: true, legacyHeaders: false });
const receiptShareRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const publicReceiptRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });
const apiKeyManagementRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new Database(process.env.DATABASE_PATH || path.join(dataDir, 'posimara.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function normalizeNumber(value) {
  return Number((Number(value) || 0).toFixed(2));
}

function formatMoney(value) {
  return Number((Number(value || 0) / 100).toFixed(2));
}

function toCents(value) {
  return Math.round(Number(value || 0) * 100);
}

function decimalRatio(value) {
  const [coefficient, exponentText] = Number(value).toString().toLowerCase().split('e');
  const exponent = Number(exponentText || 0);
  const [whole, fraction = ''] = coefficient.split('.');
  let numerator = BigInt(`${whole}${fraction}`);
  const decimalPlaces = fraction.length - exponent;
  if (decimalPlaces < 0) numerator *= 10n ** BigInt(-decimalPlaces);
  return {
    numerator,
    denominator: decimalPlaces > 0 ? 10n ** BigInt(decimalPlaces) : 1n,
  };
}

function roundedRatio(numerator, denominator) {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

const DEFAULT_TAX_POLICY = { enabled: false, rate: 0, mode: 'exclusive', label: 'Tax' };
const taxPolicySchema = z.object({
  enabled: z.boolean(),
  rate: z.number().finite().min(0).max(100),
  mode: z.enum(['exclusive', 'inclusive']),
  label: z.string().trim().min(1).max(40),
}).strict();
const DEFAULT_PAYMENT_METHODS = { cash: true, card: true, transfer: true, qr: true };
const paymentMethodsSchema = z.object({
  cash: z.boolean(),
  card: z.boolean(),
  transfer: z.boolean(),
  qr: z.boolean(),
}).strict().refine((value) => Object.values(value).some(Boolean), {
  message: 'At least one payment method must remain enabled.',
});
const DEFAULT_DISCOUNT_POLICY = { maxPercent: 100, maxAmount: 1000000000 };
const discountPolicySchema = z.object({
  maxPercent: z.number().finite().min(0).max(100),
  maxAmount: z.number().finite().min(0).max(1000000000),
}).strict();
const DEFAULT_WORKSPACE_SETTINGS = { defaultMinStock: 5 };
const workspaceSettingsSchema = z.object({
  defaultMinStock: z.number().int().min(0).max(1000000),
}).strict();
const DEFAULT_NOTIFICATION_PREFERENCES = {
  sales: true,
  lowStock: true,
  refunds: true,
  pendingPayments: true,
  system: true,
};
const notificationPreferencesSchema = z.object({
  sales: z.boolean(),
  lowStock: z.boolean(),
  refunds: z.boolean(),
  pendingPayments: z.boolean(),
  system: z.boolean(),
}).strict();
const paymentMethodOptions = [
  { value: 'cash', label: 'Cash — paid at checkout' },
  { value: 'card', label: 'Card — external terminal or enabled provider' },
  { value: 'transfer', label: 'Bank transfer — verify funds received' },
  { value: 'qr', label: 'QR scan-to-pay — provider required' },
];

function getTaxPolicy(businessId) {
  const row = db.prepare(
    "SELECT setting_value FROM business_settings WHERE business_id = ? AND setting_key = 'tax'"
  ).get(businessId);
  if (!row) return { ...DEFAULT_TAX_POLICY };
  let value;
  try {
    value = JSON.parse(row.setting_value);
  } catch {
    throw new Error('Saved tax settings are invalid. Review tax settings before processing this sale.');
  }
  const parsed = taxPolicySchema.safeParse(value);
  if (!parsed.success) throw new Error('Saved tax settings are invalid. Review tax settings before processing this sale.');
  return parsed.data;
}

function getPaymentMethodSettings(businessId) {
  const row = db.prepare(
    "SELECT setting_value FROM business_settings WHERE business_id = ? AND setting_key = 'payment_methods'"
  ).get(businessId);
  if (!row) return { ...DEFAULT_PAYMENT_METHODS };
  let value;
  try {
    value = JSON.parse(row.setting_value);
  } catch {
    throw new Error('Saved payment method settings are invalid. Review payment settings before processing this sale.');
  }
  const parsed = paymentMethodsSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error('Saved payment method settings are invalid. Review payment settings before processing this sale.');
  }
  return parsed.data;
}

function getBusinessSetting(businessId, key, schema, fallback) {
  const row = db.prepare(
    'SELECT setting_value FROM business_settings WHERE business_id = ? AND setting_key = ?'
  ).get(businessId, key);
  if (!row) return { ...fallback };
  let value;
  try {
    value = JSON.parse(row.setting_value);
  } catch {
    throw new Error(`Saved ${key.replaceAll('_', ' ')} settings are invalid. Review settings before continuing.`);
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(`Saved ${key.replaceAll('_', ' ')} settings are invalid. Review settings before continuing.`);
  return parsed.data;
}

function getNotificationPreferences(businessId) {
  return getBusinessSetting(businessId, 'notifications', notificationPreferencesSchema, DEFAULT_NOTIFICATION_PREFERENCES);
}

function createBusinessNotifications({
  businessId, category, type, title, message, dedupeKey, resourceType = null, resourceId = null, branchId = null,
}) {
  const preferences = getNotificationPreferences(businessId);
  if (!preferences[category]) return 0;
  const recipients = db.prepare(
    "SELECT id FROM users WHERE business_id = ? AND status = 'active'"
  ).all(businessId);
  const insert = db.prepare(
    `INSERT OR IGNORE INTO notifications
       (id, business_id, user_id, category, type, title, message, resource_type, resource_id, dedupe_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let created = 0;
  for (const recipient of recipients) {
    if (branchId && !userCanAccessBranch(recipient.id, businessId, branchId)) continue;
    created += insert.run(
      randomUUID(), businessId, recipient.id, category, type, title, message,
      resourceType, resourceId, dedupeKey,
    ).changes;
  }
  return created;
}

function notifyLowStock({ businessId, productId, branchId, previousQuantity, quantity }) {
  const product = db.prepare('SELECT name, min_stock FROM products WHERE id = ? AND business_id = ?')
    .get(productId, businessId);
  if (!product || previousQuantity <= product.min_stock || quantity > product.min_stock) return 0;
  const branch = db.prepare('SELECT name FROM branches WHERE id = ? AND business_id = ?').get(branchId, businessId);
  return createBusinessNotifications({
    businessId, branchId, category: 'lowStock', type: 'low_stock',
    title: 'Stock is running low',
    message: `${product.name} is at ${quantity} units${branch ? ` at ${branch.name}` : ''}. Reorder threshold: ${product.min_stock}.`,
    dedupeKey: `low-stock:${productId}:${branchId}:${randomUUID()}`,
    resourceType: 'product', resourceId: productId,
  });
}

function getEnabledPaymentMethodOptions(businessId) {
  const settings = getPaymentMethodSettings(businessId);
  return paymentMethodOptions.filter((option) => settings[option.value]);
}

function isDiscountRole(user) {
  return ['Owner', 'Administrator', 'Manager'].includes(user?.role);
}

function getPublicAppUrl() {
  const configured = String(process.env.PUBLIC_APP_URL || '').trim();
  if (!configured) return null;
  try {
    const parsed = new URL(configured);
    if (!['http:', 'https:'].includes(parsed.protocol)
      || (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:')
      || !parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash
      || configured.includes('?') || configured.includes('#')) return null;
    return configured.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function getDefaultBranchId(businessId) {
  return db.prepare('SELECT id FROM branches WHERE business_id = ? AND is_active = 1 ORDER BY created_at ASC LIMIT 1').get(businessId)?.id || null;
}

function getInventoryEntry(productId, businessId, branchId = null) {
  if (!productId) return null;

  return db.prepare(
    `SELECT * FROM inventory
     WHERE product_id = ? AND business_id = ?
       AND (? IS NULL OR branch_id = ?)
     ORDER BY created_at DESC LIMIT 1`
  ).get(productId, businessId, branchId, branchId) || null;
}

function finalizePaidOrder(orderId, businessId, createdBy) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND business_id = ?').get(orderId, businessId);
  if (order && order.payment_status === 'paid' && order.fulfilment_status === 'completed') {
    return;
  }

  const orderItems = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
  if (!orderItems.length) {
    db.prepare('UPDATE orders SET payment_status = ?, fulfilment_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run('paid', 'completed', orderId);
    return;
  }

  for (const item of orderItems) {
    const inventory = getInventoryEntry(item.product_id, businessId, order?.branch_id || getDefaultBranchId(businessId));
    if (!inventory) {
      throw new Error(`Inventory record not found for product ${item.product_id}`);
    }

    if (inventory.quantity < item.quantity) {
      throw new Error(`Insufficient stock for product ${item.product_id}`);
    }

    db.prepare('UPDATE inventory SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(item.quantity, inventory.id);
    db.prepare('UPDATE products SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(item.quantity, item.product_id);
    db.prepare(
      'INSERT INTO inventory_movements (id, business_id, product_id, branch_id, change, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(randomUUID(), businessId, item.product_id, inventory.branch_id, -item.quantity, 'sale', createdBy || null);
  }

  db.prepare('UPDATE orders SET payment_status = ?, fulfilment_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run('paid', 'completed', orderId);
}

function applyInventoryAdjustment({ businessId, productId, branchId, quantity, reason, note = '', actorId }) {
  return db.transaction(() => {
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ?').get(productId, businessId);
    if (!product) {
      throw new Error('Product not found');
    }

    const inventory = getInventoryEntry(productId, businessId, branchId || getDefaultBranchId(businessId));
    if (!inventory) {
      throw new Error('Inventory record not found');
    }

    const nextQuantity = inventory.quantity + quantity;
    if (!Number.isSafeInteger(nextQuantity)
      || !Number.isSafeInteger(product.quantity + quantity)) {
      throw Object.assign(new Error('Adjustment would exceed the supported inventory quantity'), {
        code: 'INVENTORY_OVERFLOW',
      });
    }
    if (nextQuantity < inventory.reserved) {
      throw Object.assign(
        new Error('Adjustment would reduce stock below the quantity reserved for pending orders'),
        { code: 'RESERVED_STOCK' },
      );
    }
    if (product.quantity + quantity < 0) {
      throw new Error(`Adjustment would make inventory negative for ${product.name}`);
    }

    db.prepare('UPDATE inventory SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(nextQuantity, inventory.id);
    db.prepare('UPDATE products SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(quantity, product.id);
    db.prepare(
      'INSERT INTO inventory_movements (id, business_id, product_id, branch_id, change, reason, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(randomUUID(), businessId, product.id, inventory.branch_id, quantity, reason, note, actorId || null);

    return { productId: product.id, quantity: nextQuantity };
  })();
}

function sanitizeUser(user) {
  if (!user) return null;
  const { password_hash, ...safeUser } = user;
  return safeUser;
}

const ALLOWED_ROLES = ['Owner', 'Administrator', 'Manager', 'Cashier', 'Inventory Staff', 'Accountant'];

const ROLE_PERMISSIONS = {
  Owner: ['*'],
  Administrator: ['*'],
  Manager: ['orders.create', 'orders.view', 'orders.manage', 'products.view', 'products.manage', 'inventory.manage', 'inventory.view', 'inventory.adjust', 'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.receive', 'customers.view', 'customers.manage', 'reports.view', 'payments.view', 'payments.create', 'payments.verify', 'refunds.manage', 'staff.view', 'staff.manage', 'branches.view', 'branches.manage', 'expenses.view', 'expenses.manage', 'settings.manage'],
  Cashier: ['orders.create', 'orders.view', 'products.view', 'customers.view', 'customers.manage', 'payments.create', 'payments.view', 'payments.confirm_manual'],
  'Inventory Staff': ['products.view', 'products.manage', 'inventory.manage', 'inventory.view', 'inventory.adjust', 'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.receive', 'branches.view'],
  Accountant: ['orders.view', 'payments.view', 'payments.verify', 'refunds.manage', 'reports.view', 'expenses.view', 'expenses.manage'],
};

function hasPermission(user, permission) {
  if (!user) return false;
  const userRole = user.role || 'Cashier';
  const perms = ROLE_PERMISSIONS[userRole] || [];
  return perms.includes('*') || perms.includes(permission);
}

function permissionFingerprint(role) {
  const permissions = [...(ROLE_PERMISSIONS[role] || [])].sort();
  return createHash('sha256').update(JSON.stringify({ role, permissions })).digest('hex');
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    if (!hasPermission(req.user, permission)) {
      return res.status(403).json({ message: `You do not have permission to ${permission}` });
    }

    return enforceFeature(db, permission)(req, res, next);
  };
}

function recordAudit({ businessId, actorId, action, details }) {
  if (!businessId) return;

  db.prepare(
    'INSERT INTO audit_logs (id, business_id, actor_id, action, details) VALUES (?, ?, ?, ?, ?)'
  ).run(randomUUID(), businessId, actorId || null, action, JSON.stringify(details || {}));
}

function revokeApiKeysForCreator({ businessId, creatorId, actorId = null, reason }) {
  const keys = db.prepare(
    `SELECT id FROM api_keys
     WHERE business_id = ? AND creator_id = ? AND revoked_at IS NULL`
  ).all(businessId, creatorId);
  const revoke = db.prepare(
    `UPDATE api_keys SET revoked_at = CURRENT_TIMESTAMP, revoked_by = ?, revocation_reason = ?
     WHERE id = ? AND revoked_at IS NULL`
  );
  for (const { id } of keys) {
    if (revoke.run(actorId, reason, id).changes) {
      recordAudit({
        businessId, actorId, action: 'api_key.invalidated',
        details: { keyId: id, creatorId, reason },
      });
    }
  }
}

function ensureReceipt({ businessId, orderId, paymentReference }) {
  const existing = db.prepare(
    'SELECT * FROM receipts WHERE business_id = ? AND order_id = ? ORDER BY created_at ASC LIMIT 1'
  ).get(businessId, orderId);
  if (existing) return existing;

  const receipt = {
    id: randomUUID(),
    receipt_number: `RCPT-${randomUUID().slice(0, 8).toUpperCase()}`,
  };
  db.prepare(
    'INSERT INTO receipts (id, business_id, order_id, receipt_number, payment_reference) VALUES (?, ?, ?, ?, ?)'
  ).run(receipt.id, businessId, orderId, receipt.receipt_number, paymentReference);
  return receipt;
}

function getReceiptDetails(receiptId, businessId) {
  const receipt = db.prepare(
    `SELECT r.id, r.business_id, r.order_id, r.receipt_number, r.payment_reference, r.pdf_url, r.created_at,
       o.order_number, o.customer_id, o.subtotal, o.discount, o.tax, o.total,
       o.payment_status AS order_payment_status, o.created_at AS order_date,
       b.currency, b.logo_data_url AS business_logo_data_url,
       COALESCE(NULLIF(s.business_name, ''), b.name) AS business_name,
       COALESCE(NULLIF(s.address, ''), b.address) AS address,
       COALESCE(NULLIF(s.phone, ''), b.phone) AS phone,
       COALESCE(NULLIF(s.email, ''), b.email) AS email,
       s.header, s.footer, COALESCE(s.show_tax, 1) AS show_tax,
       p.reference AS transaction_reference, p.method AS payment_method,
       COALESCE(p.status, o.payment_status) AS payment_status
     FROM receipts r
     JOIN orders o ON o.id = r.order_id AND o.business_id = r.business_id
     JOIN businesses b ON b.id = r.business_id
     LEFT JOIN receipt_settings s ON s.business_id = r.business_id
     LEFT JOIN payments p ON p.business_id = r.business_id AND p.order_id = r.order_id
       AND p.reference = r.payment_reference
     WHERE r.id = ? AND r.business_id = ?`
  ).get(receiptId, businessId);
  if (!receipt) return null;
  const items = db.prepare(
    'SELECT * FROM order_items WHERE order_id = ? ORDER BY created_at, id'
  ).all(receipt.order_id).map((item) => ({
    ...item,
    unit_price: formatMoney(item.unit_price),
    total: formatMoney(item.total),
  }));
  return {
    ...receipt,
    subtotal: formatMoney(receipt.subtotal),
    discount: formatMoney(receipt.discount),
    tax: formatMoney(receipt.tax),
    total: formatMoney(receipt.total),
    show_tax: Boolean(receipt.show_tax),
    items,
  };
}

function getIntegrationEncryptionKey() {
  const configured = process.env.INTEGRATION_ENCRYPTION_KEY;
  if (!configured) {
    throw Object.assign(new Error('Integration secret encryption is not configured.'), {
      code: 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED',
    });
  }
  if (!/^[a-f0-9]{64}$/i.test(configured)) {
    throw Object.assign(new Error('Integration secret encryption is not configured.'), {
      code: 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED',
    });
  }
  return Buffer.from(configured, 'hex');
}

function encryptIntegrationCredentials(credentials) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getIntegrationEncryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(credentials), 'utf8'),
    cipher.final(),
  ]);
  return JSON.stringify({
    version: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  });
}

function decryptIntegrationCredentials(encrypted) {
  const envelope = JSON.parse(encrypted);
  if (envelope.version !== 1) throw new Error('Unsupported integration credential format.');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    getIntegrationEncryptionKey(),
    Buffer.from(envelope.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
  return JSON.parse(plaintext);
}

function isPublicAddress(address) {
  const version = net.isIP(address);
  if (version === 4) {
    const octets = address.split('.').map(Number);
    const value = (((octets[0] * 256 + octets[1]) * 256 + octets[2]) * 256 + octets[3]) >>> 0;
    const inRange = (network, prefix) => {
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      return (value & mask) === (network & mask);
    };
    const blocked = [
      ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
      ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
      ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
      ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
    ];
    return !blocked.some(([network, prefix]) => {
      const base = network.split('.').map(Number);
      const baseValue = (((base[0] * 256 + base[1]) * 256 + base[2]) * 256 + base[3]) >>> 0;
      return inRange(baseValue, prefix);
    });
  }
  if (version === 6) {
    // Only Global Unicast (2000::/3) is eligible. This also excludes loopback,
    // mapped IPv4, ULA, link-local, multicast, unspecified and transition ranges.
    const groups = address.toLowerCase().split(':');
    const first = parseInt(groups[0] || '0', 16);
    if ((first & 0xe000) !== 0x2000) return false;
    if (first === 0x2001) {
      const second = parseInt(groups[1] || '0', 16);
      if (second <= 0x01ff || second === 0x0db8) return false;
    }
    if (first === 0x2002) return false;
    return true;
  }
  return false;
}

function validateIntegrationBaseUrl(value, provider) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw Object.assign(new Error('baseUrl must be an absolute HTTPS URL.'), { code: 'INVALID_URL' });
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || (url.port && url.port !== '443') || url.pathname !== '/'
    || !hostname || hostname === 'localhost' || hostname.endsWith('.localhost')
    || hostname.endsWith('.local') || hostname.endsWith('.internal')
    || hostname.endsWith('.test') || hostname.endsWith('.invalid')
    || hostname.endsWith('.example') || hostname.endsWith('.example.com')
    || hostname.endsWith('.example.net') || hostname.endsWith('.example.org')
    || ['example.com', 'example.net', 'example.org'].includes(hostname)
    || hostname.endsWith('.arpa') || hostname.endsWith('.onion')) {
    throw Object.assign(new Error('baseUrl must be a public HTTPS origin without credentials, path, query, or fragment.'), {
      code: 'INVALID_URL',
    });
  }
  if (net.isIP(hostname) && !isPublicAddress(hostname)) {
    throw Object.assign(new Error('Private or reserved network targets are not allowed.'), { code: 'SSRF_BLOCKED' });
  }
  if (provider === 'shopify' && !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.myshopify\.com$/.test(hostname)) {
    throw Object.assign(new Error('Shopify baseUrl must use the store’s .myshopify.com domain.'), { code: 'INVALID_URL' });
  }
  return new URL(`${url.origin}/`);
}

async function resolvePublicTarget(hostname) {
  const cleanHostname = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(cleanHostname)) {
    if (!isPublicAddress(cleanHostname)) {
      throw Object.assign(new Error('Private or reserved network targets are not allowed.'), { code: 'SSRF_BLOCKED' });
    }
    return cleanHostname;
  }
  let addresses;
  try {
    addresses = await integrationDependencies.resolveHost(cleanHostname);
  } catch {
    throw Object.assign(new Error('The integration host could not be resolved.'), { code: 'DNS_FAILURE' });
  }
  if (!Array.isArray(addresses) || addresses.length === 0
    || addresses.some((entry) => !entry || !isPublicAddress(entry.address))) {
    throw Object.assign(new Error('The integration host resolves to a private or reserved address.'), { code: 'SSRF_BLOCKED' });
  }
  return addresses[0].address;
}

function httpsRequest(url, headers, pinnedAddress, { method = 'GET', body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method,
      headers,
      servername: url.hostname,
      lookup: createPinnedHttpsLookup(pinnedAddress),
    }, (response) => {
      let received = 0;
      const chunks = [];
      response.on('data', (chunk) => {
        received += chunk.length;
        if (received > 64 * 1024) response.destroy(new Error('response too large'));
        else chunks.push(chunk);
      });
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let responseBody = null;
        try { responseBody = text ? JSON.parse(text) : null; } catch { responseBody = null; }
        resolve({ statusCode: response.statusCode || 0, body: responseBody, headers: response.headers });
      });
      response.on('error', () => reject(new Error('Integration request failed.')));
    });
    req.setTimeout(INTEGRATION_TIMEOUT_MS, () => req.destroy(new Error('timeout')));
    req.on('error', () => reject(new Error('Integration request failed.')));
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

const httpsGet = (url, headers, pinnedAddress) => httpsRequest(url, headers, pinnedAddress);

async function runIntegrationSmokeTest(integration) {
  const metadata = JSON.parse(integration.metadata || '{}');
  const baseUrl = validateIntegrationBaseUrl(metadata.baseUrl, integration.provider);
  const pinnedAddress = await resolvePublicTarget(baseUrl.hostname);
  const credentials = decryptIntegrationCredentials(integration.credentials_encrypted);
  let url;
  let headers = { Accept: 'application/json', 'User-Agent': 'POS.IMARA-Integration/1.0' };

  if (integration.provider === 'woocommerce') {
    url = new URL('/wp-json/wc/v3/system_status', baseUrl);
    headers.Authorization = `Basic ${Buffer.from(`${credentials.consumerKey}:${credentials.consumerSecret}`).toString('base64')}`;
  } else if (integration.provider === 'shopify') {
    url = new URL('/admin/api/2026-10/shop.json', baseUrl);
    headers['X-Shopify-Access-Token'] = credentials.accessToken;
  } else {
    url = new URL('/health', baseUrl);
    headers.Authorization = `Bearer ${credentials.token}`;
  }

  const response = integrationDependencies.transport
    ? await integrationDependencies.transport({ url, headers, method: 'GET', timeoutMs: INTEGRATION_TIMEOUT_MS, pinnedAddress })
    : await httpsGet(url, headers, pinnedAddress);
  const statusCode = Number(response?.statusCode);
  if (!Number.isInteger(statusCode) || statusCode < 200 || statusCode >= 300) {
    throw Object.assign(new Error('The provider did not return a successful response.'), {
      code: 'PROVIDER_REJECTED', statusCode: Number.isInteger(statusCode) ? statusCode : null,
    });
  }
  return { statusCode };
}

function configureIntegrationDependencies(dependencies = {}) {
  integrationDependencies = {
    resolveHost: dependencies.resolveHost || ((hostname) => dns.lookup(hostname, { all: true, verbatim: true })),
    transport: dependencies.transport || null,
  };
}

function getBachsConfiguration() {
  const environment = String(process.env.BACHS_ENV || '').trim().toLowerCase();
  const secretKey = String(process.env.BACHS_SECRET_KEY || '').trim();
  const webhookSecret = String(process.env.BACHS_WEBHOOK_SECRET || '').trim();
  const expectedPrefix = environment === 'sandbox' ? 'sk_sandbox_' : environment === 'live' ? 'sk_live_' : null;
  if (!expectedPrefix || !secretKey.startsWith(expectedPrefix) || secretKey.length <= expectedPrefix.length) {
    return { configured: false, code: 'BACHS_CREDENTIALS_NOT_CONFIGURED' };
  }
  const feeRaw = String(process.env.BACHS_PLATFORM_FEE_PERCENT || '').trim();
  let feePercent = 0;
  if (feeRaw) {
    if (!/^(?:\d{1,2})(?:\.\d{1,4})?$|^100(?:\.0{1,4})?$/.test(feeRaw)) {
      return { configured: false, code: 'BACHS_COMMISSION_INVALID' };
    }
    feePercent = Number(feeRaw);
    if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > 100) {
      return { configured: false, code: 'BACHS_COMMISSION_INVALID' };
    }
  }
  return {
    configured: true,
    environment,
    secretKey,
    webhookSecret: webhookSecret || null,
    feePercent,
    connectPlatformActive: String(process.env.BACHS_CONNECT_PLATFORM_ACTIVE || '').trim().toLowerCase() === 'true',
    checkoutExpiryCompatible: String(process.env.BACHS_CHECKOUT_EXPIRY_COMPATIBLE || '').trim().toLowerCase() === 'true',
    baseUrl: environment === 'sandbox' ? 'https://sandbox-api.bachs.io' : 'https://api.bachs.io',
  };
}

async function bachsRequest(configuration, method, pathname, body = null, { accountId = null, idempotencyKey = null } = {}) {
  if (!pathname.startsWith('/') || pathname.startsWith('//')) {
    throw Object.assign(new Error('Invalid Bachs API path.'), { code: 'INVALID_URL' });
  }
  const url = new URL(pathname.replace(/^\/+/, ''), `${configuration.baseUrl.replace(/\/+$/, '')}/`);
  let addresses;
  try { addresses = await bachsDependencies.resolveHost(url.hostname); } catch {
    throw Object.assign(new Error('Bachs API host could not be resolved.'), { code: 'BACHS_DNS_FAILURE' });
  }
  if (!Array.isArray(addresses) || addresses.length === 0
    || addresses.some((entry) => !entry || !isPublicAddress(entry.address))) {
    throw Object.assign(new Error('Bachs API host resolved to a private or reserved address.'), { code: 'BACHS_DNS_BLOCKED' });
  }
  const pinnedAddress = addresses[0].address;
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${configuration.secretKey}`,
    'User-Agent': 'POS.IMARA-Bachs-Connect/1.0',
  };
  if (accountId) headers['X-Account-Id'] = accountId;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const response = bachsDependencies.transport
    ? await bachsDependencies.transport({
      url, headers, method, body, timeoutMs: INTEGRATION_TIMEOUT_MS, pinnedAddress,
    })
    : await httpsRequest(url, headers, pinnedAddress, { method, body });
  const statusCode = Number(response?.statusCode);
  if (!Number.isInteger(statusCode) || statusCode < 200 || statusCode >= 300) {
    const rawProviderCode = typeof response?.body?.error_code === 'string'
      ? response.body.error_code.trim().toUpperCase()
      : '';
    const rawRequestId = response?.headers?.['x-request-id'] || response?.headers?.['X-Request-Id'];
    throw Object.assign(new Error('Bachs rejected the request.'), {
      code: 'BACHS_PROVIDER_REJECTED',
      statusCode: Number.isInteger(statusCode) ? statusCode : null,
      providerErrorCode: /^[A-Z0-9_]{1,32}$/.test(rawProviderCode) ? rawProviderCode : null,
      requestId: typeof rawRequestId === 'string' && /^[A-Za-z0-9._:-]{1,100}$/.test(rawRequestId)
        ? rawRequestId
        : null,
    });
  }
  return response.body || null;
}

function configureBachsDependencies(dependencies = {}) {
  bachsDependencies = {
    resolveHost: dependencies.resolveHost || ((hostname) => dns.lookup(hostname, { all: true, verbatim: true })),
    transport: dependencies.transport || null,
  };
}

function sanitizeBachsError(error) {
  if (error?.code === 'BACHS_PROVIDER_REJECTED'
    && Number.isInteger(error.statusCode)
    && error.statusCode >= 400
    && error.statusCode <= 599) {
    const providerCode = /^[A-Z0-9_]{1,32}$/.test(error.providerErrorCode || '')
      ? `_${error.providerErrorCode}`
      : '';
    return `BACHS_PROVIDER_REJECTED_${error.statusCode}${providerCode}`;
  }
  return /^[A-Z0-9_]{1,60}$/.test(error?.code || '') ? error.code : 'BACHS_REQUEST_FAILED';
}

function bachsAccountRow(businessId) {
  return db.prepare('SELECT * FROM bachs_business_accounts WHERE business_id = ?').get(businessId) || null;
}

async function provisionBachsAccount(row) {
  const configuration = getBachsConfiguration();
  if (!configuration.configured) {
    db.prepare(
      `UPDATE bachs_business_accounts SET last_error_code = ?, updated_at = CURRENT_TIMESTAMP
       WHERE business_id = ? AND account_id IS NULL`
    ).run(configuration.code, row.business_id);
    return 'blocked';
  }
  const business = db.prepare('SELECT name, email FROM businesses WHERE id = ?').get(row.business_id);
  if (!business) throw Object.assign(new Error('Business not found.'), { code: 'BUSINESS_NOT_FOUND' });
  if (typeof business.email !== 'string' || !business.email.trim()) {
    throw Object.assign(new Error('Bachs requires a contact email for account creation.'), { code: 'BACHS_CONTACT_EMAIL_REQUIRED' });
  }
  const result = await bachsRequest(configuration, 'POST', '/v1/accounts', {
    contact_email: business.email.trim(),
    display_name: business.name,
    country: 'NG',
    entity_type: 'company',
    configuration: {
      merchant: {
        capabilities: {
          ngn_card_collection: { requested: true },
          bank_transfer: { requested: true },
        },
      },
      recipient: {
        capabilities: {
          payouts: { requested: true },
        },
      },
    },
  }, { idempotencyKey: row.idempotency_key });
  const response = result?.data && typeof result.data === 'object' ? result.data : result;
  const accountId = response?.id;
  if (typeof accountId !== 'string' || !/^acct_[A-Za-z0-9_-]{1,120}$/.test(accountId)) {
    throw Object.assign(new Error('Bachs account response did not contain a valid connected-account ID.'), {
      code: 'BACHS_INVALID_ACCOUNT_RESPONSE',
    });
  }
  const capabilities = {};
  if (response?.capabilities && typeof response.capabilities === 'object') {
    for (const [name, capability] of Object.entries(response.capabilities)) {
      if (!capability || typeof capability !== 'object' || Array.isArray(capability)) continue;
      capabilities[name] = {
        status: typeof capability.status === 'string' ? capability.status : 'unconfirmed',
        ...(typeof capability.requested === 'boolean' ? { requested: capability.requested } : {}),
        confirmed: false,
      };
    }
  }
  db.prepare(
    `UPDATE bachs_business_accounts
     SET account_id = ?, status = 'active', capabilities_json = ?, last_error_code = NULL,
         updated_at = CURRENT_TIMESTAMP
     WHERE business_id = ? AND idempotency_key = ?`
  ).run(accountId, JSON.stringify(capabilities), row.business_id, row.idempotency_key);
  return 'succeeded';
}

async function drainBachsAccountQueue({ limit = 20 } = {}) {
  if (bachsDrainActive) return { processed: 0, succeeded: 0, failed: 0, blocked: 0, busy: true };
  bachsDrainActive = true;
  const result = { processed: 0, succeeded: 0, failed: 0, blocked: 0 };
  try {
    if (process.env.NODE_ENV === 'test' && !bachsDependencies.transport) {
      result.blocked = db.prepare(
        `SELECT COUNT(*) AS count FROM bachs_business_accounts
         WHERE account_id IS NULL AND status = 'pending'`
      ).get().count;
      db.prepare(
        `UPDATE bachs_business_accounts SET last_error_code = 'BACHS_TEST_TRANSPORT_REQUIRED',
         updated_at = CURRENT_TIMESTAMP WHERE account_id IS NULL AND status = 'pending'`
      ).run();
      return result;
    }
    const configuration = getBachsConfiguration();
    if (!configuration.configured) {
      result.blocked = db.prepare(
        `SELECT COUNT(*) AS count FROM bachs_business_accounts
         WHERE account_id IS NULL AND status = 'pending'`
      ).get().count;
      db.prepare(
        `UPDATE bachs_business_accounts SET last_error_code = ?, updated_at = CURRENT_TIMESTAMP
         WHERE account_id IS NULL AND status = 'pending'`
      ).run(configuration.code);
      return result;
    }
    db.prepare(
      `UPDATE bachs_business_accounts
       SET status = CASE WHEN attempts >= ? THEN 'failed' ELSE 'pending' END,
           last_error_code = CASE WHEN attempts >= ? THEN 'WORKER_INTERRUPTED' ELSE last_error_code END,
           updated_at = CURRENT_TIMESTAMP
       WHERE status = 'processing' AND updated_at < datetime('now', '-2 minutes')`
    ).run(BACHS_MAX_ATTEMPTS, BACHS_MAX_ATTEMPTS);
    const rows = db.prepare(
      `SELECT * FROM bachs_business_accounts
       WHERE account_id IS NULL AND status = 'pending' AND next_attempt_at <= CURRENT_TIMESTAMP
       ORDER BY updated_at, business_id LIMIT ?`
    ).all(Math.min(Math.max(Number(limit) || 1, 1), 100));
    for (const row of rows) {
      const claimed = db.prepare(
        `UPDATE bachs_business_accounts
         SET status = 'processing', attempts = attempts + 1, updated_at = CURRENT_TIMESTAMP
         WHERE business_id = ? AND status = 'pending' AND account_id IS NULL`
      ).run(row.business_id);
      if (!claimed.changes) continue;
      result.processed += 1;
      const attempt = row.attempts + 1;
      try {
        const state = await provisionBachsAccount(row);
        if (state === 'blocked') {
          db.prepare(
            `UPDATE bachs_business_accounts SET status = 'pending', updated_at = CURRENT_TIMESTAMP
             WHERE business_id = ? AND status = 'processing'`
          ).run(row.business_id);
          result.blocked += 1;
        } else {
          db.prepare(
            `UPDATE bachs_business_accounts SET status = 'active', next_attempt_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP WHERE business_id = ?`
          ).run(row.business_id);
          result.succeeded += 1;
        }
      } catch (error) {
        const exhausted = attempt >= BACHS_MAX_ATTEMPTS;
        const delay = Math.min(BACHS_RETRY_BASE_MS * (2 ** (attempt - 1)), BACHS_RETRY_MAX_MS);
        const nextAttempt = new Date(Date.now() + delay).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
        db.prepare(
          `UPDATE bachs_business_accounts SET status = ?, last_error_code = ?, next_attempt_at = ?,
           updated_at = CURRENT_TIMESTAMP WHERE business_id = ? AND account_id IS NULL`
        ).run(exhausted ? 'failed' : 'pending', sanitizeBachsError(error), nextAttempt, row.business_id);
        result.failed += 1;
      }
    }
  } finally {
    bachsDrainActive = false;
  }
  return result;
}

function startBachsAccountWorker() {
  if (bachsWorkerTimer) return bachsWorkerTimer;
  bachsWorkerTimer = setInterval(() => {
    drainBachsAccountQueue().catch((error) => {
      console.error('Bachs account provisioning drain failed:', sanitizeBachsError(error));
    });
  }, 5000);
  bachsWorkerTimer.unref?.();
  return bachsWorkerTimer;
}

function stopBachsAccountWorker() {
  if (bachsWorkerTimer) clearInterval(bachsWorkerTimer);
  bachsWorkerTimer = null;
}

function integrationHeaders(integration, credentials) {
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': 'POS.IMARA-Integration/1.0',
  };
  if (integration.provider === 'woocommerce') {
    headers.Authorization = `Basic ${Buffer.from(`${credentials.consumerKey}:${credentials.consumerSecret}`).toString('base64')}`;
  } else if (integration.provider === 'shopify') {
    headers['X-Shopify-Access-Token'] = credentials.accessToken;
  } else {
    headers.Authorization = `Bearer ${credentials.token}`;
  }
  return headers;
}

async function integrationRequest(integration, credentials, method, pathname, body = null) {
  const baseUrl = validateIntegrationBaseUrl(JSON.parse(integration.metadata || '{}').baseUrl, integration.provider);
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || pathname.startsWith('//')) {
    throw Object.assign(new Error('Invalid integration API path.'), { code: 'INVALID_URL' });
  }
  const url = new URL(pathname, baseUrl);
  if (url.origin !== baseUrl.origin) throw Object.assign(new Error('Invalid integration API path.'), { code: 'INVALID_URL' });
  const pinnedAddress = await resolvePublicTarget(url.hostname);
  const headers = integrationHeaders(integration, credentials);
  const result = integrationDependencies.transport
    ? await integrationDependencies.transport({
      url, headers, method, body, timeoutMs: INTEGRATION_TIMEOUT_MS, pinnedAddress,
    })
    : await httpsRequest(url, headers, pinnedAddress, { method, body });
  const statusCode = Number(result?.statusCode);
  if (!Number.isInteger(statusCode) || statusCode < 200 || statusCode >= 300) {
    throw Object.assign(new Error('The provider rejected the synchronization request.'), {
      code: 'PROVIDER_REJECTED', statusCode: Number.isInteger(statusCode) ? statusCode : null,
    });
  }
  return result.body || null;
}

function providerApiPath(provider, resource, externalId = null) {
  const id = externalId ? `/${encodeURIComponent(String(externalId))}` : '';
  if (provider === 'woocommerce') return `/wp-json/wc/v3/${resource}${id}`;
  if (provider === 'shopify') return `/admin/api/2026-10/${resource}${id}.json`;
  return `/${resource}${id}`;
}

function getExternalMapping(integrationId, objectType, localId) {
  return db.prepare(
    `SELECT external_id FROM integration_external_mappings
     WHERE integration_id = ? AND object_type = ? AND local_id = ?`
  ).get(integrationId, objectType, localId)?.external_id || null;
}

function getExternalMappingDetails(integrationId, objectType, localId) {
  return db.prepare(
    `SELECT * FROM integration_external_mappings
     WHERE integration_id = ? AND object_type = ? AND local_id = ?`
  ).get(integrationId, objectType, localId) || null;
}

function saveExternalMapping(integration, objectType, externalId, localId, providerDetails = {}) {
  if (externalId === null || externalId === undefined || String(externalId).length === 0) {
    throw Object.assign(new Error('Provider response did not include an external identifier.'), { code: 'MISSING_EXTERNAL_ID' });
  }
  db.prepare(
    `INSERT INTO integration_external_mappings
       (id,business_id,integration_id,object_type,external_id,local_id,external_variant_id,inventory_item_id)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(integration_id,object_type,local_id) DO UPDATE SET
       external_id=excluded.external_id,
       external_variant_id=COALESCE(excluded.external_variant_id,external_variant_id),
       inventory_item_id=COALESCE(excluded.inventory_item_id,inventory_item_id),
       updated_at=CURRENT_TIMESTAMP`
  ).run(randomUUID(), integration.business_id, integration.id, objectType, String(externalId), String(localId),
    providerDetails.variantId ? String(providerDetails.variantId) : null,
    providerDetails.inventoryItemId ? String(providerDetails.inventoryItemId) : null);
}

function extractProviderResource(provider, response, resource) {
  if (!response) return null;
  if (provider === 'woocommerce') return response;
  if (provider === 'shopify') return response[resource.slice(0, -1)] || response.product || response.order || null;
  return response[resource.slice(0, -1)] || response;
}

async function syncProduct(integration, credentials, productId) {
  const product = db.prepare('SELECT * FROM products WHERE id=? AND business_id=?').get(productId, integration.business_id);
  if (!product) return;
  const productImages = productImagesFromRow(product);
  const mapping = getExternalMappingDetails(integration.id, 'product', product.id);
  const mappedId = mapping?.external_id || null;
  const stock = db.prepare('SELECT COALESCE(SUM(MAX(quantity-reserved,0)),0) AS quantity FROM inventory WHERE product_id=? AND business_id=?')
    .get(product.id, integration.business_id).quantity;
  let resource;
  let path;
  let method;
  if (integration.provider === 'woocommerce') {
    resource = 'products';
    path = providerApiPath(integration.provider, resource, mappedId);
    method = mappedId ? 'PUT' : 'POST';
    const body = {
      name: product.name, description: product.description || '', sku: product.sku || '',
      regular_price: formatMoney(product.selling_price).toFixed(2),
      manage_stock: true, stock_quantity: stock, status: product.status === 'active' ? 'publish' : 'draft',
      meta_data: product.barcode ? [{ key: 'posimara_barcode', value: product.barcode }] : [],
      ...(productImages.length ? { images: productImages.map((src) => ({ src })) } : {}),
    };
    const response = await integrationRequest(integration, credentials, method, path, body);
    const saved = extractProviderResource(integration.provider, response, resource);
    saveExternalMapping(integration, 'product', saved?.id, product.id);
    return;
  }
  if (integration.provider === 'shopify') {
    resource = 'products';
    path = providerApiPath(integration.provider, resource, mappedId);
    method = mappedId ? 'PUT' : 'POST';
    const body = { product: {
      ...(mappedId ? { id: Number(mappedId) || mappedId } : {}),
      title: product.name, body_html: product.description || '',
      status: product.status === 'active' ? 'active' : 'draft',
      variants: [{
        ...(mapping?.external_variant_id ? { id: Number(mapping.external_variant_id) || mapping.external_variant_id } : {}),
        sku: product.sku || '', barcode: product.barcode || '', price: formatMoney(product.selling_price).toFixed(2),
        inventory_management: 'shopify',
      }],
      ...(productImages.length ? { images: productImages.map((src) => ({ src })) } : {}),
    } };
    const response = await integrationRequest(integration, credentials, method, path, body);
    const saved = extractProviderResource(integration.provider, response, resource);
    const variant = saved?.variants?.[0];
    if (!variant?.id || !variant?.inventory_item_id) {
      throw Object.assign(new Error('Shopify response did not include inventory identifiers.'), { code: 'MISSING_EXTERNAL_ID' });
    }
    saveExternalMapping(integration, 'product', saved?.id, product.id, {
      variantId: variant.id, inventoryItemId: variant.inventory_item_id,
    });
    const locationsResponse = await integrationRequest(integration, credentials, 'GET', '/admin/api/2026-10/locations.json');
    const location = locationsResponse?.locations?.find((item) => item?.active !== false);
    if (!location?.id) throw Object.assign(new Error('Shopify returned no active inventory location.'), { code: 'MISSING_EXTERNAL_ID' });
    await integrationRequest(integration, credentials, 'POST', '/admin/api/2026-10/inventory_levels/set.json', {
      location_id: location.id, inventory_item_id: variant.inventory_item_id, available: stock,
    });
    return;
  }
  resource = 'products';
  path = providerApiPath(integration.provider, resource, mappedId);
  method = mappedId ? 'PUT' : 'POST';
  const response = await integrationRequest(integration, credentials, method, path, {
    id: mappedId || undefined, name: product.name, description: product.description || '',
    sku: product.sku || '', barcode: product.barcode || '', category: product.category || '',
    image: product.image || '',
    price: formatMoney(product.selling_price), quantity: stock, status: product.status,
  });
  const saved = extractProviderResource(integration.provider, response, resource);
  saveExternalMapping(integration, 'product', saved?.id, product.id);
}

async function syncOrder(integration, credentials, orderId) {
  const order = db.prepare('SELECT * FROM orders WHERE id=? AND business_id=?').get(orderId, integration.business_id);
  if (!order) return;
  const mappedId = getExternalMapping(integration.id, 'order', order.id)
    || (order.website_integration_id === integration.id ? order.external_order_id : null);
  const items = db.prepare('SELECT * FROM order_items WHERE order_id=?').all(order.id);
  const lines = items.map((item) => {
    const mapping = getExternalMappingDetails(integration.id, 'product', item.product_id);
    if (!mapping) throw Object.assign(new Error('Product mapping is required before order synchronization.'), { code: 'MISSING_PRODUCT_MAPPING' });
    if (integration.provider === 'shopify' && !mapping.external_variant_id) {
      throw Object.assign(new Error('Shopify product variant mapping is required.'), { code: 'MISSING_PRODUCT_MAPPING' });
    }
    return {
      product_id: Number(integration.provider === 'shopify' ? mapping.external_variant_id : mapping.external_id)
        || (integration.provider === 'shopify' ? mapping.external_variant_id : mapping.external_id),
      quantity: item.quantity, total: formatMoney(item.total).toFixed(2),
    };
  });
  const resource = 'orders';
  let path = providerApiPath(integration.provider, resource, mappedId);
  let method = mappedId ? 'PUT' : 'POST';
  let payload;
  if (integration.provider === 'woocommerce') {
    payload = {
      status: order.payment_status === 'paid' ? 'processing' : 'pending',
      line_items: lines, meta_data: [{ key: 'posimara_order_id', value: order.id }],
    };
  } else if (integration.provider === 'shopify') {
    payload = { order: {
      ...(mappedId ? { id: Number(mappedId) || mappedId } : {}),
      financial_status: order.payment_status, fulfillment_status: order.fulfilment_status,
      line_items: lines.map((line) => ({ variant_id: line.product_id, quantity: line.quantity })),
      note_attributes: [{ name: 'posimara_order_id', value: order.id }],
    } };
  } else {
    payload = { id: mappedId || undefined, orderNumber: order.order_number, total: formatMoney(order.total),
      paymentStatus: order.payment_status, fulfilmentStatus: order.fulfilment_status,
      posimaraOrderId: order.id, items: lines };
  }
  const response = await integrationRequest(integration, credentials, method, path, payload);
  const saved = extractProviderResource(integration.provider, response, resource);
  if (!mappedId) saveExternalMapping(integration, 'order', saved?.id, order.id);
}

async function processIntegrationEvent(event) {
  const integration = db.prepare(
    `SELECT * FROM integrations WHERE id=? AND business_id=?
     AND status IN ('configured','connected') AND credentials_encrypted IS NOT NULL`
  ).get(event.integration_id, event.business_id);
  if (!integration) return 'cancelled';
  const credentials = decryptIntegrationCredentials(integration.credentials_encrypted);
  if (event.entity_type === 'product' || event.entity_type === 'inventory') {
    await syncProduct(integration, credentials, event.entity_id);
  } else if (event.entity_type === 'order') {
    await syncOrder(integration, credentials, event.entity_id);
  } else if (event.entity_type === 'payment') {
    const payment = db.prepare('SELECT order_id FROM payments WHERE id=? AND business_id=?').get(event.entity_id, event.business_id);
    if (payment) await syncOrder(integration, credentials, payment.order_id);
  }
  return 'succeeded';
}

async function drainIntegrationSyncQueue({ limit = 20 } = {}) {
  if (integrationDrainActive) return { processed: 0, succeeded: 0, failed: 0, busy: true };
  integrationDrainActive = true;
  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  try {
    db.prepare(
      `UPDATE integration_sync_events SET status=CASE WHEN attempts>=? THEN 'failed' ELSE 'pending' END,
       last_error=CASE WHEN attempts>=? THEN 'WORKER_INTERRUPTED' ELSE last_error END,updated_at=CURRENT_TIMESTAMP
       WHERE status='processing' AND updated_at < datetime('now','-2 minutes')`
    ).run(INTEGRATION_MAX_ATTEMPTS, INTEGRATION_MAX_ATTEMPTS);
    const events = db.prepare(
      `SELECT * FROM integration_sync_events WHERE status='pending' AND next_attempt_at <= CURRENT_TIMESTAMP
       ORDER BY created_at,id LIMIT ?`
    ).all(Math.min(Math.max(Number(limit) || 1, 1), 100));
    for (const event of events) {
      const claimed = db.prepare(
        `UPDATE integration_sync_events SET status='processing',attempts=attempts+1,updated_at=CURRENT_TIMESTAMP
         WHERE id=? AND status='pending'`
      ).run(event.id);
      if (!claimed.changes) continue;
      processed += 1;
      const attempt = event.attempts + 1;
      try {
        const result = await processIntegrationEvent(event);
        const state = result === 'cancelled' ? 'cancelled' : 'succeeded';
          const actualState = db.transaction(() => {
            const updated = db.prepare(
              `UPDATE integration_sync_events SET status=?,last_error=NULL,updated_at=CURRENT_TIMESTAMP
               WHERE id=? AND status='processing'`
            ).run(state, event.id);
            const recordedState = updated.changes ? state : 'cancelled';
            db.prepare('INSERT INTO integration_sync_attempts(id,event_id,attempt,result) VALUES (?,?,?,?)')
              .run(randomUUID(), event.id, attempt, recordedState);
            return recordedState;
          })();
          if (actualState === 'succeeded') succeeded += 1;
        } catch (error) {
        const code = /^[A-Z0-9_]{1,60}$/.test(error.code || '') ? error.code : 'SYNC_FAILED';
        const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : null;
        const exhausted = attempt >= INTEGRATION_MAX_ATTEMPTS;
        const delay = Math.min(INTEGRATION_RETRY_BASE_MS * (2 ** (attempt - 1)), INTEGRATION_RETRY_MAX_MS);
        const nextAttempt = new Date(Date.now() + delay).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
        const actualState = db.transaction(() => {
          db.prepare(
            `UPDATE integration_sync_events SET status=?,next_attempt_at=?,last_error=?,updated_at=CURRENT_TIMESTAMP
             WHERE id=? AND status='processing'`
          ).run(exhausted ? 'failed' : 'pending', nextAttempt, code, event.id);
          const status = db.prepare('SELECT status FROM integration_sync_events WHERE id=?').get(event.id)?.status;
          db.prepare(
            'INSERT INTO integration_sync_attempts(id,event_id,attempt,result,error_code,status_code) VALUES (?,?,?,?,?,?)'
          ).run(randomUUID(), event.id, attempt, status === 'cancelled' ? 'cancelled' : 'failed', code, statusCode);
          return status;
        })();
        if (actualState !== 'cancelled') failed += 1;
      }
    }
  } finally {
    integrationDrainActive = false;
  }
  return { processed, succeeded, failed };
}

function startIntegrationSyncWorker() {
  if (integrationWorkerTimer) return integrationWorkerTimer;
  integrationWorkerTimer = setInterval(() => {
    drainIntegrationSyncQueue().catch((error) => {
      console.error('Integration sync queue drain failed:', error.code || 'WORKER_ERROR');
    });
  }, 5000);
  integrationWorkerTimer.unref?.();
  return integrationWorkerTimer;
}

function stopIntegrationSyncWorker() {
  if (integrationWorkerTimer) clearInterval(integrationWorkerTimer);
  integrationWorkerTimer = null;
}

function getBusinessStaff(businessId, viewerId) {
  const accessibleBranchIds = viewerId ? getAccessibleBranchIds(viewerId, businessId) : null;
  const rows = db.prepare(
    `SELECT u.id, u.name, u.email, u.role, u.status, u.created_at, s.id AS staff_member_id,
       s.role AS staff_role, s.status AS staff_status, COALESCE(s.branch_scope_enabled, 0) AS branch_scope_enabled,
       (SELECT COUNT(*) FROM orders o WHERE o.business_id = u.business_id AND o.cashier_id = u.id
         AND o.payment_status IN ('paid', 'partially_refunded', 'refunded')) AS completed_sales,
       (SELECT COALESCE(SUM(o.total), 0) FROM orders o WHERE o.business_id = u.business_id AND o.cashier_id = u.id
         AND o.payment_status IN ('paid', 'partially_refunded', 'refunded'))
       - (SELECT COALESCE(SUM(r.amount), 0) FROM refunds r JOIN orders ro ON ro.id = r.order_id
           WHERE ro.business_id = u.business_id AND ro.cashier_id = u.id AND r.status = 'approved') AS net_sales
     FROM users u
     LEFT JOIN staff_members s ON s.user_id = u.id AND s.business_id = u.business_id
     WHERE u.business_id = ? ORDER BY u.name ASC`
  ).all(businessId);
  const branches = db.prepare(
    `SELECT sb.user_id, b.id, b.name FROM staff_branch_assignments sb
     JOIN branches b ON b.id = sb.branch_id AND b.business_id = sb.business_id
     WHERE sb.business_id = ? ORDER BY b.name`
  ).all(businessId);
  const branchesByUser = new Map();
  for (const branch of branches) {
    const assigned = branchesByUser.get(branch.user_id) || [];
    assigned.push({ id: branch.id, name: branch.name });
    branchesByUser.set(branch.user_id, assigned);
  }
  return rows.map((row) => {
    const memberBranches = branchesByUser.get(row.id) || [];
    if (accessibleBranchIds !== null && (!row.branch_scope_enabled
      || !memberBranches.some((branch) => accessibleBranchIds.includes(branch.id)))) return null;
    let completedSales = Number(row.completed_sales || 0);
    let netSales = row.net_sales;
    const visibleBranches = accessibleBranchIds === null
      ? memberBranches
      : memberBranches.filter((branch) => accessibleBranchIds.includes(branch.id));
    if (accessibleBranchIds !== null) {
      if (!accessibleBranchIds.length) {
        completedSales = 0;
        netSales = 0;
      } else {
        const placeholders = accessibleBranchIds.map(() => '?').join(',');
        const totals = db.prepare(
          `SELECT COUNT(*) AS completed_sales,
             COALESCE(SUM(o.total - COALESCE((
               SELECT SUM(r.amount) FROM refunds r WHERE r.order_id = o.id AND r.status = 'approved'
             ), 0)), 0) AS net_sales
           FROM orders o WHERE o.business_id = ? AND o.cashier_id = ? AND o.branch_id IN (${placeholders})
             AND o.payment_status IN ('paid', 'partially_refunded', 'refunded')`
        ).get(businessId, row.id, ...accessibleBranchIds);
        completedSales = Number(totals.completed_sales || 0);
        netSales = totals.net_sales;
      }
    }
    return {
      ...row,
      role: row.staff_role || row.role,
      status: row.staff_status || row.status,
      completed_sales: completedSales,
      net_sales: formatMoney(netSales),
      branches: visibleBranches,
      branch_assignments_truncated: visibleBranches.length !== memberBranches.length,
      permissions: ROLE_PERMISSIONS[row.staff_role || row.role] || [],
    };
  }).filter(Boolean);
}

function userCanAccessBranch(userId, businessId, branchId) {
  const staff = db.prepare(
    `SELECT branch_scope_enabled FROM staff_members WHERE user_id = ? AND business_id = ?`
  ).get(userId, businessId);
  if (!staff?.branch_scope_enabled) return true;
  return Boolean(db.prepare(
    'SELECT 1 FROM staff_branch_assignments WHERE user_id = ? AND business_id = ? AND branch_id = ?'
  ).get(userId, businessId, branchId));
}

function getAccessibleBranchIds(userId, businessId) {
  const staff = db.prepare(
    'SELECT branch_scope_enabled FROM staff_members WHERE user_id = ? AND business_id = ?'
  ).get(userId, businessId);
  if (!staff?.branch_scope_enabled) return null;
  return db.prepare(
    'SELECT branch_id FROM staff_branch_assignments WHERE user_id = ? AND business_id = ?'
  ).all(userId, businessId).map((row) => row.branch_id);
}

function reportBranchScope(userId, businessId, branchColumn) {
  const branchIds = getAccessibleBranchIds(userId, businessId);
  if (branchIds === null) return { sql: '1 = 1', params: [] };
  if (!branchIds.length) return { sql: '0 = 1', params: [] };
  return {
    sql: `${branchColumn} IN (${branchIds.map(() => '?').join(',')})`,
    params: branchIds,
  };
}

function resolvePaymentForOrder(orderId, businessId, paymentId = null) {
  if (paymentId) {
    return db.prepare('SELECT * FROM payments WHERE id = ? AND business_id = ?').get(paymentId, businessId);
  }

  return db.prepare(
    `SELECT * FROM payments WHERE order_id = ? AND business_id = ?
     ORDER BY CASE WHEN status IN ('paid', 'partially_refunded') THEN 0 ELSE 1 END,
              created_at DESC, rowid DESC LIMIT 1`
  ).get(orderId, businessId);
}

function getPaymentConfirmationSource(payment) {
  if (payment.status !== 'paid' && !['partially_refunded', 'refunded'].includes(payment.status)) {
    return 'awaiting_confirmation';
  }
  if (payment.provider === 'bachs') return 'provider_verified';
  if (['woocommerce', 'shopify', 'custom'].includes(payment.provider)) return 'signed_integration_reported';
  if (payment.provider === 'manual' && payment.method === 'cash') return 'cash_recorded';
  if (payment.provider === 'manual') return 'staff_attested';
  if (process.env.NODE_ENV === 'test' && ['sandbox', 'unconfigured'].includes(payment.provider)) {
    return 'test_verified';
  }
  return 'unverified_source';
}

function serializeRefund(refund) {
  const returnedItems = db.prepare(
    `SELECT ri.product_id AS productId, p.name AS productName, ri.quantity, ri.restock
     FROM refund_items ri JOIN products p ON p.id = ri.product_id
     WHERE ri.refund_id = ? ORDER BY p.name ASC`
  ).all(refund.id);
  const staff = db.prepare(
    `SELECT requested.name AS requested_by_name, resolved.name AS resolved_by_name
     FROM refunds r
     LEFT JOIN users requested ON requested.id = r.requested_by
     LEFT JOIN users resolved ON resolved.id = r.resolved_by
     WHERE r.id = ?`
  ).get(refund.id);
  const orderDetails = db.prepare(
    `SELECT o.order_number, p.reference AS payment_reference
     FROM orders o LEFT JOIN payments p ON p.id = ? AND p.business_id = o.business_id
     WHERE o.id = ? AND o.business_id = ?`
  ).get(refund.payment_id, refund.order_id, refund.business_id) || {};

  return {
    ...refund,
    ...orderDetails,
    amount: formatMoney(refund.amount),
    ...staff,
    returnedItems: returnedItems.map((item) => ({ ...item, restock: Boolean(item.restock) })),
  };
}

function generateToken(user) {
  return jwt.sign(
    {
      token_type: 'business_user',
      id: user.id,
      business_id: user.business_id,
      email: user.email,
      role: user.role,
      auth_version: user.auth_version || 0,
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function invalidateApiKeyForAuthFailure(key, reason) {
  db.transaction(() => {
    const updated = db.prepare(
      `UPDATE api_keys SET revoked_at = CURRENT_TIMESTAMP, revocation_reason = ?
       WHERE id = ? AND revoked_at IS NULL`
    ).run(reason, key.api_key_id);
    if (updated.changes) {
      recordAudit({
        businessId: key.api_key_business_id,
        actorId: null,
        action: 'api_key.invalidated',
        details: { keyId: key.api_key_id, creatorId: key.creator_id, reason },
      });
    }
  })();
}

function authenticateApiKey(token, req, res, next) {
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const key = db.prepare(
    `SELECT k.id AS api_key_id, k.business_id AS api_key_business_id,
            k.creator_id, k.creator_role, k.permissions_hash, k.creator_auth_version,
            k.expires_at, k.revoked_at, u.*
     FROM api_keys k JOIN users u ON u.id = k.creator_id AND u.business_id = k.business_id
     WHERE k.token_hash = ?`
  ).get(tokenHash);
  if (!key || key.revoked_at || !Number.isFinite(Date.parse(key.expires_at)) || Date.parse(key.expires_at) <= Date.now()) {
    return res.status(401).json({ message: 'Invalid or expired API key' });
  }

  let invalidationReason = null;
  if (key.status !== 'active') invalidationReason = 'creator_disabled';
  else if (key.business_id !== key.api_key_business_id) invalidationReason = 'creator_business_changed';
  else if (key.role !== key.creator_role
    || permissionFingerprint(key.role) !== key.permissions_hash) {
    invalidationReason = 'creator_role_or_permissions_changed';
  } else if ((key.auth_version ?? 0) !== key.creator_auth_version) {
    invalidationReason = 'creator_credentials_changed';
  }
  if (invalidationReason) {
    invalidateApiKeyForAuthFailure(key, invalidationReason);
    return res.status(401).json({ message: 'Invalid or expired API key' });
  }

  const touched = db.prepare(
    `UPDATE api_keys SET last_used_at = CURRENT_TIMESTAMP
     WHERE id = ? AND revoked_at IS NULL AND julianday(expires_at) > julianday('now')`
  ).run(key.api_key_id);
  if (!touched.changes) return res.status(401).json({ message: 'Invalid or expired API key' });
  const authenticatedUser = sanitizeUser(key);
  for (const field of [
    'api_key_id', 'api_key_business_id', 'creator_id', 'creator_role',
    'permissions_hash', 'creator_auth_version', 'expires_at', 'revoked_at',
  ]) delete authenticatedUser[field];
  req.user = { ...authenticatedUser, role: key.role };
  req.authenticatedWithApiKey = true;
  req.apiKeyId = key.api_key_id;
  const apiKeyEntitlement = effectiveFeature(db, {
    feature: 'api_keys', businessId: req.user.business_id, userId: req.user.id,
  });
  if (!apiKeyEntitlement.enabled) {
    return res.status(403).json({
      message: 'API keys require a Business plan.',
      code: 'FEATURE_DISABLED',
      feature: 'api_keys',
    });
  }
  return next();
}

function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ message: 'Authentication required' });
  }
  if (token.startsWith(API_KEY_PREFIX)) {
    try {
      return authenticateApiKey(token, req, res, next);
    } catch (error) {
      return res.status(401).json({ message: 'Invalid or expired API key' });
    }
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.token_type === 'platform_admin') {
      return res.status(401).json({ message: 'Invalid business user session' });
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(decoded.id);

    if (!user) {
      return res.status(401).json({ message: 'User not found' });
    }
    if (user.status !== 'active') {
      return res.status(401).json({ message: 'User account is inactive' });
    }
    if ((decoded.auth_version ?? 0) !== (user.auth_version ?? 0)) {
      return res.status(401).json({ message: 'Session is no longer valid' });
    }

    req.user = { ...sanitizeUser(user), role: user.role };
    return next();
  } catch (error) {
    return res.status(401).json({ message: 'Invalid or expired token' });
  }
}

app.use(['/api/developer-keys', '/api/api-keys'], authRequired, enforceFeature(db, 'api_keys'));
app.use('/api/inventory/transfers', authRequired, enforceFeature(db, 'stock_transfers'));
app.use([
  '/api/reports/analytics', '/api/reports/expenses',
  '/api/reports/products', '/api/reports/best-selling-products',
  '/api/reports/best-sellers', '/api/reports/inventory', '/api/reports/payments',
  '/api/reports/branches', '/api/reports/branch-performance',
  '/api/reports/profit-and-loss', '/api/reports/profit-loss',
  '/api/reports/cashiers', '/api/reports/cashier-performance',
  '/api/reports/refunds', '/api/staff/:staffId/sales',
], authRequired, enforceFeature(db, 'advanced_reports'));
app.use('/api/integrations', (req, res, next) => {
  if (req.path.startsWith('/webhooks/')) return next();
  return authRequired(req, res, () => enforceFeature(db, 'integrations')(req, res, next));
});

function fromBusiness(req) {
  return req.user?.business_id;
}

function createTables() {
  const schema = `
    CREATE TABLE IF NOT EXISTS businesses (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      currency TEXT DEFAULT 'NGN',
      timezone TEXT DEFAULT 'Africa/Lagos',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Owner',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id)
    );

    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      name TEXT NOT NULL,
      address TEXT,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id)
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id)
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT,
      name TEXT NOT NULL,
      description TEXT,
      sku TEXT,
      barcode TEXT,
      category TEXT,
      image TEXT,
      images_json TEXT NOT NULL DEFAULT '[]',
      selling_price INTEGER NOT NULL DEFAULT 0,
      cost_price INTEGER NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 0,
      min_stock INTEGER NOT NULL DEFAULT 5,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (branch_id) REFERENCES branches(id)
    );

    CREATE TABLE IF NOT EXISTS staff_members (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Cashier',
      status TEXT NOT NULL DEFAULT 'active',
      created_by TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      actor_id TEXT,
      action TEXT NOT NULL,
      details TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (actor_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      address TEXT,
      notes TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id)
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT,
      cashier_id TEXT,
      customer_id TEXT,
      order_number TEXT NOT NULL,
      source TEXT DEFAULT 'pos',
      subtotal INTEGER NOT NULL DEFAULT 0,
      discount INTEGER NOT NULL DEFAULT 0,
      tax INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL DEFAULT 0,
      payment_status TEXT DEFAULT 'pending',
      fulfilment_status TEXT DEFAULT 'pending',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (branch_id) REFERENCES branches(id),
      FOREIGN KEY (cashier_id) REFERENCES users(id),
      FOREIGN KEY (customer_id) REFERENCES customers(id)
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price INTEGER NOT NULL,
      total INTEGER NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (order_id) REFERENCES orders(id),
      FOREIGN KEY (product_id) REFERENCES products(id)
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      order_id TEXT NOT NULL,
      reference TEXT NOT NULL UNIQUE,
      provider TEXT DEFAULT 'manual',
      method TEXT NOT NULL,
      amount INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      external_reference TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (order_id) REFERENCES orders(id)
    );

    CREATE TABLE IF NOT EXISTS receipts (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      order_id TEXT NOT NULL,
      receipt_number TEXT NOT NULL,
      payment_reference TEXT,
      pdf_url TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (order_id) REFERENCES orders(id)
    );

    CREATE TABLE IF NOT EXISTS refunds (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      order_id TEXT NOT NULL,
      payment_id TEXT,
      amount INTEGER NOT NULL DEFAULT 0,
      reason TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (order_id) REFERENCES orders(id),
      FOREIGN KEY (payment_id) REFERENCES payments(id)
    );

    CREATE TABLE IF NOT EXISTS refund_items (
      id TEXT PRIMARY KEY,
      refund_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (refund_id) REFERENCES refunds(id),
      FOREIGN KEY (product_id) REFERENCES products(id),
      UNIQUE (refund_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS inventory (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      branch_id TEXT,
      quantity INTEGER NOT NULL DEFAULT 0,
      reserved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (branch_id) REFERENCES branches(id)
    );

    CREATE TABLE IF NOT EXISTS inventory_movements (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      branch_id TEXT,
      change INTEGER NOT NULL,
      reason TEXT,
      created_by TEXT,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    );
  `;

  db.exec(schema);
  ensurePlatformSchema(db);
}

// Additive migrations are intentionally separate from the original schema so existing
// SQLite installations retain their data and can be upgraded without a rebuild.
function runMigrations() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  const isApplied = (version) => Boolean(db.prepare('SELECT version FROM schema_migrations WHERE version = ?').get(version));
  if (!isApplied(1)) db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS business_settings (
        business_id TEXT NOT NULL,
        setting_key TEXT NOT NULL,
        setting_value TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (business_id, setting_key),
        FOREIGN KEY (business_id) REFERENCES businesses(id)
      );
      CREATE TABLE IF NOT EXISTS receipt_settings (
        business_id TEXT PRIMARY KEY,
        business_name TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        header TEXT NOT NULL DEFAULT '',
        footer TEXT NOT NULL DEFAULT '',
        show_tax INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id)
      );
      CREATE TABLE IF NOT EXISTS expenses (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        branch_id TEXT,
        created_by TEXT,
        description TEXT NOT NULL,
        category TEXT NOT NULL,
        amount INTEGER NOT NULL CHECK (amount > 0),
        expense_date TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (branch_id) REFERENCES branches(id),
        FOREIGN KEY (created_by) REFERENCES users(id)
      );
      CREATE TABLE IF NOT EXISTS stock_transfers (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        from_branch_id TEXT NOT NULL,
        to_branch_id TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        status TEXT NOT NULL DEFAULT 'completed',
        note TEXT NOT NULL DEFAULT '',
        created_by TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (product_id) REFERENCES products(id),
        FOREIGN KEY (from_branch_id) REFERENCES branches(id),
        FOREIGN KEY (to_branch_id) REFERENCES branches(id),
        FOREIGN KEY (created_by) REFERENCES users(id)
      );
      CREATE TABLE IF NOT EXISTS offline_sync_events (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        client_id TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        response_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (business_id, user_id, client_id),
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (user_id) REFERENCES users(id)
      );
      CREATE TABLE IF NOT EXISTS integrations (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'disconnected',
        metadata TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (business_id, provider),
        FOREIGN KEY (business_id) REFERENCES businesses(id)
      );
      CREATE INDEX IF NOT EXISTS idx_movements_business_created ON inventory_movements(business_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_expenses_business_date ON expenses(business_id, expense_date);
      CREATE INDEX IF NOT EXISTS idx_orders_business_branch_date ON orders(business_id, branch_id, created_at);
      INSERT INTO schema_migrations (version) VALUES (1);
    `);
  })();

  if (!isApplied(2)) db.transaction(() => {
    const userColumns = db.prepare('PRAGMA table_info(users)').all();
    if (!userColumns.some((column) => column.name === 'auth_version')) {
      db.exec('ALTER TABLE users ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 0');
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_reset_tokens_user ON password_reset_tokens(user_id);
      CREATE TABLE IF NOT EXISTS contact_submissions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        topic TEXT NOT NULL DEFAULT '',
        message TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'new',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_contact_submissions_created ON contact_submissions(created_at);
      INSERT INTO schema_migrations (version) VALUES (2);
    `);
  })();

  if (!isApplied(3)) db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS suppliers (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        name TEXT NOT NULL,
        contact_name TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_suppliers_business_name
        ON suppliers(business_id, lower(name));
      CREATE INDEX IF NOT EXISTS idx_suppliers_business_status
        ON suppliers(business_id, status, name);

      CREATE TABLE IF NOT EXISTS purchases (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        supplier_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered', 'received')),
        total_cost INTEGER NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
        notes TEXT NOT NULL DEFAULT '',
        created_by TEXT,
        received_by TEXT,
        received_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
        FOREIGN KEY (branch_id) REFERENCES branches(id),
        FOREIGN KEY (created_by) REFERENCES users(id),
        FOREIGN KEY (received_by) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_purchases_business_created
        ON purchases(business_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_purchases_supplier
        ON purchases(business_id, supplier_id, created_at);

      CREATE TABLE IF NOT EXISTS purchase_items (
        id TEXT PRIMARY KEY,
        purchase_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        product_name TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        received_quantity INTEGER NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
        unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id),
        UNIQUE (purchase_id, product_id),
        CHECK (received_quantity <= quantity)
      );
      CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items(purchase_id);
      INSERT INTO schema_migrations (version) VALUES (3);
    `);
  })();

  if (!isApplied(4)) db.transaction(() => {
    const integrationColumns = db.prepare('PRAGMA table_info(integrations)').all();
    if (!integrationColumns.some((column) => column.name === 'credentials_encrypted')) {
      db.exec('ALTER TABLE integrations ADD COLUMN credentials_encrypted TEXT');
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS integration_webhook_events (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        integration_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (integration_id, event_id),
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (integration_id) REFERENCES integrations(id)
      );
      CREATE INDEX IF NOT EXISTS idx_integration_webhooks_business_created
        ON integration_webhook_events(business_id, created_at);
      INSERT INTO schema_migrations (version) VALUES (4);
    `);
  })();

  if (!isApplied(5)) db.transaction(() => {
    const businessColumns = db.prepare('PRAGMA table_info(businesses)').all();
    if (!businessColumns.some((column) => column.name === 'address')) {
      db.exec("ALTER TABLE businesses ADD COLUMN address TEXT NOT NULL DEFAULT ''");
    }
    db.exec('INSERT INTO schema_migrations (version) VALUES (5)');
  })();

  if (!isApplied(6)) db.transaction(() => {
    const orderColumns = db.prepare('PRAGMA table_info(orders)').all().map((column) => column.name);
    if (!orderColumns.includes('website_integration_id')) db.exec('ALTER TABLE orders ADD COLUMN website_integration_id TEXT');
    if (!orderColumns.includes('external_order_id')) db.exec('ALTER TABLE orders ADD COLUMN external_order_id TEXT');
    if (!orderColumns.includes('external_customer_id')) db.exec('ALTER TABLE orders ADD COLUMN external_customer_id TEXT');
    if (!orderColumns.includes('external_payment_status')) db.exec('ALTER TABLE orders ADD COLUMN external_payment_status TEXT');
    if (!orderColumns.includes('external_fulfilment_status')) db.exec('ALTER TABLE orders ADD COLUMN external_fulfilment_status TEXT');
    if (!orderColumns.includes('website_stock_state')) db.exec("ALTER TABLE orders ADD COLUMN website_stock_state TEXT NOT NULL DEFAULT 'none'");
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_website_external
        ON orders(website_integration_id, external_order_id)
        WHERE website_integration_id IS NOT NULL AND external_order_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS integration_external_mappings (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        integration_id TEXT NOT NULL,
        object_type TEXT NOT NULL CHECK (object_type IN ('product', 'order')),
        external_id TEXT NOT NULL,
        local_id TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (integration_id, object_type, external_id),
        UNIQUE (integration_id, object_type, local_id),
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (integration_id) REFERENCES integrations(id)
      );
      CREATE INDEX IF NOT EXISTS idx_integration_mappings_business
        ON integration_external_mappings(business_id, integration_id, object_type);
      CREATE TABLE IF NOT EXISTS integration_sync_events (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        integration_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        entity_type TEXT NOT NULL CHECK (entity_type IN ('product', 'inventory', 'order', 'payment')),
        entity_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'succeeded', 'failed', 'cancelled')),
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_error TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (integration_id) REFERENCES integrations(id)
      );
      CREATE INDEX IF NOT EXISTS idx_integration_sync_due
        ON integration_sync_events(status, next_attempt_at, created_at);
      CREATE TABLE IF NOT EXISTS integration_sync_attempts (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        attempt INTEGER NOT NULL,
        result TEXT NOT NULL CHECK (result IN ('succeeded', 'failed', 'cancelled')),
        error_code TEXT,
        status_code INTEGER,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (event_id) REFERENCES integration_sync_events(id) ON DELETE CASCADE
      );

      CREATE TRIGGER IF NOT EXISTS integration_enqueue_product_insert
      AFTER INSERT ON products BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'product.upsert', 'product', NEW.id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL;
      END;
      CREATE TRIGGER IF NOT EXISTS integration_enqueue_product_update
      AFTER UPDATE OF name,description,sku,barcode,category,image,selling_price,cost_price,quantity,min_stock,status ON products BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'product.upsert', 'product', NEW.id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL;
      END;
      CREATE TRIGGER IF NOT EXISTS integration_enqueue_inventory_insert
      AFTER INSERT ON inventory BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'inventory.upsert', 'inventory', NEW.product_id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL;
      END;
      CREATE TRIGGER IF NOT EXISTS integration_enqueue_inventory_update
      AFTER UPDATE OF quantity,reserved ON inventory BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'inventory.upsert', 'inventory', NEW.product_id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL;
      END;
      CREATE TRIGGER IF NOT EXISTS integration_enqueue_order_insert
      AFTER INSERT ON orders BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'order.upsert', 'order', NEW.id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL AND NEW.website_integration_id IS NULL;
      END;
      CREATE TRIGGER IF NOT EXISTS integration_enqueue_order_update
      AFTER UPDATE OF payment_status,fulfilment_status ON orders BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id,
          CASE WHEN OLD.payment_status != NEW.payment_status THEN 'payment.upsert' ELSE 'fulfilment.upsert' END,
          CASE WHEN OLD.payment_status != NEW.payment_status THEN 'payment' ELSE 'order' END, NEW.id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL AND NEW.website_integration_id IS NULL;
      END;
      CREATE TRIGGER IF NOT EXISTS integration_enqueue_payment_insert
      AFTER INSERT ON payments BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'payment.upsert', 'payment', NEW.id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.id=NEW.order_id AND o.website_integration_id=i.id);
      END;
    `);
    db.prepare('INSERT INTO schema_migrations (version) VALUES (6)').run();
  })();
  if (!isApplied(7)) db.transaction(() => {
    const mappingColumns = db.prepare('PRAGMA table_info(integration_external_mappings)').all().map((column) => column.name);
    if (!mappingColumns.includes('external_variant_id')) db.exec('ALTER TABLE integration_external_mappings ADD COLUMN external_variant_id TEXT');
    if (!mappingColumns.includes('inventory_item_id')) db.exec('ALTER TABLE integration_external_mappings ADD COLUMN inventory_item_id TEXT');
    db.exec(`
      DROP TRIGGER IF EXISTS integration_enqueue_order_update;
      CREATE TRIGGER integration_enqueue_order_update
      AFTER UPDATE OF payment_status ON orders BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'payment.upsert', 'order', NEW.id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL AND NEW.website_integration_id IS NULL
          AND OLD.payment_status != NEW.payment_status;
      END;
      CREATE TRIGGER IF NOT EXISTS integration_enqueue_payment_update
      AFTER UPDATE OF status,amount,external_reference ON payments BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'payment.upsert', 'payment', NEW.id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.id=NEW.order_id AND o.website_integration_id=i.id);
      END;
      CREATE TRIGGER IF NOT EXISTS integration_enqueue_fulfilment_update
      AFTER UPDATE OF fulfilment_status ON orders BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'fulfilment.upsert', 'order', NEW.id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL AND NEW.website_integration_id IS NULL
          AND OLD.fulfilment_status != NEW.fulfilment_status;
      END;
    `);
    db.prepare('INSERT INTO schema_migrations (version) VALUES (7)').run();
  })();
  if (!isApplied(8)) db.transaction(() => {
    const orderColumns = db.prepare('PRAGMA table_info(orders)').all().map((column) => column.name);
    if (!orderColumns.includes('external_customer_name')) db.exec('ALTER TABLE orders ADD COLUMN external_customer_name TEXT');
    if (!orderColumns.includes('external_customer_email')) db.exec('ALTER TABLE orders ADD COLUMN external_customer_email TEXT');
    db.prepare('INSERT INTO schema_migrations (version) VALUES (8)').run();
  })();
  if (!isApplied(9)) db.transaction(() => {
    db.exec(`
      DROP TRIGGER IF EXISTS integration_enqueue_order_update;
      CREATE TRIGGER integration_enqueue_order_update
      AFTER UPDATE OF payment_status ON orders BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'payment.upsert', 'order', NEW.id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL
          AND (NEW.website_integration_id IS NULL OR NEW.website_integration_id=i.id)
          AND OLD.payment_status != NEW.payment_status;
      END;
      DROP TRIGGER IF EXISTS integration_enqueue_fulfilment_update;
      CREATE TRIGGER integration_enqueue_fulfilment_update
      AFTER UPDATE OF fulfilment_status ON orders BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'fulfilment.upsert', 'order', NEW.id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL
          AND (NEW.website_integration_id IS NULL OR NEW.website_integration_id=i.id)
          AND OLD.fulfilment_status != NEW.fulfilment_status;
      END;
      DROP TRIGGER IF EXISTS integration_enqueue_payment_update;
      CREATE TRIGGER integration_enqueue_payment_update
      AFTER UPDATE OF status,amount,external_reference ON payments BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'payment.upsert', 'payment', NEW.id
        FROM integrations i JOIN orders o ON o.id=NEW.order_id AND o.business_id=NEW.business_id
        WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL
          AND (o.website_integration_id IS NULL OR o.website_integration_id=i.id)
          AND (OLD.status != NEW.status OR OLD.amount != NEW.amount OR OLD.external_reference IS NOT NEW.external_reference);
      END;
    `);
    db.prepare('INSERT INTO schema_migrations (version) VALUES (9)').run();
  })();
  if (!isApplied(10)) db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS qr_payment_sessions (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        order_id TEXT NOT NULL,
        payment_id TEXT NOT NULL UNIQUE,
        token_hash TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('active', 'expired', 'cancelled', 'completed')),
        expires_at INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (branch_id) REFERENCES branches(id),
        FOREIGN KEY (order_id) REFERENCES orders(id),
        FOREIGN KEY (payment_id) REFERENCES payments(id)
      );
      CREATE INDEX IF NOT EXISTS idx_qr_payment_sessions_order_status
        ON qr_payment_sessions(business_id, order_id, status);
      INSERT INTO schema_migrations (version) VALUES (10);
    `);
  })();
  if (!isApplied(11)) db.transaction(() => {
    const qrColumns = db.prepare('PRAGMA table_info(qr_payment_sessions)').all().map((column) => column.name);
    if (!qrColumns.includes('provider_checkout_id')) db.exec('ALTER TABLE qr_payment_sessions ADD COLUMN provider_checkout_id TEXT');
    if (!qrColumns.includes('provider_checkout_url')) db.exec('ALTER TABLE qr_payment_sessions ADD COLUMN provider_checkout_url TEXT');
    if (!qrColumns.includes('provider_checkout_attempted')) db.exec('ALTER TABLE qr_payment_sessions ADD COLUMN provider_checkout_attempted INTEGER NOT NULL DEFAULT 0');
    if (!qrColumns.includes('provider_payment_status')) db.exec('ALTER TABLE qr_payment_sessions ADD COLUMN provider_payment_status TEXT');
    if (!qrColumns.includes('provider_collection_status')) db.exec('ALTER TABLE qr_payment_sessions ADD COLUMN provider_collection_status TEXT');
    db.exec(`
      CREATE TABLE IF NOT EXISTS bachs_business_accounts (
        business_id TEXT PRIMARY KEY,
        account_id TEXT UNIQUE,
        status TEXT NOT NULL DEFAULT 'pending',
        idempotency_key TEXT NOT NULL UNIQUE,
        capabilities_json TEXT NOT NULL DEFAULT '{}',
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_error_code TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id)
      );
      CREATE INDEX IF NOT EXISTS idx_bachs_accounts_due
        ON bachs_business_accounts(status, next_attempt_at);
      CREATE TABLE IF NOT EXISTS bachs_webhook_events (
        event_id TEXT PRIMARY KEY,
        payload_hash TEXT NOT NULL,
        event_type TEXT NOT NULL,
        received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_bachs_webhook_received
        ON bachs_webhook_events(received_at);
      INSERT OR IGNORE INTO bachs_business_accounts (business_id, status, idempotency_key)
        SELECT id, 'pending', 'bachs-account-' || id FROM businesses;
      INSERT INTO schema_migrations (version) VALUES (11);
    `);
  })();
  if (!isApplied(12)) db.transaction(() => {
    const accountColumns = db.prepare('PRAGMA table_info(bachs_business_accounts)').all().map((column) => column.name);
    if (!accountColumns.includes('onboarding_status')) {
      db.exec("ALTER TABLE bachs_business_accounts ADD COLUMN onboarding_status TEXT NOT NULL DEFAULT 'not_started'");
    }
    db.exec('INSERT INTO schema_migrations (version) VALUES (12)');
  })();
  if (!isApplied(13)) db.transaction(() => {
    const qrColumns = db.prepare('PRAGMA table_info(qr_payment_sessions)').all().map((column) => column.name);
    if (!qrColumns.includes('provider_checkout_expires_at')) {
      db.exec('ALTER TABLE qr_payment_sessions ADD COLUMN provider_checkout_expires_at INTEGER');
    }
    if (!qrColumns.includes('provider_checkout_superseded')) {
      db.exec('ALTER TABLE qr_payment_sessions ADD COLUMN provider_checkout_superseded INTEGER NOT NULL DEFAULT 0');
    }
    db.exec('INSERT INTO schema_migrations (version) VALUES (13)');
  })();
  if (!isApplied(14)) db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS bachs_payout_requests (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        reference TEXT NOT NULL,
        destination_id TEXT NOT NULL,
        amount TEXT NOT NULL,
        currency TEXT NOT NULL,
        available_balance_at_request TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('submitting', 'unknown', 'submitted', 'failed')),
        provider_payout_id TEXT,
        provider_status TEXT,
        fee TEXT,
        total_debited TEXT,
        last_error_code TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        UNIQUE (business_id, request_id),
        UNIQUE (account_id, reference)
      );
      CREATE INDEX IF NOT EXISTS idx_bachs_payout_requests_recent
        ON bachs_payout_requests(business_id, created_at DESC);
      INSERT INTO schema_migrations (version) VALUES (14);
    `);
  })();
  if (!isApplied(15)) db.transaction(() => {
    const payoutColumns = db.prepare('PRAGMA table_info(bachs_payout_requests)').all().map((column) => column.name);
    if (!payoutColumns.includes('available_balance_at_request')) {
      db.exec('ALTER TABLE bachs_payout_requests ADD COLUMN available_balance_at_request TEXT');
    }
    db.exec('INSERT INTO schema_migrations (version) VALUES (15)');
  })();
  if (!isApplied(16)) db.transaction(() => {
    const receiptColumns = db.prepare('PRAGMA table_info(receipts)').all().map((column) => column.name);
    const refundColumns = db.prepare('PRAGMA table_info(refunds)').all().map((column) => column.name);
    const refundItemColumns = db.prepare('PRAGMA table_info(refund_items)').all().map((column) => column.name);
    if (!receiptColumns.includes('share_token_hash')) {
      db.exec('ALTER TABLE receipts ADD COLUMN share_token_hash TEXT');
    }
    if (!receiptColumns.includes('share_expires_at')) {
      db.exec('ALTER TABLE receipts ADD COLUMN share_expires_at INTEGER');
    }
    if (!refundColumns.includes('requested_by')) {
      db.exec('ALTER TABLE refunds ADD COLUMN requested_by TEXT REFERENCES users(id)');
    }
    if (!refundColumns.includes('resolved_by')) {
      db.exec('ALTER TABLE refunds ADD COLUMN resolved_by TEXT REFERENCES users(id)');
    }
    if (!refundItemColumns.includes('restock')) {
      db.exec('ALTER TABLE refund_items ADD COLUMN restock INTEGER NOT NULL DEFAULT 0');
    }
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_share_token_hash
        ON receipts(share_token_hash) WHERE share_token_hash IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_refunds_business_created
        ON refunds(business_id, created_at DESC);
      INSERT INTO schema_migrations (version) VALUES (16);
    `);
  })();
  if (!isApplied(17)) db.transaction(() => {
    const staffColumns = db.prepare('PRAGMA table_info(staff_members)').all().map((column) => column.name);
    if (!staffColumns.includes('branch_scope_enabled')) {
      db.exec('ALTER TABLE staff_members ADD COLUMN branch_scope_enabled INTEGER NOT NULL DEFAULT 0');
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS staff_branch_assignments (
        business_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, branch_id),
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_staff_branch_business
        ON staff_branch_assignments(business_id, branch_id, user_id);
      INSERT INTO schema_migrations (version) VALUES (17);
    `);
  })();
  if (!isApplied(18)) db.transaction(() => {
    const branchColumns = db.prepare('PRAGMA table_info(branches)').all().map((column) => column.name);
    if (!branchColumns.includes('phone')) db.exec('ALTER TABLE branches ADD COLUMN phone TEXT NOT NULL DEFAULT \'\'');
    if (!branchColumns.includes('email')) db.exec('ALTER TABLE branches ADD COLUMN email TEXT NOT NULL DEFAULT \'\'');
    if (!branchColumns.includes('contact_name')) db.exec('ALTER TABLE branches ADD COLUMN contact_name TEXT NOT NULL DEFAULT \'\'');
    db.prepare('INSERT INTO schema_migrations (version) VALUES (18)').run();
  })();
  if (!isApplied(19)) db.transaction(() => {
    const itemColumns = db.prepare('PRAGMA table_info(order_items)').all().map((column) => column.name);
    if (!itemColumns.includes('unit_cost')) {
      db.exec('ALTER TABLE order_items ADD COLUMN unit_cost INTEGER NOT NULL DEFAULT 0');
      db.exec(`
        UPDATE order_items
        SET unit_cost = COALESCE((
          SELECT p.cost_price FROM products p
          WHERE p.id = order_items.product_id
        ), 0)
      `);
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_orders_business_created_branch
        ON orders(business_id, created_at, branch_id, cashier_id, payment_status);
      CREATE INDEX IF NOT EXISTS idx_order_items_order_product
        ON order_items(order_id, product_id);
      INSERT INTO schema_migrations (version) VALUES (19);
    `);
  })();
  if (!isApplied(20)) db.transaction(() => {
    const businessColumns = db.prepare('PRAGMA table_info(businesses)').all().map((column) => column.name);
    if (!businessColumns.includes('logo_data_url')) {
      db.exec('ALTER TABLE businesses ADD COLUMN logo_data_url TEXT');
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        category TEXT NOT NULL CHECK (category IN ('sales','lowStock','refunds','pendingPayments','system')),
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        resource_type TEXT,
        resource_id TEXT,
        dedupe_key TEXT NOT NULL,
        read_at TEXT,
        dismissed_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (user_id, dedupe_key),
        FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_notifications_user_inbox
        ON notifications(user_id, business_id, dismissed_at, created_at DESC);
      INSERT INTO schema_migrations (version) VALUES (20);
    `);
  })();
  if (!isApplied(21)) db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS support_tickets (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        subject TEXT NOT NULL,
        message TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
        staff_response TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_support_tickets_business_user
        ON support_tickets(business_id, user_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS system_announcements (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','critical')),
        expires_at TEXT,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
        FOREIGN KEY (created_by) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_system_announcements_business_created
        ON system_announcements(business_id, created_at DESC);
      INSERT INTO schema_migrations (version) VALUES (21);
    `);
  })();
  if (!isApplied(22)) db.transaction(() => {
    const movementColumns = db.prepare('PRAGMA table_info(inventory_movements)').all().map((column) => column.name);
    if (!movementColumns.includes('note')) {
      db.exec("ALTER TABLE inventory_movements ADD COLUMN note TEXT NOT NULL DEFAULT ''");
    }
    db.exec('INSERT INTO schema_migrations (version) VALUES (22)');
  })();
  if (!isApplied(23)) db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        creator_id TEXT NOT NULL,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        creator_role TEXT NOT NULL,
        permissions_hash TEXT NOT NULL,
        creator_auth_version INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at TEXT NOT NULL,
        last_used_at TEXT,
        revoked_at TEXT,
        revoked_by TEXT,
        revocation_reason TEXT,
        FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
        FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (revoked_by) REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS idx_api_keys_business_created
        ON api_keys(business_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_api_keys_creator_active
        ON api_keys(creator_id, revoked_at);
      INSERT INTO schema_migrations (version) VALUES (23);
    `);
  })();
  if (!isApplied(24)) db.transaction(() => {
    const apiKeyColumns = db.prepare('PRAGMA table_info(api_keys)').all().map((column) => column.name);
    if (!apiKeyColumns.includes('prefix')) {
      db.exec("ALTER TABLE api_keys ADD COLUMN prefix TEXT NOT NULL DEFAULT ''");
    }
    db.exec('INSERT INTO schema_migrations (version) VALUES (24)');
  })();
  if (!isApplied(25)) db.transaction(() => {
    const productColumns = db.prepare('PRAGMA table_info(products)').all().map((column) => column.name);
    if (!productColumns.includes('parent_product_id')) {
      db.exec('ALTER TABLE products ADD COLUMN parent_product_id TEXT REFERENCES products(id)');
    }
    if (!productColumns.includes('variation_type')) {
      db.exec('ALTER TABLE products ADD COLUMN variation_type TEXT');
    }
    if (!productColumns.includes('variation_value')) {
      db.exec('ALTER TABLE products ADD COLUMN variation_value TEXT');
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_products_parent_variations
        ON products(business_id, parent_product_id, status);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_products_unique_parent_variation
        ON products(business_id, parent_product_id, variation_type, lower(variation_value))
        WHERE parent_product_id IS NOT NULL
    `);
    db.exec('INSERT INTO schema_migrations (version) VALUES (25)');
  })();
  if (!isApplied(26)) db.transaction(() => {
    const productColumns = db.prepare('PRAGMA table_info(products)').all().map((column) => column.name);
    if (!productColumns.includes('variation_type2')) {
      db.exec('ALTER TABLE products ADD COLUMN variation_type2 TEXT');
    }
    if (!productColumns.includes('variation_value2')) {
      db.exec('ALTER TABLE products ADD COLUMN variation_value2 TEXT');
    }
    db.exec(`
      DROP INDEX IF EXISTS idx_products_unique_parent_variation;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_products_unique_parent_variation
        ON products(
          business_id, parent_product_id, variation_type, lower(variation_value),
          COALESCE(variation_type2, ''), COALESCE(lower(variation_value2), '')
        )
        WHERE parent_product_id IS NOT NULL
    `);
    db.exec('INSERT INTO schema_migrations (version) VALUES (26)');
  })();
  if (!isApplied(27)) db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS business_bank_accounts (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        bank_name TEXT NOT NULL,
        account_name TEXT NOT NULL,
        account_number_encrypted TEXT NOT NULL,
        account_number_last4 TEXT NOT NULL,
        currency TEXT NOT NULL DEFAULT 'NGN',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id)
      );
      CREATE INDEX IF NOT EXISTS idx_business_bank_accounts_active
        ON business_bank_accounts(business_id, is_active, created_at);
      INSERT INTO schema_migrations (version) VALUES (27);
    `);
  })();
  if (!isApplied(28)) db.transaction(() => {
    const productColumns = db.prepare('PRAGMA table_info(products)').all().map((column) => column.name);
    if (!productColumns.includes('open_market')) {
      db.exec('ALTER TABLE products ADD COLUMN open_market INTEGER NOT NULL DEFAULT 0');
    }
    if (!productColumns.includes('minimum_price')) {
      db.exec('ALTER TABLE products ADD COLUMN minimum_price INTEGER NOT NULL DEFAULT 0');
    }
    if (!productColumns.includes('maximum_price')) {
      db.exec('ALTER TABLE products ADD COLUMN maximum_price INTEGER NOT NULL DEFAULT 0');
    }
    db.exec(`
      DROP TRIGGER IF EXISTS integration_enqueue_product_update;
      CREATE TRIGGER integration_enqueue_product_update
      AFTER UPDATE OF name,description,sku,barcode,category,image,selling_price,cost_price,quantity,min_stock,status,
        open_market,minimum_price,maximum_price ON products BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'product.upsert', 'product', NEW.id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL;
      END;
    `);
    db.exec('INSERT INTO schema_migrations (version) VALUES (28)');
  })();
  const planCatalogColumns = db.prepare('PRAGMA table_info(plan_catalog)').all();
  const planCatalogColumnNames = new Set(planCatalogColumns.map((column) => column.name));
  if (!planCatalogColumnNames.has('billing_interval') && planCatalogColumnNames.has('interval')) {
    db.exec(`ALTER TABLE plan_catalog ADD COLUMN billing_interval TEXT NOT NULL DEFAULT 'month'`);
    db.exec(`UPDATE plan_catalog SET billing_interval = COALESCE(interval, 'month') WHERE billing_interval IS NULL OR billing_interval = ''`);
  }

  if (!isApplied(29)) db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS plan_catalog (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        price INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        billing_interval TEXT NOT NULL DEFAULT 'month',
        limits_json TEXT NOT NULL,
        features_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS business_subscriptions (
        business_id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL REFERENCES plan_catalog(id),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
        assignment_source TEXT NOT NULL DEFAULT 'manual',
        assigned_by TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id)
      );
      CREATE INDEX IF NOT EXISTS idx_business_subscriptions_plan ON business_subscriptions(plan_id);
    `);
    const insertPlan = db.prepare(`
      INSERT INTO plan_catalog (id,name,price,currency,billing_interval,limits_json,features_json)
      VALUES (@id,@name,@price,@currency,@interval,@limits,@features)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,price=excluded.price,
        currency=excluded.currency,billing_interval=excluded.billing_interval,
        limits_json=excluded.limits_json,features_json=excluded.features_json,
        updated_at=CURRENT_TIMESTAMP
    `);
    for (const plan of PLAN_CATALOG) {
      insertPlan.run({
        ...plan,
        limits: JSON.stringify(plan.limits),
        features: JSON.stringify(plan.features),
      });
    }
    db.prepare(`
      INSERT OR IGNORE INTO business_subscriptions (business_id,plan_id)
      SELECT id,'basic' FROM businesses
    `).run();
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS plan_quota_branch_insert
      BEFORE INSERT ON branches WHEN NEW.is_active = 1 BEGIN
        SELECT CASE WHEN
          (SELECT COUNT(*) FROM branches WHERE business_id=NEW.business_id AND is_active=1)
          >= COALESCE((SELECT CAST(json_extract(p.limits_json,'$.branches') AS INTEGER)
            FROM business_subscriptions s JOIN plan_catalog p ON p.id=s.plan_id
            WHERE s.business_id=NEW.business_id AND s.status='active'),1)
        THEN RAISE(ABORT,'PIM_QUOTA:branches') END;
      END;
      CREATE TRIGGER IF NOT EXISTS plan_quota_branch_reactivate
      BEFORE UPDATE OF is_active ON branches
      WHEN NEW.is_active=1 AND OLD.is_active=0 BEGIN
        SELECT CASE WHEN
          (SELECT COUNT(*) FROM branches WHERE business_id=NEW.business_id AND is_active=1)
          >= COALESCE((SELECT CAST(json_extract(p.limits_json,'$.branches') AS INTEGER)
            FROM business_subscriptions s JOIN plan_catalog p ON p.id=s.plan_id
            WHERE s.business_id=NEW.business_id AND s.status='active'),1)
        THEN RAISE(ABORT,'PIM_QUOTA:branches') END;
      END;
      CREATE TRIGGER IF NOT EXISTS plan_quota_user_insert
      BEFORE INSERT ON users WHEN NEW.status='active' BEGIN
        SELECT CASE WHEN
          (SELECT COUNT(*) FROM users WHERE business_id=NEW.business_id AND status='active')
          >= COALESCE((SELECT CAST(json_extract(p.limits_json,'$.seats') AS INTEGER)
            FROM business_subscriptions s JOIN plan_catalog p ON p.id=s.plan_id
            WHERE s.business_id=NEW.business_id AND s.status='active'),2)
        THEN RAISE(ABORT,'PIM_QUOTA:seats') END;
      END;
      CREATE TRIGGER IF NOT EXISTS plan_quota_user_reactivate
      BEFORE UPDATE OF status ON users
      WHEN NEW.status='active' AND OLD.status<>'active' BEGIN
        SELECT CASE WHEN
          (SELECT COUNT(*) FROM users WHERE business_id=NEW.business_id AND status='active')
          >= COALESCE((SELECT CAST(json_extract(p.limits_json,'$.seats') AS INTEGER)
            FROM business_subscriptions s JOIN plan_catalog p ON p.id=s.plan_id
            WHERE s.business_id=NEW.business_id AND s.status='active'),2)
        THEN RAISE(ABORT,'PIM_QUOTA:seats') END;
      END;
      CREATE TRIGGER IF NOT EXISTS plan_quota_product_insert
      BEFORE INSERT ON products WHEN NEW.status='active' BEGIN
        SELECT CASE WHEN
          (SELECT COUNT(*) FROM products WHERE business_id=NEW.business_id AND status='active')
          >= COALESCE((SELECT CAST(json_extract(p.limits_json,'$.products') AS INTEGER)
            FROM business_subscriptions s JOIN plan_catalog p ON p.id=s.plan_id
            WHERE s.business_id=NEW.business_id AND s.status='active'),500)
        THEN RAISE(ABORT,'PIM_QUOTA:products') END;
      END;
      CREATE TRIGGER IF NOT EXISTS plan_quota_product_reactivate
      BEFORE UPDATE OF status ON products
      WHEN NEW.status='active' AND OLD.status<>'active' BEGIN
        SELECT CASE WHEN
          (SELECT COUNT(*) FROM products WHERE business_id=NEW.business_id AND status='active')
          >= COALESCE((SELECT CAST(json_extract(p.limits_json,'$.products') AS INTEGER)
            FROM business_subscriptions s JOIN plan_catalog p ON p.id=s.plan_id
            WHERE s.business_id=NEW.business_id AND s.status='active'),500)
        THEN RAISE(ABORT,'PIM_QUOTA:products') END;
      END;
    `);
    db.exec('INSERT INTO schema_migrations (version) VALUES (29)');
  })();
  if (!isApplied(30)) db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS subscription_purchases (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        plan_id TEXT NOT NULL,
        billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly','annual')),
        amount INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','cancelled','expired')),
        provider TEXT NOT NULL DEFAULT 'bachs',
        checkout_id TEXT,
        checkout_url TEXT,
        checkout_expires_at INTEGER,
        external_reference TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (plan_id) REFERENCES plan_catalog(id)
      );
      CREATE INDEX IF NOT EXISTS idx_subscription_purchases_business
        ON subscription_purchases(business_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_subscription_purchases_checkout
        ON subscription_purchases(checkout_id);
    `);
    db.exec('INSERT INTO schema_migrations (version) VALUES (30)');
  })();
  if (!isApplied(31)) db.transaction(() => {
    db.exec(`
      UPDATE subscription_purchases AS older
      SET status='expired',updated_at=CURRENT_TIMESTAMP
      WHERE status='pending' AND EXISTS (
        SELECT 1 FROM subscription_purchases newer
        WHERE newer.business_id=older.business_id AND newer.status='pending'
          AND (newer.created_at > older.created_at
            OR (newer.created_at = older.created_at AND newer.id > older.id))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_subscription_purchases_one_pending_per_business
        ON subscription_purchases(business_id) WHERE status='pending';
    `);
    db.exec('INSERT INTO schema_migrations (version) VALUES (31)');
  })();
  if (!isApplied(32)) db.transaction(() => {
    db.prepare(`
      UPDATE business_subscriptions
      SET status='suspended',assignment_source='signup',updated_at=CURRENT_TIMESTAMP
      WHERE plan_id='basic' AND status='active'
        AND assignment_source='manual' AND assigned_by IS NULL
    `).run();
    db.exec('INSERT INTO schema_migrations (version) VALUES (32)');
  })();
  if (!isApplied(33)) db.transaction(() => {
    const productColumns = new Set(db.prepare('PRAGMA table_info(products)').all().map((column) => column.name));
    if (!productColumns.has('images_json')) {
      db.exec("ALTER TABLE products ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]'");
    }
    const updateImages = db.prepare(
      `UPDATE products SET images_json=? WHERE id=? AND images_json='[]' AND image IS NOT NULL AND image<>''`
    );
    for (const product of db.prepare("SELECT id,image FROM products WHERE image IS NOT NULL AND image<>''").all()) {
      updateImages.run(JSON.stringify([product.image]), product.id);
    }
    db.exec(`
      DROP TRIGGER IF EXISTS integration_enqueue_product_update;
      CREATE TRIGGER integration_enqueue_product_update
      AFTER UPDATE OF name,description,sku,barcode,category,image,images_json,selling_price,cost_price,quantity,min_stock,status,
        open_market,minimum_price,maximum_price ON products BEGIN
        INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
        SELECT lower(hex(randomblob(16))), NEW.business_id, i.id, 'product.upsert', 'product', NEW.id
        FROM integrations i WHERE i.business_id=NEW.business_id AND i.status IN ('configured','connected')
          AND i.credentials_encrypted IS NOT NULL;
      END;
    `);
    db.exec('INSERT INTO schema_migrations (version) VALUES (33)');
  })();
  if (!isApplied(34)) db.transaction(() => {
    const freePlan = PLAN_CATALOG.find((plan) => plan.id === 'free');
    db.prepare(`
      INSERT INTO plan_catalog (id,name,price,currency,billing_interval,limits_json,features_json)
      VALUES (@id,@name,@price,@currency,@interval,@limits,@features)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,price=excluded.price,
        currency=excluded.currency,billing_interval=excluded.billing_interval,
        limits_json=excluded.limits_json,features_json=excluded.features_json,
        updated_at=CURRENT_TIMESTAMP
    `).run({
      ...freePlan,
      limits: JSON.stringify(freePlan.limits),
      features: JSON.stringify(freePlan.features),
    });
    db.prepare(`
      UPDATE business_subscriptions
      SET plan_id='free',status='active',updated_at=CURRENT_TIMESTAMP
      WHERE assignment_source='signup' AND plan_id='basic'
        AND NOT EXISTS (
          SELECT 1 FROM subscription_purchases p
          WHERE p.business_id=business_subscriptions.business_id AND p.status IN ('pending','paid')
        )
    `).run();
    db.exec('INSERT INTO schema_migrations (version) VALUES (34)');
  })();
  if (!isApplied(35)) db.transaction(() => {
    db.prepare(`
      UPDATE business_subscriptions
      SET plan_id='free',status='active',updated_at=CURRENT_TIMESTAMP
      WHERE assignment_source='signup' AND plan_id='basic'
    `).run();
    db.exec('INSERT INTO schema_migrations (version) VALUES (35)');
  })();
  if (!isApplied(36)) db.transaction(() => {
    db.prepare(`
      UPDATE subscription_purchases
      SET status='expired',updated_at=CURRENT_TIMESTAMP
      WHERE status='pending' AND checkout_id IS NULL
    `).run();
    db.exec('INSERT INTO schema_migrations (version) VALUES (36)');
  })();
}

function listProducts(businessId, search = '') {
  const branchId = getDefaultBranchId(businessId);
  const rows = db.prepare(
    `SELECT p.*,
       COALESCE((
         SELECT i.quantity - i.reserved FROM inventory i
         WHERE i.product_id = p.id AND i.business_id = p.business_id AND i.branch_id = ?
         ORDER BY i.created_at DESC LIMIT 1
       ), 0) AS available_quantity
     FROM products p WHERE p.business_id = ? AND p.parent_product_id IS NULL ${search ? "AND (p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)" : ''} ORDER BY p.created_at DESC`
  ).all(
    branchId,
    businessId,
    ...(search ? [`%${search}%`, `%${search}%`, `%${search}%`] : [])
  );

  return rows.map((item) => ({
    ...serializeProductImages(item, { includeDataUrls: false }),
    selling_price: formatMoney(item.selling_price),
    cost_price: formatMoney(item.cost_price),
    minimum_price: formatMoney(item.minimum_price),
    maximum_price: formatMoney(item.maximum_price),
  }));
}

function listOrders(businessId) {
  const orders = db
    .prepare(
      `SELECT o.*, c.name as customer_name, u.name as cashier_name, i.provider AS website_provider,
         (SELECT p.reference FROM payments p WHERE p.business_id = o.business_id AND p.order_id = o.id
          ORDER BY p.created_at DESC LIMIT 1) AS payment_reference,
         (SELECT p.id FROM payments p WHERE p.business_id = o.business_id AND p.order_id = o.id
          ORDER BY p.created_at DESC LIMIT 1) AS payment_id,
         CASE WHEN o.website_integration_id IS NOT NULL THEN i.provider ELSE o.source END AS sales_channel
       FROM orders o
       LEFT JOIN customers c ON c.id = o.customer_id
       LEFT JOIN users u ON u.id = o.cashier_id
       LEFT JOIN integrations i ON i.id = o.website_integration_id AND i.business_id = o.business_id
       WHERE o.business_id = ? ORDER BY o.created_at DESC`
    )
    .all(businessId);

  return orders.map((order) => {
    const approvedRefunds = db.prepare(
      "SELECT COALESCE(SUM(amount), 0) AS amount FROM refunds WHERE order_id = ? AND business_id = ? AND status = 'approved'"
    ).get(order.id, businessId).amount;
    return {
      ...order,
      subtotal: formatMoney(order.subtotal),
      discount: formatMoney(order.discount),
      tax: formatMoney(order.tax),
      total: formatMoney(order.total),
      approved_refunds: formatMoney(approvedRefunds),
      net_total: formatMoney(order.total - approvedRefunds),
      items: db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id).map((item) => ({
        ...item,
        unit_price: formatMoney(item.unit_price),
        total: formatMoney(item.total),
      })),
    };
  });
}

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin is not allowed by CORS'));
  },
  credentials: true,
}));
const bulkProductsJsonParser = express.json({ limit: BULK_PRODUCTS_JSON_LIMIT });
app.use(express.json({
  limit: '2mb',
  type(req) {
    const pathname = req.originalUrl.split('?')[0];
    if (pathname === '/api/products' || pathname.startsWith('/api/products/')) return false;
    return req.is('application/json');
  },
  verify(req, res, buffer) {
    req.rawBody = Buffer.from(buffer);
  },
}));
const productJsonParser = express.json({ limit: '5mb' });
app.use('/api/products', (req, res, next) => {
  const pathname = req.originalUrl.split('?')[0];
  if (pathname === '/api/products/bulk' || pathname.startsWith('/api/products/bulk/')) return next();
  productJsonParser(req, res, (error) => {
    if (!error) return next();
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ message: 'Product request body must not exceed 5 MB.' });
    }
    if (error.type === 'entity.parse.failed') {
      return res.status(400).json({ message: 'Product request body must contain valid JSON.' });
    }
    return next(error);
  });
});
morgan.token('redacted-url', (req) => req.originalUrl
  .replace(/(\/api\/public\/qr-payments\/)[^/?#]+/g, '$1[redacted]')
  .replace(/(\/api\/public\/receipts\/)[^/?#]+/g, '$1[redacted]'));
app.use(morgan(':method :redacted-url :status :res[content-length] - :response-time ms'));

createTables();
installPlatformAdminRoutes(app, db, JWT_SECRET);
runMigrations();
if (process.env.SKIP_BACKGROUND_WORKERS !== '1') {
  startIntegrationSyncWorker();
  startBachsAccountWorker();
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true, message: 'POS.IMARA backend is running', time: new Date().toISOString() });
});

function serializePurchase(purchase) {
  return {
    ...purchase,
    total_cost: formatMoney(purchase.total_cost),
    items: db.prepare(
      `SELECT pi.id, pi.product_id, pi.product_name, pi.quantity, pi.received_quantity,
              pi.unit_cost, p.sku
       FROM purchase_items pi
       LEFT JOIN products p ON p.id = pi.product_id
       WHERE pi.purchase_id = ? ORDER BY pi.created_at, pi.rowid`
    ).all(purchase.id).map((item) => ({
      ...item,
      unit_cost: formatMoney(item.unit_cost),
      productId: item.product_id,
      productName: item.product_name,
      receivedQuantity: item.received_quantity,
      unitCost: formatMoney(item.unit_cost),
    })),
  };
}

app.get('/api/suppliers', authRequired, requirePermission('suppliers.view'), (req, res) => {
  const parsed = z.object({
    q: z.string().trim().max(200).optional(),
    includeInactive: z.enum(['true', 'false']).optional(),
  }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid supplier query' });
  if (parsed.data.includeInactive === 'true' && !hasPermission(req.user, 'suppliers.manage')) {
    return res.status(403).json({ message: 'You do not have permission to view inactive suppliers.' });
  }
  const businessId = fromBusiness(req);
  const search = parsed.data.q ? `%${parsed.data.q}%` : null;
  const suppliers = db.prepare(
    `SELECT * FROM suppliers WHERE business_id = ?
     AND (? IS NOT 1 OR status = 'active')
     AND (? IS NULL OR name LIKE ? OR contact_name LIKE ? OR email LIKE ? OR phone LIKE ?)
     ORDER BY name ASC`
  ).all(
    businessId,
    parsed.data.includeInactive === 'true' ? 0 : 1,
    search, search, search, search, search
  );
  res.json(suppliers);
});

app.post('/api/suppliers', authRequired, requirePermission('suppliers.manage'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(160),
    contactName: z.string().trim().max(160).default(''),
    email: z.union([z.string().trim().email().max(254), z.literal('')]).default(''),
    phone: z.string().trim().max(60).default(''),
    address: z.string().trim().max(500).default(''),
    notes: z.string().trim().max(2000).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid supplier payload', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  const id = randomUUID();
  try {
    db.transaction(() => {
      db.prepare(
        `INSERT INTO suppliers (id, business_id, name, contact_name, email, phone, address, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, businessId, parsed.data.name, parsed.data.contactName, parsed.data.email,
        parsed.data.phone, parsed.data.address, parsed.data.notes);
      recordAudit({ businessId, actorId: req.user.id, action: 'supplier.created', details: { supplierId: id } });
    })();
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ message: 'A supplier with this name already exists.' });
    }
    throw error;
  }
  res.status(201).json(db.prepare('SELECT * FROM suppliers WHERE id = ? AND business_id = ?').get(id, businessId));
});

app.get('/api/suppliers/:supplierId', authRequired, requirePermission('suppliers.view'), (req, res) => {
  const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ? AND business_id = ?')
    .get(req.params.supplierId, fromBusiness(req));
  if (!supplier) return res.status(404).json({ message: 'Supplier not found' });
  res.json(supplier);
});

app.put('/api/suppliers/:supplierId', authRequired, requirePermission('suppliers.manage'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(160).optional(),
    contactName: z.string().trim().max(160).optional(),
    email: z.union([z.string().trim().email().max(254), z.literal('')]).optional(),
    phone: z.string().trim().max(60).optional(),
    address: z.string().trim().max(500).optional(),
    notes: z.string().trim().max(2000).optional(),
    status: z.enum(['active', 'inactive']).optional(),
  }).refine((value) => Object.keys(value).length > 0, 'At least one field is required');
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid supplier payload', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ? AND business_id = ?')
    .get(req.params.supplierId, businessId);
  if (!supplier) return res.status(404).json({ message: 'Supplier not found' });
  const fields = {
    name: 'name', contactName: 'contact_name', email: 'email', phone: 'phone',
    address: 'address', notes: 'notes', status: 'status',
  };
  const entries = Object.entries(parsed.data);
  try {
    db.transaction(() => {
      db.prepare(
        `UPDATE suppliers SET ${entries.map(([key]) => `${fields[key]} = ?`).join(', ')},
         updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?`
      ).run(...entries.map(([, value]) => value), supplier.id, businessId);
      recordAudit({ businessId, actorId: req.user.id, action: 'supplier.updated', details: { supplierId: supplier.id } });
    })();
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ message: 'A supplier with this name already exists.' });
    }
    throw error;
  }
  res.json(db.prepare('SELECT * FROM suppliers WHERE id = ? AND business_id = ?').get(supplier.id, businessId));
});

app.delete('/api/suppliers/:supplierId', authRequired, requirePermission('suppliers.manage'), (req, res) => {
  const businessId = fromBusiness(req);
  const supplier = db.prepare('SELECT id FROM suppliers WHERE id = ? AND business_id = ?')
    .get(req.params.supplierId, businessId);
  if (!supplier) return res.status(404).json({ message: 'Supplier not found' });
  db.transaction(() => {
    db.prepare("UPDATE suppliers SET status = 'inactive', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?")
      .run(supplier.id, businessId);
    recordAudit({ businessId, actorId: req.user.id, action: 'supplier.deactivated', details: { supplierId: supplier.id } });
  })();
  res.status(204).end();
});

app.get('/api/purchases', authRequired, requirePermission('purchases.view'), (req, res) => {
  const parsed = z.object({
    status: z.enum(['ordered', 'received']).optional(),
    supplierId: z.string().min(1).optional(),
  }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid purchase query' });
  const purchases = db.prepare(
    `SELECT p.*, s.name AS supplier_name, b.name AS branch_name
     FROM purchases p
     JOIN suppliers s ON s.id = p.supplier_id AND s.business_id = p.business_id
     JOIN branches b ON b.id = p.branch_id AND b.business_id = p.business_id
     WHERE p.business_id = ? AND (? IS NULL OR p.status = ?)
       AND (? IS NULL OR p.supplier_id = ?)
     ORDER BY p.created_at DESC, p.rowid DESC`
  ).all(fromBusiness(req), parsed.data.status || null, parsed.data.status || null,
    parsed.data.supplierId || null, parsed.data.supplierId || null);
  res.json(purchases.map(serializePurchase));
});

app.post('/api/purchases', authRequired, requirePermission('purchases.create'), (req, res) => {
  const schema = z.object({
    supplierId: z.string().min(1),
    branchId: z.string().min(1).optional(),
    notes: z.string().trim().max(2000).default(''),
    items: z.array(z.object({
      productId: z.string().min(1),
      quantity: z.number().int().min(1).max(1000000),
      unitCost: z.number().finite().min(0).max(1000000000),
    })).min(1).max(500).refine(
      (items) => new Set(items.map((item) => item.productId)).size === items.length,
      'Each product may only appear once'
    ),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid purchase payload', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  const supplier = db.prepare(
    "SELECT id FROM suppliers WHERE id = ? AND business_id = ? AND status = 'active'"
  ).get(parsed.data.supplierId, businessId);
  if (!supplier) return res.status(404).json({ message: 'Active supplier not found' });
  const branchId = parsed.data.branchId || getDefaultBranchId(businessId);
  if (!branchId || !db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1').get(branchId, businessId)) {
    return res.status(404).json({ message: 'Active branch not found' });
  }
  const products = parsed.data.items.map((item) => ({
    ...item,
    product: db.prepare("SELECT id, name FROM products WHERE id = ? AND business_id = ? AND status = 'active'")
      .get(item.productId, businessId),
    unitCostCents: toCents(item.unitCost),
  }));
  if (products.some((item) => !item.product)) {
    return res.status(404).json({ message: 'One or more active products were not found' });
  }
  const totalCost = products.reduce((sum, item) => sum + item.quantity * item.unitCostCents, 0);
  if (!Number.isSafeInteger(totalCost)) return res.status(400).json({ message: 'Purchase total is too large' });
  const purchaseId = randomUUID();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO purchases (id, business_id, supplier_id, branch_id, total_cost, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(purchaseId, businessId, supplier.id, branchId, totalCost, parsed.data.notes, req.user.id);
    const insertItem = db.prepare(
      `INSERT INTO purchase_items (id, purchase_id, product_id, product_name, quantity, unit_cost)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const item of products) {
      insertItem.run(randomUUID(), purchaseId, item.product.id, item.product.name, item.quantity, item.unitCostCents);
    }
    recordAudit({
      businessId, actorId: req.user.id, action: 'purchase.created',
      details: { purchaseId, supplierId: supplier.id, itemCount: products.length },
    });
  })();
  const created = db.prepare(
    `SELECT p.*, s.name AS supplier_name, b.name AS branch_name FROM purchases p
     JOIN suppliers s ON s.id = p.supplier_id AND s.business_id = p.business_id
     JOIN branches b ON b.id = p.branch_id AND b.business_id = p.business_id
     WHERE p.id = ? AND p.business_id = ?`
  ).get(purchaseId, businessId);
  res.status(201).json(serializePurchase(created));
});

app.get('/api/purchases/:purchaseId', authRequired, requirePermission('purchases.view'), (req, res) => {
  const purchase = db.prepare(
    `SELECT p.*, s.name AS supplier_name, b.name AS branch_name FROM purchases p
     JOIN suppliers s ON s.id = p.supplier_id AND s.business_id = p.business_id
     JOIN branches b ON b.id = p.branch_id AND b.business_id = p.business_id
     WHERE p.id = ? AND p.business_id = ?`
  ).get(req.params.purchaseId, fromBusiness(req));
  if (!purchase) return res.status(404).json({ message: 'Purchase not found' });
  res.json(serializePurchase(purchase));
});

app.post('/api/purchases/:purchaseId/receive', authRequired, requirePermission('purchases.receive'), (req, res) => {
  const businessId = fromBusiness(req);
  const receive = db.transaction(() => {
    const purchase = db.prepare(
      'SELECT * FROM purchases WHERE id = ? AND business_id = ?'
    ).get(req.params.purchaseId, businessId);
    if (!purchase) return { error: 'not_found' };
    if (purchase.status === 'received') return { purchase, alreadyReceived: true };

    const items = db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ? ORDER BY rowid').all(purchase.id);
    if (!items.length || items.some((item) => item.quantity < 1 || item.received_quantity !== 0)) {
      return { error: 'invalid_items' };
    }
    const branch = db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1')
      .get(purchase.branch_id, businessId);
    if (!branch) return { error: 'invalid_branch' };
    const validatedItems = [];
    for (const item of items) {
      const product = db.prepare('SELECT id, quantity FROM products WHERE id = ? AND business_id = ?')
        .get(item.product_id, businessId);
      if (!product) return { error: 'invalid_product' };
      const inventory = db.prepare(
        'SELECT * FROM inventory WHERE product_id = ? AND business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 1'
      ).get(item.product_id, businessId, purchase.branch_id);
      if (!Number.isSafeInteger(product.quantity + item.quantity)
        || (inventory && !Number.isSafeInteger(inventory.quantity + item.quantity))) {
        return { error: 'stock_overflow' };
      }
      validatedItems.push({ item, inventory });
    }
    for (const { item, inventory } of validatedItems) {
      if (inventory) {
        const nextQuantity = inventory.quantity + item.quantity;
        db.prepare('UPDATE inventory SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(nextQuantity, inventory.id);
      } else {
        db.prepare(
          'INSERT INTO inventory (id, business_id, product_id, branch_id, quantity, reserved) VALUES (?, ?, ?, ?, ?, 0)'
        ).run(randomUUID(), businessId, item.product_id, purchase.branch_id, item.quantity);
      }
      db.prepare(
        'UPDATE products SET quantity = quantity + ?, cost_price = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?'
      ).run(item.quantity, item.unit_cost, item.product_id, businessId);
      db.prepare(
        `INSERT INTO inventory_movements
         (id, business_id, product_id, branch_id, change, reason, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(randomUUID(), businessId, item.product_id, purchase.branch_id, item.quantity, 'purchase_receive', req.user.id);
      db.prepare('UPDATE purchase_items SET received_quantity = quantity WHERE id = ?')
        .run(item.id);
    }
    db.prepare(
      `UPDATE purchases SET status = 'received', received_by = ?, received_at = CURRENT_TIMESTAMP,
       updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ? AND status = 'ordered'`
    ).run(req.user.id, purchase.id, businessId);
    recordAudit({
      businessId, actorId: req.user.id, action: 'purchase.received',
      details: { purchaseId: purchase.id, itemCount: items.length },
    });
    return {
      purchase: db.prepare(
        `SELECT p.*, s.name AS supplier_name, b.name AS branch_name FROM purchases p
         JOIN suppliers s ON s.id = p.supplier_id AND s.business_id = p.business_id
         JOIN branches b ON b.id = p.branch_id AND b.business_id = p.business_id
         WHERE p.id = ? AND p.business_id = ?`
      ).get(purchase.id, businessId),
      alreadyReceived: false,
    };
  }).immediate;

  const result = receive();
  if (result.error === 'not_found') return res.status(404).json({ message: 'Purchase not found' });
  if (result.error === 'invalid_items') return res.status(409).json({ message: 'Purchase items cannot be received in their current state' });
  if (result.error === 'invalid_branch') return res.status(409).json({ message: 'Purchase branch is no longer active' });
  if (result.error === 'invalid_product') return res.status(409).json({ message: 'A purchase product is no longer available' });
  if (result.error === 'stock_overflow') return res.status(409).json({ message: 'Receiving would exceed the supported inventory quantity' });
  res.json({ ...serializePurchase(result.purchase), alreadyReceived: result.alreadyReceived });
});

app.post('/api/auth/register', authRateLimit, (req, res) => {
  const schema = z.object({
    businessName: z.string().min(2),
    name: z.string().min(2),
    email: z.string().email(),
    password: z.string().min(8),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid registration payload', errors: parsed.error.flatten() });
  }

  const { businessName, name, email, password } = parsed.data;
  const existingUser = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (existingUser) {
    return res.status(409).json({ message: 'An account with this email already exists.' });
  }

  const businessId = randomUUID();
  const branchId = randomUUID();
  const userId = randomUUID();

  db.transaction(() => {
    db.prepare('INSERT INTO businesses (id, name, email, phone, currency, timezone) VALUES (?, ?, ?, ?, ?, ?)')
      .run(businessId, businessName, email, '', 'NGN', 'Africa/Lagos');
    db.prepare(
      `INSERT INTO business_subscriptions (business_id,plan_id,status,assignment_source)
       VALUES (?,?,'active','signup')`
     ).run(businessId, 'free');
    db.prepare('INSERT INTO branches (id, business_id, name, address) VALUES (?, ?, ?, ?)')
      .run(branchId, businessId, 'Main Branch', 'Head Office');
    const passwordHash = bcrypt.hashSync(password, 10);
    db.prepare('INSERT INTO users (id, business_id, name, email, password_hash, role, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(userId, businessId, name, email.toLowerCase(), passwordHash, 'Owner', 'active');
    db.prepare('INSERT INTO staff_members (id, business_id, user_id, role, status, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), businessId, userId, 'Owner', 'active', userId);
    db.prepare(
      `INSERT INTO bachs_business_accounts (business_id, status, idempotency_key)
       VALUES (?, 'pending', ?)`
    ).run(businessId, `bachs-account-${businessId}`);
  })();

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  return res.status(201).json({
    user: sanitizeUser(user),
    token: generateToken(user),
  });
});

app.post('/api/auth/login', authRateLimit, (req, res) => {
  const schema = z.object({ email: z.string().email(), password: z.string().min(8) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid login payload' });
  }

  const { email, password } = parsed.data;
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!user || user.status !== 'active') {
    return res.status(401).json({ message: 'Invalid email or password' });
  }

  const isMatch = bcrypt.compareSync(password, user.password_hash);
  if (!isMatch) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }

  return res.json({
    user: sanitizeUser(user),
    token: generateToken(user),
  });
});

app.get('/api/auth/session', authRequired, (req, res) => {
  return res.json({ user: req.user });
});

function getBachsCapabilityState(account, capabilityName) {
  let capabilities = {};
  try { capabilities = JSON.parse(account?.capabilities_json || '{}'); } catch { capabilities = {}; }
  const capability = capabilities?.[capabilityName];
  return {
    status: capability && typeof capability === 'object' ? capability.status || 'unconfirmed' : 'unconfirmed',
    confirmed: capability?.confirmed === true,
  };
}

function getBachsPayoutReadiness(businessId) {
  const account = bachsAccountRow(businessId);
  const configuration = getBachsConfiguration();
  const payoutCapability = getBachsCapabilityState(account, 'payouts');
  const blockers = [];
  if (!configuration.configured) blockers.push(configuration.code);
  if (!configuration.webhookSecret) blockers.push('BACHS_WEBHOOK_SECRET_NOT_CONFIGURED');
  if (!account?.account_id) blockers.push('CONNECTED_ACCOUNT_NOT_READY');
  if (!payoutCapability.confirmed || payoutCapability.status !== 'active') {
    blockers.push('RECIPIENT_PAYOUTS_CAPABILITY_NOT_CONFIRMED');
  }
  if (process.env.NODE_ENV === 'production' && configuration.environment !== 'live') {
    blockers.push('BACHS_LIVE_ENVIRONMENT_REQUIRED_FOR_PRODUCTION_PAYOUTS');
  } else if (process.env.NODE_ENV !== 'production' && configuration.environment !== 'sandbox') {
    blockers.push('BACHS_SANDBOX_ONLY_OUTSIDE_PRODUCTION');
  }
  return {
    available: blockers.length === 0,
    environment: configuration.configured ? configuration.environment : 'not_configured',
    accountId: account?.account_id || null,
    capability: payoutCapability,
    blockers,
    blocker: blockers[0] || null,
  };
}

function getBachsBusinessReadiness(businessId) {
  const account = bachsAccountRow(businessId);
  const configuration = getBachsConfiguration();
  let capabilities = {};
  try { capabilities = JSON.parse(account?.capabilities_json || '{}'); } catch { capabilities = {}; }
  const ngnCapability = capabilities.ngn_card_collection;
  const ngnCardCollection = ngnCapability && typeof ngnCapability === 'object'
    ? ngnCapability.status || 'unconfirmed'
    : 'unconfirmed';
  const ngnCapabilityConfirmed = ngnCapability?.confirmed === true;
  const bankTransferCapability = getBachsCapabilityState(account, 'bank_transfer');
  const merchantCapabilities = {
    ngn_card_collection: {
      status: ngnCardCollection,
      confirmed: ngnCapabilityConfirmed,
    },
    bank_transfer: bankTransferCapability,
  };
  const publicAppUrl = getPublicAppUrl();
  const payoutReadiness = getBachsPayoutReadiness(businessId);
  const blockers = [];
  if (!configuration.configured) blockers.push(configuration.code);
  if (!configuration.webhookSecret) blockers.push('BACHS_WEBHOOK_SECRET_NOT_CONFIGURED');
  if (!account?.account_id) blockers.push('CONNECTED_ACCOUNT_NOT_READY');
  if (!ngnCapabilityConfirmed || ngnCardCollection !== 'active') blockers.push('NGN_CARD_COLLECTION_NOT_CONFIRMED');
  if (!publicAppUrl) blockers.push('PUBLIC_APP_URL_NOT_CONFIGURED');
  if (configuration.configured && configuration.environment === 'live') {
    if (!configuration.connectPlatformActive) blockers.push('BACHS_CONNECT_PLATFORM_NOT_CONFIRMED');
    if (!configuration.checkoutExpiryCompatible) blockers.push('BACHS_CHECKOUT_EXPIRY_NOT_CONFIRMED');
  }
  return {
    environment: configuration.configured ? configuration.environment : (process.env.BACHS_ENV || 'not_configured'),
    accountStatus: account?.account_id ? 'created' : account?.status || 'not_started',
    accountId: account?.account_id || null,
    onboardingStatus: account?.onboarding_status || 'not_started',
    providerOnboardingStatusAvailable: Boolean(account?.account_id
      && ['in_progress', 'submitted'].includes(account.onboarding_status)),
    provisioningStatus: account?.status || 'not_started',
    lastProvisioningError: account?.last_error_code || null,
    attempts: account?.attempts || 0,
    merchantCapabilities,
    collectionAvailable: blockers.length === 0,
    commissionPercent: configuration.configured ? configuration.feePercent : 0,
    blockers,
    onboardingLinkAvailable: Boolean(configuration.configured && account?.account_id && publicAppUrl),
    balancesAndTransactionsAvailable: false,
    payoutsAvailable: payoutReadiness.available,
    payoutBlocker: payoutReadiness.blocker || 'A usable payout destination is required for every withdrawal.',
  };
}

function getSubscriptionCheckoutReadiness() {
  const configuration = getBachsConfiguration();
  const blockers = [];
  if (!configuration.configured) blockers.push(configuration.code);
  if (!configuration.webhookSecret) blockers.push('BACHS_WEBHOOK_SECRET_NOT_CONFIGURED');
  if (!getPublicAppUrl()) blockers.push('PUBLIC_APP_URL_NOT_CONFIGURED');
  if (process.env.NODE_ENV === 'production' && configuration.environment !== 'live') {
    blockers.push('BACHS_LIVE_ENVIRONMENT_REQUIRED_FOR_PRODUCTION');
  }
  if (configuration.configured && configuration.environment === 'live') {
    if (!configuration.checkoutExpiryCompatible) blockers.push('BACHS_CHECKOUT_EXPIRY_NOT_CONFIRMED');
  }
  return {
    available: blockers.length === 0,
    environment: configuration.configured ? configuration.environment : 'not_configured',
    blockers: [...new Set(blockers)],
  };
}

function getBachsAccountContract(businessId) {
  const account = bachsAccountRow(businessId);
  const configuration = getBachsConfiguration();
  const readiness = getBachsBusinessReadiness(businessId);
  const payoutReadiness = getBachsPayoutReadiness(businessId);
  const liveReady = configuration.configured
    && configuration.environment === 'live'
    && readiness.collectionAvailable;
  const provisioningStatus = account?.status || 'not_started';
  const accountStatus = account?.account_id ? (account.status || 'created') : null;
  const onboardingRequired = !account?.account_id || !['submitted', 'complete'].includes(account.onboarding_status);
  let message = 'Bachs live collection is ready.';
  if (!configuration.configured) {
    message = 'Bachs is not configured on this server.';
  } else if (!account?.account_id) {
    message = `Connected-account provisioning is ${provisioningStatus}.`;
  } else if (!liveReady) {
    message = readiness.blockers.length
      ? `Bachs collection is unavailable: ${readiness.blockers.join(', ')}.`
      : 'Bachs collection is not enabled for live mode.';
  } else if (account?.onboarding_status === 'submitted') {
    message = 'Onboarding requirements were submitted; collection still requires an active capability and live activation gates.';
  } else if (onboardingRequired) {
    message = 'Hosted onboarding has not been confirmed by a signed account.updated event.';
  }
  return {
    configured: Boolean(configuration.configured),
    provisioningStatus,
    accountStatus,
    accountId: account?.account_id || null,
    collectionReady: Boolean(liveReady),
    payoutsReady: payoutReadiness.available,
    merchantCapabilities: readiness.merchantCapabilities,
    onboardingRequired,
    message,
  };
}

function requireBachsOwner(req, res, next) {
  if (req.user?.role !== 'Owner') return res.status(403).json({ message: 'Only the business owner can manage Bachs Connect.' });
  return next();
}

function getLiveBachsCheckoutExposure(businessId, checkoutUrl, providerCheckoutExpiresAt = null) {
  const configuration = getBachsConfiguration();
  const readiness = getBachsBusinessReadiness(businessId);
  const collectionAvailable = configuration.configured
    && configuration.environment === 'live'
    && readiness.collectionAvailable
    && configuration.checkoutExpiryCompatible
    && Number.isSafeInteger(providerCheckoutExpiresAt)
    && providerCheckoutExpiresAt > Math.floor(Date.now() / 1000)
    && typeof checkoutUrl === 'string'
    && checkoutUrl.length > 0;
  return {
    checkoutUrl: collectionAvailable ? checkoutUrl : null,
    collectionAvailable: Boolean(collectionAvailable),
  };
}

app.get(['/api/payments/bachs/status', '/api/bachs/account'], authRequired, requireBachsOwner, (req, res) => {
  return res.json(getBachsAccountContract(fromBusiness(req)));
});

app.post('/api/payments/bachs/provisioning/retry', authRequired, requireBachsOwner, bachsSetupRateLimit, (req, res) => {
  const updated = db.prepare(
    `UPDATE bachs_business_accounts
     SET status = 'pending', attempts = 0, next_attempt_at = CURRENT_TIMESTAMP,
         last_error_code = NULL, updated_at = CURRENT_TIMESTAMP
     WHERE business_id = ? AND account_id IS NULL AND status IN ('pending', 'failed')`
  ).run(fromBusiness(req));
  if (!updated.changes) {
    return res.status(409).json({ code: 'BACHS_PROVISIONING_NOT_RETRYABLE', message: 'No unprovisioned Bachs account is available to retry.' });
  }
  startBachsAccountWorker();
  return res.status(202).json({ status: 'pending', message: 'Bachs account provisioning has been queued. Signup and POS operations remain available.' });
});

app.post(['/api/payments/bachs/onboarding-link', '/api/bachs/onboarding-link'], authRequired, requireBachsOwner, bachsSetupRateLimit, async (req, res) => {
  const configuration = getBachsConfiguration();
  const account = bachsAccountRow(fromBusiness(req));
  const appUrl = getPublicAppUrl();
  if (!configuration.configured) {
    return res.status(503).json({ code: configuration.code, message: 'Bachs account onboarding is not configured on this server.' });
  }
  if (!account?.account_id) {
    return res.status(409).json({ code: 'CONNECTED_ACCOUNT_NOT_READY', message: 'The connected account is still being provisioned. Retry shortly.' });
  }
  if (!appUrl) {
    return res.status(503).json({ code: 'PUBLIC_APP_URL_NOT_CONFIGURED', message: 'Set a public application URL before requesting provider onboarding.' });
  }
  try {
    const body = await bachsRequest(
      configuration,
      'POST',
      `/v1/accounts/${encodeURIComponent(account.account_id)}/account-links`,
      {
        return_url: `${appUrl}/settings/payments?bachs=complete`,
        refresh_url: `${appUrl}/settings/payments?bachs=refresh`,
        type: 'onboarding',
      },
      { idempotencyKey: `bachs-onboarding-${randomUUID()}` },
    );
    const link = body?.data && typeof body.data === 'object' ? body.data : body;
    const url = link?.url || link?.account_link?.url;
    let parsedUrl;
    try { parsedUrl = new URL(url); } catch { parsedUrl = null; }
    if (!parsedUrl || parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password) {
      return res.status(502).json({ code: 'BACHS_INVALID_LINK_RESPONSE', message: 'Bachs did not return a valid secure onboarding link.' });
    }
    db.prepare(
      `UPDATE bachs_business_accounts
       SET onboarding_status = CASE WHEN onboarding_status = 'submitted' THEN onboarding_status ELSE 'link_issued' END,
           updated_at = CURRENT_TIMESTAMP
       WHERE business_id = ? AND account_id = ?`
    ).run(fromBusiness(req), account.account_id);
    const response = { url: parsedUrl.toString() };
    if (typeof link.expires_at === 'string') response.expiresAt = link.expires_at;
    return res.json(response);
  } catch (error) {
    return res.status(502).json({ code: sanitizeBachsError(error), message: 'Bachs onboarding link could not be created.' });
  }
});

function getBachsConnectedAccountForRequest(businessId) {
  const configuration = getBachsConfiguration();
  const account = bachsAccountRow(businessId);
  if (!configuration.configured) {
    throw Object.assign(new Error('Bachs is not configured on this server.'), { code: configuration.code });
  }
  if (!account?.account_id) {
    throw Object.assign(new Error('The connected account is still being provisioned.'), { code: 'CONNECTED_ACCOUNT_NOT_READY' });
  }
  return { configuration, account };
}

function bachsResponseData(response) {
  return response?.data && typeof response.data === 'object' ? response.data : response;
}

function currencyFractionDigits(currency) {
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return null;
  try {
    const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
    return Number.isInteger(digits) && digits >= 0 && digits <= 3 ? digits : null;
  } catch {
    return null;
  }
}

function parseCurrencyAmount(value, currency) {
  const fractionDigits = currencyFractionDigits(currency);
  if (fractionDigits === null || typeof value !== 'string') return null;
  const pattern = fractionDigits === 0
    ? /^(?:0|[1-9]\d{0,11})$/
    : new RegExp(`^(?:0|[1-9]\\d{0,11})\\.\\d{${fractionDigits}}$`);
  if (!pattern.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  try {
    return BigInt(whole) * (10n ** BigInt(fractionDigits))
      + BigInt(fraction || '0');
  } catch {
    return null;
  }
}

async function fetchBachsBalances(configuration, accountId) {
  const response = await bachsRequest(configuration, 'GET', '/v1/balances', null, { accountId });
  const data = bachsResponseData(response);
  if (data?.account_id && data.account_id !== accountId) {
    throw Object.assign(new Error('Bachs returned a balance for a different account.'), { code: 'BACHS_ACCOUNT_MISMATCH' });
  }
  if (!Array.isArray(data?.balances)) {
    throw Object.assign(new Error('Bachs balance response is invalid.'), { code: 'BACHS_INVALID_BALANCE_RESPONSE' });
  }
  const balances = data.balances.map((balance) => {
    const currency = String(balance?.currency || '').toUpperCase();
    const availableUnits = parseCurrencyAmount(balance?.available_balance, currency);
    const pendingUnits = parseCurrencyAmount(balance?.pending_balance, currency);
    if (availableUnits === null || pendingUnits === null) {
      throw Object.assign(new Error('Bachs balance amount or currency is invalid.'), { code: 'BACHS_INVALID_BALANCE_RESPONSE' });
    }
    return {
      currency,
      availableBalance: balance.available_balance,
      pendingBalance: balance.pending_balance,
      ...(typeof balance.locked_balance === 'string' ? { lockedBalance: balance.locked_balance } : {}),
    };
  });
  return {
    balances,
    totalBalanceUsd: typeof data.total_balance_usd === 'string' ? data.total_balance_usd : null,
    pendingSettlementsByDay: Array.isArray(data.pending_settlements_by_day)
      ? data.pending_settlements_by_day
        .filter((entry) => entry && typeof entry.date === 'string' && typeof entry.currency === 'string' && typeof entry.total === 'string')
        .map((entry) => ({ date: entry.date, currency: entry.currency, total: entry.total }))
      : [],
  };
}

async function fetchBachsDestinationPage(configuration, accountId, { limit = 100, offset = 0 } = {}) {
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  const response = await bachsRequest(
    configuration, 'GET', `/v1/payouts/destinations?${query}`, null, { accountId },
  );
  const data = bachsResponseData(response);
  if (!Array.isArray(data?.destinations) || !Number.isInteger(data.total) || data.total < 0) {
    throw Object.assign(new Error('Bachs payout destination response is invalid.'), { code: 'BACHS_INVALID_DESTINATIONS_RESPONSE' });
  }
  return data;
}

function normalizeBachsDestination(destination) {
  const rawAccountNumber = typeof destination.account_number === 'string'
    ? destination.account_number
    : typeof destination.account_number_last4 === 'string' ? destination.account_number_last4 : null;
  const accountNumberLast4 = rawAccountNumber
    ? rawAccountNumber.replace(/\s/g, '').slice(-4)
    : null;
  return {
    id: destination.id,
    name: typeof destination.name === 'string' ? destination.name : '',
    type: typeof destination.type === 'string' ? destination.type : 'unknown',
    currency: typeof destination.currency === 'string' ? destination.currency.toUpperCase() : '',
    status: typeof destination.status === 'string' ? destination.status : 'unknown',
    isUsable: destination.is_usable === true,
    isDefault: destination.is_default === true,
    accountName: typeof destination.account_name === 'string' ? destination.account_name : null,
    accountNumberLast4,
    bankName: typeof destination.bank_name === 'string' ? destination.bank_name : null,
    statusReason: typeof destination.status_reason === 'string' ? destination.status_reason : null,
  };
}

async function findBachsUsableDestination(configuration, accountId, destinationId) {
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  while (offset < total && offset < 5000) {
    const page = await fetchBachsDestinationPage(configuration, accountId, { limit: 100, offset });
    const destination = page.destinations.find((candidate) => candidate?.id === destinationId);
    if (destination) return destination;
    total = page.total;
    const returned = page.destinations.length;
    if (returned === 0) break;
    offset += returned;
  }
  return null;
}

function bachsPayoutApiShape(row) {
  return {
    requestId: row.request_id,
    id: row.provider_payout_id || null,
    status: row.provider_status || row.status,
    requestStatus: row.status,
    amount: row.amount,
    currency: row.currency,
    sourceCurrency: row.currency,
    availableBalanceAtRequest: row.available_balance_at_request,
    fee: row.fee,
    totalDebited: row.total_debited,
    destinationId: row.destination_id,
    reference: row.reference,
    createdAt: row.created_at,
    reconciliationRequired: ['submitting', 'unknown'].includes(row.status),
    ...(row.last_error_code ? { errorCode: row.last_error_code } : {}),
  };
}

function updateBachsPayoutFromProvider(row, payout) {
  const data = bachsResponseData(payout);
  const amountUnits = parseCurrencyAmount(data?.amount, row.currency);
  const validStatus = ['pending', 'processing', 'completed', 'failed'].includes(data?.status);
  const valid = typeof data?.id === 'string'
    && validStatus
    && amountUnits !== null
    && data.amount === row.amount
    && String(data.currency || '').toUpperCase() === row.currency
    && (!data.destination || data.destination === row.destination_id)
    && (!data.reference || data.reference === row.reference)
    && (!data.source_currency || String(data.source_currency).toUpperCase() === row.currency);
  const feeUnits = data?.fee === null || data?.fee === undefined
    ? null
    : parseCurrencyAmount(data.fee, row.currency);
  const totalUnits = data?.total_debited === null || data?.total_debited === undefined
    ? null
    : parseCurrencyAmount(data.total_debited, row.currency);
  const feeFieldValid = data?.fee === null || data?.fee === undefined || feeUnits !== null;
  const totalFieldValid = data?.total_debited === null || data?.total_debited === undefined || totalUnits !== null;
  const totalConsistent = feeFieldValid && totalFieldValid
    && (feeUnits === null || totalUnits === null || amountUnits === null
      || feeUnits + amountUnits === totalUnits);
  const availableUnits = parseCurrencyAmount(row.available_balance_at_request, row.currency);
  const debitWithinAvailableBalance = totalUnits === null
    || availableUnits === null
    || totalUnits <= availableUnits;
  if (!valid || !totalConsistent || !debitWithinAvailableBalance) {
    db.prepare(
      `UPDATE bachs_payout_requests
       SET status='unknown', provider_payout_id=?, provider_status=?, fee=?, total_debited=?,
           last_error_code=?,
           updated_at=CURRENT_TIMESTAMP
       WHERE id=?`
    ).run(
      typeof data?.id === 'string' ? data.id : null,
      validStatus ? data.status : null,
      typeof data?.fee === 'string' ? data.fee : null,
      typeof data?.total_debited === 'string' ? data.total_debited : null,
      debitWithinAvailableBalance ? 'BACHS_PAYOUT_RESPONSE_REQUIRES_RECONCILIATION' : 'BACHS_PAYOUT_DEBIT_EXCEEDS_PREFLIGHT_BALANCE',
      row.id,
    );
    return db.prepare('SELECT * FROM bachs_payout_requests WHERE id=?').get(row.id);
  }
  db.prepare(
    `UPDATE bachs_payout_requests
     SET status='submitted', provider_payout_id=?, provider_status=?, fee=?, total_debited=?,
         last_error_code=NULL, updated_at=CURRENT_TIMESTAMP
     WHERE id=?`
  ).run(
    data.id,
    data.status,
    typeof data.fee === 'string' ? data.fee : null,
    typeof data.total_debited === 'string' ? data.total_debited : null,
    row.id,
  );
  return db.prepare('SELECT * FROM bachs_payout_requests WHERE id=?').get(row.id);
}

async function reconcileBachsPayout(configuration, row) {
  try {
    let payout = null;
    if (row.provider_payout_id) {
      payout = await bachsRequest(
        configuration,
        'GET',
        `/v1/payouts/${encodeURIComponent(row.provider_payout_id)}`,
        null,
        { accountId: row.account_id },
      );
    } else {
      const query = new URLSearchParams({ reference: row.reference, limit: '1', offset: '0' });
      const response = await bachsRequest(
        configuration, 'GET', `/v1/payouts?${query}`, null, { accountId: row.account_id },
      );
      const data = bachsResponseData(response);
      if (Array.isArray(data?.items)) {
        const matches = data.items.filter((item) => item?.reference === row.reference);
        if (matches.length === 1) payout = matches[0];
      }
    }
    if (!payout) return db.prepare('SELECT * FROM bachs_payout_requests WHERE id=?').get(row.id);
    return updateBachsPayoutFromProvider(row, payout);
  } catch {
    return db.prepare('SELECT * FROM bachs_payout_requests WHERE id=?').get(row.id);
  }
}

async function submitBachsPayout(configuration, row) {
  try {
    const response = await bachsRequest(configuration, 'POST', '/v1/payouts', {
      destination: row.destination_id,
      amount: row.amount,
      reference: row.reference,
    }, {
      accountId: row.account_id,
      idempotencyKey: row.idempotency_key,
    });
    return updateBachsPayoutFromProvider(row, response);
  } catch (error) {
    const statusCode = Number(error?.statusCode);
    if (Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 500) {
      db.prepare(
        `UPDATE bachs_payout_requests SET status='failed',last_error_code=?,
         updated_at=CURRENT_TIMESTAMP WHERE id=?`
      ).run(sanitizeBachsError(error), row.id);
      return db.prepare('SELECT * FROM bachs_payout_requests WHERE id=?').get(row.id);
    }
    db.prepare(
      `UPDATE bachs_payout_requests SET status='unknown',last_error_code=?,
       updated_at=CURRENT_TIMESTAMP WHERE id=?`
    ).run(sanitizeBachsError(error), row.id);
    const unknown = db.prepare('SELECT * FROM bachs_payout_requests WHERE id=?').get(row.id);
    return reconcileBachsPayout(configuration, unknown);
  }
}

app.get(['/api/payments/bachs/balance', '/api/bachs/balance'], authRequired, requireBachsOwner, async (req, res) => {
  let accountContext;
  try { accountContext = getBachsConnectedAccountForRequest(fromBusiness(req)); } catch (error) {
    return res.status(503).json({ code: error.code || 'BACHS_NOT_CONFIGURED', message: error.message });
  }
  try {
    const balance = await fetchBachsBalances(accountContext.configuration, accountContext.account.account_id);
    const business = db.prepare('SELECT currency FROM businesses WHERE id=?').get(fromBusiness(req));
    const currency = String(business?.currency || 'NGN').toUpperCase();
    const selected = balance.balances.find((entry) => entry.currency === currency);
    const payoutReadiness = getBachsPayoutReadiness(fromBusiness(req));
    const availableUnits = selected ? parseCurrencyAmount(selected.availableBalance, currency) : null;
    let hasUsableDestination = false;
    try {
      const destinationPage = await fetchBachsDestinationPage(
        accountContext.configuration, accountContext.account.account_id, { limit: 100, offset: 0 },
      );
      hasUsableDestination = destinationPage.destinations.some((destination) => (
        destination?.is_usable === true
        && String(destination.currency || '').toUpperCase() === currency
      ));
    } catch {
      hasUsableDestination = false;
    }
    const payoutBlocker = !payoutReadiness.available
      ? payoutReadiness.blocker
      : hasUsableDestination ? null : 'USABLE_PAYOUT_DESTINATION_REQUIRED';
    return res.json({
      accountId: accountContext.account.account_id,
      balances: balance.balances,
      totalBalanceUsd: balance.totalBalanceUsd,
      pendingSettlementsByDay: balance.pendingSettlementsByDay,
      currency,
      available: selected?.availableBalance ?? null,
      pending: selected?.pendingBalance ?? null,
      canWithdraw: Boolean(payoutReadiness.available && hasUsableDestination
        && availableUnits !== null && availableUnits > 0n),
      payoutBlocker,
    });
  } catch (error) {
    return res.status(502).json({ code: sanitizeBachsError(error), message: 'Bachs balance could not be retrieved.' });
  }
});

app.get(['/api/payments/bachs/transactions', '/api/bachs/transactions'], authRequired, requireBachsOwner, async (req, res) => {
  const querySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
  }).strict();
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ code: 'INVALID_PAGINATION', message: 'Use limit 1–100 and a non-negative offset.' });
  let accountContext;
  try { accountContext = getBachsConnectedAccountForRequest(fromBusiness(req)); } catch (error) {
    return res.status(503).json({ code: error.code || 'BACHS_NOT_CONFIGURED', message: error.message });
  }
  try {
    const query = new URLSearchParams({ limit: String(parsed.data.limit), offset: String(parsed.data.offset) });
    const response = await bachsRequest(
      accountContext.configuration, 'GET', `/v1/payments?${query}`, null,
      { accountId: accountContext.account.account_id },
    );
    const data = bachsResponseData(response);
    if (!Array.isArray(data?.items)) {
      throw Object.assign(new Error('Bachs payment list response is invalid.'), { code: 'BACHS_INVALID_PAYMENTS_RESPONSE' });
    }
    return res.json(data.items.map((payment) => ({
      id: payment.id,
      reference: typeof payment.reference === 'string' ? payment.reference : null,
      status: typeof payment.status === 'string' ? payment.status : 'unknown',
      amount: typeof payment.amount === 'string' ? payment.amount : null,
      currency: typeof payment.currency === 'string' ? payment.currency : null,
      createdAt: typeof payment.transaction_date === 'string' ? payment.transaction_date : null,
    })).filter((payment) => typeof payment.id === 'string'));
  } catch (error) {
    return res.status(502).json({ code: sanitizeBachsError(error), message: 'Bachs payment activity could not be retrieved.' });
  }
});

const bachsDestinationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(100),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
}).strict();
app.get(['/api/payments/bachs/payout-destinations', '/api/bachs/payout-destinations'], authRequired, requireBachsOwner, async (req, res) => {
  const parsed = bachsDestinationListQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ code: 'INVALID_PAGINATION', message: 'Use limit 1–100 and a non-negative offset.' });
  let accountContext;
  try { accountContext = getBachsConnectedAccountForRequest(fromBusiness(req)); } catch (error) {
    return res.status(503).json({ code: error.code || 'BACHS_NOT_CONFIGURED', message: error.message });
  }
  try {
    const page = await fetchBachsDestinationPage(
      accountContext.configuration, accountContext.account.account_id, parsed.data,
    );
    const destinations = page.destinations
      .filter((destination) => typeof destination?.id === 'string' && destination.id.startsWith('pd_'))
      .map(normalizeBachsDestination);
    return res.json({
      accountId: accountContext.account.account_id,
      destinations,
      pagination: {
        total: page.total,
        limit: Number.isInteger(page.limit) ? page.limit : parsed.data.limit,
        offset: Number.isInteger(page.offset) ? page.offset : parsed.data.offset,
        returned: destinations.length,
        hasMore: parsed.data.offset + page.destinations.length < page.total,
      },
    });
  } catch (error) {
    return res.status(502).json({ code: sanitizeBachsError(error), message: 'Bachs payout destinations could not be retrieved.' });
  }
});

app.get('/api/payments/bachs/payout-readiness', authRequired, requireBachsOwner, (req, res) => {
  const readiness = getBachsPayoutReadiness(fromBusiness(req));
  return res.json({
    available: readiness.available,
    environment: readiness.environment,
    recipientPayoutCapability: readiness.capability,
    destinationSelectionRequired: true,
    confirmationRequired: true,
    blocker: readiness.blocker,
  });
});

const bachsPayoutRequestSchema = z.object({
  requestId: z.string().uuid(),
  destinationId: z.string().regex(/^pd_[A-Za-z0-9_-]{1,120}$/),
  amount: z.string().min(1).max(32),
  confirm: z.literal(true),
}).strict();

function bachsPayoutRequestByClientId(businessId, requestId) {
  return db.prepare('SELECT * FROM bachs_payout_requests WHERE business_id=? AND request_id=?')
    .get(businessId, requestId) || null;
}

function bachsPayoutResponseStatus(row) {
  return row.status === 'submitted' ? 200 : row.status === 'failed' ? 502 : 202;
}

async function reconcileAndRespondBachsPayout(res, row, configuration) {
  const reconciled = ['unknown', 'submitting', 'submitted'].includes(row.status)
    ? await reconcileBachsPayout(configuration, row)
    : row;
  if (reconciled.status === 'failed') {
    return res.status(409).json({
      ...bachsPayoutApiShape(reconciled),
      code: reconciled.last_error_code || 'BACHS_PAYOUT_REJECTED',
      message: 'Bachs rejected the payout. Verify the failure before creating a new withdrawal request.',
    });
  }
  if (['unknown', 'submitting'].includes(reconciled.status)) {
    return res.status(202).json({
      ...bachsPayoutApiShape(reconciled),
      message: 'Payout outcome is being reconciled by its unique reference. Do not submit a replacement withdrawal.',
    });
  }
  return res.status(bachsPayoutResponseStatus(reconciled)).json(bachsPayoutApiShape(reconciled));
}

app.post(['/api/payments/bachs/payouts', '/api/bachs/payouts'], authRequired, requireBachsOwner, bachsPayoutRateLimit, async (req, res) => {
  const parsed = bachsPayoutRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      code: 'INVALID_PAYOUT_REQUEST',
      message: 'Provide a UUID requestId, destinationId, an exact decimal amount string, and confirm: true.',
      errors: parsed.error.flatten(),
    });
  }
  const businessId = fromBusiness(req);
  const readiness = getBachsPayoutReadiness(businessId);
  if (!readiness.available) {
    return res.status(503).json({
      code: 'BACHS_PAYOUTS_NOT_READY',
      message: 'Payouts require a signed active recipient payouts capability and a safe server environment.',
      blocker: readiness.blocker,
    });
  }
  const { configuration } = getBachsConnectedAccountForRequest(businessId);
  const requestId = parsed.data.requestId.toLowerCase();
  const requestHash = createHash('sha256')
    .update(JSON.stringify({ destinationId: parsed.data.destinationId, amount: parsed.data.amount }))
    .digest('hex');
  const existing = bachsPayoutRequestByClientId(businessId, requestId);
  if (existing) {
    if (existing.request_hash !== requestHash) {
      return res.status(409).json({
        code: 'BACHS_PAYOUT_REQUEST_ID_REUSED',
        message: 'This requestId is already bound to another destination or amount.',
      });
    }
    return reconcileAndRespondBachsPayout(res, existing, configuration);
  }

  try {
    const destination = await findBachsUsableDestination(
      configuration, readiness.accountId, parsed.data.destinationId,
    );
    if (!destination) {
      return res.status(404).json({ code: 'BACHS_DESTINATION_NOT_FOUND', message: 'The selected payout destination does not belong to this connected account.' });
    }
    if (destination.is_usable !== true) {
      return res.status(409).json({ code: 'BACHS_DESTINATION_NOT_USABLE', message: 'The selected destination is not currently approved and usable.' });
    }
    const currency = String(destination.currency || '').toUpperCase();
    const amountUnits = parseCurrencyAmount(parsed.data.amount, currency);
    if (amountUnits === null || amountUnits <= 0n) {
      return res.status(400).json({
        code: 'INVALID_PAYOUT_AMOUNT',
        message: `Amount must be a positive decimal string with ${currencyFractionDigits(currency) ?? 'supported'} fraction digits for ${currency || 'the destination currency'}.`,
      });
    }
    const providerBalances = await fetchBachsBalances(configuration, readiness.accountId);
    const currencyBalance = providerBalances.balances.find((balance) => balance.currency === currency);
    const availableUnits = currencyBalance
      ? parseCurrencyAmount(currencyBalance.availableBalance, currency)
      : null;
    if (availableUnits === null || availableUnits < amountUnits) {
      return res.status(409).json({
        code: 'BACHS_INSUFFICIENT_AVAILABLE_BALANCE',
        message: `Available ${currency} balance does not cover the payout amount. Provider fees are charged on top.`,
        availableBalance: currencyBalance?.availableBalance ?? null,
        currency,
      });
    }
    const idempotencyKey = `posimara-payout-${createHash('sha256').update(businessId).digest('hex').slice(0, 12)}-${requestId}`;
    const reference = `posimara-${randomUUID()}`;
    const requestRowId = randomUUID();
    db.prepare(
      `INSERT INTO bachs_payout_requests
       (id,business_id,account_id,request_id,request_hash,idempotency_key,reference,destination_id,amount,currency,
        available_balance_at_request,status)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,'submitting')`
    ).run(
      requestRowId, businessId, readiness.accountId, requestId, requestHash, idempotencyKey,
      reference, parsed.data.destinationId, parsed.data.amount, currency, currencyBalance.availableBalance,
    );
    const requestRow = db.prepare('SELECT * FROM bachs_payout_requests WHERE id=?').get(requestRowId);
    const result = await submitBachsPayout(configuration, requestRow);
    if (result.status === 'unknown') {
      const reconciled = await reconcileBachsPayout(configuration, result);
      if (reconciled.status === 'submitted') {
        return res.status(201).json(bachsPayoutApiShape(reconciled));
      }
      return res.status(202).json({
        ...bachsPayoutApiShape(reconciled),
        message: 'Payout outcome is uncertain. Its unique reference will be used for reconciliation; do not submit a replacement withdrawal.',
      });
    }
    if (result.status === 'failed') {
      return res.status(502).json({
        ...bachsPayoutApiShape(result),
        code: result.last_error_code || 'BACHS_PAYOUT_REJECTED',
        message: 'Bachs rejected the payout. No replacement was submitted.',
      });
    }
    return res.status(201).json(bachsPayoutApiShape(result));
  } catch (error) {
    return res.status(502).json({ code: sanitizeBachsError(error), message: 'Payout preflight or creation failed. Check payout request status before retrying.' });
  }
});

app.get(['/api/payments/bachs/payout-requests/:requestId', '/api/bachs/payout-requests/:requestId'], authRequired, requireBachsOwner, async (req, res) => {
  const businessId = fromBusiness(req);
  const requestId = z.string().uuid().safeParse(req.params.requestId);
  if (!requestId.success) return res.status(400).json({ code: 'INVALID_PAYOUT_REQUEST_ID', message: 'A payout request UUID is required.' });
  const row = bachsPayoutRequestByClientId(businessId, requestId.data.toLowerCase());
  if (!row) return res.status(404).json({ code: 'BACHS_PAYOUT_REQUEST_NOT_FOUND', message: 'Payout request not found.' });
  let context;
  try { context = getBachsConnectedAccountForRequest(businessId); } catch (error) {
    return res.status(503).json({ code: error.code || 'BACHS_NOT_CONFIGURED', message: error.message });
  }
  if (context.account.account_id !== row.account_id) {
    return res.status(409).json({ code: 'BACHS_PAYOUT_ACCOUNT_CHANGED', message: 'This payout belongs to the previously connected account and cannot be reconciled in the current account context.' });
  }
  return reconcileAndRespondBachsPayout(res, row, context.configuration);
});

app.post(['/api/auth/forgot-password', '/api/auth/password-reset/request'], resetRequestRateLimit, (req, res) => {
  const parsed = z.object({ email: z.string().trim().email().max(254) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'A valid email address is required.' });

  const user = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?) AND status = ?')
    .get(parsed.data.email, 'active');
  const response = {
    message: 'If an account exists for this address, recovery instructions will be available when email delivery is configured.',
  };
  if (user && ['development', 'test'].includes(process.env.NODE_ENV)) {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = Math.floor(Date.now() / 1000) + 15 * 60;
    db.transaction(() => {
      db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ? OR expires_at <= ?').run(user.id, Math.floor(Date.now() / 1000));
      db.prepare('INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)')
        .run(randomUUID(), user.id, tokenHash, expiresAt);
    })();
    // Development-only handoff: do not log the secret or include it in production responses.
    response.developmentResetToken = token;
    response.expiresInSeconds = 15 * 60;
    response.delivery = 'development-only';
  }
  return res.status(202).json(response);
});

app.post(['/api/auth/reset-password', '/api/auth/password-reset/complete'], resetCompletionRateLimit, (req, res) => {
  const parsed = z.object({
    token: z.string().regex(/^[A-Za-z0-9_-]{40,60}$/),
    password: z.string().min(8).max(128),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid or expired reset token.' });

  const tokenHash = createHash('sha256').update(parsed.data.token).digest('hex');
  const now = Math.floor(Date.now() / 1000);
  const reset = db.prepare('SELECT id, user_id FROM password_reset_tokens WHERE token_hash = ? AND expires_at > ?')
    .get(tokenHash, now);
  if (!reset) return res.status(400).json({ message: 'Invalid or expired reset token.' });

  const passwordHash = bcrypt.hashSync(parsed.data.password, 10);
  const completed = db.transaction(() => {
    const current = db.prepare('SELECT id FROM password_reset_tokens WHERE id = ? AND token_hash = ? AND expires_at > ?')
      .get(reset.id, tokenHash, Math.floor(Date.now() / 1000));
    if (!current) return false;
    const updatedUser = db.prepare('UPDATE users SET password_hash = ?, auth_version = auth_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?')
      .run(passwordHash, reset.user_id, 'active');
    if (!updatedUser.changes) return false;
    db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(reset.user_id);
    return true;
  })();
  if (!completed) return res.status(400).json({ message: 'Invalid or expired reset token.' });
  return res.json({ message: 'Password updated. Please sign in with your new password.' });
});

function submitContact(req, res) {
  const parsed = z.object({
    name: z.string().trim().min(2).max(160),
    email: z.string().trim().email().max(254),
    topic: z.string().trim().max(120).optional().default(''),
    message: z.string().trim().min(5).max(5000),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid contact submission.', errors: parsed.error.flatten() });
  const id = randomUUID();
  const { name, email, topic, message } = parsed.data;
  db.prepare('INSERT INTO contact_submissions (id, name, email, topic, message) VALUES (?, ?, ?, ?, ?)')
    .run(id, name, email.toLowerCase(), topic, message);
  return res.status(201).json({ id, status: 'received', message: 'Your request has been saved. No email has been sent.' });
}

app.post(['/api/contact', '/api/support/contact'], contactRateLimit, submitContact);

app.get('/api/support/tickets', authRequired, (req, res) => {
  const businessId = fromBusiness(req);
  const canViewBusinessTickets = hasPermission(req.user, 'settings.manage');
  const rows = canViewBusinessTickets
    ? db.prepare(`SELECT id, subject, message, status, staff_response, created_at, updated_at
                  FROM support_tickets WHERE business_id = ? ORDER BY updated_at DESC LIMIT 100`).all(businessId)
    : db.prepare(`SELECT id, subject, message, status, staff_response, created_at, updated_at
                  FROM support_tickets WHERE business_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 100`)
      .all(businessId, req.user.id);
  return res.json(rows);
});

app.post('/api/support/tickets', authRequired, (req, res) => {
  const parsed = z.object({
    subject: z.string().trim().min(3).max(160),
    message: z.string().trim().min(10).max(5000),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Enter a subject and at least 10 characters describing the issue.', errors: parsed.error.flatten() });
  const id = randomUUID();
  const businessId = fromBusiness(req);
  db.prepare('INSERT INTO support_tickets (id,business_id,user_id,subject,message) VALUES (?,?,?,?,?)')
    .run(id, businessId, req.user.id, parsed.data.subject, parsed.data.message);
  recordAudit({ businessId, actorId: req.user.id, action: 'support.ticket.created', details: { ticketId: id } });
  return res.status(201).json(db.prepare(
    'SELECT id, subject, message, status, staff_response, created_at, updated_at FROM support_tickets WHERE id = ? AND business_id = ?'
  ).get(id, businessId));
});

app.patch('/api/support/tickets/:ticketId', authRequired, requirePermission('settings.manage'), (req, res) => {
  const parsed = z.object({
    status: z.enum(['open','in_progress','resolved']),
    staffResponse: z.string().trim().max(5000).optional(),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid ticket update.', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  const result = db.prepare(`UPDATE support_tickets
    SET status = ?, staff_response = COALESCE(?, staff_response), updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND business_id = ?`)
    .run(parsed.data.status, parsed.data.staffResponse ?? null, req.params.ticketId, businessId);
  if (!result.changes) return res.status(404).json({ message: 'Support ticket not found.' });
  recordAudit({
    businessId, actorId: req.user.id, action: 'support.ticket.updated',
    details: { ticketId: req.params.ticketId, status: parsed.data.status },
  });
  return res.json(db.prepare(
    'SELECT id, subject, message, status, staff_response, created_at, updated_at FROM support_tickets WHERE id = ? AND business_id = ?'
  ).get(req.params.ticketId, businessId));
});

app.get('/api/announcements', authRequired, (req, res) => {
  const rows = db.prepare(`SELECT id, title, message, severity, expires_at, created_at
    FROM system_announcements WHERE business_id = ?
    AND (expires_at IS NULL OR datetime(expires_at) > CURRENT_TIMESTAMP)
    ORDER BY created_at DESC LIMIT 50`).all(fromBusiness(req));
  return res.json(rows);
});

app.post('/api/announcements', authRequired, requirePermission('settings.manage'), (req, res) => {
  const parsed = z.object({
    title: z.string().trim().min(3).max(160),
    message: z.string().trim().min(5).max(5000),
    severity: z.enum(['info','warning','critical']).default('info'),
    expiresAt: z.string().datetime().nullable().optional(),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid system announcement.', errors: parsed.error.flatten() });
  const id = randomUUID();
  const businessId = fromBusiness(req);
  db.prepare('INSERT INTO system_announcements (id,business_id,title,message,severity,expires_at,created_by) VALUES (?,?,?,?,?,?,?)')
    .run(id, businessId, parsed.data.title, parsed.data.message, parsed.data.severity, parsed.data.expiresAt || null, req.user.id);
  recordAudit({ businessId, actorId: req.user.id, action: 'system.announcement.created', details: { announcementId: id } });
  return res.status(201).json(db.prepare(
    'SELECT id, title, message, severity, expires_at, created_at FROM system_announcements WHERE id = ? AND business_id = ?'
  ).get(id, businessId));
});

app.get('/api/dashboard', authRequired, enforceFeature(db, 'reports'), (req, res) => {
  const businessId = fromBusiness(req);
  const businessName = db.prepare('SELECT name FROM businesses WHERE id = ?').get(businessId)?.name || '';
  const today = new Date().toISOString().slice(0, 10);

  const salesToday = db.prepare(
    `SELECT COALESCE(SUM(total),0) as total FROM orders WHERE business_id = ? AND date(created_at) = date(?)
     AND payment_status IN ('paid','partially_refunded','refunded')`
  ).get(businessId, today).total;

  const transactions = db.prepare('SELECT COUNT(*) as count FROM orders WHERE business_id = ?').get(businessId).count;
  const products = listProducts(businessId);
  const lowStock = products.filter((item) => item.quantity <= item.min_stock);
  const bestProducts = db.prepare(
    `SELECT p.name, SUM(oi.quantity) as sold_count, SUM(oi.total) as revenue
     FROM order_items oi JOIN products p ON p.id = oi.product_id
     JOIN orders o ON o.id = oi.order_id AND o.business_id = p.business_id
     WHERE p.business_id = ? AND o.payment_status IN ('paid','partially_refunded','refunded')
     GROUP BY p.id ORDER BY sold_count DESC LIMIT 5`
  ).all(businessId);

  res.json({
    businessName,
    salesToday: formatMoney(salesToday),
    transactionCount: Number(transactions),
    grossProfit: formatMoney(products.reduce((sum, item) => sum + (item.quantity * (item.selling_price - item.cost_price)), 0)),
    lowStock: lowStock.length,
    topProducts: bestProducts,
    lowStockItems: lowStock,
  });
});

app.get('/api/products', authRequired, requirePermission('products.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const search = String(req.query.q || '').trim();
  const includeInactive = req.query.includeInactive === 'true';
  if (includeInactive && !hasPermission(req.user, 'products.manage')) {
    return res.status(403).json({ message: 'You do not have permission to view inactive products.' });
  }
  const products = listProducts(businessId, search);
  res.json(includeInactive ? products : products.filter((product) => product.status === 'active'));
});

function getProductVariation(productId, businessId, branchId) {
  const row = db.prepare(
    `SELECT v.*, i.quantity AS stock_quantity, i.reserved AS stock_reserved
     FROM products v
     LEFT JOIN inventory i ON i.product_id = v.id AND i.business_id = v.business_id AND i.branch_id = ?
     WHERE v.id = ? AND v.business_id = ? AND v.parent_product_id IS NOT NULL`
  ).get(branchId, productId, businessId);
  if (!row) return null;
  const quantity = row.stock_quantity ?? 0;
  return {
    ...serializeProductImages(row),
    parentProductId: row.parent_product_id,
    optionType: row.variation_type,
    optionValue: row.variation_value,
    optionType2: row.variation_type2,
    optionValue2: row.variation_value2,
    quantity,
    available_quantity: quantity - (row.stock_reserved ?? 0),
    selling_price: formatMoney(row.selling_price),
    cost_price: formatMoney(row.cost_price),
  };
}

app.get('/api/products/:productId/variations', authRequired, requirePermission('products.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const parent = db.prepare(
    'SELECT id FROM products WHERE id = ? AND business_id = ? AND parent_product_id IS NULL'
  ).get(req.params.productId, businessId);
  if (!parent) return res.status(404).json({ message: 'Product not found' });
  const branchId = req.query.branchId || getDefaultBranchId(businessId);
  if (req.query.branchId && !db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?').get(branchId, businessId)) {
    return res.status(404).json({ message: 'Branch not found' });
  }
  if (!branchId || !userCanAccessBranch(req.user.id, businessId, branchId)) {
    return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
  }
  const includeInactive = req.query.includeInactive === 'true';
  if (includeInactive && !hasPermission(req.user, 'products.manage')) {
    return res.status(403).json({ message: 'You do not have permission to view inactive variations.' });
  }
  const variations = db.prepare(
    `SELECT id FROM products WHERE business_id = ? AND parent_product_id = ?
     ${includeInactive ? '' : "AND status = 'active'"} ORDER BY created_at, id`
  ).all(businessId, parent.id)
    .map(({ id }) => getProductVariation(id, businessId, branchId));
  return res.json(variations);
});

app.post('/api/products/:productId/variations', authRequired, requirePermission('products.manage'), (req, res) => {
  const schema = z.object({
    optionType: z.enum(['size', 'color', 'pack']),
    optionValue: z.string().trim().min(1).max(100),
    optionType2: z.enum(['size', 'color', 'pack']).optional(),
    optionValue2: z.string().trim().min(1).max(100).optional(),
    sku: z.string().trim().max(100).optional(),
    barcode: z.string().trim().max(100).optional(),
    sellingPrice: z.number().finite().min(0).max(1000000000),
    costPrice: z.number().finite().min(0).max(1000000000),
    quantity: z.number().int().min(0).max(1000000000),
    minStock: z.number().int().min(0).max(1000000000).optional(),
    branchId: z.string().min(1).optional(),
  }).refine((value) => (value.optionType2 === undefined) === (value.optionValue2 === undefined), {
    message: 'optionType2 and optionValue2 must be provided together.',
  }).refine((value) => value.optionType2 === undefined || value.optionType2 !== value.optionType, {
    message: 'A variation cannot use the same option axis twice.',
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid variation payload', errors: parsed.error.flatten() });

  const businessId = fromBusiness(req);
  const parent = db.prepare(
    'SELECT * FROM products WHERE id = ? AND business_id = ? AND parent_product_id IS NULL'
  ).get(req.params.productId, businessId);
  if (!parent) return res.status(404).json({ message: 'Product not found' });
  if (parent.status !== 'active') return res.status(409).json({ message: 'Variations cannot be added to an inactive product.' });
  const branchId = parsed.data.branchId || getDefaultBranchId(businessId);
  if (!branchId || !db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1').get(branchId, businessId)) {
    return res.status(404).json({ message: 'Branch not found' });
  }
  if (!userCanAccessBranch(req.user.id, businessId, branchId)) {
    return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
  }
  const sku = parsed.data.sku || `SKU-${randomUUID().slice(0, 8).toUpperCase()}`;
  const barcode = parsed.data.barcode || `BAR-${randomUUID().slice(0, 8).toUpperCase()}`;
  const id = randomUUID();
  const result = db.transaction(() => {
    const duplicate = parsed.data.optionType2
      ? db.prepare(
        `SELECT id FROM products WHERE business_id = ? AND parent_product_id = ? AND (
           (variation_type = ? AND lower(variation_value) = lower(?) AND variation_type2 = ? AND lower(variation_value2) = lower(?))
           OR (variation_type = ? AND lower(variation_value) = lower(?) AND variation_type2 = ? AND lower(variation_value2) = lower(?))
         )`
      ).get(
        businessId, parent.id,
        parsed.data.optionType, parsed.data.optionValue, parsed.data.optionType2, parsed.data.optionValue2,
        parsed.data.optionType2, parsed.data.optionValue2, parsed.data.optionType, parsed.data.optionValue,
      )
      : db.prepare(
        `SELECT id FROM products WHERE business_id = ? AND parent_product_id = ?
         AND variation_type = ? AND lower(variation_value) = lower(?)
         AND variation_type2 IS NULL AND variation_value2 IS NULL`
      ).get(businessId, parent.id, parsed.data.optionType, parsed.data.optionValue);
    if (duplicate) return { error: 'duplicate_option' };
    if (db.prepare('SELECT id FROM products WHERE business_id = ? AND lower(sku) = lower(?)').get(businessId, sku)) {
      return { error: 'duplicate_sku' };
    }
    if (db.prepare('SELECT id FROM products WHERE business_id = ? AND barcode = ?').get(businessId, barcode)) {
      return { error: 'duplicate_barcode' };
    }
    const minStock = parsed.data.minStock ?? parent.min_stock;
    db.prepare(
      `INSERT INTO products
       (id, business_id, branch_id, name, description, sku, barcode, category, image, images_json,
        selling_price, cost_price, quantity, min_stock, status, parent_product_id,
        variation_type, variation_value, variation_type2, variation_value2)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`
    ).run(
      id, businessId, branchId,
      `${parent.name} (${parsed.data.optionValue}${parsed.data.optionValue2 ? ` / ${parsed.data.optionValue2}` : ''})`,
      parent.description,
      sku, barcode, parent.category, parent.image,
      JSON.stringify(productImagesFromRow(parent)),
      toCents(parsed.data.sellingPrice), toCents(parsed.data.costPrice),
      parsed.data.quantity, minStock, parent.id, parsed.data.optionType, parsed.data.optionValue,
      parsed.data.optionType2 || null, parsed.data.optionValue2 || null,
    );
    db.prepare(
      'INSERT INTO inventory (id, business_id, product_id, branch_id, quantity, reserved) VALUES (?, ?, ?, ?, ?, 0)'
    ).run(randomUUID(), businessId, id, branchId, parsed.data.quantity);
    if (parsed.data.quantity > 0) db.prepare(
      `INSERT INTO inventory_movements
       (id, business_id, product_id, branch_id, change, reason, note, created_by)
       VALUES (?, ?, ?, ?, ?, 'variation_initial_stock', ?, ?)`
    ).run(
      randomUUID(), businessId, id, branchId, parsed.data.quantity,
      `Initial stock for ${parsed.data.optionType}: ${parsed.data.optionValue}${parsed.data.optionValue2 ? `; ${parsed.data.optionType2}: ${parsed.data.optionValue2}` : ''}`,
      req.user.id,
    );
    recordAudit({
      businessId, actorId: req.user.id, action: 'product.variation_created',
      details: {
        productId: parent.id, variationId: id,
        optionType: parsed.data.optionType, optionValue: parsed.data.optionValue,
        optionType2: parsed.data.optionType2 || null, optionValue2: parsed.data.optionValue2 || null,
        branchId,
      },
    });
    return { variation: getProductVariation(id, businessId, branchId) };
  }).immediate();
  if (result.error === 'duplicate_option') return res.status(409).json({ message: 'This option value already exists for the product.' });
  if (result.error === 'duplicate_sku') return res.status(409).json({ message: 'SKU is already assigned to another product.' });
  if (result.error === 'duplicate_barcode') return res.status(409).json({ message: 'Barcode is already assigned to another product.' });
  return res.status(201).json(result.variation);
});

app.patch('/api/products/:productId/variations/:variationId', authRequired, requirePermission('products.manage'), (req, res) => {
  const schema = z.object({
    optionType: z.enum(['size', 'color', 'pack']).optional(),
    optionValue: z.string().trim().min(1).max(100).optional(),
    sku: z.string().trim().min(1).max(100).optional(),
    barcode: z.string().trim().min(1).max(100).optional(),
    sellingPrice: z.number().finite().min(0).max(1000000000).optional(),
    costPrice: z.number().finite().min(0).max(1000000000).optional(),
    quantity: z.number().int().min(0).max(1000000000).optional(),
    minStock: z.number().int().min(0).max(1000000000).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    branchId: z.string().min(1).optional(),
  }).refine((value) => Object.keys(value).length > 0, 'At least one field is required');
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid variation payload', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  const parent = db.prepare(
    'SELECT id, name FROM products WHERE id = ? AND business_id = ? AND parent_product_id IS NULL'
  ).get(req.params.productId, businessId);
  if (!parent) return res.status(404).json({ message: 'Product not found' });
  const variation = db.prepare(
    'SELECT * FROM products WHERE id = ? AND business_id = ? AND parent_product_id = ?'
  ).get(req.params.variationId, businessId, parent.id);
  if (!variation) return res.status(404).json({ message: 'Variation not found' });
  const branchId = parsed.data.branchId || getDefaultBranchId(businessId);
  if (!branchId || !db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?').get(branchId, businessId)) {
    return res.status(404).json({ message: 'Branch not found' });
  }
  if (!userCanAccessBranch(req.user.id, businessId, branchId)) {
    return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
  }
  const nextType = parsed.data.optionType ?? variation.variation_type;
  const nextValue = parsed.data.optionValue ?? variation.variation_value;
  if (db.prepare(
    `SELECT id FROM products WHERE business_id = ? AND parent_product_id = ? AND variation_type = ?
     AND lower(variation_value) = lower(?) AND id != ?`
  ).get(businessId, parent.id, nextType, nextValue, variation.id)) {
    return res.status(409).json({ message: 'This option value already exists for the product.' });
  }
  if (parsed.data.sku && db.prepare(
    'SELECT id FROM products WHERE business_id = ? AND lower(sku) = lower(?) AND id != ?'
  ).get(businessId, parsed.data.sku, variation.id)) {
    return res.status(409).json({ message: 'SKU is already assigned to another product.' });
  }
  if (parsed.data.barcode && db.prepare(
    'SELECT id FROM products WHERE business_id = ? AND barcode = ? AND id != ?'
  ).get(businessId, parsed.data.barcode, variation.id)) {
    return res.status(409).json({ message: 'Barcode is already assigned to another product.' });
  }

  const outcome = db.transaction(() => {
    if (parsed.data.quantity !== undefined) {
      let inventory = db.prepare(
        'SELECT * FROM inventory WHERE product_id = ? AND business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 1'
      ).get(variation.id, businessId, branchId);
      if (!inventory) {
        inventory = { id: randomUUID(), quantity: 0 };
        db.prepare(
          'INSERT INTO inventory (id, business_id, product_id, branch_id, quantity, reserved) VALUES (?, ?, ?, ?, 0, 0)'
        ).run(inventory.id, businessId, variation.id, branchId);
      }
      if (parsed.data.quantity < inventory.reserved) return { error: 'below_reserved' };
      const delta = parsed.data.quantity - inventory.quantity;
      if (!Number.isSafeInteger(variation.quantity + delta)) return { error: 'quantity_overflow' };
      db.prepare('UPDATE inventory SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(parsed.data.quantity, inventory.id);
      db.prepare('UPDATE products SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?')
        .run(delta, variation.id, businessId);
      if (delta !== 0) db.prepare(
        `INSERT INTO inventory_movements
         (id, business_id, product_id, branch_id, change, reason, note, created_by)
         VALUES (?, ?, ?, ?, ?, 'variation_adjustment', ?, ?)`
      ).run(randomUUID(), businessId, variation.id, branchId, delta, 'Variation stock adjusted via product variations API', req.user.id);
    }
    const fields = {
      optionType: ['variation_type', (value) => value],
      optionValue: ['variation_value', (value) => value],
      sku: ['sku', (value) => value],
      barcode: ['barcode', (value) => value],
      sellingPrice: ['selling_price', toCents],
      costPrice: ['cost_price', toCents],
      minStock: ['min_stock', (value) => value],
      status: ['status', (value) => value],
    };
    const updates = Object.entries(parsed.data).filter(([key]) => fields[key])
      .map(([key]) => `${fields[key][0]} = ?`);
    const values = Object.entries(parsed.data).filter(([key]) => fields[key])
      .map(([key, value]) => fields[key][1](value));
    if (updates.length) db.prepare(
      `UPDATE products SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?`
    ).run(...values, variation.id, businessId);
    if (parsed.data.optionValue !== undefined) db.prepare(
      'UPDATE products SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?'
    ).run(`${parent.name} (${nextValue})`, variation.id, businessId);
    recordAudit({
      businessId, actorId: req.user.id,
      action: parsed.data.status === 'inactive' ? 'product.variation_deactivated' : 'product.variation_updated',
      details: { productId: parent.id, variationId: variation.id, fields: Object.keys(parsed.data), branchId },
    });
    return { variation: getProductVariation(variation.id, businessId, branchId) };
  }).immediate();
  if (outcome.error === 'below_reserved') {
    return res.status(409).json({ message: 'Variation stock cannot be set below stock reserved for pending orders.' });
  }
  if (outcome.error === 'quantity_overflow') return res.status(400).json({ message: 'Variation stock exceeds the supported quantity.' });
  return res.json(outcome.variation);
});

app.delete('/api/products/:productId/variations/:variationId', authRequired, requirePermission('products.manage'), (req, res) => {
  const businessId = fromBusiness(req);
  const variation = db.prepare(
    `SELECT v.id FROM products v JOIN products p ON p.id = v.parent_product_id AND p.business_id = v.business_id
     WHERE p.id = ? AND p.business_id = ? AND v.id = ?`
  ).get(req.params.productId, businessId, req.params.variationId);
  if (!variation) return res.status(404).json({ message: 'Variation not found' });
  db.transaction(() => {
    db.prepare("UPDATE products SET status = 'inactive', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?")
      .run(variation.id, businessId);
    recordAudit({
      businessId, actorId: req.user.id, action: 'product.variation_deactivated',
      details: { productId: req.params.productId, variationId: variation.id },
    });
  })();
  return res.status(204).end();
});

app.get('/api/checkout/config', authRequired, requirePermission('orders.create'), (req, res) => {
  const businessId = fromBusiness(req);
  let tax;
  try {
    tax = getTaxPolicy(businessId);
  } catch (error) {
    return res.status(409).json({ code: 'INVALID_TAX_CONFIGURATION', message: error.message });
  }
  try {
    return res.json({
      tax,
      canApplyDiscount: isDiscountRole(req.user),
      paymentMethods: getEnabledPaymentMethodOptions(businessId),
    });
  } catch (error) {
    return res.status(409).json({ code: 'INVALID_PAYMENT_METHOD_CONFIGURATION', message: error.message });
  }
});

app.get('/api/checkout/branches', authRequired, requirePermission('orders.create'), (req, res) => {
  const businessId = fromBusiness(req);
  const accessibleIds = getAccessibleBranchIds(req.user.id, businessId);
  let branches;
  if (accessibleIds === null) {
    branches = db.prepare(
      'SELECT id, name FROM branches WHERE business_id = ? AND is_active = 1 ORDER BY name'
    ).all(businessId);
  } else if (accessibleIds.length) {
    branches = db.prepare(
      `SELECT id, name FROM branches WHERE business_id = ? AND is_active = 1
       AND id IN (${accessibleIds.map(() => '?').join(',')}) ORDER BY name`
    ).all(businessId, ...accessibleIds);
  } else {
    branches = [];
  }
  if (!branches.length) return res.status(403).json({ message: 'No active branch is assigned to this staff account.' });
  const defaultBranchId = getDefaultBranchId(businessId);
  res.json({
    branches,
    defaultBranchId: branches.some((branch) => branch.id === defaultBranchId) ? defaultBranchId : branches[0].id,
  });
});

const productCreateFields = z.object({
  name: z.string().trim().min(2).max(200),
  description: z.string().default(''),
  sku: z.string().default(''),
  barcode: z.string().default(''),
  category: z.string().default('General'),
  image: z.string().refine(isValidProductImage, 'Image must be a URL or a PNG, JPEG, or WebP image up to 512 KB.').optional(),
  images: z.array(
    z.string().refine(isValidProductImage, 'Each image must be a URL or a PNG, JPEG, or WebP image up to 512 KB.'),
  ).max(MAX_PRODUCT_IMAGES).refine(isValidProductImages, 'Images must contain at most 5 supported images and 2.5 MB of image data.').optional(),
  sellingPrice: z.number().finite().min(0).max(1000000000),
  costPrice: z.number().finite().min(0).max(1000000000),
  quantity: z.number().int().min(0).max(1000000000),
  minStock: z.number().int().min(0).max(1000000000).optional(),
  openMarket: z.boolean().default(false),
  minimumPrice: z.number().finite().min(0).max(1000000000).default(0),
  maximumPrice: z.number().finite().min(0).max(1000000000).default(0),
});
const validOpenMarketPrice = (product) => !product.openMarket
  || (product.minimumPrice <= product.sellingPrice
    && product.sellingPrice <= product.maximumPrice
    && product.minimumPrice <= product.maximumPrice);
const openMarketPriceMessage = {
  message: 'Open-market prices must satisfy minimum price ≤ selling price ≤ maximum price.',
  path: ['minimumPrice'],
};
const productCreateSchema = productCreateFields.refine(validOpenMarketPrice, openMarketPriceMessage);
const bulkImageUrl = z.string().url('Image must be a valid HTTP or HTTPS URL.')
  .refine((value) => ['http:', 'https:'].includes(new URL(value).protocol), {
    message: 'Image URL must use http or https.',
  });
const bulkProductCreateSchema = productCreateFields.extend({
  image: bulkImageUrl.optional(),
  images: z.array(bulkImageUrl).max(MAX_PRODUCT_IMAGES)
    .refine(isValidProductImages, 'Images must contain at most 5 supported images and 2.5 MB of image data.')
    .optional(),
}).refine(validOpenMarketPrice, openMarketPriceMessage);

function normalizeProductCreateBody(value) {
  const body = value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};
  const aliases = {
    sellingPrice: ['selling_price', 'price'],
    costPrice: ['cost_price', 'cost'],
    quantity: ['initialStock', 'initial_stock', 'stock'],
    minStock: ['min_stock'],
  };
  for (const [field, candidates] of Object.entries(aliases)) {
    if (body[field] === undefined) {
      const alias = candidates.find((candidate) => body[candidate] !== undefined);
      if (alias) body[field] = body[alias];
    }
    if (typeof body[field] === 'string' && body[field].trim() !== '') {
      const numericValue = Number(body[field]);
      if (Number.isFinite(numericValue)) body[field] = numericValue;
    }
  }
  return body;
}

app.post('/api/products/bulk', authRequired, requirePermission('products.manage'), bulkProductsJsonParser, (req, res) => {
  const products = req.body?.products;
  if (!Array.isArray(products)) {
    return res.status(400).json({
      message: 'Invalid products payload',
      errors: [{ row: null, message: 'Products must be an array.' }],
    });
  }
  if (products.length > 500) {
    return res.status(400).json({
      message: 'Too many products',
      errors: [{ row: null, message: 'A maximum of 500 products can be imported at once.' }],
    });
  }
  if (products.length === 0) {
    return res.status(400).json({
      message: 'Invalid products payload',
      errors: [{ row: null, message: 'At least one product is required.' }],
    });
  }

  const parsedRows = products.map((input, index) => {
    const parsed = bulkProductCreateSchema.safeParse(normalizeProductCreateBody(input));
    if (parsed.success) return { row: index + 1, product: parsed.data };
    return {
      row: index + 1,
      errors: parsed.error.issues.map((issue) => ({
        row: index + 1,
        message: `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}`,
      })),
    };
  });
  const errors = parsedRows.flatMap((row) => row.errors || []);
  if (errors.length) {
    return res.status(400).json({ message: 'One or more products are invalid.', errors });
  }

  const businessId = fromBusiness(req);
  let defaultMinStock;
  try {
    defaultMinStock = getBusinessSetting(
      businessId, 'workspace', workspaceSettingsSchema, DEFAULT_WORKSPACE_SETTINGS,
    ).defaultMinStock;
  } catch (error) {
    return res.status(409).json({ code: 'INVALID_WORKSPACE_SETTINGS', message: error.message });
  }
  const existingProducts = db.prepare(
    'SELECT sku, barcode FROM products WHERE business_id = ?',
  ).all(businessId);
  const usedSkus = new Set(existingProducts.map(({ sku }) => String(sku || '').toLowerCase()).filter(Boolean));
  const usedBarcodes = new Set(existingProducts.map(({ barcode }) => String(barcode || '')).filter(Boolean));
  const batchSkus = new Set();
  const batchBarcodes = new Set();
  const productsToCreate = parsedRows.map(({ row, product }) => ({
    row,
    ...product,
    images: normalizeProductImages(product.image, product.images),
    minStock: product.minStock ?? defaultMinStock,
  }));
  productsToCreate.forEach((product) => { product.image = product.images[0] || ''; });
  for (const product of productsToCreate) {
    if (product.sku) {
      const normalizedSku = product.sku.toLowerCase();
      if (usedSkus.has(normalizedSku) || batchSkus.has(normalizedSku)) {
        errors.push({
          row: product.row,
          message: `SKU "${product.sku}" is already assigned to another product.`,
        });
      } else {
        batchSkus.add(normalizedSku);
      }
    }
    if (product.barcode) {
      if (usedBarcodes.has(product.barcode) || batchBarcodes.has(product.barcode)) {
        errors.push({
          row: product.row,
          message: `Barcode "${product.barcode}" is already assigned to another product.`,
        });
      } else {
        batchBarcodes.add(product.barcode);
      }
    }
  }
  if (errors.length) {
    return res.status(400).json({ message: 'One or more products conflict with existing products.', errors });
  }

  const skuSet = new Set([...usedSkus, ...batchSkus]);
  const barcodeSet = new Set([...usedBarcodes, ...batchBarcodes]);
  const generatedCode = (prefix, used) => {
    const normalize = prefix === 'SKU' ? (value) => value.toLowerCase() : (value) => value;
    let value;
    do {
      value = `${prefix}-${randomUUID().slice(0, 8).toUpperCase()}`;
    } while (used.has(normalize(value)));
    used.add(normalize(value));
    return value;
  };
  for (const product of productsToCreate) {
    if (!product.sku) product.sku = generatedCode('SKU', skuSet);
    if (!product.barcode) product.barcode = generatedCode('BAR', barcodeSet);
  }

  const branchId = getDefaultBranchId(businessId);
  const createdIds = productsToCreate.map(() => randomUUID());
  db.transaction(() => {
    const insertProduct = db.prepare(
      `INSERT INTO products
         (id, business_id, branch_id, name, description, sku, barcode, category, image, images_json,
          selling_price, cost_price, quantity, min_stock, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
    );
    const insertInventory = db.prepare(
      'INSERT INTO inventory (id, business_id, product_id, branch_id, quantity, reserved) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insertMovement = db.prepare(
      `INSERT INTO inventory_movements
         (id, business_id, product_id, branch_id, change, reason, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    productsToCreate.forEach((product, index) => {
      const id = createdIds[index];
      insertProduct.run(
        id, businessId, branchId, product.name, product.description, product.sku, product.barcode,
        product.category, product.image || '', JSON.stringify(product.images),
        toCents(product.sellingPrice), toCents(product.costPrice),
        product.quantity, product.minStock,
      );
      insertInventory.run(randomUUID(), businessId, id, branchId, product.quantity, 0);
      if (product.quantity > 0) {
        insertMovement.run(randomUUID(), businessId, id, branchId, product.quantity, 'initial_stock', req.user.id);
      }
      recordAudit({
        businessId,
        actorId: req.user.id,
        action: 'product.created',
        details: { productId: id },
      });
    });
  })();

  const created = createdIds.map((id) => db.prepare('SELECT * FROM products WHERE id = ?').get(id));
  created.forEach((product) => {
    if (product.quantity <= product.min_stock) {
      notifyLowStock({
        businessId, productId: product.id, branchId,
        previousQuantity: product.min_stock + 1, quantity: product.quantity,
      });
    }
  });
  return res.status(201).json({ created: created.length });
});

app.use('/api/products/bulk', (error, req, res, next) => {
  if (error.type === 'entity.too.large') {
    return res.status(413).json({
      message: 'Request body too large.',
      errors: [{ row: null, message: `JSON request body must not exceed ${BULK_PRODUCTS_JSON_LIMIT}.` }],
    });
  }
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({
      message: 'Invalid JSON payload.',
      errors: [{ row: null, message: 'Request body must contain valid JSON.' }],
    });
  }
  return next(error);
});

app.post('/api/products', authRequired, requirePermission('products.manage'), (req, res) => {
  // Keep the established camelCase contract while accepting the equivalent
  // snake_case and common catalog form field names used by existing clients.
  const parsed = productCreateSchema.safeParse(normalizeProductCreateBody(req.body));
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid product payload', errors: parsed.error.flatten() });
  }

  const businessId = fromBusiness(req);
  let defaultMinStock;
  try {
    defaultMinStock = getBusinessSetting(businessId, 'workspace', workspaceSettingsSchema, DEFAULT_WORKSPACE_SETTINGS).defaultMinStock;
  } catch (error) {
    return res.status(409).json({ code: 'INVALID_WORKSPACE_SETTINGS', message: error.message });
  }
  const product = { ...parsed.data, minStock: parsed.data.minStock ?? defaultMinStock };
  product.images = normalizeProductImages(product.image, product.images);
  product.image = product.images[0] || '';
  if (product.sku && db.prepare('SELECT id FROM products WHERE business_id = ? AND lower(sku) = lower(?)').get(businessId, product.sku)) {
    return res.status(409).json({ message: 'SKU is already assigned to another product.' });
  }
  if (product.barcode && db.prepare('SELECT id FROM products WHERE business_id = ? AND barcode = ?').get(businessId, product.barcode)) {
    return res.status(409).json({ message: 'Barcode is already assigned to another product.' });
  }
  const id = randomUUID();
  const productBranchId = getDefaultBranchId(fromBusiness(req));
  db.transaction(() => {
    db.prepare(
      `INSERT INTO products (id, business_id, branch_id, name, description, sku, barcode, category, image, images_json,
        selling_price, cost_price, quantity, min_stock, status, open_market, minimum_price, maximum_price)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
    ).run(
      id, fromBusiness(req), productBranchId, product.name, product.description,
      product.sku || `SKU-${randomUUID().slice(0, 8).toUpperCase()}`,
      product.barcode || `BAR-${randomUUID().slice(0, 8).toUpperCase()}`,
      product.category, product.image || '', JSON.stringify(product.images),
      toCents(product.sellingPrice), toCents(product.costPrice),
      product.quantity, product.minStock, product.openMarket ? 1 : 0,
      toCents(product.minimumPrice), toCents(product.maximumPrice),
    );
    db.prepare(
      'INSERT INTO inventory (id, business_id, product_id, branch_id, quantity, reserved) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(randomUUID(), fromBusiness(req), id, productBranchId, product.quantity, 0);
    if (product.quantity > 0) db.prepare(
      'INSERT INTO inventory_movements (id, business_id, product_id, branch_id, change, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(randomUUID(), fromBusiness(req), id, productBranchId, product.quantity, 'initial_stock', req.user.id);
  })();

  recordAudit({ businessId: fromBusiness(req), actorId: req.user.id, action: 'product.created', details: { productId: id } });
  const created = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (created.quantity <= created.min_stock) {
    notifyLowStock({
      businessId, productId: created.id, branchId: productBranchId,
      previousQuantity: created.min_stock + 1, quantity: created.quantity,
    });
  }
  return res.status(201).json({
    ...serializeProductImages(created),
    selling_price: formatMoney(created.selling_price),
    cost_price: formatMoney(created.cost_price),
    minimum_price: formatMoney(created.minimum_price),
    maximum_price: formatMoney(created.maximum_price),
  });
});

app.get('/api/orders', authRequired, requirePermission('orders.view'), (req, res) => {
  res.json(listOrders(fromBusiness(req)));
});

app.patch('/api/orders/:orderId/fulfilment', authRequired, requirePermission('orders.manage'), (req, res) => {
  const parsed = z.object({ status: z.enum(['pending', 'processing', 'completed', 'cancelled']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ code: 'INVALID_FULFILMENT_STATUS', message: 'Invalid fulfilment status.' });
  const businessId = fromBusiness(req);
  const result = db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id=? AND business_id=?').get(req.params.orderId, businessId);
    if (!order) return { error: 'Order not found.', status: 404 };
    const nextStatus = parsed.data.status;
    if (order.fulfilment_status === nextStatus) return { orderId: order.id };
    if (['completed', 'cancelled'].includes(order.fulfilment_status)) {
      return { error: 'Completed or cancelled orders cannot change fulfilment status.', status: 409 };
    }
    if (nextStatus === 'cancelled' && order.website_stock_state === 'reserved') {
      const items = db.prepare('SELECT product_id,quantity FROM order_items WHERE order_id=?').all(order.id);
      const reservations = items.map((item) => ({
        item, stock: getInventoryEntry(item.product_id, businessId, order.branch_id),
      }));
      if (reservations.some(({ item, stock }) => !stock || stock.reserved < item.quantity)) {
        return { error: 'Reserved stock is inconsistent; the order was not cancelled.', status: 409 };
      }
      for (const { item, stock } of reservations) {
        db.prepare('UPDATE inventory SET reserved=reserved-?,updated_at=CURRENT_TIMESTAMP WHERE id=?')
          .run(item.quantity, stock.id);
        db.prepare(
          `INSERT INTO inventory_movements(id,business_id,product_id,branch_id,change,reason,created_by)
           VALUES(?,?,?,?,0,'website_order_cancelled',?)`
        ).run(randomUUID(), businessId, item.product_id, order.branch_id, req.user.id);
      }
      db.prepare("UPDATE orders SET website_stock_state='released' WHERE id=? AND business_id=?")
        .run(order.id, businessId);
    }
    db.prepare('UPDATE orders SET fulfilment_status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND business_id=?')
      .run(nextStatus, order.id, businessId);
    recordAudit({
      businessId, actorId: req.user.id, action: 'order.fulfilment_updated',
      details: { orderId: order.id, from: order.fulfilment_status, to: nextStatus },
    });
    return { orderId: order.id };
  })();
  if (result.error) return res.status(result.status).json({ message: result.error });
  return res.json(listOrders(businessId).find((order) => order.id === result.orderId));
});

app.post('/api/orders', authRequired, requirePermission('orders.create'), (req, res) => {
  if (req.body && Object.hasOwn(req.body, 'discount') && !isDiscountRole(req.user)) {
    return res.status(403).json({ message: 'You do not have permission to apply order discounts.' });
  }
  if (req.body && ['subtotal', 'tax', 'total'].some((key) => Object.hasOwn(req.body, key))
    || (Array.isArray(req.body?.items) && req.body.items.some((item) => item
      && ['price', 'total'].some((key) => Object.hasOwn(item, key))))) {
    return res.status(400).json({ message: 'Order prices and totals are calculated by the server.' });
  }
  const schema = z.object({
    customerId: z.string().nullable().optional(),
    branchId: z.string().nullable().optional(),
    source: z.enum(['pos', 'online']).default('pos'),
    items: z.array(z.object({
      productId: z.string().min(1),
      quantity: z.number().int().min(1).max(10000),
      unitPrice: z.number().finite().min(0).max(1000000000).optional(),
    })).min(1).max(200),
    paymentMethod: z.enum(['cash', 'card', 'transfer', 'qr', 'ussd']).default('cash'),
    discount: z.discriminatedUnion('type', [
      z.object({ type: z.literal('fixed'), value: z.number().finite().min(0).max(1000000000) }).strict(),
      z.object({ type: z.literal('percent'), value: z.number().finite().min(0).max(100) }).strict(),
    ]).optional(),
  }).transform((value) => ({
    ...value,
    customerId: value.customerId || undefined,
    branchId: value.branchId || undefined,
  }));

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid order payload', errors: parsed.error.flatten() });
  }

  const { customerId, branchId, source, items, paymentMethod, discount } = parsed.data;
  const businessId = fromBusiness(req);
  if (discount) {
    let policy;
    try {
      policy = getBusinessSetting(businessId, 'discounts', discountPolicySchema, DEFAULT_DISCOUNT_POLICY);
    } catch (error) {
      return res.status(409).json({ code: 'INVALID_DISCOUNT_POLICY', message: error.message });
    }
    if ((discount.type === 'percent' && discount.value > policy.maxPercent)
      || (discount.type === 'fixed' && discount.value > policy.maxAmount)) {
      return res.status(403).json({
        code: 'DISCOUNT_LIMIT_EXCEEDED',
        message: 'This discount exceeds the business maximum. Ask an administrator to update discount settings.',
      });
    }
  }
  let enabledPaymentMethods;
  try {
    enabledPaymentMethods = getPaymentMethodSettings(businessId);
  } catch (error) {
    return res.status(409).json({ code: 'INVALID_PAYMENT_METHOD_CONFIGURATION', message: error.message });
  }
  if (!enabledPaymentMethods[paymentMethod]) {
    return res.status(409).json({
      code: 'PAYMENT_METHOD_DISABLED',
      message: 'This payment method is disabled for the business. Choose an enabled method or ask an administrator to update payment settings.',
    });
  }
  const cashierId = req.user.id;
  const orderId = randomUUID();
  const orderBranchId = branchId || getDefaultBranchId(businessId);
  if (!orderBranchId || !db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1').get(orderBranchId, businessId)) {
    return res.status(404).json({ message: 'Branch not found' });
  }
  if (!userCanAccessBranch(req.user.id, businessId, orderBranchId)) {
    return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
  }
  if (customerId && !db.prepare('SELECT id FROM customers WHERE id = ? AND business_id = ?').get(customerId, businessId)) {
    return res.status(404).json({ message: 'Customer not found' });
  }

  let subtotal = 0;
  const itemLines = [];

  for (const item of items) {
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ?').get(item.productId, businessId);
    if (!product) {
      return res.status(404).json({ message: `Product ${item.productId} not found` });
    }
    if (product.status !== 'active') return res.status(409).json({ message: `${product.name} is not available for sale.` });
    const unitPrice = item.unitPrice === undefined ? product.selling_price : toCents(item.unitPrice);
    if (product.open_market) {
      if (item.unitPrice === undefined) {
        return res.status(400).json({ message: `${product.name} requires a sale price.` });
      }
      if (unitPrice < product.minimum_price || unitPrice > product.maximum_price) {
        return res.status(400).json({
          message: `${product.name} must be priced between ${formatMoney(product.minimum_price)} and ${formatMoney(product.maximum_price)}.`,
        });
      }
    } else if (unitPrice !== product.selling_price) {
      return res.status(400).json({ message: `${product.name} does not allow a custom sale price.` });
    }
    const lineTotal = unitPrice * item.quantity;
    if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(subtotal + lineTotal)) {
      return res.status(400).json({ message: 'Order amount exceeds the supported precision.' });
    }
    subtotal += lineTotal;
    itemLines.push({ product, item, unitPrice, lineTotal });
  }

  let discountCents = 0;
  if (discount?.type === 'fixed') {
    const amountRatio = decimalRatio(discount.value);
    discountCents = Number(roundedRatio(amountRatio.numerator * 100n, amountRatio.denominator));
  } else if (discount?.type === 'percent') {
    const ratio = decimalRatio(discount.value);
    discountCents = Number(roundedRatio(BigInt(subtotal) * ratio.numerator, ratio.denominator * 100n));
  }
  if (discountCents > subtotal) {
    return res.status(400).json({ message: 'Discount cannot exceed the order subtotal.' });
  }
  let taxPolicy;
  try {
    taxPolicy = getTaxPolicy(businessId);
  } catch (error) {
    return res.status(409).json({ code: 'INVALID_TAX_CONFIGURATION', message: error.message });
  }
  const discountedAmount = subtotal - discountCents;
  const taxRate = decimalRatio(taxPolicy.rate);
  const tax = !taxPolicy.enabled ? 0
    : taxPolicy.mode === 'exclusive'
      ? Number(roundedRatio(BigInt(discountedAmount) * taxRate.numerator, taxRate.denominator * 100n))
      : Number(roundedRatio(
        BigInt(discountedAmount) * taxRate.numerator,
        taxRate.denominator * 100n + taxRate.numerator
      ));
  const total = taxPolicy.mode === 'inclusive' && taxPolicy.enabled
    ? discountedAmount
    : discountedAmount + tax;
  if (!Number.isSafeInteger(discountCents) || !Number.isSafeInteger(tax) || !Number.isSafeInteger(total)) {
    return res.status(400).json({ message: 'Order amount exceeds the supported precision.' });
  }
  const orderNumber = `POS-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(Math.random() * 900 + 100)}`;
  let receipt = null;

  try {
    db.transaction(() => {
      const requestedByProduct = new Map();
      for (const { product, item } of itemLines) {
        requestedByProduct.set(product.id, (requestedByProduct.get(product.id) || 0) + item.quantity);
      }
      const inventoryByProduct = new Map();
      for (const { product } of itemLines) {
        if (inventoryByProduct.has(product.id)) continue;
        const inventory = getInventoryEntry(product.id, businessId, orderBranchId);
        if (!inventory) throw Object.assign(new Error(`No inventory record found for ${product.name}`), { status: 400 });
        const available = inventory.quantity - inventory.reserved;
        if (available < requestedByProduct.get(product.id)) {
          throw Object.assign(new Error(`Insufficient stock for ${product.name}`), { status: 409 });
        }
        inventoryByProduct.set(product.id, inventory);
      }
      for (const line of itemLines) line.inventoryEntry = inventoryByProduct.get(line.product.id);

      db.prepare(
       `INSERT INTO orders (id, business_id, branch_id, cashier_id, customer_id, order_number, source, subtotal, discount, tax, total, payment_status, fulfilment_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending')`
      ).run(orderId, businessId, orderBranchId, cashierId, customerId || null, orderNumber, source, subtotal, discountCents, tax, total);

      for (const { product, item, unitPrice, inventoryEntry, lineTotal } of itemLines) {
       db.prepare(
        'INSERT INTO order_items (id, order_id, product_id, product_name, quantity, unit_price, total, unit_cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
       ).run(randomUUID(), orderId, product.id, product.name, item.quantity, unitPrice, lineTotal, product.cost_price);

       if (paymentMethod === 'cash') {
         db.prepare('UPDATE inventory SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(item.quantity, inventoryEntry.id);
         db.prepare('UPDATE products SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(item.quantity, product.id);
         db.prepare(
           'INSERT INTO inventory_movements (id, business_id, product_id, branch_id, change, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'
         ).run(randomUUID(), businessId, product.id, inventoryEntry.branch_id, -item.quantity, 'sale', cashierId);
       } else {
         db.prepare('UPDATE inventory SET reserved = reserved + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(item.quantity, inventoryEntry.id);
         db.prepare(
           'INSERT INTO inventory_movements (id, business_id, product_id, branch_id, change, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'
         ).run(randomUUID(), businessId, product.id, inventoryEntry.branch_id, 0, 'reservation', cashierId);
       }
      }

      const paymentId = randomUUID();
      const paymentReference = `PAY-${randomBytes(8).toString('hex').toUpperCase()}`;
      const paymentStatus = paymentMethod === 'cash' ? 'paid' : 'pending';
      const orderStatus = paymentMethod === 'cash' ? 'completed' : 'pending';
      db.prepare(
       'INSERT INTO payments (id, business_id, order_id, reference, provider, method, amount, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(paymentId, businessId, orderId, paymentReference, 'manual', paymentMethod, total, paymentStatus);

      db.prepare('UPDATE orders SET payment_status = ?, fulfilment_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
       .run(paymentStatus, orderStatus, orderId);

      if (paymentStatus === 'paid') {
        receipt = ensureReceipt({ businessId, orderId, paymentReference });
      }
    }).immediate();
  } catch (error) {
    return res.status(error.status || 400).json({ message: error.message || 'Unable to create order' });
  }

  const order = listOrders(businessId).find((entry) => entry.id === orderId);
  recordAudit({ businessId, actorId: cashierId, action: 'order.created', details: { orderId, orderNumber, paymentMethod, total } });
  if (paymentMethod === 'cash') {
    createBusinessNotifications({
      businessId, branchId: orderBranchId, category: 'sales', type: 'sale_completed',
      title: 'Sale completed',
      message: `Order ${orderNumber} was paid in cash for ${formatMoney(total)} ${db.prepare('SELECT currency FROM businesses WHERE id = ?').get(businessId).currency}.`,
      dedupeKey: `sale:${orderId}`, resourceType: 'order', resourceId: orderId,
    });
    const stockBeforeByProduct = new Map(itemLines.map(({ product, inventoryEntry }) => [product.id, inventoryEntry]));
    for (const [productId, stockBefore] of stockBeforeByProduct) {
      const stockAfter = getInventoryEntry(productId, businessId, orderBranchId);
      if (stockAfter) notifyLowStock({
        businessId, productId, branchId: orderBranchId,
        previousQuantity: stockBefore.quantity, quantity: stockAfter.quantity,
      });
    }
  } else {
    createBusinessNotifications({
      businessId, branchId: orderBranchId, category: 'pendingPayments', type: 'payment_pending',
      title: 'Payment is pending',
      message: `Order ${orderNumber} is waiting for ${paymentMethod} payment confirmation.`,
      dedupeKey: `payment-pending:${orderId}`, resourceType: 'order', resourceId: orderId,
    });
  }
  if (discount) {
    recordAudit({
      businessId, actorId: cashierId, action: 'order.discount_applied',
      details: { orderId, discountType: discount.type, discountAmount: discountCents },
    });
  }
  return res.status(201).json({ order, receipt, message: 'Order created successfully' });
});

app.post('/api/payments/initiate', authRequired, requirePermission('payments.create'), async (req, res) => {
  const schema = z.object({
    orderId: z.string(), method: z.enum(['card', 'transfer', 'qr', 'ussd', 'cash']).default('card'),
    provider: z.enum(['paystack', 'stripe', 'bachs']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid payment payload' });
  }

  const { orderId, method, provider } = parsed.data;
  const businessId = fromBusiness(req);
  let enabledPaymentMethods;
  try {
    enabledPaymentMethods = getPaymentMethodSettings(businessId);
  } catch (error) {
    return res.status(409).json({
      code: 'INVALID_PAYMENT_METHOD_CONFIGURATION',
      message: error.message,
    });
  }
  if (!enabledPaymentMethods[method]) {
    return res.status(409).json({
      code: 'PAYMENT_METHOD_DISABLED',
      message: 'This payment method is disabled for the business. Choose an enabled method or ask an administrator to update payment settings.',
    });
  }
  if (provider === 'bachs') {
    if (!['card', 'qr'].includes(method)) {
      return res.status(400).json({
        code: 'BACHS_METHOD_UNSUPPORTED',
        message: 'Bachs collection supports eligible card/QR orders only. Cash is physical and cannot be provider-settled; transfer and USSD are not enabled.',
      });
    }
    const order = db.prepare('SELECT * FROM orders WHERE id = ? AND business_id = ?').get(orderId, businessId);
    if (!order) return res.status(404).json({ message: 'Order not found' });
    if (order.source !== 'pos') {
      return res.status(409).json({
        code: 'WEBSITE_ORDER_COLLECTION_CONFLICT',
        message: 'Bachs checkout cannot be started for website-origin orders while the website checkout may still collect payment.',
      });
    }
    if (order.payment_status !== 'pending' || order.fulfilment_status === 'cancelled') {
      return res.status(409).json({ message: 'Only pending, non-cancelled POS orders can start a Bachs payment.' });
    }
    const configuration = getBachsConfiguration();
    const readiness = getBachsBusinessReadiness(businessId);
    if (!configuration.configured || configuration.environment !== 'live' || !readiness.collectionAvailable) {
      const blockers = [...readiness.blockers];
      if (configuration.configured && configuration.environment !== 'live') blockers.push('BACHS_LIVE_MODE_REQUIRED');
      return res.status(503).json({
        code: 'BACHS_COLLECTION_NOT_READY',
        message: 'Live Bachs collection is not ready for this business. No checkout was initiated.',
        blockers: [...new Set(blockers)],
      });
    }
    const existingSession = db.prepare(
      `SELECT s.*,p.reference,p.status AS payment_status,p.amount
       FROM qr_payment_sessions s
       JOIN payments p ON p.id=s.payment_id AND p.business_id=s.business_id
       WHERE s.business_id=? AND s.order_id=? AND s.provider_checkout_attempted=1
         AND s.provider_checkout_superseded = 0
       ORDER BY s.created_at DESC LIMIT 1`
    ).get(businessId, order.id);
    if (existingSession) {
      if (existingSession.status === 'active' && existingSession.expires_at > Math.floor(Date.now() / 1000)
        && existingSession.provider_checkout_url
        && (!existingSession.provider_checkout_expires_at
          || existingSession.provider_checkout_expires_at > Math.floor(Date.now() / 1000))) {
        return res.json({
          orderId: order.id,
          paymentReference: existingSession.reference,
          amount: formatMoney(existingSession.amount),
          status: existingSession.payment_status,
          provider: 'bachs',
          ...getLiveBachsCheckoutExposure(
            businessId, existingSession.provider_checkout_url, existingSession.provider_checkout_expires_at,
          ),
          expiresAt: new Date(existingSession.expires_at * 1000).toISOString(),
        });
      }
    }
    const unsafePreviousCheckout = findUnreplaceableBachsCheckout(businessId, order.id, configuration);
    if (unsafePreviousCheckout) {
      return res.status(409).json({
        code: 'BACHS_CHECKOUT_STILL_OPEN',
        message: 'A prior hosted checkout may still accept payment. Reissue is blocked until its provider expiry is confirmed; the existing payment remains pending.',
      });
    }

    const paymentId = randomUUID();
    const paymentReference = `PAY-${randomBytes(8).toString('hex').toUpperCase()}`;
    const qrSessionId = randomUUID();
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = Math.floor(Date.now() / 1000) + 15 * 60;
    try {
      db.transaction(() => {
        const currentOrder = db.prepare('SELECT * FROM orders WHERE id=? AND business_id=?')
          .get(order.id, businessId);
        if (!currentOrder || currentOrder.payment_status !== 'pending'
          || currentOrder.source !== 'pos' || currentOrder.fulfilment_status === 'cancelled') {
          throw Object.assign(new Error('Order is no longer eligible for provider collection.'), { status: 409 });
        }
        const attempted = findUnreplaceableBachsCheckout(businessId, order.id, configuration);
        if (attempted) {
          throw Object.assign(new Error('A prior hosted checkout may still accept payment; reissue is blocked until provider expiry is confirmed.'), {
            status: 409, code: 'BACHS_CHECKOUT_STILL_OPEN',
          });
        }
        const expiredProviderSessions = db.prepare(
          `SELECT * FROM qr_payment_sessions
           WHERE business_id=? AND order_id=? AND provider_checkout_attempted=1
             AND provider_checkout_superseded=0`
        ).all(businessId, order.id);
        for (const previous of expiredProviderSessions) {
          db.prepare(
            `UPDATE qr_payment_sessions
             SET status='cancelled',provider_checkout_superseded=1,updated_at=CURRENT_TIMESTAMP
             WHERE id=? AND provider_checkout_superseded=0`
          ).run(previous.id);
          db.prepare(
            `UPDATE payments SET status='cancelled',updated_at=CURRENT_TIMESTAMP
             WHERE id=? AND status='pending'`
          ).run(previous.payment_id);
        }
        db.prepare(
          `UPDATE qr_payment_sessions SET status='cancelled',updated_at=CURRENT_TIMESTAMP
           WHERE business_id=? AND order_id=? AND status='active' AND provider_checkout_attempted=0`
        ).run(businessId, order.id);
        db.prepare(
          `UPDATE payments SET status='cancelled',updated_at=CURRENT_TIMESTAMP
           WHERE order_id=? AND business_id=? AND status='pending'`
        ).run(order.id, businessId);
        db.prepare(
          `INSERT INTO payments(id,business_id,order_id,reference,provider,method,amount,status)
           VALUES(?,?,?,?,?,?,?,'pending')`
        ).run(paymentId, businessId, order.id, paymentReference, 'bachs', method, currentOrder.total);
        db.prepare(
          `INSERT INTO qr_payment_sessions(id,business_id,branch_id,order_id,payment_id,token_hash,status,expires_at)
           VALUES(?,?,?,?,?,?,'active',?)`
        ).run(qrSessionId, businessId, order.branch_id, order.id, paymentId, tokenHash, expiresAt);
      }).immediate();
    } catch (error) {
      return res.status(error.status || 409).json({
        code: error.code || 'BACHS_ORDER_NOT_ELIGIBLE',
        message: error.message,
      });
    }
    try {
      const checkout = await createBachsCheckout({
        businessId, order, paymentId, reference: paymentReference, qrSessionId, token,
      });
      recordAudit({
        businessId, actorId: req.user.id, action: 'payment.bachs_initiated',
        details: { orderId, paymentReference, method, amount: order.total },
      });
      return res.status(201).json({
        orderId: order.id,
        paymentReference,
        amount: formatMoney(order.total),
        status: 'pending',
        provider: 'bachs',
        ...getLiveBachsCheckoutExposure(businessId, checkout.checkoutUrl, checkout.providerCheckoutExpiresAt),
        expiresAt: new Date(expiresAt * 1000).toISOString(),
      });
    } catch (error) {
      recordAudit({
        businessId, actorId: req.user.id, action: 'payment.bachs_initiation_failed',
        details: { orderId, paymentReference, code: sanitizeBachsError(error) },
      });
      return res.status(502).json({
        code: sanitizeBachsError(error),
        message: 'Bachs checkout could not be confirmed as created. No payment is considered received; this order cannot safely start another checkout attempt.',
        paymentReference,
      });
    }
  }
  if (provider !== 'bachs') {
    const keyName = provider === 'paystack' ? 'PAYSTACK_SECRET_KEY' : 'STRIPE_SECRET_KEY';
    if (!process.env[keyName]) {
      return res.status(503).json({ code: 'PROVIDER_NOT_CONFIGURED', message: `${provider} credentials are not configured on this server.` });
    }
    return res.status(501).json({ code: 'PROVIDER_ADAPTER_UNAVAILABLE', message: `${provider} credentials exist, but no payment adapter is enabled.` });
  }
});

app.post('/api/payments/manual-confirm', authRequired, requirePermission('payments.confirm_manual'), (req, res) => {
  const parsed = z.object({
    orderId: z.string().min(1),
    method: z.enum(['card', 'transfer']),
    externalReference: z.string().trim().max(120).optional().default(''),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'A pending card or transfer order is required.' });

  const businessId = fromBusiness(req);
  const outcome = db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ? AND business_id = ?')
      .get(parsed.data.orderId, businessId);
    if (!order) return { error: 'not_found' };

    const payment = db.prepare(
      `SELECT * FROM payments WHERE order_id = ? AND business_id = ?
       AND provider = 'manual' AND method = ? ORDER BY created_at DESC LIMIT 1`
    ).get(order.id, businessId, parsed.data.method);
    if (!payment) return { error: 'payment_not_found' };

    if (payment.status === 'paid' && order.payment_status === 'paid') {
      return {
        payment,
        receipt: db.prepare('SELECT * FROM receipts WHERE business_id = ? AND order_id = ?')
          .get(businessId, order.id),
        alreadyConfirmed: true,
      };
    }
    if (payment.status !== 'pending' || order.payment_status !== 'pending') {
      return { error: 'invalid_state' };
    }

    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
    if (!items.length) return { error: 'invalid_items' };
    const validatedItems = [];
    for (const item of items) {
      const inventory = db.prepare(
        `SELECT * FROM inventory WHERE business_id = ? AND product_id = ? AND branch_id = ?
         ORDER BY created_at DESC LIMIT 1`
      ).get(businessId, item.product_id, order.branch_id);
      if (!inventory || inventory.quantity < item.quantity || inventory.reserved < item.quantity) {
        return { error: 'inventory_changed' };
      }
      validatedItems.push({ item, inventory });
    }

    const paid = db.prepare(
      "UPDATE payments SET status = 'paid', external_reference = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'"
    ).run(parsed.data.externalReference, payment.id);
    if (!paid.changes) return { error: 'invalid_state' };
    for (const { item, inventory } of validatedItems) {
      db.prepare(
        'UPDATE inventory SET quantity = quantity - ?, reserved = reserved - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
      ).run(item.quantity, item.quantity, inventory.id);
      db.prepare('UPDATE products SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?')
        .run(item.quantity, item.product_id, businessId);
      db.prepare(
        `INSERT INTO inventory_movements
         (id, business_id, product_id, branch_id, change, reason, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(randomUUID(), businessId, item.product_id, inventory.branch_id, -item.quantity, 'manual_payment_confirmed', req.user.id);
    }
    db.prepare(
      "UPDATE orders SET payment_status = 'paid', fulfilment_status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ? AND payment_status = 'pending'"
    ).run(order.id, businessId);
    const receipt = ensureReceipt({ businessId, orderId: order.id, paymentReference: payment.reference });
    createBusinessNotifications({
      businessId, branchId: order.branch_id, category: 'sales', type: 'sale_completed',
      title: 'Sale completed',
      message: `Order ${order.order_number} payment was confirmed. Receipt ${receipt.receipt_number} is ready.`,
      dedupeKey: `sale:${order.id}`, resourceType: 'order', resourceId: order.id,
    });
    for (const { item, inventory } of validatedItems) {
      const currentInventory = getInventoryEntry(item.product_id, businessId, order.branch_id);
      if (currentInventory) notifyLowStock({
        businessId, productId: item.product_id, branchId: order.branch_id,
        previousQuantity: inventory.quantity, quantity: currentInventory.quantity,
      });
    }
    recordAudit({
      businessId, actorId: req.user.id, action: 'payment.manual_confirmed',
      details: { orderId: order.id, paymentReference: payment.reference, method: parsed.data.method },
    });
    return {
      payment: { ...payment, status: 'paid' },
      receipt,
      alreadyConfirmed: false,
    };
  }).immediate();

  if (outcome.error === 'not_found') return res.status(404).json({ message: 'Order not found.' });
  if (outcome.error === 'payment_not_found') return res.status(404).json({ message: 'Pending manual payment not found.' });
  if (outcome.error === 'invalid_state') return res.status(409).json({ message: 'This payment is no longer pending.' });
  if (outcome.error === 'invalid_items') return res.status(409).json({ message: 'Order has no items to fulfill.' });
  if (outcome.error === 'inventory_changed') return res.status(409).json({ message: 'Reserved stock changed; payment was not recorded.' });
  if (!outcome.receipt) return res.status(409).json({ message: 'A receipt could not be issued for this payment.' });
  return res.json({
    orderId: parsed.data.orderId,
    paymentReference: outcome.payment.reference,
    status: 'paid',
    receipt: outcome.receipt,
    alreadyConfirmed: outcome.alreadyConfirmed,
  });
});

// Test-only mock verification hook; never treats a production return/poll/button as provider confirmation.
app.post('/api/payments/verify', authRequired, requirePermission('payments.verify'), (req, res) => {
  if (process.env.NODE_ENV !== 'test') {
    return res.status(503).json({
      code: 'PROVIDER_NOT_CONFIGURED',
      message: 'Sandbox payment verification is restricted to automated tests until a real provider adapter is configured.',
    });
  }

  const schema = z.object({ paymentReference: z.string(), amount: z.number().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid verification payload' });
  }

  const payment = db.prepare('SELECT * FROM payments WHERE reference = ? AND business_id = ?').get(parsed.data.paymentReference, fromBusiness(req));
  if (!payment) return res.status(404).json({ message: 'Payment not found' });

  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND business_id = ?').get(payment.order_id, fromBusiness(req));
  if (!order) return res.status(404).json({ message: 'Order not found' });

  const providedAmount = parsed.data.amount !== undefined ? toCents(parsed.data.amount) : payment.amount;
  if (providedAmount !== payment.amount) {
    return res.status(400).json({ message: 'Amount mismatch; payment verification rejected.' });
  }

  if (payment.status === 'paid') {
    const receipt = db.prepare('SELECT * FROM receipts WHERE business_id = ? AND order_id = ?')
      .get(fromBusiness(req), order.id);
    return res.json({ paymentReference: payment.reference, status: 'paid', orderId: payment.order_id, receipt, alreadyVerified: true });
  }
  if (order.payment_status !== 'pending') {
    return res.status(409).json({ message: 'This order is no longer awaiting payment.' });
  }

  let receipt;
  try {
    db.transaction(() => {
      const orderItems = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
      const validatedItems = orderItems.map((item) => {
        const inventoryEntry = db.prepare(
          `SELECT * FROM inventory WHERE business_id = ? AND product_id = ? AND branch_id = ?
           ORDER BY created_at DESC LIMIT 1`
        ).get(fromBusiness(req), item.product_id, order.branch_id || getDefaultBranchId(fromBusiness(req)));
        if (!inventoryEntry || inventoryEntry.quantity < item.quantity || inventoryEntry.reserved < item.quantity) {
          throw Object.assign(new Error('Reserved inventory is no longer available for this order.'), { code: 'INVENTORY_CHANGED' });
        }
        return { item, inventoryEntry };
      });
      if (!validatedItems.length) {
        throw Object.assign(new Error('Order has no items to fulfill.'), { code: 'INVALID_ORDER_ITEMS' });
      }
      const paymentUpdated = db.prepare(
        "UPDATE payments SET status = 'paid', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'"
      ).run(payment.id);
      if (!paymentUpdated.changes) {
        throw Object.assign(new Error('This payment is no longer pending.'), { code: 'PAYMENT_STATE_CHANGED' });
      }
      for (const { item, inventoryEntry } of validatedItems) {
        db.prepare('UPDATE inventory SET quantity = quantity - ?, reserved = reserved - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(item.quantity, item.quantity, inventoryEntry.id);
        db.prepare('UPDATE products SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?')
          .run(item.quantity, item.product_id, fromBusiness(req));
        db.prepare(
          'INSERT INTO inventory_movements (id, business_id, product_id, branch_id, change, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(randomUUID(), fromBusiness(req), item.product_id, inventoryEntry.branch_id, -item.quantity, 'payment_verified', req.user.id);
      }
      db.prepare(
        "UPDATE orders SET payment_status = 'paid', fulfilment_status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ? AND payment_status = 'pending'"
      ).run(payment.order_id, fromBusiness(req));
      db.prepare(
        "UPDATE qr_payment_sessions SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE payment_id = ? AND status = 'active'"
      ).run(payment.id);
      receipt = ensureReceipt({ businessId: fromBusiness(req), orderId: order.id, paymentReference: payment.reference });
    })();
  } catch (error) {
    const status = ['INVENTORY_CHANGED', 'INVALID_ORDER_ITEMS', 'PAYMENT_STATE_CHANGED'].includes(error.code) ? 409 : 400;
    return res.status(status).json({ message: error.message || 'Unable to verify payment' });
  }

  recordAudit({ businessId: fromBusiness(req), actorId: req.user.id, action: 'payment.verified', details: { orderId: payment.order_id, paymentReference: payment.reference } });

  return res.json({
    paymentReference: payment.reference,
    status: 'paid',
    orderId: payment.order_id,
    receipt,
  });
});

function formatMinorUnitAmount(amount) {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Invalid minor-unit amount.');
  return `${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, '0')}`;
}

function calculateBachsFee(amount, feePercent) {
  if (!feePercent) return 0;
  const ratio = decimalRatio(feePercent);
  return Number(roundedRatio(BigInt(amount) * ratio.numerator, ratio.denominator * 100n));
}

function bachsSessionExpiryConfirmed(session, configuration, now = Math.floor(Date.now() / 1000)) {
  return Boolean(configuration?.checkoutExpiryCompatible
    && session?.provider_checkout_attempted
    && typeof session.provider_checkout_id === 'string'
    && Number.isSafeInteger(session.provider_checkout_expires_at)
    && session.provider_checkout_expires_at <= now);
}

function findUnreplaceableBachsCheckout(businessId, orderId, configuration, now = Math.floor(Date.now() / 1000)) {
  const attemptedSessions = db.prepare(
    `SELECT * FROM qr_payment_sessions
     WHERE business_id = ? AND order_id = ? AND provider_checkout_attempted = 1
       AND provider_checkout_superseded = 0`
  ).all(businessId, orderId);
  return attemptedSessions.find((session) => !bachsSessionExpiryConfirmed(session, configuration, now)) || null;
}

async function createBachsCheckout({ businessId, order, paymentId, reference, qrSessionId, token }) {
  const readiness = getBachsBusinessReadiness(businessId);
  if (!readiness.collectionAvailable) return { available: false, blockers: readiness.blockers };
  const configuration = getBachsConfiguration();
  const account = bachsAccountRow(businessId);
  const business = db.prepare('SELECT currency FROM businesses WHERE id = ?').get(businessId);
  const fee = calculateBachsFee(order.total, configuration.feePercent);
  const appUrl = getPublicAppUrl();
  const body = {
    pricing: {
      amount: formatMinorUnitAmount(order.total),
      currency: business.currency,
    },
    reference,
    metadata: {
      posimara_order_id: order.id,
      posimara_payment_id: paymentId,
      posimara_qr_session_id: qrSessionId,
    },
  };
  if (fee > 0) body.platform_fee = formatMinorUnitAmount(fee);
  // The return URL is informational only; it never confirms payment.
  body.success_url = `${appUrl}/pay/${token}?checkout=returned`;
  body.cancel_url = `${appUrl}/pay/${token}?checkout=cancelled`;
  const claimed = db.prepare(
    `UPDATE qr_payment_sessions SET provider_checkout_attempted = 1, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND business_id = ? AND status = 'active' AND expires_at > ?
       AND provider_checkout_attempted = 0`
  ).run(qrSessionId, businessId, Math.floor(Date.now() / 1000));
  if (!claimed.changes) {
    throw Object.assign(new Error('QR session is no longer available for checkout.'), { code: 'QR_SESSION_NOT_ACTIVE' });
  }
  const response = await bachsRequest(
    configuration,
    'POST',
    '/v1/checkout-sessions',
    body,
    {
      accountId: account.account_id,
      idempotencyKey: `bachs-checkout-${qrSessionId}`,
    },
  );
  const data = response?.data && typeof response.data === 'object' ? response.data : response;
  const checkoutId = data?.checkout_id;
  const checkoutUrl = data?.checkout_url;
  const providerExpiryMs = typeof data?.expires_at === 'string' ? Date.parse(data.expires_at) : NaN;
  const providerCheckoutExpiresAt = Number.isFinite(providerExpiryMs)
    ? Math.floor(providerExpiryMs / 1000)
    : null;
  let parsedUrl;
  try { parsedUrl = new URL(checkoutUrl); } catch { parsedUrl = null; }
  if (typeof checkoutId !== 'string' || checkoutId.length > 200
    || !parsedUrl || parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password
    || (configuration.environment === 'live'
      && (!configuration.checkoutExpiryCompatible || !providerCheckoutExpiresAt))) {
    throw Object.assign(new Error('Bachs did not return a valid hosted checkout session.'), {
      code: 'BACHS_INVALID_CHECKOUT_RESPONSE',
    });
  }
  db.transaction(() => {
    const updated = db.prepare(
      `UPDATE qr_payment_sessions
       SET provider_checkout_id = ?, provider_checkout_url = ?, provider_checkout_expires_at = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND business_id = ? AND status = 'active' AND expires_at > ?`
    ).run(checkoutId, parsedUrl.toString(), providerCheckoutExpiresAt, qrSessionId, businessId, Math.floor(Date.now() / 1000));
    if (!updated.changes) {
      throw Object.assign(new Error('QR session is no longer active.'), { code: 'QR_SESSION_NOT_ACTIVE' });
    }
    db.prepare(
      `UPDATE payments SET provider = 'bachs', external_reference = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND business_id = ? AND status = 'pending'`
    ).run(checkoutId, paymentId, businessId);
  })();
  if (Number.isSafeInteger(providerCheckoutExpiresAt)
    && providerCheckoutExpiresAt <= Math.floor(Date.now() / 1000)) {
    return {
      available: false,
      checkoutId,
      checkoutUrl: parsedUrl.toString(),
      providerCheckoutExpiresAt,
      blockers: ['BACHS_CHECKOUT_EXPIRED'],
    };
  }
  return {
    available: true,
    checkoutId,
    checkoutUrl: parsedUrl.toString(),
    providerCheckoutExpiresAt,
    fee,
  };
}

function parseBachsSignature(req, webhookSecret) {
  const v2 = String(req.get('X-Bachs-Signature-V2') || '');
  const legacyTimestamp = String(req.get('X-Bachs-Timestamp') || '');
  const legacySignature = String(req.get('X-Bachs-Signature') || '');
  let timestamp;
  let candidates = [];
  if (v2) {
    const fields = v2.split(',').map((field) => field.trim());
    timestamp = fields.find((field) => field.startsWith('t='))?.slice(2);
    candidates = fields.filter((field) => field.startsWith('v1=')).map((field) => field.slice(3));
  } else {
    timestamp = legacyTimestamp;
    candidates = legacySignature.split(',').map((signature) => signature.trim().replace(/^sha256=/i, ''));
  }
  if (!/^\d{1,12}$/.test(timestamp || '') || !candidates.length
    || candidates.some((signature) => !/^[a-f0-9]{64}$/i.test(signature))) return false;
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds) || Math.abs(Math.floor(Date.now() / 1000) - seconds) > WEBHOOK_MAX_AGE_SECONDS) return false;
  const expected = createHmac('sha256', webhookSecret)
    .update(timestamp)
    .update('.')
    .update(req.rawBody || Buffer.alloc(0))
    .digest();
  return candidates.some((signature) => {
    const received = Buffer.from(signature, 'hex');
    return received.length === expected.length && timingSafeEqual(received, expected);
  });
}

function parseProviderAmount(value) {
  if (typeof value !== 'string' || !/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}

function bachsEventData(event) {
  return event?.data && typeof event.data === 'object'
    ? (event.data.object && typeof event.data.object === 'object' ? event.data.object : event.data)
    : null;
}

function bachsConnectEventAccountId(event) {
  const account = event?.account;
  if (typeof account === 'string') return account;
  if (account && typeof account === 'object' && typeof account.id === 'string') return account.id;
  return typeof event?.organization_id === 'string' ? event.organization_id : null;
}

function processBachsConnectAccountEvent(event, eventId, eventType, data, payloadHash, res) {
  const accountId = bachsConnectEventAccountId(event);
  if (!accountId || !/^acct_[A-Za-z0-9_-]{1,120}$/.test(accountId)) {
    return res.status(400).json({ code: 'INVALID_BACHS_EVENT', message: 'A connected account identifier is required.' });
  }
  const account = db.prepare('SELECT business_id, account_id, capabilities_json, onboarding_status FROM bachs_business_accounts WHERE account_id = ?')
    .get(accountId);
  if (!account) {
    return res.status(404).json({ code: 'BACHS_ACCOUNT_NOT_FOUND', message: 'Connect event does not match a provisioned business account.' });
  }
  const dataAccount = data.account;
  const nestedAccountId = typeof dataAccount === 'string'
    ? dataAccount
    : dataAccount && typeof dataAccount === 'object' ? dataAccount.id : null;
  if (nestedAccountId && nestedAccountId !== accountId) {
    return res.status(409).json({ code: 'BACHS_ACCOUNT_MISMATCH', message: 'Connect event account identifiers do not match.' });
  }

  let onboardingStatus;
  let capabilityName;
  let capabilityStatus;
  if (eventType === 'account.updated') {
    if (!Array.isArray(data.outstanding) || data.outstanding.some((item) => typeof item !== 'string')) {
      return res.status(400).json({ code: 'INVALID_BACHS_EVENT', message: 'Account update must include the outstanding requirements list.' });
    }
    onboardingStatus = data.outstanding.length === 0 ? 'submitted' : 'in_progress';
  } else {
    capabilityName = data.capability;
    capabilityStatus = data.status;
    if (typeof capabilityName !== 'string' || !/^[a-z][a-z0-9_]{0,80}$/.test(capabilityName)
      || !['active', 'restricted', 'pending', 'unrequested', 'unsupported'].includes(capabilityStatus)) {
      return res.status(400).json({ code: 'INVALID_BACHS_EVENT', message: 'Capability update is invalid.' });
    }
  }

  let result;
  try {
    result = db.transaction(() => {
      const seen = db.prepare('SELECT payload_hash FROM bachs_webhook_events WHERE event_id = ?').get(eventId);
      if (seen) return seen.payload_hash === payloadHash ? { duplicate: true } : { error: 'event_id_reused' };
      if (eventType === 'account.updated') {
        db.prepare(
          `UPDATE bachs_business_accounts
           SET onboarding_status = ?, updated_at = CURRENT_TIMESTAMP
           WHERE business_id = ? AND account_id = ?`
        ).run(onboardingStatus, account.business_id, accountId);
      } else {
        let capabilities = {};
        try {
          capabilities = JSON.parse(account.capabilities_json || '{}');
          if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) capabilities = {};
        } catch { capabilities = {}; }
        const previous = capabilities[capabilityName] && typeof capabilities[capabilityName] === 'object'
          ? capabilities[capabilityName]
          : {};
        capabilities[capabilityName] = {
          ...previous,
          status: capabilityStatus,
          ...(typeof data.requested === 'boolean' ? { requested: data.requested } : {}),
          confirmed: true,
        };
        db.prepare(
          `UPDATE bachs_business_accounts
           SET capabilities_json = ?, updated_at = CURRENT_TIMESTAMP
           WHERE business_id = ? AND account_id = ?`
        ).run(JSON.stringify(capabilities), account.business_id, accountId);
      }
      db.prepare('INSERT INTO bachs_webhook_events (event_id,payload_hash,event_type) VALUES (?,?,?)')
        .run(eventId, payloadHash, eventType);
      return { duplicate: false };
    }).immediate();
  } catch {
    return res.status(500).json({ code: 'BACHS_WEBHOOK_PROCESSING_FAILED', message: 'Verified Connect event could not be committed; provider retry is safe.' });
  }
  if (result?.error === 'event_id_reused') {
    return res.status(409).json({ code: 'BACHS_EVENT_ID_REUSED', message: 'Event ID was reused with a different payload.' });
  }
  if (result?.duplicate) return res.json({ received: true, duplicate: true });
  return res.json({
    received: true,
    duplicate: false,
    updated: true,
    onboardingStatus: eventType === 'account.updated' ? onboardingStatus : undefined,
    capability: eventType === 'capability.updated' ? { name: capabilityName, status: capabilityStatus } : undefined,
  });
}

function processBachsWebhook(req, res) {
  const configuration = getBachsConfiguration();
  if (!configuration.configured || !configuration.webhookSecret) {
    return res.status(503).json({ code: 'BACHS_WEBHOOK_NOT_CONFIGURED', message: 'Bachs webhook verification is not configured.' });
  }
  if (!parseBachsSignature(req, configuration.webhookSecret)) {
    return res.status(401).json({ code: 'INVALID_BACHS_SIGNATURE', message: 'Webhook signature is invalid or expired.' });
  }
  const event = req.body;
  const eventId = event?.id || event?.event_id;
  const eventType = event?.type || event?.event_type;
  const eventSource = event?.event_source;
  const data = bachsEventData(event);
  if (typeof eventId !== 'string' || eventId.length > 200 || typeof eventType !== 'string'
    || !data || (eventSource && !['connect', 'all'].includes(eventSource))) {
    return res.status(400).json({ code: 'INVALID_BACHS_EVENT', message: 'Webhook event payload is invalid.' });
  }
  if (Buffer.isBuffer(req.rawBody) && req.rawBody.length > 1024 * 1024) {
    return res.status(413).json({ code: 'BACHS_EVENT_TOO_LARGE', message: 'Webhook event is too large.' });
  }
  const payloadHash = createHash('sha256').update(req.rawBody || Buffer.alloc(0)).digest('hex');
  const dataCheckoutId = data.checkout_id || data.checkout_session_id || data.id;
  const connectedAccountId = event.account_id || event.connected_account_id
    || data.account_id || bachsConnectEventAccountId(event);
  const isCheckoutEvent = ['checkout.completed', 'collection.succeeded'].includes(eventType);
  if (['account.updated', 'capability.updated'].includes(eventType)) {
    return processBachsConnectAccountEvent(event, eventId, eventType, data, payloadHash, res);
  }
  if (!isCheckoutEvent) {
    const existing = db.prepare('SELECT payload_hash FROM bachs_webhook_events WHERE event_id = ?').get(eventId);
    if (existing) {
      if (existing.payload_hash !== payloadHash) return res.status(409).json({ code: 'BACHS_EVENT_ID_REUSED', message: 'Event ID was reused with a different payload.' });
      return res.json({ received: true, duplicate: true });
    }
    db.prepare('INSERT INTO bachs_webhook_events (event_id,payload_hash,event_type) VALUES (?,?,?)')
      .run(eventId, payloadHash, eventType);
    return res.json({ received: true, ignored: true });
  }
  if (typeof dataCheckoutId !== 'string') {
    return res.status(400).json({ code: 'INVALID_BACHS_EVENT', message: 'A checkout session identifier is required.' });
  }

  const subscriptionPurchase = db.prepare(`
    SELECT sp.*
    FROM subscription_purchases sp
    WHERE sp.checkout_id = ?
  `).get(dataCheckoutId);

  if (subscriptionPurchase) {
    const platformAccountId = String(process.env.BACHS_PLATFORM_ACCOUNT_ID || '').trim();
    if (platformAccountId && connectedAccountId !== platformAccountId) {
      return res.status(409).json({ code: 'BACHS_ACCOUNT_MISMATCH', message: 'Webhook account does not match the platform subscription account.' });
    }
    if (data.amount === undefined || parseProviderAmount(data.amount) !== subscriptionPurchase.amount
      || String(data.currency || '').toUpperCase() !== String(subscriptionPurchase.currency || '').toUpperCase()) {
      return res.status(409).json({ code: 'BACHS_AMOUNT_OR_CURRENCY_MISMATCH', message: 'Provider amount or currency does not match the subscription purchase.' });
    }

    const collectionSucceeded = eventType === 'collection.succeeded'
      || data.status === 'SUCCEEDED'
      || data.collection?.status === 'succeeded'
      || data.collection_status === 'succeeded'
      || data.collection_succeeded === true;
    const paymentPaid = eventType === 'checkout.completed' && data.payment_status === 'paid';
    if (!collectionSucceeded && !paymentPaid) {
      return res.json({ received: true, ignored: true });
    }

    try {
      const result = db.transaction(() => {
        const seen = db.prepare('SELECT payload_hash FROM bachs_webhook_events WHERE event_id = ?').get(eventId);
        if (seen) {
          if (seen.payload_hash !== payloadHash) return { error: 'event_id_reused' };
          return { duplicate: true };
        }
        if (subscriptionPurchase.status !== 'pending') {
          db.prepare('INSERT INTO bachs_webhook_events (event_id,payload_hash,event_type) VALUES (?,?,?)')
            .run(eventId, payloadHash, eventType);
          return { duplicate: true };
        }
        db.prepare(`
          UPDATE subscription_purchases
          SET status='paid', updated_at=CURRENT_TIMESTAMP
          WHERE id=? AND status='pending'
        `).run(subscriptionPurchase.id);
        db.prepare(`
          UPDATE business_subscriptions
          SET plan_id=?, status='active', assignment_source='paid', assigned_by=NULL, updated_at=CURRENT_TIMESTAMP
          WHERE business_id=?
        `).run(subscriptionPurchase.plan_id, subscriptionPurchase.business_id);
        db.prepare('INSERT INTO bachs_webhook_events (event_id,payload_hash,event_type) VALUES (?,?,?)')
          .run(eventId, payloadHash, eventType);
        recordAudit({
          businessId: subscriptionPurchase.business_id,
          actorId: null,
          action: 'subscription.paid',
          details: { purchaseId: subscriptionPurchase.id, planId: subscriptionPurchase.plan_id, checkoutId: dataCheckoutId },
        });
        return { duplicate: false, activated: true };
      }).immediate();
      if (result.error === 'event_id_reused') {
        return res.status(409).json({ code: 'BACHS_EVENT_ID_REUSED', message: 'Event ID was reused with a different payload.' });
      }
      return res.json({ received: true, duplicate: result.duplicate, activated: Boolean(result.activated) });
    } catch {
      return res.status(500).json({ code: 'BACHS_SUBSCRIPTION_UPDATE_FAILED', message: 'Verified payment could not activate the subscription; provider retry is safe.' });
    }
  }

  if (typeof connectedAccountId !== 'string') {
    return res.status(400).json({ code: 'INVALID_BACHS_EVENT', message: 'A connected account identifier is required for this payment.' });
  }

  const orderData = db.prepare(
    `SELECT s.*, p.status AS payment_status, p.amount, p.reference, p.order_id,
            o.total AS order_total, o.payment_status AS order_state, o.fulfilment_status,
            o.branch_id AS order_branch_id, o.business_id, b.currency,
            a.account_id AS connected_account_id
     FROM qr_payment_sessions s
     JOIN payments p ON p.id = s.payment_id AND p.business_id = s.business_id
     JOIN orders o ON o.id = s.order_id AND o.business_id = s.business_id
     JOIN businesses b ON b.id = s.business_id
     JOIN bachs_business_accounts a ON a.business_id = s.business_id
     WHERE s.provider_checkout_id = ?`
  ).get(dataCheckoutId);
  if (!orderData) return res.status(404).json({ code: 'BACHS_CHECKOUT_NOT_FOUND', message: 'Checkout session is not associated with a local QR payment.' });
  if (connectedAccountId !== orderData.connected_account_id) {
    return res.status(409).json({ code: 'BACHS_ACCOUNT_MISMATCH', message: 'Webhook connected account does not match the payment.' });
  }
  if (data.amount === undefined || parseProviderAmount(data.amount) !== orderData.amount
    || String(data.currency || '').toUpperCase() !== String(orderData.currency || '').toUpperCase()
    || orderData.amount !== orderData.order_total) {
    return res.status(409).json({ code: 'BACHS_AMOUNT_OR_CURRENCY_MISMATCH', message: 'Provider amount or currency does not match the POS order.' });
  }

  let receipt = null;
  let result;
  try {
    result = db.transaction(() => {
      const seen = db.prepare('SELECT payload_hash FROM bachs_webhook_events WHERE event_id = ?').get(eventId);
      if (seen) {
        if (seen.payload_hash !== payloadHash) return { error: 'event_id_reused' };
        return { duplicate: true };
      }
      const session = db.prepare('SELECT * FROM qr_payment_sessions WHERE id = ?').get(orderData.id);
      if (!session) return { error: 'session_inactive' };
      if (session.provider_checkout_superseded) {
        db.prepare('INSERT INTO bachs_webhook_events (event_id,payload_hash,event_type) VALUES (?,?,?)')
          .run(eventId, payloadHash, eventType);
        return { ignored: true, superseded: true };
      }
      if (session.status === 'completed') {
        const completedPayment = db.prepare('SELECT status, reference FROM payments WHERE id = ?').get(session.payment_id);
        const completedOrder = db.prepare('SELECT payment_status FROM orders WHERE id = ?').get(session.order_id);
        if (completedPayment?.status === 'paid' && completedOrder?.payment_status === 'paid') {
          db.prepare('INSERT INTO bachs_webhook_events (event_id,payload_hash,event_type) VALUES (?,?,?)')
            .run(eventId, payloadHash, eventType);
          receipt = ensureReceipt({
            businessId: orderData.business_id, orderId: orderData.order_id,
            paymentReference: completedPayment.reference,
          });
          return { duplicate: false, completed: true, alreadyPaid: true };
        }
        return { error: 'session_inactive' };
      }
      // Local QR expiry only closes the QR capability. A provider checkout may
      // still be open and its verified payment webhook remains authoritative.
      // Superseded sessions are excluded explicitly so an old checkout cannot
      // complete after a confirmed provider expiry allowed replacement.
      if (!['active', 'expired'].includes(session.status)) {
        return { error: 'session_inactive' };
      }
      db.prepare('INSERT INTO bachs_webhook_events (event_id,payload_hash,event_type) VALUES (?,?,?)')
        .run(eventId, payloadHash, eventType);
      const collectionSucceeded = eventType === 'collection.succeeded'
        || data.status === 'SUCCEEDED'
        || data.collection?.status === 'succeeded'
        || data.collection_status === 'succeeded'
        || data.collection_succeeded === true;
      const paymentPaid = eventType === 'checkout.completed' && data.payment_status === 'paid';
      db.prepare(
        `UPDATE qr_payment_sessions SET
           provider_payment_status = CASE WHEN ? = 1 THEN 'paid' ELSE provider_payment_status END,
           provider_collection_status = CASE WHEN ? = 1 THEN 'succeeded' ELSE provider_collection_status END,
           updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'active'`
      ).run(paymentPaid ? 1 : 0, collectionSucceeded ? 1 : 0, session.id);
      const currentSession = db.prepare('SELECT * FROM qr_payment_sessions WHERE id = ?').get(session.id);
      // Either documented provider success event is authoritative when its
      // payload is validated: checkout.completed with payment_status=paid, or
      // collection.succeeded. They may arrive in either order; do not require
      // both events because either can be the provider's only delivery.
      if (currentSession.provider_payment_status !== 'paid'
        && currentSession.provider_collection_status !== 'succeeded') {
        return { duplicate: false, completed: false };
      }
      const currentOrder = db.prepare('SELECT * FROM orders WHERE id = ? AND business_id = ?')
        .get(orderData.order_id, orderData.business_id);
      const currentPayment = db.prepare('SELECT * FROM payments WHERE id = ? AND business_id = ?')
        .get(session.payment_id, orderData.business_id);
      if (currentPayment.status === 'paid' && currentOrder.payment_status === 'paid') {
        db.prepare("UPDATE qr_payment_sessions SET status='completed',updated_at=CURRENT_TIMESTAMP WHERE id=?")
          .run(session.id);
        receipt = ensureReceipt({
          businessId: orderData.business_id, orderId: orderData.order_id,
          paymentReference: currentPayment.reference,
        });
        return { duplicate: false, completed: true, alreadyPaid: true };
      }
      if (currentPayment.status !== 'pending' || currentOrder.payment_status !== 'pending'
        || currentOrder.fulfilment_status === 'cancelled') {
        throw Object.assign(new Error('Payment is no longer pending.'), { code: 'BACHS_PAYMENT_NOT_PENDING' });
      }
      const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(currentOrder.id);
      if (!items.length) {
        throw Object.assign(new Error('Order has no items.'), { code: 'BACHS_ORDER_NOT_FULFILLABLE' });
      }
      const validatedItems = [];
      for (const item of items) {
        const inventory = db.prepare(
          `SELECT * FROM inventory WHERE business_id = ? AND product_id = ? AND branch_id = ?
           ORDER BY created_at DESC LIMIT 1`
        ).get(orderData.business_id, item.product_id, currentOrder.branch_id || getDefaultBranchId(orderData.business_id));
        if (!inventory || inventory.quantity < item.quantity || inventory.reserved < item.quantity) {
          throw Object.assign(new Error('Reserved inventory is no longer available.'), { code: 'BACHS_ORDER_NOT_FULFILLABLE' });
        }
        validatedItems.push({ item, inventory });
      }
      const updatedPayment = db.prepare(
        `UPDATE payments SET status='paid',external_reference=?,updated_at=CURRENT_TIMESTAMP
         WHERE id=? AND status='pending'`
      ).run(dataCheckoutId, currentPayment.id);
      if (!updatedPayment.changes) {
        throw Object.assign(new Error('Payment is no longer pending.'), { code: 'BACHS_PAYMENT_NOT_PENDING' });
      }
      for (const { item, inventory } of validatedItems) {
        db.prepare(
          'UPDATE inventory SET quantity=quantity-?,reserved=reserved-?,updated_at=CURRENT_TIMESTAMP WHERE id=?'
        ).run(item.quantity, item.quantity, inventory.id);
        db.prepare('UPDATE products SET quantity=quantity-?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND business_id=?')
          .run(item.quantity, item.product_id, orderData.business_id);
        db.prepare(
          `INSERT INTO inventory_movements(id,business_id,product_id,branch_id,change,reason,created_by)
           VALUES(?,?,?,?,?,?,?)`
        ).run(randomUUID(), orderData.business_id, item.product_id, inventory.branch_id, -item.quantity, 'bachs_payment', null);
      }
      db.prepare(
        `UPDATE orders SET payment_status='paid',fulfilment_status='completed',updated_at=CURRENT_TIMESTAMP
         WHERE id=? AND business_id=? AND payment_status='pending'`
      ).run(currentOrder.id, orderData.business_id);
      db.prepare("UPDATE qr_payment_sessions SET status='completed',updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .run(session.id);
      receipt = ensureReceipt({
        businessId: orderData.business_id, orderId: currentOrder.id,
        paymentReference: currentPayment.reference,
      });
      createBusinessNotifications({
        businessId: orderData.business_id, branchId: currentOrder.branch_id, category: 'sales', type: 'sale_completed',
        title: 'QR payment received',
        message: `Order ${currentOrder.order_number} was paid through scan-to-pay. Receipt ${receipt.receipt_number} is ready.`,
        dedupeKey: `sale:${currentOrder.id}`, resourceType: 'order', resourceId: currentOrder.id,
      });
      for (const { item, inventory } of validatedItems) {
        const currentInventory = getInventoryEntry(item.product_id, orderData.business_id, currentOrder.branch_id);
        if (currentInventory) notifyLowStock({
          businessId: orderData.business_id, productId: item.product_id, branchId: currentOrder.branch_id,
          previousQuantity: inventory.quantity, quantity: currentInventory.quantity,
        });
      }
      recordAudit({
        businessId: orderData.business_id, actorId: null, action: 'payment.bachs_confirmed',
        details: { orderId: currentOrder.id, paymentReference: currentPayment.reference },
      });
      return { duplicate: false, completed: true, alreadyPaid: false };
    }).immediate();
  } catch (error) {
    if (error.code === 'BACHS_PAYMENT_NOT_PENDING') {
      return res.status(409).json({ code: error.code, message: 'Order is no longer awaiting this payment.' });
    }
    if (error.code === 'BACHS_ORDER_NOT_FULFILLABLE') {
      return res.status(409).json({ code: error.code, message: 'Reserved stock or order state no longer permits completion.' });
    }
    return res.status(500).json({ code: 'BACHS_WEBHOOK_PROCESSING_FAILED', message: 'Verified payment could not be committed; provider retry is safe.' });
  }
  if (result?.error === 'event_id_reused') return res.status(409).json({ code: 'BACHS_EVENT_ID_REUSED', message: 'Event ID was reused with a different payload.' });
  if (result?.error === 'session_inactive') return res.status(409).json({ code: 'BACHS_SESSION_INACTIVE', message: 'The QR payment session is expired, cancelled, or inactive.' });
  if (result?.superseded) return res.json({ received: true, ignored: true, reason: 'checkout_superseded' });
  if (result?.error === 'payment_not_pending') return res.status(409).json({ code: 'BACHS_PAYMENT_NOT_PENDING', message: 'Order is no longer awaiting this payment.' });
  if (result?.error === 'invalid_order' || result?.error === 'inventory_changed') {
    return res.status(409).json({ code: 'BACHS_ORDER_NOT_FULFILLABLE', message: 'Reserved stock or order state no longer permits completion.' });
  }
  return res.json({
    received: true,
    duplicate: Boolean(result?.duplicate),
    completed: Boolean(result?.completed),
    alreadyPaid: Boolean(result?.alreadyPaid),
    receiptId: receipt?.id || null,
  });
}

app.post('/api/webhooks/bachs', integrationWebhookRateLimit, processBachsWebhook);
app.post('/api/payments/bachs/webhook', integrationWebhookRateLimit, processBachsWebhook);

app.post('/api/qr-payments/create', authRequired, requirePermission('payments.create'), async (req, res) => {
  const schema = z.object({ orderId: z.string().min(1) }).strict();
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid QR payload. Only orderId is accepted.' });
  }

  const businessId = fromBusiness(req);
  let enabledPaymentMethods;
  try {
    enabledPaymentMethods = getPaymentMethodSettings(businessId);
  } catch (error) {
    return res.status(409).json({
      code: 'INVALID_PAYMENT_METHOD_CONFIGURATION',
      message: error.message,
    });
  }
  if (!enabledPaymentMethods.qr) {
    return res.status(409).json({
      code: 'PAYMENT_METHOD_DISABLED',
      message: 'QR payments are disabled for the business. Ask an administrator to enable QR payments.',
    });
  }
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND business_id = ?').get(parsed.data.orderId, businessId);
  if (!order) return res.status(404).json({ message: 'Order not found' });
  if (order.payment_status !== 'pending' || order.fulfilment_status === 'cancelled') {
    return res.status(409).json({ message: 'Paid or cancelled orders cannot create a QR payment.' });
  }
  const currentPayment = db.prepare(
    `SELECT * FROM payments WHERE order_id = ? AND business_id = ? AND status = 'pending'
     ORDER BY rowid DESC LIMIT 1`
  ).get(order.id, businessId);
  const nonQrPendingPayments = db.prepare(
    "SELECT COUNT(*) AS count FROM payments WHERE order_id = ? AND business_id = ? AND status = 'pending' AND method != 'qr'"
  ).get(order.id, businessId).count;
  const latestPayment = currentPayment || db.prepare(
    'SELECT * FROM payments WHERE order_id = ? AND business_id = ? ORDER BY rowid DESC LIMIT 1'
  ).get(order.id, businessId);
  if (nonQrPendingPayments > 0 || (currentPayment && currentPayment.method !== 'qr')
    || !latestPayment || latestPayment.method !== 'qr' || latestPayment.amount !== order.total) {
    return res.status(409).json({ message: 'A QR session is available only for an order with a current pending QR payment.' });
  }

  const appUrl = getPublicAppUrl();
  if (!appUrl) {
    return res.status(503).json({
      code: 'PUBLIC_APP_URL_NOT_CONFIGURED',
      message: 'QR payments require a valid PUBLIC_APP_URL (http/https, without credentials, query, or fragment).',
    });
  }
  const bachsConfiguration = getBachsConfiguration();
  const outstandingHostedCheckout = findUnreplaceableBachsCheckout(businessId, order.id, bachsConfiguration);
  if (outstandingHostedCheckout) {
    return res.status(409).json({
      code: 'BACHS_CHECKOUT_STILL_OPEN',
      message: 'A prior hosted checkout may still accept payment. Reissue is blocked until its provider expiry is confirmed; the existing payment remains pending.',
    });
  }
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const reference = `QR-${randomBytes(8).toString('hex').toUpperCase()}`;
  const paymentUrl = `${appUrl}/pay/${token}`;
  const qrCode = await QRCode.toDataURL(paymentUrl);
  const paymentId = randomUUID();
  const qrSessionId = randomUUID();
  const expiresAt = Math.floor(Date.now() / 1000) + (15 * 60);
  try {
    db.transaction(() => {
      const currentOrder = db.prepare('SELECT * FROM orders WHERE id = ? AND business_id = ?').get(order.id, businessId);
      const pendingPayment = db.prepare(
        `SELECT * FROM payments WHERE order_id = ? AND business_id = ? AND status = 'pending'
         ORDER BY rowid DESC LIMIT 1`
      ).get(order.id, businessId);
      const otherPendingPaymentCount = db.prepare(
        "SELECT COUNT(*) AS count FROM payments WHERE order_id = ? AND business_id = ? AND status = 'pending' AND method != 'qr'"
      ).get(order.id, businessId).count;
      if (!currentOrder || currentOrder.payment_status !== 'pending' || currentOrder.fulfilment_status === 'cancelled'
        || otherPendingPaymentCount > 0 || (pendingPayment && pendingPayment.method !== 'qr')) {
        throw Object.assign(new Error('Order is no longer awaiting this QR payment.'), { status: 409 });
      }
      const lastPayment = pendingPayment || db.prepare(
        'SELECT * FROM payments WHERE order_id = ? AND business_id = ? ORDER BY rowid DESC LIMIT 1'
      ).get(order.id, businessId);
      if (!lastPayment || lastPayment.method !== 'qr' || lastPayment.amount !== currentOrder.total) {
        throw Object.assign(new Error('Order is no longer awaiting this QR payment.'), { status: 409 });
      }
      const unsafeCheckout = findUnreplaceableBachsCheckout(businessId, order.id, bachsConfiguration);
      if (unsafeCheckout) {
        throw Object.assign(new Error('A prior hosted checkout may still accept payment; reissue is blocked until provider expiry is confirmed.'), {
          status: 409, code: 'BACHS_CHECKOUT_STILL_OPEN',
        });
      }
      const expiredProviderSessions = db.prepare(
        `SELECT * FROM qr_payment_sessions
         WHERE business_id=? AND order_id=? AND provider_checkout_attempted=1
           AND provider_checkout_superseded=0`
      ).all(businessId, order.id);
      for (const previous of expiredProviderSessions) {
        db.prepare(
          `UPDATE qr_payment_sessions
           SET status='cancelled',provider_checkout_superseded=1,updated_at=CURRENT_TIMESTAMP
           WHERE id=? AND provider_checkout_superseded=0`
        ).run(previous.id);
        db.prepare(
          `UPDATE payments SET status='cancelled',updated_at=CURRENT_TIMESTAMP
           WHERE id=? AND status='pending'`
        ).run(previous.payment_id);
      }
      db.prepare(
        "UPDATE qr_payment_sessions SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE business_id = ? AND order_id = ? AND status = 'active'"
      ).run(businessId, order.id);
      db.prepare(
        "UPDATE payments SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE order_id = ? AND business_id = ? AND method = 'qr' AND status = 'pending'"
      ).run(order.id, businessId);
      db.prepare(
        'INSERT INTO payments (id, business_id, order_id, reference, provider, method, amount, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(paymentId, businessId, order.id, reference, 'unconfigured', 'qr', currentOrder.total, 'pending');
      db.prepare(
        `INSERT INTO qr_payment_sessions
         (id, business_id, branch_id, order_id, payment_id, token_hash, status, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`
      ).run(qrSessionId, businessId, order.branch_id, order.id, paymentId, tokenHash, expiresAt);
    }).immediate();
  } catch (error) {
    return res.status(error.status || 409).json({
      ...(error.code ? { code: error.code } : {}),
      message: error.message || 'Unable to create QR session.',
    });
  }

  let hostedCheckout = { available: false, blockers: getBachsBusinessReadiness(businessId).blockers };
  if (getBachsBusinessReadiness(businessId).collectionAvailable) {
    try {
      hostedCheckout = await createBachsCheckout({
        businessId, order, paymentId, reference, qrSessionId, token,
      });
    } catch (error) {
      return res.status(502).json({
        code: sanitizeBachsError(error),
        message: 'Bachs checkout could not be created. The local QR session remains pending; no payment is considered received.',
        reference,
      });
    }
  }

  recordAudit({
    businessId, actorId: req.user.id, action: 'qr.payment.created',
    details: { orderId: order.id, reference, amount: order.total },
  });

  return res.json({
    id: paymentId,
    reference,
    qrCode,
    paymentUrl,
    amount: formatMoney(order.total),
    status: 'pending',
    orderId: order.id,
    expiresAt: new Date(expiresAt * 1000).toISOString(),
    provider: hostedCheckout.checkoutId ? 'bachs' : 'unconfigured',
    ...getLiveBachsCheckoutExposure(
      businessId, hostedCheckout.checkoutUrl, hostedCheckout.providerCheckoutExpiresAt,
    ),
    blockers: hostedCheckout.blockers || [],
    message: getLiveBachsCheckoutExposure(
      businessId, hostedCheckout.checkoutUrl, hostedCheckout.providerCheckoutExpiresAt,
    ).collectionAvailable
      ? 'Continue to the provider-hosted checkout. Payment is confirmed only by a validated Bachs webhook.'
      : 'Payment collection is unavailable until a genuine provider adapter is configured for live use and Bachs setup and provider capability verification are complete.',
  });
});

app.get('/api/public/qr-payments/:token', (req, res) => {
  const token = req.params.token;
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
    return res.status(404).json({ status: 'not_found', message: 'QR payment session not found.' });
  }
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const result = db.transaction(() => {
    const session = db.prepare('SELECT * FROM qr_payment_sessions WHERE token_hash = ?').get(tokenHash);
    if (!session) return { state: 'not_found' };
    const now = Math.floor(Date.now() / 1000);
    const providerExpiryConfirmed = getBachsConfiguration().checkoutExpiryCompatible
      && Number.isSafeInteger(session.provider_checkout_expires_at)
      && session.provider_checkout_expires_at <= now;
    if (session.status === 'active'
      && (session.expires_at <= now || providerExpiryConfirmed)) {
      db.prepare(
        "UPDATE qr_payment_sessions SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'active'"
      ).run(session.id);
      return { state: 'expired' };
    }
    if (session.status !== 'active') return { state: session.status === 'completed' ? 'paid' : session.status };
    const summary = db.prepare(
      `SELECT p.status AS payment_status, p.reference, p.amount,
              s.provider_checkout_url, s.provider_checkout_id, s.provider_checkout_expires_at,
              s.business_id,
              o.id AS order_id, o.order_number, o.subtotal, o.discount, o.tax, o.total,
              o.payment_status AS order_payment_status, o.fulfilment_status,
              b.name AS business_name, b.currency, br.name AS branch_name
       FROM qr_payment_sessions s
       JOIN payments p ON p.id = s.payment_id AND p.business_id = s.business_id
       JOIN orders o ON o.id = s.order_id AND o.business_id = s.business_id
       JOIN businesses b ON b.id = s.business_id
       JOIN branches br ON br.id = s.branch_id AND br.business_id = s.business_id
       WHERE s.id = ?`
    ).get(session.id);
    if (summary && (summary.order_payment_status !== 'pending' || summary.fulfilment_status === 'cancelled')) {
      if (summary.order_payment_status === 'paid') {
        db.prepare("UPDATE qr_payment_sessions SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .run(session.id);
        return { state: 'paid' };
      }
      db.prepare("UPDATE qr_payment_sessions SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(session.id);
      db.prepare(
        "UPDATE payments SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'"
      ).run(session.payment_id);
      return { state: 'cancelled' };
    }
    if (!summary || summary.payment_status !== 'pending') {
      if (summary?.payment_status === 'paid') {
        db.prepare("UPDATE qr_payment_sessions SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .run(session.id);
        return { state: 'paid' };
      }
      return { state: 'cancelled' };
    }
    const items = db.prepare(
      'SELECT product_name, unit_price, quantity, total FROM order_items WHERE order_id = ? ORDER BY rowid'
    ).all(summary.order_id).map((item) => ({
      name: item.product_name,
      unitPrice: formatMoney(item.unit_price),
      quantity: item.quantity,
      total: formatMoney(item.total),
    }));
    return {
      state: 'active',
      response: {
        status: 'pending',
        amount: formatMoney(summary.amount),
        reference: summary.reference,
        orderNumber: summary.order_number,
        currency: summary.currency,
        businessName: summary.business_name,
        branchName: summary.branch_name,
        items,
        subtotal: formatMoney(summary.subtotal),
        discount: formatMoney(summary.discount),
        tax: formatMoney(summary.tax),
        total: formatMoney(summary.total),
        expiresAt: new Date(session.expires_at * 1000).toISOString(),
        ...getLiveBachsCheckoutExposure(
          summary.business_id, summary.provider_checkout_url, summary.provider_checkout_expires_at,
        ),
        message: getLiveBachsCheckoutExposure(
          summary.business_id, summary.provider_checkout_url, summary.provider_checkout_expires_at,
        ).collectionAvailable
          ? 'Continue to the provider-hosted checkout. Payment status is confirmed by the payment provider.'
          : 'Payment collection is unavailable until a genuine provider adapter is configured for live use and Bachs setup and provider capability verification are complete.',
      },
    };
  })();
  if (result.state === 'not_found') return res.status(404).json({ status: 'not_found', message: 'QR payment session not found.' });
  if (result.state === 'expired') return res.status(410).json({ status: 'expired', message: 'This QR payment session has expired.' });
  if (result.state !== 'active') {
    return res.status(410).json({ status: result.state, message: 'This QR payment session is no longer active.' });
  }
  return res.json(result.response);
});

function paymentStatusHandler(req, res) {
  const payment = db.prepare('SELECT * FROM payments WHERE reference = ? AND business_id = ?').get(req.params.reference, fromBusiness(req));
  if (!payment) return res.status(404).json({ message: 'Payment not found' });
  const qrSession = db.prepare(
    `SELECT provider_checkout_url,provider_checkout_expires_at FROM qr_payment_sessions
     WHERE payment_id = ? AND business_id = ? ORDER BY created_at DESC LIMIT 1`
  ).get(payment.id, fromBusiness(req));
  const receipt = payment.status === 'paid'
    ? db.prepare('SELECT id FROM receipts WHERE business_id = ? AND order_id = ?').get(fromBusiness(req), payment.order_id)
    : null;
  const checkoutExposure = payment.status === 'pending'
    ? getLiveBachsCheckoutExposure(
      fromBusiness(req), qrSession?.provider_checkout_url, qrSession?.provider_checkout_expires_at,
    )
    : { checkoutUrl: null, collectionAvailable: false };
  res.json({
    id: payment.id,
    reference: payment.reference,
    orderId: payment.order_id,
    amount: formatMoney(payment.amount),
    status: payment.status,
    method: payment.method,
    provider: payment.provider,
    receiptId: receipt?.id || null,
    ...checkoutExposure,
  });
}

app.get('/api/qr-payments/:reference', authRequired, requirePermission('payments.view'), paymentStatusHandler);

app.get('/api/staff', authRequired, requirePermission('staff.view'), (req, res) => {
  const rows = getBusinessStaff(fromBusiness(req), req.user.id);
  res.json(rows);
});

app.get('/api/offline/status', authRequired, requirePermission('orders.view'), (req, res) => {
  const status = db.prepare(
    `SELECT COUNT(*) AS successful_syncs, MAX(created_at) AS last_sync
     FROM offline_sync_events WHERE business_id = ?`
  ).get(fromBusiness(req));
  const failed = db.prepare(`SELECT COUNT(*) AS count FROM audit_logs WHERE business_id = ? AND action = 'offline.sync.failed'`)
    .get(fromBusiness(req)).count;
  res.json({ ...status, failed_syncs: failed });
});

app.get('/api/offline/errors', authRequired, requirePermission('orders.view'), (req, res) => {
  const rows = db.prepare(
    `SELECT id, actor_id, details, created_at FROM audit_logs
     WHERE business_id = ? AND action = 'offline.sync.failed' ORDER BY created_at DESC LIMIT 100`
  ).all(fromBusiness(req));
  res.json(rows.map((row) => ({ ...row, details: JSON.parse(row.details || '{}') })));
});

app.get('/api/branches', authRequired, requirePermission('branches.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const rows = db.prepare('SELECT * FROM branches WHERE business_id = ? ORDER BY created_at DESC').all(businessId)
    .filter((branch) => userCanAccessBranch(req.user.id, businessId, branch.id));
  res.json(rows);
});

app.post('/api/branches', authRequired, requirePermission('branches.manage'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(120),
    address: z.string().trim().max(500).default(''),
    contactName: z.string().trim().max(160).default(''),
    phone: z.string().trim().max(40).default(''),
    email: z.union([z.string().trim().email().max(254), z.literal('')]).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid branch payload', errors: parsed.error.flatten() });
  }
  if (getAccessibleBranchIds(req.user.id, fromBusiness(req)) !== null) {
    return res.status(403).json({ message: 'Only an unrestricted branch manager can create a new branch.' });
  }
  const id = randomUUID();
  const branch = parsed.data;
  db.prepare('INSERT INTO branches (id, business_id, name, address, contact_name, phone, email) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, fromBusiness(req), branch.name, branch.address, branch.contactName, branch.phone, branch.email);
  recordAudit({ businessId: fromBusiness(req), actorId: req.user.id, action: 'branch.created', details: { branchId: id } });
  res.status(201).json({ id, business_id: fromBusiness(req), ...branch, is_active: 1 });
});

app.patch('/api/branches/:branchId', authRequired, requirePermission('branches.manage'), (req, res) => {
  const parsed = z.object({
    name: z.string().trim().min(2).max(120).optional(),
    address: z.string().trim().max(500).optional(),
    contactName: z.string().trim().max(160).optional(),
    phone: z.string().trim().max(40).optional(),
    email: z.union([z.string().trim().email().max(254), z.literal('')]).optional(),
    isActive: z.boolean().optional(),
  }).refine((value) => Object.keys(value).length > 0).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid branch payload', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  const branch = db.prepare('SELECT * FROM branches WHERE id = ? AND business_id = ?').get(req.params.branchId, businessId);
  if (!branch) return res.status(404).json({ message: 'Branch not found' });
  if (!userCanAccessBranch(req.user.id, businessId, branch.id)) {
    return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
  }
  if (parsed.data.isActive !== undefined && parsed.data.isActive !== Boolean(branch.is_active)
    && getAccessibleBranchIds(req.user.id, businessId) !== null) {
    return res.status(403).json({ message: 'Only an unrestricted branch manager can change branch status.' });
  }
  if (parsed.data.isActive === false) {
    const activeCount = db.prepare('SELECT COUNT(*) AS count FROM branches WHERE business_id = ? AND is_active = 1').get(businessId).count;
    if (activeCount <= 1 && branch.is_active) return res.status(409).json({ message: 'A business must retain at least one active branch.' });
    const pending = db.prepare(
      `SELECT COUNT(*) AS count FROM orders WHERE business_id = ? AND branch_id = ?
       AND (payment_status = 'pending' OR fulfilment_status IN ('pending', 'processing'))`
    ).get(businessId, branch.id).count;
    if (pending) return res.status(409).json({ message: 'Resolve pending orders and fulfilments before deactivating this branch.' });
  }
  const columns = {
    name: 'name', address: 'address', contactName: 'contact_name',
    phone: 'phone', email: 'email', isActive: 'is_active',
  };
  const fields = Object.entries(parsed.data);
  db.prepare(`UPDATE branches SET ${fields.map(([key]) => `${columns[key]} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?`)
    .run(...fields.map(([key, value]) => key === 'isActive' ? (value ? 1 : 0) : value), branch.id, businessId);
  recordAudit({ businessId, actorId: req.user.id, action: 'branch.updated', details: { branchId: branch.id, ...parsed.data } });
  res.json(db.prepare('SELECT * FROM branches WHERE id = ?').get(branch.id));
});

app.get('/api/customers', authRequired, requirePermission('customers.view'), (req, res) => {
  const parsed = z.object({ q: z.string().trim().max(120).optional() }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid customer search query' });
  const query = parsed.data.q ? `%${parsed.data.q}%` : null;
  const rows = db.prepare(
    `SELECT c.*,
       (SELECT COUNT(*) FROM orders o WHERE o.business_id = c.business_id AND o.customer_id = c.id
         AND o.payment_status IN ('paid', 'partially_refunded', 'refunded')) AS order_count,
       (SELECT COALESCE(SUM(o.total), 0) FROM orders o WHERE o.business_id = c.business_id AND o.customer_id = c.id
         AND o.payment_status IN ('paid', 'partially_refunded', 'refunded'))
       - (SELECT COALESCE(SUM(r.amount), 0) FROM refunds r JOIN orders ro ON ro.id = r.order_id
           WHERE ro.business_id = c.business_id AND ro.customer_id = c.id AND r.status = 'approved') AS total_spend,
       (SELECT MAX(o.created_at) FROM orders o WHERE o.business_id = c.business_id AND o.customer_id = c.id
         AND o.payment_status IN ('paid', 'partially_refunded', 'refunded')) AS last_purchase_at
     FROM customers c
     WHERE c.business_id = ? AND (? IS NULL OR c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ?)
     ORDER BY c.created_at DESC LIMIT 1000`
  ).all(fromBusiness(req), query, query, query, query)
    .map((row) => ({
      ...row,
      order_count: Number(row.order_count || 0),
      total_spend: formatMoney(row.total_spend),
      frequent_customer: Number(row.order_count || 0) >= 3,
    }));
  res.json(rows);
});

app.post('/api/staff', authRequired, requirePermission('staff.manage'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(160),
    email: z.string().email().transform((value) => value.toLowerCase()),
    password: z.string().min(8),
    role: z.enum(['Owner', 'Administrator', 'Manager', 'Cashier', 'Inventory Staff', 'Accountant']).default('Cashier'),
    branchIds: z.array(z.string().min(1)).max(100).optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid staff payload', errors: parsed.error.flatten() });
  }
  if (parsed.data.role !== 'Cashier' && !effectiveFeature(db, {
    feature: 'staff', businessId: fromBusiness(req), userId: req.user.id,
  }).enabled) {
    return res.status(403).json({
      message: 'Custom staff roles require a Pro plan.',
      code: 'FEATURE_DISABLED',
      feature: 'staff',
    });
  }
  if (['Owner', 'Administrator', 'Manager'].includes(parsed.data.role) && !['Owner', 'Administrator'].includes(req.user.role)) {
    return res.status(403).json({ message: 'Only an owner or administrator can grant elevated staff roles.' });
  }
  const branchIds = [...new Set(parsed.data.branchIds || [])];
  if (branchIds.length !== (parsed.data.branchIds || []).length) {
    return res.status(400).json({ message: 'Branch assignments must be unique.' });
  }
  if (branchIds.length) {
    const activeBranches = db.prepare(
      `SELECT id FROM branches WHERE business_id = ? AND is_active = 1 AND id IN (${branchIds.map(() => '?').join(',')})`
    ).all(fromBusiness(req), ...branchIds);
    if (activeBranches.length !== branchIds.length) {
      return res.status(400).json({ message: 'Every assigned branch must be active and belong to this business.' });
    }
    if (branchIds.some((branchId) => !userCanAccessBranch(req.user.id, fromBusiness(req), branchId))) {
      return res.status(403).json({ message: 'You cannot assign staff to a branch outside your own access.' });
    }
  }

  const existingUser = db.prepare('SELECT * FROM users WHERE email = ?').get(parsed.data.email.toLowerCase());
  if (existingUser) {
    return res.status(409).json({ message: 'A user with this email already exists.' });
  }

  const businessId = fromBusiness(req);
  const userId = randomUUID();
  const accessibleBranchIds = getAccessibleBranchIds(req.user.id, businessId);
  if (accessibleBranchIds !== null && !branchIds.length) {
    return res.status(403).json({ message: 'A branch-scoped manager must assign new staff to at least one branch within their access.' });
  }
  const passwordHash = bcrypt.hashSync(parsed.data.password, 10);

  const staffMemberId = randomUUID();
  db.transaction(() => {
    db.prepare('INSERT INTO users (id, business_id, name, email, password_hash, role, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(userId, businessId, parsed.data.name, parsed.data.email.toLowerCase(), passwordHash, parsed.data.role, 'active');
    db.prepare('INSERT INTO staff_members (id, business_id, user_id, role, status, created_by, branch_scope_enabled) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(staffMemberId, businessId, userId, parsed.data.role, 'active', req.user.id, branchIds.length ? 1 : 0);
    const assignBranch = db.prepare(
      'INSERT INTO staff_branch_assignments (business_id, user_id, branch_id) VALUES (?, ?, ?)'
    );
    for (const branchId of branchIds) assignBranch.run(businessId, userId, branchId);
  })();

  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  recordAudit({ businessId, actorId: req.user.id, action: 'staff.created', details: { userId, role: created.role } });
  recordAudit({ businessId, actorId: req.user.id, action: 'staff.branch_assignments_updated', details: { userId, branchIds } });
  return res.status(201).json({ user: sanitizeUser(created), role: created.role, staff_member_id: staffMemberId });
});

app.post('/api/customers', authRequired, requirePermission('customers.manage'), (req, res) => {
  const schema = z.object({
    name: z.string().min(2),
    phone: z.string().default(''),
    email: z.union([z.string().email(), z.literal('')]).optional(),
    address: z.string().default(''),
    notes: z.string().max(2000).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid customer payload' });
  }
  const id = randomUUID();
  db.prepare('INSERT INTO customers (id, business_id, name, phone, email, address, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, fromBusiness(req), parsed.data.name, parsed.data.phone, parsed.data.email || '', parsed.data.address || '', parsed.data.notes);
  recordAudit({ businessId: fromBusiness(req), actorId: req.user.id, action: 'customer.created', details: { customerId: id } });
  res.status(201).json({ id, ...parsed.data });
});

app.get('/api/inventory', authRequired, requirePermission('inventory.view'), (req, res) => {
  const parsed = z.object({ branchId: z.string().optional(), lowStock: z.enum(['true', 'false']).optional() }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid inventory query' });
  const businessId = fromBusiness(req);
  if (parsed.data.branchId && !db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?').get(parsed.data.branchId, businessId)) {
    return res.status(404).json({ message: 'Branch not found' });
  }
  if (parsed.data.branchId && !userCanAccessBranch(req.user.id, businessId, parsed.data.branchId)) {
    return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
  }
  const rows = db.prepare(
    `SELECT i.*, p.name AS product_name, p.selling_price, p.min_stock
     FROM inventory i
     JOIN products p ON p.id = i.product_id
     WHERE i.business_id = ? AND (? IS NULL OR i.branch_id = ?)
       AND (? != 'true' OR i.quantity <= p.min_stock)
     ORDER BY p.name ASC`
  ).all(businessId, parsed.data.branchId || null, parsed.data.branchId || null, parsed.data.lowStock || 'false')
    .filter((row) => userCanAccessBranch(req.user.id, businessId, row.branch_id));
  res.json(rows.map((row) => ({ ...row, selling_price: formatMoney(row.selling_price) })));
});

app.post('/api/inventory/adjustments', authRequired, requirePermission('inventory.adjust'), (req, res) => {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? { ...req.body } : {};
  if (body.quantity === undefined) body.quantity = body.quantityDelta ?? body.change;
  const schema = z.object({
    productId: z.string().min(1), branchId: z.string().optional(), quantity: z.number().int().safe(),
    reason: z.string().trim().min(2).max(200).default('stock adjustment'),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid adjustment payload' });
  }

  const quantityDelta = Number(parsed.data.quantity);
  if (!Number.isFinite(quantityDelta) || quantityDelta === 0) {
    return res.status(400).json({ message: 'Adjustment quantity must be a non-zero number' });
  }

  try {
    if (parsed.data.branchId && !db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?').get(parsed.data.branchId, fromBusiness(req))) {
      return res.status(404).json({ message: 'Branch not found' });
    }
    const branchId = parsed.data.branchId || getDefaultBranchId(fromBusiness(req));
    if (!branchId || !userCanAccessBranch(req.user.id, fromBusiness(req), branchId)) {
      return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
    }
    const businessId = fromBusiness(req);
    const result = db.transaction(() => {
      const adjustment = applyInventoryAdjustment({
        businessId,
        productId: parsed.data.productId,
        branchId,
        quantity: quantityDelta,
        reason: parsed.data.reason,
        actorId: req.user.id,
      });
      recordAudit({
        businessId, actorId: req.user.id, action: 'inventory.adjusted',
        details: { productId: parsed.data.productId, branchId, quantityDelta, reason: parsed.data.reason },
      });
      return adjustment;
    })();

    const inventoryBefore = getInventoryEntry(parsed.data.productId, fromBusiness(req), branchId);
    if (inventoryBefore) notifyLowStock({
      businessId: fromBusiness(req), productId: parsed.data.productId, branchId,
      previousQuantity: inventoryBefore.quantity - quantityDelta, quantity: result.quantity,
    });
    res.json({ message: 'Inventory adjusted', quantity: result.quantity, productId: result.productId, branchId });
  } catch (error) {
    return res.status(error.code === 'RESERVED_STOCK' || error.code === 'INVENTORY_OVERFLOW' ? 409 : 400)
      .json({ message: error.message || 'Unable to adjust inventory' });
  }
});

app.get('/api/inventory/damaged', authRequired, requirePermission('inventory.view'), (req, res) => {
  const parsed = z.object({ branchId: z.string().optional(), limit: z.coerce.number().int().min(1).max(200).default(100) })
    .safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid damaged inventory query' });
  const businessId = fromBusiness(req);
  if (parsed.data.branchId && !db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
    .get(parsed.data.branchId, businessId)) return res.status(404).json({ message: 'Branch not found' });
  if (parsed.data.branchId && !userCanAccessBranch(req.user.id, businessId, parsed.data.branchId)) {
    return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
  }
  const rows = db.prepare(
    `SELECT m.*, p.name AS product_name, u.name AS actor_name, b.name AS branch_name
     FROM inventory_movements m JOIN products p ON p.id = m.product_id
     LEFT JOIN users u ON u.id = m.created_by LEFT JOIN branches b ON b.id = m.branch_id
     WHERE m.business_id = ? AND m.reason = 'damaged_stock'
       AND (? IS NULL OR m.branch_id = ?)
     ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`
  ).all(businessId, parsed.data.branchId || null, parsed.data.branchId || null, parsed.data.limit)
    .filter((row) => userCanAccessBranch(req.user.id, businessId, row.branch_id));
  res.json(rows);
});

app.post('/api/inventory/damaged', authRequired, requirePermission('inventory.adjust'), (req, res) => {
  const schema = z.object({
    productId: z.string().min(1),
    branchId: z.string().optional(),
    quantity: z.number().int().safe().positive(),
    reason: z.string().trim().min(2).max(200).default('damaged stock'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid damaged stock payload' });
  const businessId = fromBusiness(req);
  const branchId = parsed.data.branchId || getDefaultBranchId(businessId);
  if (parsed.data.branchId && !db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
    .get(branchId, businessId)) return res.status(404).json({ message: 'Branch not found' });
  if (!branchId || !userCanAccessBranch(req.user.id, businessId, branchId)) {
    return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
  }
  try {
    const result = db.transaction(() => {
      const adjustment = applyInventoryAdjustment({
        businessId, productId: parsed.data.productId, branchId,
        quantity: -parsed.data.quantity, reason: 'damaged_stock', note: parsed.data.reason, actorId: req.user.id,
      });
      recordAudit({
        businessId, actorId: req.user.id, action: 'inventory.damaged',
        details: { productId: parsed.data.productId, branchId, quantity: parsed.data.quantity, reason: parsed.data.reason },
      });
      return adjustment;
    })();
    return res.status(201).json({
      message: 'Damaged stock recorded', productId: result.productId, branchId,
      quantity: result.quantity, damagedQuantity: parsed.data.quantity,
    });
  } catch (error) {
    return res.status(error.code === 'RESERVED_STOCK' || error.code === 'INVENTORY_OVERFLOW' ? 409 : 400)
      .json({ message: error.message || 'Unable to record damaged stock' });
  }
});

app.post(['/api/refunds', '/api/returns'], authRequired, requirePermission('refunds.manage'), (req, res) => {
  const schema = z.object({
    orderId: z.string(),
    paymentId: z.string().optional(),
    reason: z.string().trim().min(2).max(500).default('customer request'),
    amount: z.number().min(0.01).optional(),
    returnedItems: z.array(z.object({
      productId: z.string(),
      quantity: z.number().int().positive(),
      restock: z.boolean().default(false),
    })).default([]),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid refund payload', errors: parsed.error.flatten() });
  }

  const { orderId, paymentId, reason, amount, returnedItems } = parsed.data;
  const businessId = fromBusiness(req);
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND business_id = ?').get(orderId, businessId);
  if (!order) return res.status(404).json({ message: 'Order not found' });

  const payment = resolvePaymentForOrder(orderId, businessId, paymentId);
  if (!payment) return res.status(404).json({ message: 'Payment record not found for this order' });
  if (payment.order_id !== order.id) {
    return res.status(400).json({ message: 'Payment does not belong to this order.' });
  }

  const requestedRefundAmount = amount === undefined ? null : toCents(amount);
  if (requestedRefundAmount !== null && requestedRefundAmount <= 0) {
    return res.status(400).json({ message: 'Refund amount must be at least one cent.' });
  }

  const itemsByProduct = new Map();
  for (const item of returnedItems) {
    const existing = itemsByProduct.get(item.productId) || { quantity: 0, restock: false };
    itemsByProduct.set(item.productId, {
      quantity: existing.quantity + item.quantity,
      restock: existing.restock || item.restock,
    });
  }

  const refundId = randomUUID();
  const result = db.transaction(() => {
    const currentPayment = db.prepare('SELECT * FROM payments WHERE id = ? AND business_id = ?').get(payment.id, businessId);
    if (!currentPayment || !['paid', 'partially_refunded'].includes(currentPayment.status)) {
      return { error: 'Only paid payments can be refunded.', status: 409 };
    }

    const reservedAmount = db.prepare(
      `SELECT COALESCE(SUM(amount), 0) AS amount FROM refunds
       WHERE payment_id = ? AND status IN ('pending', 'approved')`
    ).get(currentPayment.id).amount;
    const remainingAmount = currentPayment.amount - reservedAmount;
    if (remainingAmount <= 0) {
      return { error: 'No refundable balance remains for this payment.', status: 409 };
    }

    const purchasedItems = db.prepare(
      `SELECT product_id, SUM(quantity) AS quantity, SUM(total) AS line_total FROM order_items
       WHERE order_id = ? GROUP BY product_id`
    ).all(orderId);
    const purchasedByProduct = new Map(purchasedItems.map((item) => [item.product_id, item]));
    const alreadyReservedItems = db.prepare(
      `SELECT ri.product_id, SUM(ri.quantity) AS quantity
       FROM refund_items ri JOIN refunds r ON r.id = ri.refund_id
       WHERE r.order_id = ? AND r.status IN ('pending', 'approved')
       GROUP BY ri.product_id`
    ).all(orderId);
    const reservedByProduct = new Map(alreadyReservedItems.map((item) => [item.product_id, item.quantity]));

    for (const [productId, returned] of itemsByProduct) {
      const purchased = purchasedByProduct.get(productId);
      const reservedQuantity = reservedByProduct.get(productId) || 0;
      if (!purchased || reservedQuantity + returned.quantity > purchased.quantity) {
        return { error: 'Returned quantity exceeds the unreturned quantity purchased on this order.', status: 409 };
      }
    }

    const orderItemTotal = purchasedItems.reduce((sum, item) => sum + item.line_total, 0);
    const maximumItemRefundBeforeBalance = itemsByProduct.size
      ? purchasedItems.reduce((sum, item) => {
        const returned = itemsByProduct.get(item.product_id);
        if (!returned || orderItemTotal <= 0) return sum;
        const productTotal = Math.round(order.total * item.line_total / orderItemTotal);
        return sum + Math.round(productTotal * returned.quantity / item.quantity);
      }, 0)
      : remainingAmount;
    const maximumItemRefund = Math.min(maximumItemRefundBeforeBalance, remainingAmount);
    if (requestedRefundAmount === null && !itemsByProduct.size) {
      return { error: 'Enter an amount when creating a refund without returned items.', status: 400 };
    }
    const refundAmount = requestedRefundAmount ?? maximumItemRefund;
    if (refundAmount <= 0) {
      return { error: 'Refund amount must be at least one cent.', status: 400 };
    }
    if (refundAmount > maximumItemRefund) {
      return { error: 'Refund amount exceeds the value of the selected returned items.', status: 409 };
    }
    if (refundAmount > remainingAmount) {
      return { error: 'Refund amount exceeds the remaining refundable balance.', status: 409 };
    }

    db.prepare(
      'INSERT INTO refunds (id, business_id, order_id, payment_id, amount, reason, status, requested_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(refundId, businessId, orderId, currentPayment.id, refundAmount, reason, 'pending', req.user.id);

    const insertRefundItem = db.prepare(
      'INSERT INTO refund_items (id, refund_id, product_id, quantity, restock) VALUES (?, ?, ?, ?, ?)'
    );
    for (const [productId, returned] of itemsByProduct) {
      insertRefundItem.run(randomUUID(), refundId, productId, returned.quantity, returned.restock ? 1 : 0);
    }

    recordAudit({ businessId, actorId: req.user.id, action: 'refund.requested', details: { orderId, refundId, amount: refundAmount, reason, returnedItems: [...itemsByProduct] } });
    createBusinessNotifications({
      businessId, branchId: order.branch_id, category: 'refunds', type: 'refund_requested',
      title: 'Refund requires review',
      message: `A refund was requested for order ${order.order_number}.`,
      dedupeKey: `refund-requested:${refundId}`, resourceType: 'refund', resourceId: refundId,
    });
    return { refundId };
  })();

  if (result.error) {
    return res.status(result.status).json({ message: result.error });
  }

  const refund = db.prepare('SELECT * FROM refunds WHERE id = ? AND business_id = ?').get(result.refundId, businessId);
  return res.status(201).json(serializeRefund(refund));
});

app.get(['/api/refunds', '/api/returns'], authRequired, requirePermission('refunds.manage'), (req, res) => {
  const refunds = db.prepare(
    `SELECT r.*, o.order_number, p.reference AS payment_reference
     FROM refunds r
     JOIN orders o ON o.id = r.order_id
     LEFT JOIN payments p ON p.id = r.payment_id
     WHERE r.business_id = ? ORDER BY r.created_at DESC`
  ).all(fromBusiness(req));
  res.json(refunds.map(serializeRefund));
});

app.patch(['/api/refunds/:refundId', '/api/returns/:refundId'], authRequired, requirePermission('refunds.manage'), (req, res) => {
  const schema = z.object({ status: z.enum(['approved', 'rejected']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Refund status must be approved or rejected.' });
  }

  const businessId = fromBusiness(req);
  const result = db.transaction(() => {
    const refund = db.prepare('SELECT * FROM refunds WHERE id = ? AND business_id = ?').get(req.params.refundId, businessId);
    if (!refund) return { error: 'Refund not found.', status: 404 };
    if (refund.status !== 'pending') {
      return { error: 'Only pending refunds can be approved or rejected.', status: 409 };
    }

    if (parsed.data.status === 'rejected') {
      db.prepare('UPDATE refunds SET status = ?, resolved_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run('rejected', req.user.id, refund.id);
      recordAudit({ businessId, actorId: req.user.id, action: 'refund.rejected', details: { refundId: refund.id, orderId: refund.order_id } });
      const order = db.prepare('SELECT order_number, branch_id FROM orders WHERE id = ? AND business_id = ?')
        .get(refund.order_id, businessId);
      createBusinessNotifications({
        businessId, branchId: order?.branch_id, category: 'refunds', type: 'refund_rejected',
        title: 'Refund request declined',
        message: `The refund request for order ${order?.order_number || refund.order_id} was declined.`,
        dedupeKey: `refund-rejected:${refund.id}`, resourceType: 'refund', resourceId: refund.id,
      });
      return { refundId: refund.id };
    }

    const payment = db.prepare('SELECT * FROM payments WHERE id = ? AND business_id = ?').get(refund.payment_id, businessId);
    if (!payment) return { error: 'Payment record not found.', status: 404 };

    const previouslyApproved = db.prepare(
      `SELECT COALESCE(SUM(amount), 0) AS amount FROM refunds
       WHERE payment_id = ? AND status = 'approved'`
    ).get(payment.id).amount;
    if (previouslyApproved + refund.amount > payment.amount) {
      return { error: 'Approved refunds would exceed the original payment amount.', status: 409 };
    }

    const order = db.prepare('SELECT * FROM orders WHERE id = ? AND business_id = ?').get(refund.order_id, businessId);
    if (!order) return { error: 'Order not found.', status: 404 };

    const returnedItems = db.prepare('SELECT * FROM refund_items WHERE refund_id = ? AND restock = 1').all(refund.id);
    const inventoryEntries = returnedItems.map((item) => ({
      item,
      inventory: getInventoryEntry(item.product_id, businessId, order.branch_id || getDefaultBranchId(businessId)),
    }));
    if (inventoryEntries.some(({ inventory }) => !inventory)) {
      return { error: 'Inventory record not found for a returned product.', status: 409 };
    }

    for (const { item, inventory } of inventoryEntries) {
      db.prepare('UPDATE inventory SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(item.quantity, inventory.id);
      db.prepare('UPDATE products SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(item.quantity, item.product_id);
      db.prepare(
        'INSERT INTO inventory_movements (id, business_id, product_id, branch_id, change, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(randomUUID(), businessId, item.product_id, inventory.branch_id, item.quantity, 'refund_return', req.user.id);
    }

    db.prepare('UPDATE refunds SET status = ?, resolved_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run('approved', req.user.id, refund.id);

    const approvedForPayment = previouslyApproved + refund.amount;
    const paymentStatus = approvedForPayment >= payment.amount ? 'refunded' : 'partially_refunded';
    db.prepare('UPDATE payments SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(paymentStatus, payment.id);

    const approvedForOrder = db.prepare(
      `SELECT COALESCE(SUM(amount), 0) AS amount FROM refunds
       WHERE order_id = ? AND status = 'approved'`
    ).get(order.id).amount;
    const orderPaymentStatus = approvedForOrder >= order.total ? 'refunded' : 'partially_refunded';
    db.prepare('UPDATE orders SET payment_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(orderPaymentStatus, order.id);

    recordAudit({
      businessId,
      actorId: req.user.id,
      action: 'refund.approved',
      details: { refundId: refund.id, orderId: refund.order_id, amount: refund.amount, returnedItems: returnedItems.map(({ product_id, quantity }) => ({ productId: product_id, quantity })) },
    });
    createBusinessNotifications({
      businessId, branchId: order.branch_id, category: 'refunds', type: 'refund_approved',
      title: 'Refund approved',
      message: `A ${formatMoney(refund.amount)} refund was approved for order ${order.order_number}.`,
      dedupeKey: `refund-approved:${refund.id}`, resourceType: 'refund', resourceId: refund.id,
    });
    return { refundId: refund.id };
  })();

  if (result.error) {
    return res.status(result.status).json({ message: result.error });
  }

  const refund = db.prepare('SELECT * FROM refunds WHERE id = ? AND business_id = ?').get(result.refundId, businessId);
  return res.json(serializeRefund(refund));
});

app.get('/api/receipts', authRequired, requirePermission('orders.view'), (req, res) => {
  const rows = db.prepare('SELECT id FROM receipts WHERE business_id = ? ORDER BY created_at DESC LIMIT 500').all(fromBusiness(req));
  res.json(rows.map(({ id }) => getReceiptDetails(id, fromBusiness(req))));
});

app.post('/api/receipts/:receiptId/share', authRequired, requirePermission('orders.view'), receiptShareRateLimit, async (req, res) => {
  const publicAppUrl = getPublicAppUrl();
  if (!publicAppUrl) {
    return res.status(503).json({
      code: 'PUBLIC_APP_URL_NOT_CONFIGURED',
      message: 'Configure a valid public application URL before sharing receipts.',
    });
  }
  const businessId = fromBusiness(req);
  const receipt = getReceiptDetails(req.params.receiptId, businessId);
  if (!receipt) return res.status(404).json({ message: 'Receipt not found' });
  if (!['paid', 'partially_refunded', 'refunded'].includes(receipt.payment_status)) {
    return res.status(409).json({ message: 'Only confirmed sales can be shared as receipts.' });
  }

  const token = randomBytes(32).toString('base64url');
  const expiresAt = Math.floor(Date.now() / 1000) + (30 * 24 * 60 * 60);
  const url = `${publicAppUrl}/receipt/${token}`;
  const qrCode = await QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 2, width: 256 });
  db.prepare(
    'UPDATE receipts SET share_token_hash = ?, share_expires_at = ? WHERE id = ? AND business_id = ?'
  ).run(createHash('sha256').update(token).digest('hex'), expiresAt, receipt.id, businessId);
  recordAudit({
    businessId,
    actorId: req.user.id,
    action: 'receipt.shared',
    details: { receiptId: receipt.id, expiresAt },
  });
  return res.json({
    url,
    qrCode,
    expiresAt: new Date(expiresAt * 1000).toISOString(),
  });
});

app.get('/api/public/receipts/:token', publicReceiptRateLimit, (req, res) => {
  const token = req.params.token;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return res.status(404).json({ message: 'Receipt not found or share link expired.' });
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const receipt = db.prepare(
    'SELECT id, business_id FROM receipts WHERE share_token_hash = ? AND share_expires_at > unixepoch()'
  ).get(tokenHash);
  if (!receipt) return res.status(404).json({ message: 'Receipt not found or share link expired.' });
  const details = getReceiptDetails(receipt.id, receipt.business_id);
  if (!details || !['paid', 'partially_refunded', 'refunded'].includes(details.payment_status)) {
    return res.status(404).json({ message: 'Receipt not found or share link expired.' });
  }
  res.set('Cache-Control', 'no-store');
  const publicDetails = { ...details };
  delete publicDetails.customer_id;
  delete publicDetails.business_id;
  return res.json(publicDetails);
});

app.get(['/api/reports/sales', '/api/reports/revenue'], authRequired, requirePermission('reports.view'), (req, res) => {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const parsed = z.object({
    from: z.string().regex(datePattern).optional(),
    to: z.string().regex(datePattern).optional(),
    branchId: z.string().min(1).optional(),
    productId: z.string().min(1).optional(),
    staffId: z.string().min(1).optional(),
  }).superRefine((query, context) => {
    for (const field of ['from', 'to']) {
      if (query[field]) {
        const time = Date.parse(`${query[field]}T00:00:00Z`);
        if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== query[field]) {
          context.addIssue({ code: 'custom', path: [field], message: 'Date must be a valid calendar date.' });
        }
      }
    }
    if (query.from && query.to && query.from > query.to) {
      context.addIssue({ code: 'custom', path: ['from'], message: 'Start date must be on or before end date.' });
    }
    if (query.from && query.to
      && (Date.parse(`${query.to}T00:00:00Z`) - Date.parse(`${query.from}T00:00:00Z`)) / 86400000 > 365) {
      context.addIssue({ code: 'custom', path: ['from'], message: 'Report range cannot exceed 366 days.' });
    }
  }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid report filters', errors: parsed.error.flatten() });

  const businessId = fromBusiness(req);
  const today = new Date().toISOString().slice(0, 10);
  const period = {
    from: parsed.data.from || new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10),
    to: parsed.data.to || today,
  };
  const accessibleBranchIds = getAccessibleBranchIds(req.user.id, businessId);
  if (parsed.data.branchId) {
    if (!db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?').get(parsed.data.branchId, businessId)) {
      return res.status(404).json({ message: 'Branch not found.' });
    }
    if (!userCanAccessBranch(req.user.id, businessId, parsed.data.branchId)) {
      return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
    }
  }
  if (parsed.data.productId
    && !db.prepare('SELECT id FROM products WHERE id = ? AND business_id = ?').get(parsed.data.productId, businessId)) {
    return res.status(404).json({ message: 'Product not found.' });
  }
  if (parsed.data.staffId
    && !getBusinessStaff(businessId, req.user.id).some((member) => member.id === parsed.data.staffId)) {
    return res.status(404).json({ message: 'Staff member not found.' });
  }
  const orderConditions = [
    'o.business_id = ?',
    "o.payment_status IN ('paid','partially_refunded','refunded')",
    'date(o.created_at) BETWEEN ? AND ?',
  ];
  const orderParams = [businessId, period.from, period.to];
  if (accessibleBranchIds !== null) {
    if (accessibleBranchIds.length) {
      orderConditions.push(`o.branch_id IN (${accessibleBranchIds.map(() => '?').join(',')})`);
      orderParams.push(...accessibleBranchIds);
    } else orderConditions.push('0 = 1');
  }
  if (parsed.data.branchId) {
    orderConditions.push('o.branch_id = ?');
    orderParams.push(parsed.data.branchId);
  }
  if (parsed.data.staffId) {
    orderConditions.push('o.cashier_id = ?');
    orderParams.push(parsed.data.staffId);
  }
  if (parsed.data.productId) {
    orderConditions.push('EXISTS (SELECT 1 FROM order_items ri WHERE ri.order_id = o.id AND ri.product_id = ?)');
    orderParams.push(parsed.data.productId);
  }
  const refundConditions = [
    'r.business_id = ?', "r.status = 'approved'",
    'date(r.updated_at) BETWEEN ? AND ?',
  ];
  const refundParams = [businessId, period.from, period.to];
  // Refunds are filtered through their original order so report dimensions match sales.
  if (accessibleBranchIds !== null) {
    if (accessibleBranchIds.length) {
      refundConditions.push(`o.branch_id IN (${accessibleBranchIds.map(() => '?').join(',')})`);
      refundParams.push(...accessibleBranchIds);
    } else refundConditions.push('0 = 1');
  }
  if (parsed.data.branchId) {
    refundConditions.push('o.branch_id = ?');
    refundParams.push(parsed.data.branchId);
  }
  if (parsed.data.staffId) {
    refundConditions.push('o.cashier_id = ?');
    refundParams.push(parsed.data.staffId);
  }
  if (parsed.data.productId) {
    refundConditions.push('EXISTS (SELECT 1 FROM order_items ri WHERE ri.order_id = o.id AND ri.product_id = ?)');
    refundParams.push(parsed.data.productId);
  }
  const salesRows = db.prepare(
    `SELECT date(o.created_at) AS day, SUM(o.total) AS revenue, COUNT(*) AS orders
     FROM orders o WHERE ${orderConditions.join(' AND ')} GROUP BY date(o.created_at)`
  ).all(...orderParams);
  const refundRows = db.prepare(
    `SELECT date(r.updated_at) AS day, SUM(r.amount) AS refunds
     FROM refunds r JOIN orders o ON o.id = r.order_id AND o.business_id = r.business_id
     WHERE ${refundConditions.join(' AND ')} GROUP BY date(r.updated_at)`
  ).all(...refundParams);
  const salesByDay = new Map(salesRows.map((row) => [row.day, row]));
  const refundsByDay = new Map(refundRows.map((row) => [row.day, row.refunds]));
  const rows = [];
  for (let cursor = new Date(`${period.from}T00:00:00Z`), end = Date.parse(`${period.to}T00:00:00Z`);
    cursor.getTime() <= end; cursor = new Date(cursor.getTime() + 86400000)) {
    const day = cursor.toISOString().slice(0, 10);
    const revenue = Number(salesByDay.get(day)?.revenue || 0);
    const refunds = Number(refundsByDay.get(day) || 0);
    rows.push({
      day, revenue: formatMoney(revenue), refunds: formatMoney(refunds),
      orders: Number(salesByDay.get(day)?.orders || 0),
      netRevenue: formatMoney(revenue - refunds),
    });
  }
  return res.json(rows);
});

app.get('/api/reports/analytics', authRequired, requirePermission('reports.view'), (req, res) => {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const schema = z.object({
    from: z.string().regex(datePattern).optional(),
    to: z.string().regex(datePattern).optional(),
    branchId: z.string().min(1).optional(),
    productId: z.string().min(1).optional(),
    staffId: z.string().min(1).optional(),
  }).superRefine((query, context) => {
    for (const field of ['from', 'to']) {
      if (query[field]) {
        const timestamp = Date.parse(`${query[field]}T00:00:00Z`);
        if (Number.isNaN(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== query[field]) {
          context.addIssue({ code: 'custom', path: [field], message: 'Date must be a valid calendar date.' });
        }
      }
    }
    if (query.from && query.to && query.from > query.to) {
      context.addIssue({ code: 'custom', path: ['from'], message: 'Start date must be on or before end date.' });
    }
    if (query.from && query.to
      && (Date.parse(`${query.to}T00:00:00Z`) - Date.parse(`${query.from}T00:00:00Z`)) / 86400000 > 365) {
      context.addIssue({ code: 'custom', path: ['from'], message: 'Report range cannot exceed 366 days.' });
    }
  });
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid report filters', errors: parsed.error.flatten() });

  const businessId = fromBusiness(req);
  const today = new Date().toISOString().slice(0, 10);
  const defaultFrom = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  const period = { from: parsed.data.from || defaultFrom, to: parsed.data.to || today };
  const accessibleBranchIds = getAccessibleBranchIds(req.user.id, businessId);
  if (parsed.data.branchId) {
    const branch = db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?').get(parsed.data.branchId, businessId);
    if (!branch) return res.status(404).json({ message: 'Branch not found.' });
    if (!userCanAccessBranch(req.user.id, businessId, parsed.data.branchId)) {
      return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
    }
  }
  if (parsed.data.productId
    && !db.prepare('SELECT id FROM products WHERE id = ? AND business_id = ?').get(parsed.data.productId, businessId)) {
    return res.status(404).json({ message: 'Product not found.' });
  }
  if (parsed.data.staffId
    && !getBusinessStaff(businessId, req.user.id).some((member) => member.id === parsed.data.staffId)) {
    return res.status(404).json({ message: 'Staff member not found.' });
  }

  const reportOrderScope = ({ includeDates = true, includeProduct = true } = {}) => {
    const conditions = ['o.business_id = ?'];
    const params = [businessId];
    if (includeDates) {
      conditions.push('date(o.created_at) BETWEEN ? AND ?');
      params.push(period.from, period.to);
    }
    if (accessibleBranchIds !== null) {
      if (!accessibleBranchIds.length) conditions.push('0 = 1');
      else {
        conditions.push(`o.branch_id IN (${accessibleBranchIds.map(() => '?').join(',')})`);
        params.push(...accessibleBranchIds);
      }
    }
    if (parsed.data.branchId) {
      conditions.push('o.branch_id = ?');
      params.push(parsed.data.branchId);
    }
    if (parsed.data.staffId) {
      conditions.push('o.cashier_id = ?');
      params.push(parsed.data.staffId);
    }
    if (includeProduct && parsed.data.productId) {
      conditions.push('EXISTS (SELECT 1 FROM order_items report_filter_item WHERE report_filter_item.order_id = o.id AND report_filter_item.product_id = ?)');
      params.push(parsed.data.productId);
    }
    return { sql: conditions.join(' AND '), params };
  };
  const orderScope = reportOrderScope();
  const refundScope = reportOrderScope({ includeDates: false });
  const paidStates = "'paid', 'partially_refunded', 'refunded'";
  const summary = db.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN o.payment_status IN (${paidStates}) THEN o.total ELSE 0 END), 0) AS gross_sales,
       COUNT(CASE WHEN o.payment_status IN (${paidStates}) THEN 1 END) AS transaction_count,
       COUNT(CASE WHEN o.payment_status = 'pending' THEN 1 END) AS pending_count,
       COUNT(CASE WHEN o.payment_status IN ('failed', 'cancelled') OR o.fulfilment_status = 'cancelled' THEN 1 END) AS cancelled_count
     FROM orders o WHERE ${orderScope.sql}`
  ).get(...orderScope.params);
  const approvedRefunds = db.prepare(
    `SELECT COALESCE(SUM(r.amount), 0) AS amount FROM refunds r
     JOIN orders o ON o.id = r.order_id AND o.business_id = r.business_id
     WHERE r.business_id = ? AND r.status = 'approved'
       AND date(r.updated_at) BETWEEN ? AND ? AND ${refundScope.sql}`
  ).get(businessId, period.from, period.to, ...refundScope.params).amount;
  const costOfGoods = db.prepare(
    `SELECT COALESCE(SUM(oi.quantity * oi.unit_cost), 0) AS amount
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.payment_status IN (${paidStates}) AND ${orderScope.sql}`
  ).get(...orderScope.params).amount;
  const returnedCost = db.prepare(
    `SELECT COALESCE(SUM(ri.quantity * oi.unit_cost), 0) AS amount
     FROM refunds r JOIN orders o ON o.id = r.order_id
     JOIN refund_items ri ON ri.refund_id = r.id AND ri.restock = 1
     JOIN order_items oi ON oi.order_id = o.id AND oi.product_id = ri.product_id
     WHERE r.business_id = ? AND r.status = 'approved'
       AND date(r.updated_at) BETWEEN ? AND ? AND ${refundScope.sql}`
  ).get(businessId, period.from, period.to, ...refundScope.params).amount;
  const expensesWhere = ['e.business_id = ?', 'date(e.expense_date) BETWEEN ? AND ?'];
  const expenseParams = [businessId, period.from, period.to];
  if (accessibleBranchIds !== null) {
    if (!accessibleBranchIds.length) expensesWhere.push('0 = 1');
    else {
      expensesWhere.push(`e.branch_id IN (${accessibleBranchIds.map(() => '?').join(',')})`);
      expenseParams.push(...accessibleBranchIds);
    }
  }
  if (parsed.data.branchId) {
    expensesWhere.push('e.branch_id = ?');
    expenseParams.push(parsed.data.branchId);
  }
  const expenses = db.prepare(`SELECT COALESCE(SUM(e.amount), 0) AS amount FROM expenses e WHERE ${expensesWhere.join(' AND ')}`)
    .get(...expenseParams).amount;
  const grossProfitCents = summary.gross_sales - approvedRefunds - costOfGoods + returnedCost;

  const dailyRows = db.prepare(
    `SELECT day, SUM(gross_sales) AS gross_sales, SUM(orders) AS orders FROM (
       SELECT date(o.created_at) AS day,
         CASE WHEN o.payment_status IN (${paidStates}) THEN o.total ELSE 0 END AS gross_sales,
         CASE WHEN o.payment_status IN (${paidStates}) THEN 1 ELSE 0 END AS orders
       FROM orders o WHERE ${orderScope.sql}
     ) GROUP BY day ORDER BY day`
  ).all(...orderScope.params);
  const dailyRefundRows = db.prepare(
    `SELECT date(r.updated_at) AS day, COALESCE(SUM(r.amount), 0) AS refunds
     FROM refunds r JOIN orders o ON o.id = r.order_id
     WHERE r.business_id = ? AND r.status = 'approved'
       AND date(r.updated_at) BETWEEN ? AND ? AND ${refundScope.sql}
     GROUP BY date(r.updated_at)`
  ).all(businessId, period.from, period.to, ...refundScope.params);
  const dailyByDate = new Map(dailyRows.map((row) => [row.day, row]));
  const refundsByDate = new Map(dailyRefundRows.map((row) => [row.day, row.refunds]));
  const daily = [];
  for (let cursor = new Date(`${period.from}T00:00:00Z`), end = Date.parse(`${period.to}T00:00:00Z`);
    cursor.getTime() <= end; cursor = new Date(cursor.getTime() + 86400000)) {
    const day = cursor.toISOString().slice(0, 10);
    const grossSales = Number(dailyByDate.get(day)?.gross_sales || 0);
    const refunds = Number(refundsByDate.get(day) || 0);
    daily.push({
      day, gross_sales: formatMoney(grossSales), refunds: formatMoney(refunds),
      net_sales: formatMoney(grossSales - refunds), transactions: Number(dailyByDate.get(day)?.orders || 0),
    });
  }

  const productScope = reportOrderScope();
  const products = db.prepare(
    `SELECT p.id AS product_id, p.name, p.sku, p.cost_price,
       COALESCE(SUM(CASE WHEN o.payment_status IN (${paidStates}) THEN oi.quantity ELSE 0 END), 0) AS sold_count,
       COALESCE(SUM(CASE WHEN o.payment_status IN (${paidStates}) THEN oi.total ELSE 0 END), 0) AS revenue,
       COALESCE(SUM(CASE WHEN o.payment_status IN (${paidStates}) THEN oi.quantity * oi.unit_cost ELSE 0 END), 0) AS cost_of_goods,
       MAX(CASE WHEN o.payment_status IN (${paidStates}) THEN o.created_at END) AS last_sold_at
     FROM products p
     LEFT JOIN order_items oi ON oi.product_id = p.id
     LEFT JOIN orders o ON o.id = oi.order_id AND ${productScope.sql}
     WHERE p.business_id = ? AND p.status = 'active' AND (? IS NULL OR p.id = ?)
     GROUP BY p.id ORDER BY sold_count DESC, p.name LIMIT 500`
  ).all(...productScope.params, businessId, parsed.data.productId || null, parsed.data.productId || null);
  const inventoryWhere = ['i.business_id = ?', "p.status = 'active'"];
  const inventoryParams = [businessId];
  if (accessibleBranchIds !== null) {
    if (!accessibleBranchIds.length) inventoryWhere.push('0 = 1');
    else {
      inventoryWhere.push(`i.branch_id IN (${accessibleBranchIds.map(() => '?').join(',')})`);
      inventoryParams.push(...accessibleBranchIds);
    }
  }
  if (parsed.data.branchId) {
    inventoryWhere.push('i.branch_id = ?');
    inventoryParams.push(parsed.data.branchId);
  }
  if (parsed.data.productId) {
    inventoryWhere.push('i.product_id = ?');
    inventoryParams.push(parsed.data.productId);
  }
  const inventory = db.prepare(
    `SELECT COALESCE(SUM(i.quantity), 0) AS units,
       COALESCE(SUM(i.reserved), 0) AS reserved_units,
       COALESCE(SUM(i.quantity * p.cost_price), 0) AS value_at_cost,
       COALESCE(SUM(CASE WHEN i.quantity <= p.min_stock THEN 1 ELSE 0 END), 0) AS low_stock_lines
     FROM inventory i JOIN products p ON p.id = i.product_id WHERE ${inventoryWhere.join(' AND ')}`
  ).get(...inventoryParams);
  const inventoryRows = db.prepare(
    `SELECT p.id AS product_id, p.name, p.sku, b.id AS branch_id, b.name AS branch_name,
       i.quantity, i.reserved, p.min_stock, p.cost_price, i.quantity * p.cost_price AS value_at_cost
     FROM inventory i JOIN products p ON p.id = i.product_id
     LEFT JOIN branches b ON b.id = i.branch_id
     WHERE ${inventoryWhere.join(' AND ')}
     ORDER BY (i.quantity <= p.min_stock) DESC, p.name LIMIT 500`
  ).all(...inventoryParams);
  const payments = db.prepare(
    `SELECT p.method, p.status, COUNT(*) AS count, COALESCE(SUM(p.amount), 0) AS amount
     FROM payments p JOIN orders o ON o.id = p.order_id
     WHERE p.business_id = ? AND ${orderScope.sql}
     GROUP BY p.method, p.status ORDER BY p.method, p.status`
  ).all(businessId, ...orderScope.params);
  const branchScope = accessibleBranchIds === null
    ? '1 = 1'
    : accessibleBranchIds.length
      ? `b.id IN (${accessibleBranchIds.map(() => '?').join(',')})`
      : '0 = 1';
  const branchParams = accessibleBranchIds === null ? [] : [...accessibleBranchIds];
  const branchFilter = parsed.data.branchId ? ' AND b.id = ?' : '';
  if (parsed.data.branchId) branchParams.push(parsed.data.branchId);
  const branchPerformance = db.prepare(
    `SELECT b.id AS branch_id, b.name, COUNT(CASE WHEN o.payment_status IN (${paidStates}) THEN o.id END) AS transaction_count,
       COALESCE(SUM(CASE WHEN o.payment_status IN (${paidStates}) THEN o.total ELSE 0 END), 0) AS gross_sales
     FROM branches b LEFT JOIN orders o ON o.branch_id = b.id AND ${orderScope.sql}
     WHERE b.business_id = ? AND ${branchScope}${branchFilter}
     GROUP BY b.id ORDER BY gross_sales DESC, b.name`
  ).all(...orderScope.params, businessId, ...branchParams)
    .map((row) => ({ ...row, gross_sales: formatMoney(row.gross_sales) }));
  const staffPerformance = db.prepare(
    `SELECT u.id AS staff_id, u.name AS staff_name, COUNT(CASE WHEN o.payment_status IN (${paidStates}) THEN o.id END) AS transaction_count,
       COALESCE(SUM(CASE WHEN o.payment_status IN (${paidStates}) THEN o.total ELSE 0 END), 0) AS gross_sales
     FROM orders o LEFT JOIN users u ON u.id = o.cashier_id
     WHERE ${orderScope.sql}
     GROUP BY o.cashier_id ORDER BY gross_sales DESC, u.name`
  ).all(...orderScope.params).map((row) => ({ ...row, gross_sales: formatMoney(row.gross_sales) }));
  const transactions = db.prepare(
    `SELECT o.id, o.order_number, o.created_at, o.source, o.payment_status, o.fulfilment_status,
       o.total, b.name AS branch_name, u.name AS staff_name, c.name AS customer_name,
       COALESCE((SELECT SUM(r.amount) FROM refunds r WHERE r.order_id = o.id AND r.status = 'approved'), 0) AS approved_refunds
     FROM orders o LEFT JOIN branches b ON b.id = o.branch_id
       LEFT JOIN users u ON u.id = o.cashier_id LEFT JOIN customers c ON c.id = o.customer_id
     WHERE ${orderScope.sql} ORDER BY o.created_at DESC LIMIT 1000`
  ).all(...orderScope.params).map((row) => ({
    ...row, total: formatMoney(row.total), approved_refunds: formatMoney(row.approved_refunds),
    net_total: formatMoney(row.total - row.approved_refunds),
  }));
  const refundStatuses = db.prepare(
    `SELECT r.status, COUNT(*) AS count, COALESCE(SUM(r.amount), 0) AS amount
     FROM refunds r JOIN orders o ON o.id = r.order_id
     WHERE r.business_id = ? AND date(r.updated_at) BETWEEN ? AND ? AND ${refundScope.sql}
     GROUP BY r.status ORDER BY r.status`
  ).all(businessId, period.from, period.to, ...refundScope.params)
    .map((row) => ({ ...row, amount: formatMoney(row.amount) }));
  const branchRows = db.prepare('SELECT id, name, is_active FROM branches WHERE business_id = ? ORDER BY name')
    .all(businessId).filter((branch) => userCanAccessBranch(req.user.id, businessId, branch.id));
  const productRows = db.prepare("SELECT id, name, sku FROM products WHERE business_id = ? AND status = 'active' ORDER BY name")
    .all(businessId);
  const staffRows = db.prepare(
    `SELECT DISTINCT u.id, u.name FROM users u JOIN orders o ON o.cashier_id = u.id
     WHERE ${orderScope.sql} AND u.business_id = ? ORDER BY u.name`
  ).all(...orderScope.params, businessId);
  const currency = db.prepare('SELECT currency FROM businesses WHERE id = ?').get(businessId)?.currency || 'NGN';
  const sales = {
    ...summary,
    approved_refunds: formatMoney(approvedRefunds),
    net_revenue: formatMoney(summary.gross_sales - approvedRefunds),
    gross_sales: formatMoney(summary.gross_sales),
    average_transaction: formatMoney(summary.transaction_count ? Math.round(summary.gross_sales / summary.transaction_count) : 0),
    cost_of_goods: formatMoney(costOfGoods - returnedCost),
    gross_profit: formatMoney(grossProfitCents),
    expenses: formatMoney(expenses),
    net_profit: formatMoney(grossProfitCents - expenses),
  };
  res.json({
    currency, period, filters: { branches: branchRows, products: productRows, staff: staffRows },
    summary: sales, daily, products: products.map((row) => ({
      ...row, cost_price: formatMoney(row.cost_price), revenue: formatMoney(row.revenue),
      cost_of_goods: formatMoney(row.cost_of_goods),
      gross_profit: formatMoney(row.revenue - row.cost_of_goods),
    })),
    inventory: {
      units: Number(inventory.units || 0), reserved_units: Number(inventory.reserved_units || 0),
      available_units: Number(inventory.units || 0) - Number(inventory.reserved_units || 0),
      value_at_cost: formatMoney(inventory.value_at_cost), low_stock_lines: Number(inventory.low_stock_lines || 0),
      rows: inventoryRows.map((row) => ({ ...row, cost_price: formatMoney(row.cost_price), value_at_cost: formatMoney(row.value_at_cost) })),
    },
    payments: payments.map((row) => ({ ...row, amount: formatMoney(row.amount) })),
    branches: branchPerformance,
    staff: staffPerformance,
    refunds: refundStatuses,
    transactions,
    transactions_truncated: transactions.length === 1000,
  });
});

// Catalog
app.get('/api/categories', authRequired, requirePermission('products.view'), (req, res) => {
  res.json(db.prepare(
    `SELECT c.*, COUNT(p.id) AS product_count FROM categories c
     LEFT JOIN products p ON p.business_id = c.business_id AND p.category = c.name
     WHERE c.business_id = ? GROUP BY c.id ORDER BY c.name`
  ).all(fromBusiness(req)));
});

app.post('/api/categories', authRequired, requirePermission('products.manage'), (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(80) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid category payload', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  if (db.prepare('SELECT id FROM categories WHERE business_id = ? AND lower(name) = lower(?)').get(businessId, parsed.data.name)) {
    return res.status(409).json({ message: 'A category with this name already exists.' });
  }
  const id = randomUUID();
  db.prepare('INSERT INTO categories (id, business_id, name) VALUES (?, ?, ?)').run(id, businessId, parsed.data.name);
  recordAudit({ businessId, actorId: req.user.id, action: 'category.created', details: { categoryId: id } });
  return res.status(201).json(db.prepare('SELECT * FROM categories WHERE id = ? AND business_id = ?').get(id, businessId));
});

app.patch('/api/categories/:categoryId', authRequired, requirePermission('products.manage'), (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(80) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid category payload', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  const category = db.prepare('SELECT * FROM categories WHERE id = ? AND business_id = ?').get(req.params.categoryId, businessId);
  if (!category) return res.status(404).json({ message: 'Category not found' });
  if (db.prepare('SELECT id FROM categories WHERE business_id = ? AND lower(name) = lower(?) AND id != ?').get(businessId, parsed.data.name, category.id)) {
    return res.status(409).json({ message: 'A category with this name already exists.' });
  }
  db.transaction(() => {
    db.prepare('UPDATE categories SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(parsed.data.name, category.id);
    db.prepare('UPDATE products SET category = ?, updated_at = CURRENT_TIMESTAMP WHERE business_id = ? AND category = ?')
      .run(parsed.data.name, businessId, category.name);
  })();
  recordAudit({ businessId, actorId: req.user.id, action: 'category.updated', details: { categoryId: category.id } });
  return res.json(db.prepare('SELECT * FROM categories WHERE id = ?').get(category.id));
});

app.delete('/api/categories/:categoryId', authRequired, requirePermission('products.manage'), (req, res) => {
  const businessId = fromBusiness(req);
  const category = db.prepare('SELECT * FROM categories WHERE id = ? AND business_id = ?').get(req.params.categoryId, businessId);
  if (!category) return res.status(404).json({ message: 'Category not found' });
  const count = db.prepare('SELECT COUNT(*) AS count FROM products WHERE business_id = ? AND category = ?').get(businessId, category.name).count;
  if (count) return res.status(409).json({ message: 'Move or recategorize products before deleting this category.', productCount: count });
  db.prepare('DELETE FROM categories WHERE id = ? AND business_id = ?').run(category.id, businessId);
  recordAudit({ businessId, actorId: req.user.id, action: 'category.deleted', details: { categoryId: category.id } });
  return res.status(204).end();
});

app.get('/api/products/:productId', authRequired, requirePermission('products.view'), (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ?').get(req.params.productId, fromBusiness(req));
  if (!product) return res.status(404).json({ message: 'Product not found' });
  return res.json({
    ...serializeProductImages(product),
    selling_price: formatMoney(product.selling_price),
    cost_price: formatMoney(product.cost_price),
    minimum_price: formatMoney(product.minimum_price),
    maximum_price: formatMoney(product.maximum_price),
  });
});

app.patch('/api/products/:productId', authRequired, requirePermission('products.manage'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(160).optional(),
    description: z.string().max(2000).optional(),
    sku: z.string().max(100).optional(),
    barcode: z.string().max(100).optional(),
    category: z.string().max(80).optional(),
    image: z.string().refine(isValidProductImage, 'Image must be a URL or a PNG, JPEG, or WebP image up to 512 KB.').optional(),
    images: z.array(
      z.string().refine(isValidProductImage, 'Each image must be a URL or a PNG, JPEG, or WebP image up to 512 KB.'),
    ).max(MAX_PRODUCT_IMAGES).refine(isValidProductImages, 'Images must contain at most 5 supported images and 2.5 MB of image data.').optional(),
    sellingPrice: z.number().finite().min(0).optional(),
    costPrice: z.number().finite().min(0).optional(),
    minStock: z.number().int().min(0).optional(),
    openMarket: z.boolean().optional(),
    minimumPrice: z.number().finite().min(0).max(1000000000).optional(),
    maximumPrice: z.number().finite().min(0).max(1000000000).optional(),
    status: z.enum(['active', 'inactive']).optional(),
  }).refine((value) => Object.keys(value).length > 0, 'At least one field is required');
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid product payload', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  const product = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ?').get(req.params.productId, businessId);
  if (!product) return res.status(404).json({ message: 'Product not found' });
  const nextOpenMarket = parsed.data.openMarket ?? Boolean(product.open_market);
  const nextMinimumPrice = parsed.data.minimumPrice ?? formatMoney(product.minimum_price);
  const nextMaximumPrice = parsed.data.maximumPrice ?? formatMoney(product.maximum_price);
  const nextSellingPrice = parsed.data.sellingPrice ?? formatMoney(product.selling_price);
  if (nextOpenMarket && !(nextMinimumPrice <= nextSellingPrice
    && nextSellingPrice <= nextMaximumPrice
    && nextMinimumPrice <= nextMaximumPrice)) {
    return res.status(400).json({ message: 'Open-market prices must satisfy minimum price ≤ selling price ≤ maximum price.' });
  }
  if (parsed.data.sku && db.prepare('SELECT id FROM products WHERE business_id = ? AND lower(sku) = lower(?) AND id != ?').get(businessId, parsed.data.sku, product.id)) {
    return res.status(409).json({ message: 'SKU is already assigned to another product.' });
  }
  if (parsed.data.barcode && db.prepare('SELECT id FROM products WHERE business_id = ? AND barcode = ? AND id != ?').get(businessId, parsed.data.barcode, product.id)) {
    return res.status(409).json({ message: 'Barcode is already assigned to another product.' });
  }
  const fields = {
    name: 'name', description: 'description', sku: 'sku', barcode: 'barcode', category: 'category',
    sellingPrice: 'selling_price', costPrice: 'cost_price', minStock: 'min_stock',
    openMarket: 'open_market', minimumPrice: 'minimum_price', maximumPrice: 'maximum_price', status: 'status',
  };
  const updates = Object.entries(parsed.data)
    .filter(([key]) => key !== 'image' && key !== 'images')
    .map(([key]) => `${fields[key]} = ?`);
  const values = Object.entries(parsed.data)
    .filter(([key]) => key !== 'image' && key !== 'images')
    .map(([key, value]) => {
    if (['sellingPrice', 'costPrice', 'minimumPrice', 'maximumPrice'].includes(key)) return toCents(value);
    if (key === 'openMarket') return value ? 1 : 0;
    return value;
  });
  if (parsed.data.image !== undefined || parsed.data.images !== undefined) {
    const images = normalizeProductImages(parsed.data.image, parsed.data.images);
    updates.push('image = ?', 'images_json = ?');
    values.push(images[0] || '', JSON.stringify(images));
  }
  db.prepare(`UPDATE products SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?`)
    .run(...values, product.id, businessId);
  recordAudit({ businessId, actorId: req.user.id, action: 'product.updated', details: { productId: product.id, fields: Object.keys(parsed.data) } });
  const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(product.id);
  return res.json({
    ...serializeProductImages(updated),
    selling_price: formatMoney(updated.selling_price),
    cost_price: formatMoney(updated.cost_price),
    minimum_price: formatMoney(updated.minimum_price),
    maximum_price: formatMoney(updated.maximum_price),
  });
});

// Inventory history, transfers, and branch-scoped stock.
app.get('/api/inventory/history', authRequired, requirePermission('inventory.view'), (req, res) => {
  const schema = z.object({
    productId: z.string().optional(), branchId: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
    before: z.string().optional(),
  });
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid inventory history query' });
  const { productId, branchId, limit, before } = parsed.data;
  const businessId = fromBusiness(req);
  if (branchId && !db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?').get(branchId, businessId)) {
    return res.status(404).json({ message: 'Branch not found' });
  }
  if (branchId && !userCanAccessBranch(req.user.id, businessId, branchId)) {
    return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
  }
  const rows = db.prepare(
    `SELECT m.*, p.name AS product_name, u.name AS actor_name, b.name AS branch_name
     FROM inventory_movements m JOIN products p ON p.id = m.product_id
     LEFT JOIN users u ON u.id = m.created_by LEFT JOIN branches b ON b.id = m.branch_id
     WHERE m.business_id = ? AND (? IS NULL OR m.product_id = ?) AND (? IS NULL OR m.branch_id = ?)
       AND (? IS NULL OR m.created_at < ?)
     ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`
  ).all(businessId, productId || null, productId || null, branchId || null, branchId || null, before || null, before || null, limit);
  res.json(rows.filter((row) => userCanAccessBranch(req.user.id, businessId, row.branch_id)));
});

app.get('/api/inventory/transfers', authRequired, requirePermission('inventory.view'), (req, res) => {
  const rows = db.prepare(
    `SELECT t.*, p.name AS product_name, f.name AS from_branch_name, b.name AS to_branch_name
     FROM stock_transfers t JOIN products p ON p.id = t.product_id
     JOIN branches f ON f.id = t.from_branch_id JOIN branches b ON b.id = t.to_branch_id
     WHERE t.business_id = ? ORDER BY t.created_at DESC LIMIT 200`
  ).all(fromBusiness(req));
  res.json(rows.filter((row) => userCanAccessBranch(req.user.id, fromBusiness(req), row.from_branch_id)
    && userCanAccessBranch(req.user.id, fromBusiness(req), row.to_branch_id)));
});

app.post('/api/inventory/transfers', authRequired, requirePermission('inventory.adjust'), (req, res) => {
  const parsed = z.object({
    productId: z.string().min(1), fromBranchId: z.string().min(1), toBranchId: z.string().min(1),
    quantity: z.number().int().positive(), note: z.string().max(500).default(''),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid stock transfer payload', errors: parsed.error.flatten() });
  const { productId, fromBranchId, toBranchId, quantity, note } = parsed.data;
  const businessId = fromBusiness(req);
  if (fromBranchId === toBranchId) return res.status(400).json({ message: 'Source and destination branches must differ.' });
  if (!userCanAccessBranch(req.user.id, businessId, fromBranchId)
    || !userCanAccessBranch(req.user.id, businessId, toBranchId)) {
    return res.status(403).json({ message: 'This staff account must be assigned to both transfer branches.' });
  }
  const result = db.transaction(() => {
    const product = db.prepare('SELECT id FROM products WHERE id = ? AND business_id = ?').get(productId, businessId);
    const fromBranch = db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1').get(fromBranchId, businessId);
    const toBranch = db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1').get(toBranchId, businessId);
    if (!product || !fromBranch || !toBranch) return { error: 'Product or branch not found.', status: 404 };
    const source = getInventoryEntry(productId, businessId, fromBranchId);
    if (!source || source.quantity - source.reserved < quantity) return { error: 'Insufficient available source branch stock.', status: 409 };
    let destination = getInventoryEntry(productId, businessId, toBranchId);
    if (!destination) {
      const id = randomUUID();
      db.prepare('INSERT INTO inventory (id, business_id, product_id, branch_id, quantity, reserved) VALUES (?, ?, ?, ?, 0, 0)')
        .run(id, businessId, productId, toBranchId);
      destination = db.prepare('SELECT * FROM inventory WHERE id = ?').get(id);
    }
    db.prepare('UPDATE inventory SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(quantity, source.id);
    db.prepare('UPDATE inventory SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(quantity, destination.id);
    const transferId = randomUUID();
    db.prepare('INSERT INTO stock_transfers (id, business_id, product_id, from_branch_id, to_branch_id, quantity, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(transferId, businessId, productId, fromBranchId, toBranchId, quantity, note, req.user.id);
    const movement = db.prepare('INSERT INTO inventory_movements (id, business_id, product_id, branch_id, change, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)');
    movement.run(randomUUID(), businessId, productId, fromBranchId, -quantity, `transfer:${transferId}:out`, req.user.id);
    movement.run(randomUUID(), businessId, productId, toBranchId, quantity, `transfer:${transferId}:in`, req.user.id);
    return { transferId, sourceQuantity: source.quantity - quantity, destinationQuantity: destination.quantity + quantity };
  })();
  if (result.error) return res.status(result.status).json({ message: result.error });
  notifyLowStock({
    businessId, productId, branchId: fromBranchId,
    previousQuantity: result.sourceQuantity + quantity, quantity: result.sourceQuantity,
  });
  recordAudit({ businessId, actorId: req.user.id, action: 'inventory.transferred', details: { transferId: result.transferId, productId, quantity, fromBranchId, toBranchId } });
  return res.status(201).json(result);
});

// Customers and their purchase history.
app.get('/api/customers/:customerId/purchases', authRequired, requirePermission('customers.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const customer = db.prepare('SELECT id FROM customers WHERE id = ? AND business_id = ?').get(req.params.customerId, businessId);
  if (!customer) return res.status(404).json({ message: 'Customer not found' });
  res.json(listOrders(businessId).filter((order) => order.customer_id === customer.id));
});

app.get('/api/customers/:customerId', authRequired, requirePermission('customers.view'), (req, res) => {
  const customer = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ?').get(req.params.customerId, fromBusiness(req));
  if (!customer) return res.status(404).json({ message: 'Customer not found' });
  const purchase = db.prepare(
    `SELECT COUNT(*) AS order_count,
       COALESCE(SUM(total), 0) - COALESCE((
         SELECT SUM(r.amount) FROM refunds r JOIN orders ro ON ro.id = r.order_id
         WHERE ro.business_id = ? AND ro.customer_id = ? AND r.status = 'approved'
       ), 0) AS total_spend,
       MAX(created_at) AS last_purchase_at
     FROM orders WHERE business_id = ? AND customer_id = ? AND payment_status IN ('paid', 'partially_refunded', 'refunded')`
  ).get(fromBusiness(req), customer.id, fromBusiness(req), customer.id);
  res.json({
    ...customer,
    order_count: purchase.order_count,
    total_spend: formatMoney(purchase.total_spend),
    last_purchase_at: purchase.last_purchase_at,
    frequent_customer: purchase.order_count >= 3,
  });
});

app.patch('/api/customers/:customerId', authRequired, requirePermission('customers.manage'), (req, res) => {
  const parsed = z.object({
    name: z.string().trim().min(2).max(160).optional(), phone: z.string().max(40).optional(),
    email: z.union([z.string().email(), z.literal('')]).optional(), address: z.string().max(500).optional(),
    notes: z.string().max(2000).optional(),
  }).refine((value) => Object.keys(value).length > 0).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid customer payload', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  const customer = db.prepare('SELECT id FROM customers WHERE id = ? AND business_id = ?').get(req.params.customerId, businessId);
  if (!customer) return res.status(404).json({ message: 'Customer not found' });
  const columns = { name: 'name', phone: 'phone', email: 'email', address: 'address', notes: 'notes' };
  const fields = Object.entries(parsed.data);
  db.prepare(`UPDATE customers SET ${fields.map(([key]) => `${columns[key]} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?`)
    .run(...fields.map(([, value]) => value), customer.id, businessId);
  recordAudit({ businessId, actorId: req.user.id, action: 'customer.updated', details: { customerId: customer.id } });
  res.json(db.prepare('SELECT * FROM customers WHERE id = ?').get(customer.id));
});

// Branch directory and branch rollups.
app.get('/api/branches/:branchId', authRequired, requirePermission('branches.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const branch = db.prepare('SELECT * FROM branches WHERE id = ? AND business_id = ?').get(req.params.branchId, businessId);
  if (!branch) return res.status(404).json({ message: 'Branch not found' });
  if (!userCanAccessBranch(req.user.id, businessId, branch.id)) return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
  const totals = db.prepare(
    `SELECT COUNT(*) AS order_count, COALESCE(SUM(total), 0) AS sales
     FROM orders WHERE business_id = ? AND branch_id = ? AND payment_status IN ('paid','partially_refunded','refunded')`
  ).get(fromBusiness(req), branch.id);
  const refunds = db.prepare(
    `SELECT COALESCE(SUM(amount), 0) AS amount FROM refunds
     WHERE business_id = ? AND status = 'approved' AND order_id IN (
       SELECT id FROM orders WHERE business_id = ? AND branch_id = ?
     )`
  ).get(businessId, businessId, branch.id).amount;
  const stock = db.prepare(
    `SELECT COALESCE(SUM(i.quantity), 0) AS quantity, COUNT(*) AS product_count,
       COALESCE(SUM(i.quantity * p.cost_price), 0) AS inventory_value
     FROM inventory i JOIN products p ON p.id = i.product_id
     WHERE i.business_id = ? AND i.branch_id = ?`
  )
    .get(fromBusiness(req), branch.id);
  res.json({
    ...branch, sales: formatMoney(totals.sales), gross_sales: formatMoney(totals.sales),
    approved_refunds: formatMoney(refunds), net_sales: formatMoney(totals.sales - refunds),
    order_count: totals.order_count, stock_quantity: stock.quantity, product_count: stock.product_count,
    inventory_value: formatMoney(stock.inventory_value),
  });
});

app.get('/api/branches/:branchId/sales', authRequired, requirePermission('reports.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const branch = db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?').get(req.params.branchId, businessId);
  if (!branch) return res.status(404).json({ message: 'Branch not found' });
  if (!userCanAccessBranch(req.user.id, businessId, branch.id)) return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
  res.json(listOrders(businessId).filter((order) => order.branch_id === branch.id));
});

app.get('/api/branches/:branchId/inventory', authRequired, requirePermission('inventory.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const branch = db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?').get(req.params.branchId, businessId);
  if (!branch) return res.status(404).json({ message: 'Branch not found' });
  if (!userCanAccessBranch(req.user.id, businessId, branch.id)) return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
  const rows = db.prepare(
    `SELECT i.*, p.name AS product_name, p.sku, p.min_stock, p.selling_price
     FROM inventory i JOIN products p ON p.id = i.product_id
     WHERE i.business_id = ? AND i.branch_id = ? ORDER BY p.name`
  ).all(fromBusiness(req), branch.id);
  res.json(rows.map((item) => ({ ...item, selling_price: formatMoney(item.selling_price) })));
});

// Staff, role directory, and audit history. Passwords are never returned by these APIs.
app.get('/api/staff/roles', authRequired, requirePermission('staff.view'), enforceFeature(db, 'staff'), (req, res) => {
  res.json(ALLOWED_ROLES.map((name) => ({ name, permissions: ROLE_PERMISSIONS[name] || [] })));
});

app.get('/api/staff/activity', authRequired, requirePermission('staff.view'), enforceFeature(db, 'staff'), (req, res) => {
  const parsed = z.object({ limit: z.coerce.number().int().min(1).max(200).default(100), before: z.string().optional() }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid activity query' });
  const rows = db.prepare(
    `SELECT a.id, a.actor_id, u.name AS actor_name, a.action, a.details, a.created_at
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.business_id = ? AND (? IS NULL OR a.created_at < ?)
     ORDER BY a.created_at DESC, a.rowid DESC LIMIT ?`
  ).all(fromBusiness(req), parsed.data.before || null, parsed.data.before || null, parsed.data.limit);
  res.json(rows.map((row) => ({ ...row, details: JSON.parse(row.details || '{}') })));
});

app.get('/api/staff/:staffId', authRequired, requirePermission('staff.view'), (req, res) => {
  const member = getBusinessStaff(fromBusiness(req), req.user.id).find(
    (row) => row.id === req.params.staffId || row.staff_member_id === req.params.staffId,
  );
  if (!member) return res.status(404).json({ message: 'Staff member not found' });
  const activity = db.prepare(
    `SELECT a.id, a.action, a.details, a.created_at FROM audit_logs a
     WHERE a.business_id = ? AND a.actor_id = ? ORDER BY a.created_at DESC, a.rowid DESC LIMIT 20`
  ).all(fromBusiness(req), member.id).map((row) => ({ ...row, details: JSON.parse(row.details || '{}') }));
  res.json({ ...member, activity });
});

app.patch('/api/staff/:staffId', authRequired, requirePermission('staff.manage'), (req, res) => {
  const parsed = z.object({
    role: z.enum(ALLOWED_ROLES).optional(), status: z.enum(['active', 'inactive']).optional(),
    branchIds: z.array(z.string().min(1)).max(100).optional(),
  }).refine((value) => Object.keys(value).length > 0).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid staff update payload', errors: parsed.error.flatten() });
  if (parsed.data.role !== undefined && !effectiveFeature(db, {
    feature: 'staff', businessId: fromBusiness(req), userId: req.user.id,
  }).enabled) {
    return res.status(403).json({
      message: 'Staff role management requires a Pro plan.',
      code: 'FEATURE_DISABLED',
      feature: 'staff',
    });
  }
  const businessId = fromBusiness(req);
  const member = db.prepare(
    `SELECT u.id, u.role, s.id AS staff_member_id FROM users u JOIN staff_members s ON s.user_id = u.id AND s.business_id = u.business_id
     WHERE (u.id = ? OR s.id = ?) AND u.business_id = ?`
  ).get(req.params.staffId, req.params.staffId, businessId);
  if (!member) return res.status(404).json({ message: 'Staff member not found' });
  if (['Owner', 'Administrator'].includes(member.role) && !['Owner', 'Administrator'].includes(req.user.role)) {
    return res.status(403).json({ message: 'Only an owner or administrator can modify an owner or administrator account.' });
  }
  if (!getBusinessStaff(businessId, req.user.id).some((row) => row.id === member.id)) {
    return res.status(404).json({ message: 'Staff member not found' });
  }
  if (parsed.data.role && ['Owner', 'Administrator', 'Manager'].includes(parsed.data.role) && !['Owner', 'Administrator'].includes(req.user.role)) {
    return res.status(403).json({ message: 'Only an owner or administrator can grant elevated staff roles.' });
  }
  if (member.id === req.user.id && parsed.data.status === 'inactive') return res.status(400).json({ message: 'You cannot deactivate your own account.' });
  if (member.id === req.user.id && parsed.data.role && parsed.data.role !== req.user.role) {
    return res.status(400).json({ message: 'You cannot change your own role.' });
  }
  if (parsed.data.branchIds) {
    const accessibleBranchIds = getAccessibleBranchIds(req.user.id, businessId);
    const requestedBranchIds = [...new Set(parsed.data.branchIds)];
    if (requestedBranchIds.length !== parsed.data.branchIds.length) {
      return res.status(400).json({ message: 'Branch assignments must be unique.' });
    }
    if (accessibleBranchIds !== null && !requestedBranchIds.length) {
      return res.status(403).json({ message: 'A branch-scoped manager cannot grant unrestricted branch access.' });
    }
    if (accessibleBranchIds !== null && requestedBranchIds.some((branchId) => !accessibleBranchIds.includes(branchId))) {
      return res.status(403).json({ message: 'You cannot assign staff to a branch outside your own access.' });
    }
    const existingBranchIds = db.prepare(
      'SELECT branch_id FROM staff_branch_assignments WHERE user_id = ? AND business_id = ?'
    ).all(member.id, businessId).map((row) => row.branch_id);
    const branchIds = accessibleBranchIds === null
      ? requestedBranchIds
      : [...new Set([
        ...existingBranchIds.filter((branchId) => !accessibleBranchIds.includes(branchId)),
        ...requestedBranchIds,
      ])];
    if (branchIds.length) {
      const activeBranches = db.prepare(
        `SELECT id FROM branches WHERE business_id = ? AND is_active = 1 AND id IN (${branchIds.map(() => '?').join(',')})`
      ).all(businessId, ...branchIds);
      if (activeBranches.length !== branchIds.length) {
        return res.status(400).json({ message: 'Every assigned branch must be active and belong to this business.' });
      }
      if (accessibleBranchIds === null && branchIds.some((branchId) => !userCanAccessBranch(req.user.id, businessId, branchId))) {
        return res.status(403).json({ message: 'You cannot assign staff to a branch outside your own access.' });
      }
    }
    parsed.data.branchIds = branchIds;
  }
  db.transaction(() => {
    if (parsed.data.role) {
      db.prepare('UPDATE users SET role = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?').run(parsed.data.role, member.id, businessId);
      db.prepare('UPDATE staff_members SET role = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND business_id = ?').run(parsed.data.role, member.id, businessId);
    }
    if (parsed.data.status) {
      db.prepare('UPDATE users SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?').run(parsed.data.status, member.id, businessId);
      db.prepare('UPDATE staff_members SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND business_id = ?').run(parsed.data.status, member.id, businessId);
    }
    if (parsed.data.role && parsed.data.role !== member.role) {
      revokeApiKeysForCreator({
        businessId, creatorId: member.id, actorId: req.user.id, reason: 'creator_role_changed',
      });
    }
    if (parsed.data.status === 'inactive') {
      revokeApiKeysForCreator({
        businessId, creatorId: member.id, actorId: req.user.id, reason: 'creator_disabled',
      });
    }
    if (parsed.data.branchIds) {
      db.prepare('DELETE FROM staff_branch_assignments WHERE user_id = ? AND business_id = ?').run(member.id, businessId);
      const assignBranch = db.prepare(
        'INSERT INTO staff_branch_assignments (business_id, user_id, branch_id) VALUES (?, ?, ?)'
      );
      for (const branchId of parsed.data.branchIds) assignBranch.run(businessId, member.id, branchId);
      db.prepare('UPDATE staff_members SET branch_scope_enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND business_id = ?')
        .run(parsed.data.branchIds.length ? 1 : 0, member.id, businessId);
    }
  })();
  recordAudit({ businessId, actorId: req.user.id, action: 'staff.updated', details: { staffId: member.id, ...parsed.data } });
  return res.json(getBusinessStaff(businessId, req.user.id).find((row) => row.id === member.id));
});

app.get('/api/staff/:staffId/sales', authRequired, requirePermission('reports.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const member = db.prepare(
    `SELECT u.id FROM users u JOIN staff_members s ON s.user_id = u.id AND s.business_id = u.business_id
     WHERE (u.id = ? OR s.id = ?) AND u.business_id = ?`
  ).get(req.params.staffId, req.params.staffId, businessId);
  if (!member) return res.status(404).json({ message: 'Staff member not found' });
  if (!getBusinessStaff(businessId, req.user.id).some((row) => row.id === member.id)) {
    return res.status(404).json({ message: 'Staff member not found' });
  }
  const orders = listOrders(businessId).filter((order) => order.cashier_id === member.id
    && (!order.branch_id || userCanAccessBranch(req.user.id, businessId, order.branch_id)));
  return res.json(orders);
});

app.get('/api/activity', authRequired, requirePermission('staff.view'), (req, res) => {
  const parsed = z.object({ limit: z.coerce.number().int().min(1).max(200).default(100), before: z.string().optional() }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid activity query' });
  res.json(db.prepare(
    `SELECT a.id, a.actor_id, u.name AS actor_name, a.action, a.details, a.created_at
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.business_id = ? AND (? IS NULL OR a.created_at < ?)
     ORDER BY a.created_at DESC, a.rowid DESC LIMIT ?`
  ).all(fromBusiness(req), parsed.data.before || null, parsed.data.before || null, parsed.data.limit)
    .map((row) => ({ ...row, details: JSON.parse(row.details || '{}') })));
});

app.get('/api/profile', authRequired, (req, res) => {
  const staff = db.prepare('SELECT branch_scope_enabled FROM staff_members WHERE user_id = ? AND business_id = ?')
    .get(req.user.id, fromBusiness(req));
  res.json({
    id: req.user.id, business_id: req.user.business_id, name: req.user.name, email: req.user.email,
    role: req.user.role, status: req.user.status, branch_scope_enabled: Boolean(staff?.branch_scope_enabled),
  });
});

function serializeDeveloperKey(row) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix || '',
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    ...(row.revoked_at ? { revokedAt: row.revoked_at } : {}),
  };
}

app.get(['/api/developer-keys', '/api/api-keys'], authRequired, requirePermission('settings.manage'), apiKeyManagementRateLimit, (req, res) => {
  const businessId = fromBusiness(req);
  const rows = db.prepare(
    `SELECT k.id AS api_key_id, k.business_id AS api_key_business_id, k.creator_id,
            k.creator_role, k.permissions_hash, k.creator_auth_version, k.expires_at,
            k.revoked_at, u.*
     FROM api_keys k JOIN users u ON u.id = k.creator_id AND u.business_id = k.business_id
     WHERE k.business_id = ? AND k.creator_id = ? AND k.revoked_at IS NULL`
  ).all(businessId, req.user.id);
  for (const key of rows) {
    const reason = key.status !== 'active' ? 'creator_disabled'
      : key.role !== key.creator_role || permissionFingerprint(key.role) !== key.permissions_hash
        ? 'creator_role_or_permissions_changed'
        : (key.auth_version ?? 0) !== key.creator_auth_version ? 'creator_credentials_changed' : null;
    if (reason) invalidateApiKeyForAuthFailure(key, reason);
  }
  const keys = db.prepare(
    `SELECT k.id, k.name, k.prefix, k.created_at, k.last_used_at, k.revoked_at
     FROM api_keys k
     WHERE k.business_id = ? AND k.creator_id = ?
     ORDER BY k.created_at DESC, k.rowid DESC`
  ).all(businessId, req.user.id);
  return res.json({ keys: keys.map(serializeDeveloperKey) });
});

app.post(['/api/developer-keys', '/api/api-keys'], authRequired, requirePermission('settings.manage'), apiKeyManagementRateLimit, (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(100) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid API key payload', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  const id = randomUUID();
  const token = `${API_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
  const prefix = token.slice(0, 17);
  const expiresAt = new Date(Date.now() + 90 * 86400000).toISOString();
  const tokenHash = createHash('sha256').update(token).digest('hex');
  db.transaction(() => {
    db.prepare(
      `INSERT INTO api_keys
       (id, business_id, creator_id, name, token_hash, creator_role, permissions_hash, creator_auth_version, expires_at, prefix)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, businessId, req.user.id, parsed.data.name, tokenHash, req.user.role,
      permissionFingerprint(req.user.role), req.user.auth_version || 0, expiresAt, prefix,
    );
    recordAudit({
      businessId, actorId: req.user.id, action: 'api_key.created',
      details: { keyId: id, name: parsed.data.name, prefix, expiresAt },
    });
  })();
  const created = db.prepare('SELECT id, name, prefix, created_at FROM api_keys WHERE id = ?').get(id);
  return res.status(201).json({
    key: { id: created.id, name: created.name, prefix: created.prefix, createdAt: created.created_at },
    secret: token,
  });
});

function revokeDeveloperKey(req, res, keyId) {
  const businessId = fromBusiness(req);
  const key = db.prepare(
    `SELECT k.id, k.business_id, k.creator_id, k.name, k.prefix,
            k.created_at, k.expires_at, k.last_used_at, k.revoked_at
     FROM api_keys k JOIN users u ON u.id = k.creator_id AND u.business_id = k.business_id
     WHERE k.id = ? AND k.business_id = ? AND k.creator_id = ?`
  ).get(keyId, businessId, req.user.id);
  if (!key) return res.status(404).json({ message: 'API key not found' });
  if (!key.revoked_at) {
    db.transaction(() => {
      db.prepare(
        `UPDATE api_keys SET revoked_at = CURRENT_TIMESTAMP, revoked_by = ?, revocation_reason = 'manual'
         WHERE id = ? AND business_id = ? AND creator_id = ? AND revoked_at IS NULL`
      ).run(req.user.id, key.id, businessId, req.user.id);
      recordAudit({
        businessId, actorId: req.user.id, action: 'api_key.revoked',
        details: { keyId: key.id },
      });
    })();
  }
  return res.json({ message: 'API key revoked' });
}

app.delete('/api/developer-keys/:id', authRequired, requirePermission('settings.manage'), apiKeyManagementRateLimit, (req, res) => {
  return revokeDeveloperKey(req, res, req.params.id);
});

app.post('/api/api-keys/:keyId/revoke', authRequired, requirePermission('settings.manage'), apiKeyManagementRateLimit, (req, res) => {
  return revokeDeveloperKey(req, res, req.params.keyId);
});

app.patch('/api/profile', authRequired, (req, res) => {
  const parsed = z.object({
    name: z.string().trim().min(2).max(160).optional(),
    email: z.string().trim().email().max(254).optional(),
    currentPassword: z.string().min(8).max(200).optional(),
    newPassword: z.string().min(8).max(200).optional(),
  }).strict().refine((value) => Object.keys(value).length > 0)
    .refine((value) => !value.newPassword || Boolean(value.currentPassword), { message: 'Current password is required to change password.' })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid profile update', errors: parsed.error.flatten() });
  const user = db.prepare('SELECT * FROM users WHERE id = ? AND business_id = ?').get(req.user.id, fromBusiness(req));
  const fields = [];
  const values = [];
  if (parsed.data.name) { fields.push('name = ?'); values.push(parsed.data.name); }
  if (parsed.data.email) {
    const email = parsed.data.email.toLowerCase();
    const duplicate = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?) AND id != ?').get(email, user.id);
    if (duplicate) return res.status(409).json({ message: 'An account with this email already exists.' });
    fields.push('email = ?'); values.push(email);
  }
  if (parsed.data.newPassword) {
    if (!bcrypt.compareSync(parsed.data.currentPassword, user.password_hash)) return res.status(400).json({ message: 'Current password is incorrect.' });
    fields.push('password_hash = ?'); values.push(bcrypt.hashSync(parsed.data.newPassword, 10));
    fields.push('auth_version = auth_version + 1');
  }
  if (fields.length) db.prepare(`UPDATE users SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?`)
    .run(...values, user.id, fromBusiness(req));
  recordAudit({ businessId: fromBusiness(req), actorId: req.user.id, action: 'profile.updated', details: { passwordChanged: Boolean(parsed.data.newPassword) } });
  const updated = db.prepare('SELECT id, business_id, name, email, role, status FROM users WHERE id = ?').get(user.id);
  res.json(updated);
});

// Receipts are read-only records. Receipt layout settings are business-scoped.
app.get('/api/receipts/:receiptId', authRequired, requirePermission('orders.view'), (req, res) => {
  const receipt = getReceiptDetails(req.params.receiptId, fromBusiness(req));
  if (!receipt) return res.status(404).json({ message: 'Receipt not found' });
  res.json(receipt);
});

app.get('/api/notifications', authRequired, (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const businessId = fromBusiness(req);
  const notifications = db.prepare(
    `SELECT id, category, type, title, message, resource_type, resource_id,
            read_at, created_at
     FROM notifications
     WHERE business_id = ? AND user_id = ? AND dismissed_at IS NULL
     ORDER BY created_at DESC, rowid DESC LIMIT ?`
  ).all(businessId, req.user.id, limit);
  const unreadCount = db.prepare(
    `SELECT COUNT(*) AS count FROM notifications
     WHERE business_id = ? AND user_id = ? AND dismissed_at IS NULL AND read_at IS NULL`
  ).get(businessId, req.user.id).count;
  return res.json({ notifications, unreadCount });
});

app.patch('/api/notifications/:notificationId', authRequired, (req, res) => {
  const parsed = z.object({ action: z.enum(['read', 'dismiss']) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Choose read or dismiss for this notification.' });
  const businessId = fromBusiness(req);
  const notification = db.prepare(
    'SELECT id FROM notifications WHERE id = ? AND business_id = ? AND user_id = ? AND dismissed_at IS NULL'
  ).get(req.params.notificationId, businessId, req.user.id);
  if (!notification) return res.status(404).json({ message: 'Notification not found.' });
  if (parsed.data.action === 'read') {
    db.prepare('UPDATE notifications SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP) WHERE id = ?')
      .run(notification.id);
  } else {
    db.prepare('UPDATE notifications SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP), dismissed_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(notification.id);
  }
  return res.json({ id: notification.id, action: parsed.data.action });
});

app.post('/api/notifications/read-all', authRequired, (req, res) => {
  const result = db.prepare(
    `UPDATE notifications SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
     WHERE business_id = ? AND user_id = ? AND dismissed_at IS NULL AND read_at IS NULL`
  ).run(fromBusiness(req), req.user.id);
  return res.json({ updated: result.changes });
});

app.get('/api/settings/receipt', authRequired, requirePermission('settings.manage'), (req, res) => {
  const businessId = fromBusiness(req);
  let settings = db.prepare('SELECT * FROM receipt_settings WHERE business_id = ?').get(businessId);
  if (!settings) {
    const business = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId);
    settings = { business_id: businessId, business_name: business.name, address: '', phone: business.phone || '', email: business.email || '', header: '', footer: '', show_tax: 1 };
  }
  res.json(settings);
});

app.put('/api/settings/receipt', authRequired, requirePermission('settings.manage'), (req, res) => {
  const parsed = z.object({
    businessName: z.string().trim().min(2).max(160), address: z.string().max(500).default(''),
    phone: z.string().max(40).default(''), email: z.union([z.string().email(), z.literal('')]).default(''),
    header: z.string().max(1000).default(''), footer: z.string().max(1000).default(''), showTax: z.boolean().default(true),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid receipt settings', errors: parsed.error.flatten() });
  const b = parsed.data; const businessId = fromBusiness(req);
  db.prepare(
    `INSERT INTO receipt_settings (business_id, business_name, address, phone, email, header, footer, show_tax)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(business_id) DO UPDATE SET
     business_name=excluded.business_name, address=excluded.address, phone=excluded.phone, email=excluded.email,
     header=excluded.header, footer=excluded.footer, show_tax=excluded.show_tax, updated_at=CURRENT_TIMESTAMP`
  ).run(businessId, b.businessName, b.address, b.phone, b.email, b.header, b.footer, b.showTax ? 1 : 0);
  res.json(db.prepare('SELECT * FROM receipt_settings WHERE business_id = ?').get(businessId));
});

// Business profile and small, namespaced settings (tax, discounts, notifications, etc).
app.get('/api/business', authRequired, requirePermission('settings.manage'), (req, res) => {
  const business = db.prepare(
    'SELECT id, name, email, phone, address, currency, timezone, logo_data_url, created_at, updated_at FROM businesses WHERE id = ?'
  ).get(fromBusiness(req));
  const { logo_data_url: logoDataUrl, ...profile } = business;
  return res.json({ ...profile, logoDataUrl: logoDataUrl || null });
});

app.post('/api/business/subscription/free-tier', authRequired, (req, res) => {
  if (req.user.role !== 'Owner') {
    return res.status(403).json({ code: 'OWNER_REQUIRED', message: 'Only the business owner can change the workspace plan.' });
  }
  const businessId = fromBusiness(req);
  const changed = db.transaction(() => {
    const now = Math.floor(Date.now() / 1000);
    db.prepare(`
      UPDATE subscription_purchases SET status='expired',updated_at=CURRENT_TIMESTAMP
      WHERE business_id=? AND status='pending' AND checkout_expires_at IS NOT NULL
        AND checkout_expires_at<=?
    `).run(businessId, now);
    const pending = db.prepare(
      "SELECT id FROM subscription_purchases WHERE business_id=? AND status='pending' LIMIT 1"
    ).get(businessId);
    if (pending) return { pending: true };
    const subscription = db.prepare(
      'SELECT plan_id,status FROM business_subscriptions WHERE business_id=?'
    ).get(businessId);
    if (!subscription) return { missing: true };
    if (subscription.plan_id === 'free' && subscription.status === 'active') return { changed: false };
    db.prepare(`
      UPDATE business_subscriptions
      SET plan_id='free',status='active',assignment_source='free',assigned_by=NULL,updated_at=CURRENT_TIMESTAMP
      WHERE business_id=?
    `).run(businessId);
    return { changed: true };
  }).immediate();
  if (changed.pending) {
    return res.status(409).json({
      code: 'SUBSCRIPTION_CHECKOUT_PENDING',
      message: 'A plan payment is still pending. Complete it or wait for the hosted checkout to expire before switching plans.',
    });
  }
  if (changed.missing) return res.status(404).json({ message: 'Subscription not found.' });
  if (changed.changed) {
    recordAudit({
      businessId,
      actorId: req.user.id,
      action: 'subscription.free_tier.activated',
      details: { planId: 'free' },
    });
  }
  return res.json({ planId: 'free', status: 'active' });
});

app.post('/api/business/subscription/checkout', authRequired, async (req, res) => {
  if (req.user.role !== 'Owner') {
    return res.status(403).json({ code: 'OWNER_REQUIRED', message: 'Only the business owner can purchase a plan.' });
  }

  const parsed = z.object({
    planId: z.enum(['basic', 'pro', 'business']),
    billingCycle: z.enum(['monthly', 'annual']).default('monthly'),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ code: 'INVALID_PLAN_CHECKOUT', message: 'A valid plan and billing cycle are required.' });

  const businessId = fromBusiness(req);
  const current = db.prepare(
    'SELECT plan_id,status FROM business_subscriptions WHERE business_id = ?'
  ).get(businessId);
  if (current?.plan_id === parsed.data.planId && current.status === 'active') {
    return res.status(409).json({ code: 'PLAN_ALREADY_ACTIVE', message: 'This plan is already active on your workspace.' });
  }

  const plan = PLAN_CATALOG.find((item) => item.id === parsed.data.planId);
  if (!plan) return res.status(400).json({ code: 'INVALID_PLAN', message: 'The requested plan is unavailable.' });

  const monthlyAmount = plan.price * 100;
  const amount = parsed.data.billingCycle === 'annual' ? Math.round(monthlyAmount * 12 * 0.8) : monthlyAmount;
  const readiness = getSubscriptionCheckoutReadiness();
  const configuration = getBachsConfiguration();
  if (!readiness.available) {
    const notConfigured = !configuration.configured;
    return res.status(503).json({
      code: notConfigured ? 'BACHS_NOT_CONFIGURED' : 'BACHS_COLLECTION_NOT_READY',
      message: notConfigured
        ? 'Plan payment is unavailable because Bachs is not configured on this server.'
        : 'Plan payment is unavailable until Bachs checkout setup is complete.',
      blockers: readiness.blockers,
    });
  }

  let purchase = db.prepare(
    `SELECT * FROM subscription_purchases
     WHERE business_id=? AND status='pending'
     ORDER BY created_at DESC LIMIT 1`
  ).get(businessId);
  if (purchase) {
    if (purchase.plan_id !== plan.id || purchase.billing_cycle !== parsed.data.billingCycle) {
      return res.status(409).json({
        code: 'SUBSCRIPTION_CHECKOUT_PENDING',
        message: 'A plan checkout is already pending. Complete or wait for it to expire before choosing another plan.',
      });
    }
    if (purchase.checkout_url
      && (!purchase.checkout_expires_at || purchase.checkout_expires_at > Math.floor(Date.now() / 1000))) {
      return res.json({
        checkoutUrl: purchase.checkout_url,
        purchaseId: purchase.id,
        reference: purchase.external_reference,
        amount: formatMoney(purchase.amount),
        currency: purchase.currency,
        status: 'pending',
      });
    }
    if (purchase.checkout_expires_at && purchase.checkout_expires_at <= Math.floor(Date.now() / 1000)) {
      db.prepare(
        `UPDATE subscription_purchases SET status='expired',updated_at=CURRENT_TIMESTAMP
         WHERE id=? AND status='pending'`
      ).run(purchase.id);
      purchase = null;
    }
  }

  if (!purchase) {
    purchase = db.transaction(() => {
      let pending = db.prepare(
        `SELECT * FROM subscription_purchases
         WHERE business_id=? AND status='pending' LIMIT 1`
      ).get(businessId);
      if (!pending) {
        const newPurchase = {
          id: randomUUID(),
          external_reference: `SUB-${randomBytes(8).toString('hex').toUpperCase()}`,
          amount,
          currency: 'USD',
        };
        db.prepare(`
          INSERT INTO subscription_purchases
            (id,business_id,plan_id,billing_cycle,amount,currency,status,provider,external_reference)
          VALUES (?,?,?,?,?,?,'pending','bachs',?)
        `).run(newPurchase.id, businessId, plan.id, parsed.data.billingCycle, amount, newPurchase.currency, newPurchase.external_reference);
        pending = db.prepare(
          `SELECT * FROM subscription_purchases
           WHERE business_id=? AND status='pending' LIMIT 1`
        ).get(businessId);
      }
      return pending;
    }).immediate();
    if (purchase.plan_id !== plan.id || purchase.billing_cycle !== parsed.data.billingCycle) {
      return res.status(409).json({
        code: 'SUBSCRIPTION_CHECKOUT_PENDING',
        message: 'A plan checkout is already pending. Complete or wait for it to expire before choosing another plan.',
      });
    }
  }

  try {
    const appUrl = getPublicAppUrl();
    const body = {
      pricing: {
        amount: formatMinorUnitAmount(purchase.amount),
        currency: purchase.currency,
      },
      reference: purchase.external_reference,
      metadata: {
        posimara_subscription_purchase_id: purchase.id,
        posimara_business_id: businessId,
        posimara_plan_id: plan.id,
        posimara_billing_cycle: parsed.data.billingCycle,
      },
      success_url: `${appUrl}/subscription?payment=success&reference=${encodeURIComponent(purchase.external_reference)}`,
      cancel_url: `${appUrl}/subscription?payment=cancelled&reference=${encodeURIComponent(purchase.external_reference)}`,
    };

    const response = await bachsRequest(configuration, 'POST', '/v1/checkout-sessions', body, {
      idempotencyKey: `bachs-subscription-${purchase.id}`,
    });
    const data = response?.data && typeof response.data === 'object' ? response.data : response;
    const checkoutId = data?.checkout_id;
    const checkoutUrl = data?.checkout_url;
    const expiresAtMs = typeof data?.expires_at === 'string' ? Date.parse(data.expires_at) : NaN;
    const checkoutExpiresAt = Number.isFinite(expiresAtMs) ? Math.floor(expiresAtMs / 1000) : null;
    let parsedUrl;
    try { parsedUrl = new URL(checkoutUrl); } catch { parsedUrl = null; }
    if (typeof checkoutId !== 'string' || !parsedUrl || parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password) {
      return res.status(502).json({ code: 'BACHS_INVALID_CHECKOUT_RESPONSE', message: 'Bachs did not return a valid hosted checkout.' });
    }

    db.prepare(`
      UPDATE subscription_purchases
      SET checkout_id=?,checkout_url=?,checkout_expires_at=?,updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND business_id=? AND status='pending'
    `).run(checkoutId, parsedUrl.toString(), checkoutExpiresAt, purchase.id, businessId);

    recordAudit({
      businessId,
      actorId: req.user.id,
      action: 'subscription.checkout.created',
      details: { purchaseId: purchase.id, planId: plan.id, billingCycle: parsed.data.billingCycle, amount: purchase.amount, reference: purchase.external_reference },
    });

    return res.json({
      checkoutUrl: parsedUrl.toString(),
      purchaseId: purchase.id,
      reference: purchase.external_reference,
      amount: formatMoney(purchase.amount),
      currency: purchase.currency,
      status: 'pending',
    });
  } catch (error) {
    return res.status(502).json({
      code: sanitizeBachsError(error),
      message: 'Bachs checkout could not be created. No payment was taken.',
      ...(error?.requestId ? { requestId: error.requestId } : {}),
    });
  }
});

app.get('/api/business/subscription/checkout-readiness', authRequired, (req, res) => {
  const readiness = getSubscriptionCheckoutReadiness();
  return res.json({
    ...readiness,
    message: readiness.available
      ? 'Secure plan checkout is ready.'
      : 'Plan checkout is not ready. Complete the listed payment setup requirements.',
  });
});

app.get('/api/business/subscription', authRequired, (req, res) => {
  try {
    const businessId = fromBusiness(req);
    const subscription = db.prepare(
      `SELECT s.business_id AS businessId,s.plan_id AS planId,s.status,
              s.updated_at AS updatedAt,p.name AS planName,p.price,p.currency,p.billing_interval,
              p.limits_json,p.features_json
       FROM business_subscriptions s JOIN plan_catalog p ON p.id=s.plan_id
       WHERE s.business_id=?`
    ).get(businessId);

    if (!subscription) {
      const fallbackPlan = PLAN_CATALOG.find((plan) => plan.id === 'free') || PLAN_CATALOG[0];
      return res.json({
        businessId,
        planId: fallbackPlan?.id || 'free',
        status: 'active',
        updatedAt: null,
        plan: fallbackPlan ? {
          id: fallbackPlan.id,
          name: fallbackPlan.name,
          price: fallbackPlan.price,
          currency: fallbackPlan.currency,
          interval: fallbackPlan.interval,
          limits: fallbackPlan.limits,
          features: fallbackPlan.features,
        } : null,
      });
    }

    let limits;
    let features;
    try { limits = JSON.parse(subscription.limits_json); } catch { limits = {}; }
    try { features = JSON.parse(subscription.features_json); } catch { features = []; }

    return res.json({
      businessId: subscription.businessId,
      planId: subscription.planId,
      status: subscription.status,
      updatedAt: subscription.updatedAt,
      plan: {
        id: subscription.planId,
        name: subscription.planName,
        price: subscription.price,
        currency: subscription.currency,
        interval: subscription.billing_interval,
        limits,
        features,
      },
    });
  } catch (error) {
    console.error('Subscription lookup failed:', error?.message || error);
    return res.status(500).json({ message: 'Subscription details could not be loaded.' });
  }
});

app.get('/api/business/subscription/purchases/:reference', authRequired, (req, res) => {
  const reference = String(req.params.reference || '');
  if (!/^SUB-[A-F0-9]{16}$/.test(reference)) {
    return res.status(400).json({ code: 'INVALID_SUBSCRIPTION_REFERENCE', message: 'A valid payment reference is required.' });
  }
  const purchase = db.prepare(`
    SELECT plan_id,status,amount,currency,billing_cycle
    FROM subscription_purchases WHERE business_id=? AND external_reference=?
  `).get(fromBusiness(req), reference);
  if (!purchase) return res.status(404).json({ message: 'Plan purchase was not found.' });
  return res.json({
    planId: purchase.plan_id,
    status: purchase.status,
    amount: formatMoney(purchase.amount),
    currency: purchase.currency,
    billingCycle: purchase.billing_cycle,
  });
});

app.patch('/api/business', authRequired, requirePermission('settings.manage'), (req, res) => {
  const parsed = z.object({
    name: z.string().trim().min(2).max(160).optional(),
    email: z.union([z.string().email(), z.literal('')]).optional(),
    phone: z.string().max(40).optional(),
    address: z.string().trim().max(500).optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    timezone: z.string().min(1).max(80).optional(),
  }).refine((value) => Object.keys(value).length > 0).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid business profile', errors: parsed.error.flatten() });
  if (parsed.data.timezone) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: parsed.data.timezone });
    } catch {
      return res.status(400).json({ message: 'Invalid business timezone.' });
    }
  }
  const businessId = fromBusiness(req);
  const fields = Object.entries(parsed.data);
  db.prepare(`UPDATE businesses SET ${fields.map(([key]) => `${key} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .run(...fields.map(([, value]) => value), businessId);
  recordAudit({ businessId, actorId: req.user.id, action: 'business.updated', details: { fields: fields.map(([key]) => key) } });
  createBusinessNotifications({
    businessId, category: 'system', type: 'business_profile_updated',
    title: 'Business profile updated',
    message: `Business settings changed: ${fields.map(([key]) => key).join(', ')}.`,
    dedupeKey: `business-profile:${randomUUID()}`,
  });
  const business = db.prepare(
    'SELECT id, name, email, phone, address, currency, timezone, logo_data_url, created_at, updated_at FROM businesses WHERE id = ?'
  ).get(businessId);
  const { logo_data_url: logoDataUrl, ...profile } = business;
  return res.json({ ...profile, logoDataUrl: logoDataUrl || null });
});

app.put('/api/business/logo', authRequired, requirePermission('settings.manage'), (req, res) => {
  const parsed = z.object({ dataUrl: z.string().max(700000).nullable() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Upload a PNG, JPEG, or WebP logo up to 512 KB.' });
  let dataUrl = parsed.data.dataUrl;
  if (dataUrl !== null) {
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
    if (!match) return res.status(400).json({ message: 'Logo must be a PNG, JPEG, or WebP image.' });
    const bytes = Buffer.from(match[2], 'base64');
    const isPng = match[1] === 'png' && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const isJpeg = match[1] === 'jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
    const isWebp = match[1] === 'webp' && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (bytes.length > 512 * 1024 || bytes.length === 0 || bytes.toString('base64') !== match[2]
      || !(isPng || isJpeg || isWebp)) {
      return res.status(400).json({ message: 'Logo image is invalid or exceeds the 512 KB limit.' });
    }
    dataUrl = `data:image/${match[1]};base64,${match[2]}`;
  }
  const businessId = fromBusiness(req);
  db.prepare('UPDATE businesses SET logo_data_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(dataUrl, businessId);
  recordAudit({ businessId, actorId: req.user.id, action: 'business.logo_updated', details: { removed: dataUrl === null } });
  return res.json({ logoDataUrl: dataUrl });
});

app.get('/api/settings', authRequired, requirePermission('settings.manage'), (req, res) => {
  const rows = db.prepare('SELECT setting_key, setting_value, updated_at FROM business_settings WHERE business_id = ? ORDER BY setting_key').all(fromBusiness(req));
  res.json(Object.fromEntries(rows.map((row) => [row.setting_key, JSON.parse(row.setting_value)])));
});

app.get('/api/settings/workspace', authRequired, requirePermission('products.view'), (req, res) => {
  try {
    return res.json(getBusinessSetting(fromBusiness(req), 'workspace', workspaceSettingsSchema, DEFAULT_WORKSPACE_SETTINGS));
  } catch (error) {
    return res.status(409).json({ code: 'INVALID_WORKSPACE_SETTINGS', message: error.message });
  }
});

app.put('/api/settings/workspace', authRequired, requirePermission('settings.manage'), (req, res) => {
  const parsed = workspaceSettingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid workspace preferences.', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  db.prepare(
    `INSERT INTO business_settings (business_id, setting_key, setting_value) VALUES (?, 'workspace', ?)
     ON CONFLICT(business_id, setting_key) DO UPDATE SET setting_value=excluded.setting_value, updated_at=CURRENT_TIMESTAMP`
  ).run(businessId, JSON.stringify(parsed.data));
  recordAudit({ businessId, actorId: req.user.id, action: 'workspace_settings.updated', details: parsed.data });
  return res.json(parsed.data);
});

app.get('/api/settings/discounts', authRequired, requirePermission('settings.manage'), (req, res) => {
  try {
    return res.json(getBusinessSetting(fromBusiness(req), 'discounts', discountPolicySchema, DEFAULT_DISCOUNT_POLICY));
  } catch (error) {
    return res.status(409).json({ code: 'INVALID_DISCOUNT_POLICY', message: error.message });
  }
});

app.put('/api/settings/discounts', authRequired, requirePermission('settings.manage'), (req, res) => {
  const parsed = discountPolicySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid discount policy.', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  db.prepare(
    `INSERT INTO business_settings (business_id, setting_key, setting_value) VALUES (?, 'discounts', ?)
     ON CONFLICT(business_id, setting_key) DO UPDATE SET setting_value=excluded.setting_value, updated_at=CURRENT_TIMESTAMP`
  ).run(businessId, JSON.stringify(parsed.data));
  recordAudit({ businessId, actorId: req.user.id, action: 'discount_policy.updated', details: parsed.data });
  return res.json(parsed.data);
});

app.get('/api/settings/notifications', authRequired, requirePermission('settings.manage'), (req, res) => {
  try {
    return res.json(getNotificationPreferences(fromBusiness(req)));
  } catch (error) {
    return res.status(409).json({ code: 'INVALID_NOTIFICATION_PREFERENCES', message: error.message });
  }
});

app.put('/api/settings/notifications', authRequired, requirePermission('settings.manage'), (req, res) => {
  const parsed = notificationPreferencesSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid notification preferences.', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  db.prepare(
    `INSERT INTO business_settings (business_id, setting_key, setting_value) VALUES (?, 'notifications', ?)
     ON CONFLICT(business_id, setting_key) DO UPDATE SET setting_value=excluded.setting_value, updated_at=CURRENT_TIMESTAMP`
  ).run(businessId, JSON.stringify(parsed.data));
  recordAudit({ businessId, actorId: req.user.id, action: 'notification_preferences.updated', details: parsed.data });
  return res.json(parsed.data);
});

app.get('/api/settings/payment-methods', authRequired, requirePermission('settings.manage'), (req, res) => {
  try {
    return res.json(getPaymentMethodSettings(fromBusiness(req)));
  } catch (error) {
    return res.status(409).json({ code: 'INVALID_PAYMENT_METHOD_CONFIGURATION', message: error.message });
  }
});

app.put('/api/settings/payment-methods', authRequired, requirePermission('settings.manage'), (req, res) => {
  const parsed = paymentMethodsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      code: 'INVALID_PAYMENT_METHOD_CONFIGURATION',
      message: 'Choose at least one supported payment method.',
      errors: parsed.error.flatten(),
    });
  }
  const businessId = fromBusiness(req);
  db.prepare(
    `INSERT INTO business_settings (business_id,setting_key,setting_value)
     VALUES (?,'payment_methods',?)
     ON CONFLICT(business_id,setting_key) DO UPDATE SET
       setting_value=excluded.setting_value,updated_at=CURRENT_TIMESTAMP`
  ).run(businessId, JSON.stringify(parsed.data));
  recordAudit({
    businessId, actorId: req.user.id, action: 'payment_methods.updated',
    details: { enabled: Object.entries(parsed.data).filter(([, enabled]) => enabled).map(([method]) => method) },
  });
  return res.json(parsed.data);
});

app.get('/api/settings/bank-accounts', authRequired, requirePermission('settings.manage'), (req, res) => {
  const rows = db.prepare(
    `SELECT id, bank_name, account_name, account_number_encrypted, account_number_last4, currency, is_active, created_at
     FROM business_bank_accounts WHERE business_id = ? ORDER BY created_at DESC`
  ).all(fromBusiness(req));
  try {
    const accounts = rows.map((row) => {
      const details = decryptIntegrationCredentials(row.account_number_encrypted);
      return {
        id: row.id,
        bankName: row.bank_name,
        accountName: row.account_name,
        accountNumber: details.accountNumber,
        accountNumberLast4: row.account_number_last4,
        currency: row.currency,
        isActive: Boolean(row.is_active),
        createdAt: row.created_at,
      };
    });
    return res.json(accounts);
  } catch (error) {
    if (error.code === 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED') {
      return res.status(503).json({ code: error.code, message: 'Configure the backend encryption key to access saved bank accounts.' });
    }
    throw error;
  }
});

app.post('/api/settings/bank-accounts', authRequired, requirePermission('settings.manage'), (req, res) => {
  const parsed = z.object({
    bankName: z.string().trim().min(2).max(100),
    accountName: z.string().trim().min(2).max(160),
    accountNumber: z.string().trim().regex(/^\d{6,34}$/),
    currency: z.string().regex(/^[A-Z]{3}$/).default('NGN'),
  }).strict().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Enter a bank, account holder, valid account number, and ISO currency code.', errors: parsed.error.flatten() });
  }
  const businessId = fromBusiness(req);
  const id = randomUUID();
  const { bankName, accountName, accountNumber, currency } = parsed.data;
  let encrypted;
  try {
    encrypted = encryptIntegrationCredentials({ accountNumber });
  } catch (error) {
    if (error.code === 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED') {
      return res.status(503).json({ code: error.code, message: 'Configure the backend encryption key before saving bank accounts.' });
    }
    throw error;
  }
  db.prepare(
    `INSERT INTO business_bank_accounts
      (id, business_id, bank_name, account_name, account_number_encrypted, account_number_last4, currency)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, businessId, bankName, accountName, encrypted, accountNumber.slice(-4), currency);
  recordAudit({
    businessId, actorId: req.user.id, action: 'payment_transfer_destination.created',
    details: { id, bankName, currency, accountNumberLast4: accountNumber.slice(-4) },
  });
  return res.status(201).json({
    id, bankName, accountName, accountNumber, accountNumberLast4: accountNumber.slice(-4),
    currency, isActive: true,
  });
});

app.delete('/api/settings/bank-accounts/:id', authRequired, requirePermission('settings.manage'), (req, res) => {
  const result = db.prepare('DELETE FROM business_bank_accounts WHERE id = ? AND business_id = ?')
    .run(req.params.id, fromBusiness(req));
  if (!result.changes) return res.status(404).json({ message: 'Bank transfer destination not found.' });
  recordAudit({
    businessId: fromBusiness(req), actorId: req.user.id, action: 'payment_transfer_destination.deleted',
    details: { id: req.params.id },
  });
  return res.status(204).end();
});

app.get('/api/payments/transfer-destinations', authRequired, requirePermission('payments.view'), (req, res) => {
  const paymentMethods = getPaymentMethodSettings(fromBusiness(req));
  if (!paymentMethods.transfer) return res.json([]);
  const rows = db.prepare(
    `SELECT id, bank_name, account_name, account_number_encrypted, account_number_last4, currency
     FROM business_bank_accounts WHERE business_id = ? AND is_active = 1 ORDER BY created_at`
  ).all(fromBusiness(req));
  try {
    const destinations = rows.map((row) => ({
      id: row.id,
      bankName: row.bank_name,
      accountName: row.account_name,
      accountNumber: decryptIntegrationCredentials(row.account_number_encrypted).accountNumber,
      accountNumberLast4: row.account_number_last4,
      currency: row.currency,
    }));
    return res.json(destinations);
  } catch (error) {
    if (error.code === 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED') {
      return res.status(503).json({ code: error.code, message: 'Configure the backend encryption key to access bank transfer details.' });
    }
    throw error;
  }
});

app.get('/api/settings/:key', authRequired, requirePermission('settings.manage'), (req, res) => {
  const key = req.params.key;
  if (!/^[a-z][a-z0-9_-]{1,39}$/.test(key) || ['security', 'credentials', 'secrets'].includes(key)) {
    return res.status(400).json({ message: 'Invalid or reserved settings key.' });
  }
  const row = db.prepare('SELECT setting_value FROM business_settings WHERE business_id = ? AND setting_key = ?').get(fromBusiness(req), key);
  res.json({ key, value: row ? JSON.parse(row.setting_value) : null });
});

app.put('/api/settings/:key', authRequired, requirePermission('settings.manage'), (req, res) => {
  const key = req.params.key;
  if (!/^[a-z][a-z0-9_-]{1,39}$/.test(key) || ['security', 'credentials', 'secrets'].includes(key)) {
    return res.status(400).json({ message: 'Invalid or reserved settings key.' });
  }
  if (!req.body || !Object.hasOwn(req.body, 'value')) return res.status(400).json({ message: 'Expected a JSON value.' });
  const parsed = z.object({ value: z.unknown() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Expected a JSON value.' });
  if (key === 'tax' && !taxPolicySchema.safeParse(parsed.data.value).success) {
    return res.status(400).json({
      code: 'INVALID_TAX_CONFIGURATION',
      message: 'Tax settings require enabled, a 0-100 rate, exclusive/inclusive mode, and a label.',
    });
  }
  let settingValue = parsed.data.value;
  // The supported tax policy shape is { enabled, rate, mode, label }; values are always server-validated.
  if (key === 'tax') {
    const tax = taxPolicySchema.safeParse(settingValue);
    if (!tax.success) return res.status(400).json({ message: 'Invalid tax policy.', errors: tax.error.flatten() });
    settingValue = tax.data;
  }
  const value = JSON.stringify(settingValue);
  if (value.length > 10000) return res.status(413).json({ message: 'Setting value is too large.' });
  db.prepare(
    `INSERT INTO business_settings (business_id, setting_key, setting_value) VALUES (?, ?, ?)
     ON CONFLICT(business_id, setting_key) DO UPDATE SET setting_value=excluded.setting_value, updated_at=CURRENT_TIMESTAMP`
  ).run(fromBusiness(req), key, value);
  recordAudit({ businessId: fromBusiness(req), actorId: req.user.id, action: 'setting.updated', details: { key } });
  res.json({ key, value: settingValue });
});

// Reporting and expenses. Monetary amounts are exposed in major currency units.
app.get('/api/expenses', authRequired, requirePermission('expenses.view'), (req, res) => {
  const rows = db.prepare(
    `SELECT e.*, b.name AS branch_name, u.name AS created_by_name FROM expenses e
     LEFT JOIN branches b ON b.id = e.branch_id LEFT JOIN users u ON u.id = e.created_by
     WHERE e.business_id = ? ORDER BY e.expense_date DESC, e.created_at DESC LIMIT 500`
  ).all(fromBusiness(req));
  res.json(rows.map((expense) => ({ ...expense, amount: formatMoney(expense.amount) })));
});

app.post('/api/expenses', authRequired, requirePermission('expenses.manage'), (req, res) => {
  const parsed = z.object({
    description: z.string().trim().min(2).max(200), category: z.string().trim().min(2).max(80),
    amount: z.number().finite().positive().max(1000000000),
    expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
      const parsedDate = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === value;
    }).default(new Date().toISOString().slice(0, 10)),
    branchId: z.string().nullable().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid expense payload', errors: parsed.error.flatten() });
  const businessId = fromBusiness(req);
  if (parsed.data.branchId && !db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?').get(parsed.data.branchId, businessId)) {
    return res.status(404).json({ message: 'Branch not found' });
  }
  const id = randomUUID(); const e = parsed.data;
  db.prepare('INSERT INTO expenses (id, business_id, branch_id, created_by, description, category, amount, expense_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, businessId, e.branchId || null, req.user.id, e.description, e.category, toCents(e.amount), e.expenseDate);
  recordAudit({ businessId, actorId: req.user.id, action: 'expense.created', details: { expenseId: id, amount: toCents(e.amount) } });
  return res.status(201).json({ id, business_id: businessId, ...e });
});

app.get('/api/reports/expenses', authRequired, requirePermission('reports.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const branchScope = reportBranchScope(req.user.id, businessId, 'e.branch_id');
  const rows = db.prepare(
    `SELECT expense_date AS day, category, SUM(amount) AS total, COUNT(*) AS count
     FROM expenses e WHERE e.business_id = ? AND ${branchScope.sql}
     GROUP BY expense_date, category ORDER BY day DESC LIMIT 500`
  ).all(businessId, ...branchScope.params);
  res.json(rows.map((row) => ({ ...row, total: formatMoney(row.total) })));
});

app.get(['/api/reports/products', '/api/reports/best-selling-products', '/api/reports/best-sellers'], authRequired, requirePermission('reports.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const branchScope = reportBranchScope(req.user.id, businessId, 'o.branch_id');
  const rows = db.prepare(
    `SELECT p.id AS product_id, p.name,
            COALESCE(SUM(CASE WHEN o.id IS NOT NULL AND o.payment_status IN ('paid','partially_refunded','refunded') THEN oi.quantity ELSE 0 END), 0) AS sold_count,
            COALESCE(SUM(CASE WHEN o.id IS NOT NULL AND o.payment_status IN ('paid','partially_refunded','refunded') THEN oi.total ELSE 0 END), 0) AS revenue
     FROM products p LEFT JOIN order_items oi ON oi.product_id = p.id
     LEFT JOIN orders o ON o.id = oi.order_id AND o.business_id = p.business_id AND ${branchScope.sql}
     WHERE p.business_id = ? GROUP BY p.id ORDER BY sold_count DESC LIMIT 100`
  ).all(...branchScope.params, businessId);
  res.json(rows.map((row) => ({ ...row, revenue: formatMoney(row.revenue) })));
});

app.get('/api/reports/inventory', authRequired, requirePermission('reports.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const branchScope = reportBranchScope(req.user.id, businessId, 'i.branch_id');
  res.json(db.prepare(
    `SELECT i.product_id, p.name, i.branch_id, b.name AS branch_name, i.quantity, i.reserved, p.min_stock
     FROM inventory i JOIN products p ON p.id = i.product_id LEFT JOIN branches b ON b.id = i.branch_id
     WHERE i.business_id = ? AND ${branchScope.sql} ORDER BY (i.quantity <= p.min_stock) DESC, p.name`
  ).all(businessId, ...branchScope.params));
});

app.get('/api/reports/payments', authRequired, requirePermission('reports.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const branchScope = reportBranchScope(req.user.id, businessId, 'o.branch_id');
  res.json(db.prepare(
    `SELECT method, provider, status, COUNT(*) AS count, SUM(amount) AS total
     FROM payments p JOIN orders o ON o.id = p.order_id AND o.business_id = p.business_id
     WHERE p.business_id = ? AND ${branchScope.sql}
     GROUP BY method, provider, status ORDER BY method, status`
  ).all(businessId, ...branchScope.params).map((row) => ({ ...row, total: formatMoney(row.total) })));
});

app.get(['/api/reports/branches', '/api/reports/branch-performance'], authRequired, requirePermission('reports.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const branchScope = reportBranchScope(req.user.id, businessId, 'b.id');
  res.json(db.prepare(
    `SELECT b.id AS branch_id, b.name, COUNT(o.id) AS order_count, COALESCE(SUM(o.total),0) AS sales
     FROM branches b LEFT JOIN orders o ON o.branch_id = b.id AND o.business_id = b.business_id
       AND o.payment_status IN ('paid','partially_refunded','refunded')
     WHERE b.business_id = ? AND ${branchScope.sql} GROUP BY b.id ORDER BY sales DESC`
  ).all(businessId, ...branchScope.params).map((row) => ({ ...row, sales: formatMoney(row.sales) })));
});

app.get(['/api/reports/profit-and-loss', '/api/reports/profit-loss'], authRequired, requirePermission('reports.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const orderScope = reportBranchScope(req.user.id, businessId, 'o.branch_id');
  const refundScope = reportBranchScope(req.user.id, businessId, 'o.branch_id');
  const expenseScope = reportBranchScope(req.user.id, businessId, 'e.branch_id');
  const revenue = db.prepare(`SELECT COALESCE(SUM(total),0) AS amount FROM orders
    o WHERE o.business_id = ? AND o.payment_status IN ('paid','partially_refunded','refunded')
      AND ${orderScope.sql}`).get(businessId, ...orderScope.params).amount;
  const grossCostOfGoods = db.prepare(`SELECT COALESCE(SUM(oi.quantity * COALESCE(oi.unit_cost, p.cost_price)),0) AS amount
    FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN products p ON p.id = oi.product_id
    WHERE o.business_id = ? AND o.payment_status IN ('paid','partially_refunded','refunded')
      AND ${orderScope.sql}`).get(businessId, ...orderScope.params).amount;
  const scopedRefunds = db.prepare(
    `SELECT COALESCE(SUM(r.amount),0) AS amount FROM refunds r JOIN orders o ON o.id = r.order_id
     WHERE r.business_id = ? AND r.status = 'approved' AND ${refundScope.sql}`
  ).get(businessId, ...refundScope.params).amount;
  const returnedCost = db.prepare(
    `SELECT COALESCE(SUM(ri.quantity * COALESCE(oi.unit_cost, p.cost_price)),0) AS amount
     FROM refunds r JOIN orders o ON o.id = r.order_id
     JOIN refund_items ri ON ri.refund_id = r.id AND ri.restock = 1
     JOIN order_items oi ON oi.order_id = o.id AND oi.product_id = ri.product_id
     JOIN products p ON p.id = ri.product_id
     WHERE r.business_id = ? AND r.status = 'approved' AND ${refundScope.sql}`
  ).get(businessId, ...refundScope.params).amount;
  const costOfGoods = grossCostOfGoods - returnedCost;
  const expenses = db.prepare(`SELECT COALESCE(SUM(e.amount),0) AS amount FROM expenses e
    WHERE e.business_id = ? AND ${expenseScope.sql}`).get(businessId, ...expenseScope.params).amount;
  res.json({
    revenue: formatMoney(revenue), refunds: formatMoney(scopedRefunds), netRevenue: formatMoney(revenue - scopedRefunds),
    costOfGoods: formatMoney(costOfGoods), expenses: formatMoney(expenses),
    grossProfit: formatMoney(revenue - scopedRefunds - costOfGoods),
    netProfit: formatMoney(revenue - scopedRefunds - costOfGoods - expenses),
  });
});

app.get(['/api/reports/cashiers', '/api/reports/cashier-performance'], authRequired, requirePermission('reports.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const branchScope = reportBranchScope(req.user.id, businessId, 'o.branch_id');
  res.json(db.prepare(
    `SELECT u.id AS cashier_id, u.name AS cashier_name, COUNT(o.id) AS order_count,
      COALESCE(SUM(CASE WHEN o.payment_status IN ('paid','partially_refunded','refunded') THEN o.total ELSE 0 END),0) AS sales
     FROM orders o LEFT JOIN users u ON u.id = o.cashier_id WHERE o.business_id = ? AND ${branchScope.sql}
     GROUP BY o.cashier_id ORDER BY sales DESC`
  ).all(businessId, ...branchScope.params).map((row) => ({ ...row, sales: formatMoney(row.sales) })));
});

app.get('/api/reports/refunds', authRequired, requirePermission('reports.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const branchScope = reportBranchScope(req.user.id, businessId, 'o.branch_id');
  res.json(db.prepare(
    `SELECT r.status, COUNT(*) AS count, COALESCE(SUM(r.amount),0) AS total
     FROM refunds r JOIN orders o ON o.id = r.order_id AND o.business_id = r.business_id
     WHERE r.business_id = ? AND ${branchScope.sql} GROUP BY r.status ORDER BY r.status`
  ).all(businessId, ...branchScope.params).map((row) => ({ ...row, total: formatMoney(row.total) })));
});

app.get('/api/transactions', authRequired, requirePermission('orders.view'), (req, res) => {
  res.json(listOrders(fromBusiness(req)));
});

app.get('/api/transactions/:transactionId', authRequired, requirePermission('orders.view'), (req, res) => {
  const order = listOrders(fromBusiness(req)).find((item) => item.id === req.params.transactionId);
  if (!order) return res.status(404).json({ message: 'Transaction not found' });
  res.json(order);
});

const paymentListQuerySchema = z.object({
  q: z.string().trim().max(120).optional().default(''),
  status: z.enum(['pending', 'paid', 'failed', 'cancelled', 'partially_refunded', 'refunded']).optional(),
  method: z.enum(['cash', 'card', 'transfer', 'qr', 'ussd']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
}).strict();

app.get('/api/payments', authRequired, requirePermission('payments.view'), (req, res) => {
  const parsed = paymentListQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({
      code: 'INVALID_PAYMENT_QUERY',
      message: 'Payment filters or pagination are invalid.',
      errors: parsed.error.flatten(),
    });
  }
  const { q, status, method, limit, offset } = parsed.data;
  const businessId = fromBusiness(req);
  const conditions = ['p.business_id = ?'];
  const parameters = [businessId];
  if (status) {
    conditions.push('p.status = ?');
    parameters.push(status);
  }
  if (method) {
    conditions.push('p.method = ?');
    parameters.push(method);
  }
  if (q) {
    const needle = `%${q}%`;
    conditions.push(`(
      p.reference LIKE ? COLLATE NOCASE
      OR COALESCE(p.external_reference,'') LIKE ? COLLATE NOCASE
      OR o.order_number LIKE ? COLLATE NOCASE
      OR COALESCE(c.name,'') LIKE ? COLLATE NOCASE
    )`);
    parameters.push(needle, needle, needle, needle);
  }
  const where = conditions.join(' AND ');
  const total = db.prepare(
    `SELECT COUNT(*) AS total FROM payments p
     JOIN orders o ON o.id = p.order_id AND o.business_id = p.business_id
     LEFT JOIN customers c ON c.id = o.customer_id AND c.business_id = o.business_id
     WHERE ${where}`
  ).get(...parameters).total;
  const payments = db.prepare(
    `SELECT p.id, p.reference, p.provider, p.method, p.amount, p.status,
            p.external_reference, p.created_at, p.updated_at,
            o.id AS order_id, o.order_number, o.payment_status AS order_payment_status,
            o.fulfilment_status, o.source AS sales_channel, c.name AS customer_name, b.currency
     FROM payments p
     JOIN orders o ON o.id = p.order_id AND o.business_id = p.business_id
     JOIN businesses b ON b.id = p.business_id
     LEFT JOIN customers c ON c.id = o.customer_id AND c.business_id = o.business_id
     WHERE ${where}
     ORDER BY p.created_at DESC, p.rowid DESC LIMIT ? OFFSET ?`
  ).all(...parameters, limit, offset).map((payment) => ({
    id: payment.id,
    reference: payment.reference,
    provider: payment.provider,
    method: payment.method,
    amount: formatMoney(payment.amount),
    currency: payment.currency,
    status: payment.status,
    externalReference: payment.external_reference,
    createdAt: payment.created_at,
    updatedAt: payment.updated_at,
    orderId: payment.order_id,
    orderNumber: payment.order_number,
    orderPaymentStatus: payment.order_payment_status,
    fulfilmentStatus: payment.fulfilment_status,
    salesChannel: payment.sales_channel,
    customerName: payment.customer_name,
    confirmationSource: getPaymentConfirmationSource(payment),
  }));
  return res.json({
    payments,
    pagination: { total, limit, offset, hasMore: offset + payments.length < total },
  });
});

app.get('/api/payments/providers', authRequired, requirePermission('payments.view'), (req, res) => {
  const bachsConfiguration = getBachsConfiguration();
  const bachsReadiness = getBachsBusinessReadiness(fromBusiness(req));
  res.json([
    { provider: 'paystack', configured: Boolean(process.env.PAYSTACK_SECRET_KEY), adapterAvailable: false },
    { provider: 'stripe', configured: Boolean(process.env.STRIPE_SECRET_KEY), adapterAvailable: false },
    {
      provider: 'bachs',
      environment: bachsConfiguration.configured ? bachsConfiguration.environment : null,
      configured: bachsConfiguration.configured,
      adapterAvailable: bachsReadiness.collectionAvailable,
      status: bachsReadiness.collectionAvailable ? 'ready' : 'setup_required',
      blockers: bachsReadiness.blockers,
      commissionPercent: bachsReadiness.commissionPercent,
      merchantCapabilities: bachsReadiness.merchantCapabilities,
      activeMerchantCapabilities: Object.entries(bachsReadiness.merchantCapabilities)
        .filter(([, capability]) => capability.confirmed && capability.status === 'active')
        .map(([name]) => name),
    },
  ]);
});

app.get('/api/payments/:reference', authRequired, requirePermission('payments.view'), (req, res) => {
  const businessId = fromBusiness(req);
  const payment = db.prepare(
    `SELECT p.*, o.order_number, o.payment_status AS order_payment_status,
            o.fulfilment_status, o.branch_id, o.source, o.subtotal, o.discount, o.tax, o.total,
            c.name AS customer_name, b.currency, br.name AS branch_name,
            receipt.id AS receipt_id, receipt.receipt_number,
            qr.provider_checkout_url, qr.provider_checkout_expires_at
     FROM payments p
     JOIN orders o ON o.id = p.order_id AND o.business_id = p.business_id
     JOIN businesses b ON b.id = p.business_id
     LEFT JOIN customers c ON c.id = o.customer_id AND c.business_id = o.business_id
     LEFT JOIN branches br ON br.id = o.branch_id AND br.business_id = o.business_id
     LEFT JOIN receipts receipt ON receipt.order_id = o.id AND receipt.business_id = o.business_id
     LEFT JOIN qr_payment_sessions qr ON qr.payment_id = p.id AND qr.business_id = p.business_id
     WHERE p.business_id = ?
       AND (p.reference = ? OR p.id = ? OR o.id = ? OR o.order_number = ?)`
  ).get(
    businessId, req.params.reference, req.params.reference, req.params.reference, req.params.reference,
  );
  if (!payment) return res.status(404).json({ message: 'Payment not found.' });
  const items = db.prepare(
    'SELECT product_id,product_name,quantity,unit_price,total FROM order_items WHERE order_id=? ORDER BY rowid'
  ).all(payment.order_id).map((item) => ({
    productId: item.product_id,
    productName: item.product_name,
    quantity: item.quantity,
    unitPrice: formatMoney(item.unit_price),
    total: formatMoney(item.total),
  }));
  const refunds = db.prepare(
    `SELECT id,amount,reason,status,created_at,updated_at FROM refunds
     WHERE business_id=? AND payment_id=? ORDER BY created_at DESC`
  ).all(businessId, payment.id).map((refund) => ({
    id: refund.id,
    amount: formatMoney(refund.amount),
    reason: refund.reason,
    status: refund.status,
    createdAt: refund.created_at,
    updatedAt: refund.updated_at,
  }));
  const confirmationSource = getPaymentConfirmationSource(payment);
  const checkoutExposure = payment.status === 'pending'
    ? getLiveBachsCheckoutExposure(
      businessId, payment.provider_checkout_url, payment.provider_checkout_expires_at,
    )
    : { checkoutUrl: null, collectionAvailable: false };
  return res.json({
    id: payment.id,
    reference: payment.reference,
    provider: payment.provider,
    method: payment.method,
    amount: formatMoney(payment.amount),
    currency: payment.currency,
    status: payment.status,
    externalReference: payment.external_reference,
    confirmationSource,
    orderId: payment.order_id,
    receiptId: payment.receipt_id,
    createdAt: payment.created_at,
    updatedAt: payment.updated_at,
    ...checkoutExposure,
    receipt: payment.receipt_id ? { id: payment.receipt_id, receiptNumber: payment.receipt_number } : null,
    order: {
      id: payment.order_id,
      orderNumber: payment.order_number,
      paymentStatus: payment.order_payment_status,
      fulfilmentStatus: payment.fulfilment_status,
      salesChannel: payment.source,
      branchName: payment.branch_name,
      customerName: payment.customer_name,
      subtotal: formatMoney(payment.subtotal),
      discount: formatMoney(payment.discount),
      tax: formatMoney(payment.tax),
      total: formatMoney(payment.total),
      items,
    },
    refunds,
  });
});

app.get('/api/integrations', authRequired, requirePermission('settings.manage'), (req, res) => {
  const configured = db.prepare(
    `SELECT id, provider, status, metadata, updated_at, credentials_encrypted
     FROM integrations WHERE business_id = ? AND provider IN ('woocommerce', 'shopify', 'custom')`
  ).all(fromBusiness(req));
  res.json({
    providers: integrationProviders,
    integrations: configured.map((item) => {
      const metadata = JSON.parse(item.metadata || '{}');
      return {
        integrationId: item.id,
        provider: item.provider,
        status: item.status,
        baseUrl: metadata.baseUrl || null,
        configured: Boolean(item.credentials_encrypted),
        pendingSyncCount: db.prepare(
          "SELECT COUNT(*) AS count FROM integration_sync_events WHERE integration_id = ? AND status IN ('pending','processing')"
        ).get(item.id).count,
        failedSyncCount: db.prepare(
          "SELECT COUNT(*) AS count FROM integration_sync_events WHERE integration_id = ? AND status = 'failed'"
        ).get(item.id).count,
        updatedAt: item.updated_at,
      };
    }),
  });
});

app.get('/api/integrations/sync-history', authRequired, requirePermission('settings.manage'), (req, res) => {
  const parsed = z.object({
    provider: z.enum(['woocommerce', 'shopify', 'custom']).optional(),
    status: z.enum(['pending', 'processing', 'succeeded', 'failed', 'cancelled']).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ code: 'INVALID_QUERY', message: 'Invalid synchronization history query.' });
  const businessId = fromBusiness(req);
  const rows = db.prepare(
    `SELECT e.id, e.integration_id AS integrationId, i.provider, e.event_type AS eventType,
       e.entity_type AS entityType, e.entity_id AS entityId, e.status, e.attempts AS attemptCount,
       e.next_attempt_at AS nextAttemptAt, e.last_error AS lastError,
       e.created_at AS createdAt, e.updated_at AS updatedAt
     FROM integration_sync_events e
     JOIN integrations i ON i.id=e.integration_id AND i.business_id=e.business_id
     WHERE e.business_id=? AND (? IS NULL OR i.provider=?) AND (? IS NULL OR e.status=?)
     ORDER BY e.created_at DESC, e.id DESC LIMIT ?`
  ).all(
    businessId, parsed.data.provider || null, parsed.data.provider || null,
    parsed.data.status || null, parsed.data.status || null, parsed.data.limit
  );
  const attempts = rows.length ? db.prepare(
    `SELECT a.event_id AS eventId, a.attempt, a.result, a.error_code AS errorCode,
       a.status_code AS statusCode, a.created_at AS createdAt
     FROM integration_sync_attempts a
     JOIN integration_sync_events e ON e.id=a.event_id
     WHERE e.business_id=? AND a.event_id IN (${rows.map(() => '?').join(',')})
     ORDER BY a.created_at, a.attempt`
  ).all(businessId, ...rows.map((row) => row.id)) : [];
  const attemptsByEvent = new Map();
  for (const attempt of attempts) {
    const list = attemptsByEvent.get(attempt.eventId) || [];
    list.push(attempt);
    attemptsByEvent.set(attempt.eventId, list);
  }
  res.json({ events: rows.map((row) => ({ ...row, attemptHistory: attemptsByEvent.get(row.id) || [] })) });
});

app.post('/api/integrations/:provider/sync', authRequired, requirePermission('settings.manage'), (req, res) => {
  const provider = req.params.provider;
  if (!integrationProviders.includes(provider)) {
    return res.status(404).json({ code: 'UNSUPPORTED_PROVIDER', message: 'Unsupported integration provider.' });
  }
  const businessId = fromBusiness(req);
  const integration = db.prepare(
    `SELECT id, status, credentials_encrypted FROM integrations
     WHERE business_id=? AND provider=?`
  ).get(businessId, provider);
  if (!integration?.credentials_encrypted || !['configured', 'connected'].includes(integration.status)) {
    return res.status(409).json({ code: 'INTEGRATION_NOT_READY', message: 'Connect and test this store before starting synchronization.' });
  }
  const result = db.transaction(() => {
    const products = db.prepare(
      `SELECT p.id FROM products p WHERE p.business_id=? AND p.status='active'
       AND NOT EXISTS (
         SELECT 1 FROM integration_sync_events e WHERE e.integration_id=? AND e.entity_type='product'
           AND e.entity_id=p.id AND e.status IN ('pending','processing')
       ) ORDER BY p.created_at, p.id`
    ).all(businessId, integration.id);
    const enqueue = db.prepare(
      `INSERT INTO integration_sync_events(id,business_id,integration_id,event_type,entity_type,entity_id)
       VALUES(?,?,?,'product.upsert','product',?)`
    );
    for (const product of products) enqueue.run(randomUUID(), businessId, integration.id, product.id);
    recordAudit({
      businessId, actorId: req.user.id, action: 'integration.catalog_sync_queued',
      details: { provider, productCount: products.length },
    });
    return products.length;
  })();
  startIntegrationSyncWorker();
  res.status(202).json({ provider, queued: result, status: 'queued' });
});

app.post('/api/integrations/:provider/retry-failed', authRequired, requirePermission('settings.manage'), (req, res) => {
  const provider = req.params.provider;
  if (!integrationProviders.includes(provider)) {
    return res.status(404).json({ code: 'UNSUPPORTED_PROVIDER', message: 'Unsupported integration provider.' });
  }
  const businessId = fromBusiness(req);
  const integration = db.prepare(
    `SELECT id, status, credentials_encrypted FROM integrations
     WHERE business_id=? AND provider=?`
  ).get(businessId, provider);
  if (!integration?.credentials_encrypted || !['configured', 'connected'].includes(integration.status)) {
    return res.status(409).json({ code: 'INTEGRATION_NOT_READY', message: 'Connect and test this store before retrying synchronization.' });
  }
  const retried = db.prepare(
    `UPDATE integration_sync_events SET status='pending', attempts=0, next_attempt_at=CURRENT_TIMESTAMP,
       last_error=NULL, updated_at=CURRENT_TIMESTAMP
     WHERE business_id=? AND integration_id=? AND status='failed'`
  ).run(businessId, integration.id).changes;
  recordAudit({
    businessId, actorId: req.user.id, action: 'integration.sync_retry_queued',
    details: { provider, retried },
  });
  startIntegrationSyncWorker();
  res.status(202).json({ provider, retried, status: 'queued' });
});

app.get('/api/integrations/:provider/mappings', authRequired, requirePermission('settings.manage'), (req, res) => {
  const provider = req.params.provider;
  const integration = db.prepare('SELECT id FROM integrations WHERE business_id=? AND provider=?').get(fromBusiness(req), provider);
  if (!integration) return res.status(404).json({ code: 'INTEGRATION_NOT_FOUND', message: 'Integration not found.' });
  const mappings = db.prepare(
    `SELECT object_type AS objectType, external_id AS externalId, local_id AS localId, updated_at AS updatedAt
     FROM integration_external_mappings WHERE business_id=? AND integration_id=? ORDER BY object_type,local_id`
  ).all(fromBusiness(req), integration.id);
  res.json({ mappings });
});

app.put('/api/integrations/:provider/mappings', authRequired, requirePermission('settings.manage'), (req, res) => {
  const parsed = z.object({
    objectType: z.enum(['product', 'order']),
    externalId: z.string().trim().min(1).max(200),
    localId: z.string().trim().min(1).max(200),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ code: 'INVALID_MAPPING', message: 'Invalid external mapping.' });
  const integration = db.prepare('SELECT id FROM integrations WHERE business_id=? AND provider=?').get(fromBusiness(req), req.params.provider);
  if (!integration) return res.status(404).json({ code: 'INTEGRATION_NOT_FOUND', message: 'Integration not found.' });
  const { objectType, externalId, localId } = parsed.data;
  const entityTable = objectType === 'product' ? 'products' : 'orders';
  const local = db.prepare(`SELECT id FROM ${entityTable} WHERE id=? AND business_id=?`).get(localId, fromBusiness(req));
  if (!local) return res.status(404).json({ code: 'LOCAL_ENTITY_NOT_FOUND', message: 'Local entity not found.' });
  const conflict = db.prepare(
    `SELECT id FROM integration_external_mappings
     WHERE integration_id=? AND object_type=? AND (external_id=? OR local_id=?) AND local_id!=?`
  ).get(integration.id, objectType, externalId, localId, localId);
  if (conflict) return res.status(409).json({ code: 'MAPPING_CONFLICT', message: 'External ID or local entity is already mapped.' });
  try {
    db.prepare(
      `INSERT INTO integration_external_mappings(id,business_id,integration_id,object_type,external_id,local_id)
       VALUES(?,?,?,?,?,?)
       ON CONFLICT(integration_id,object_type,local_id) DO UPDATE SET
         external_id=excluded.external_id,updated_at=CURRENT_TIMESTAMP`
    ).run(randomUUID(), fromBusiness(req), integration.id, objectType, externalId, localId);
  } catch {
    return res.status(409).json({ code: 'MAPPING_CONFLICT', message: 'External ID or local entity is already mapped.' });
  }
  res.json({ objectType, externalId, localId });
});

app.post('/api/integrations/:provider/disconnect', authRequired, requirePermission('settings.manage'), (req, res) => {
  const provider = req.params.provider;
  const integration = db.prepare('SELECT id FROM integrations WHERE business_id=? AND provider=?').get(fromBusiness(req), provider);
  if (!integration) return res.status(404).json({ code: 'INTEGRATION_NOT_FOUND', message: 'Integration not found.' });
  db.transaction(() => {
    db.prepare("UPDATE integrations SET status='disconnected',updated_at=CURRENT_TIMESTAMP WHERE id=? AND business_id=?")
      .run(integration.id, fromBusiness(req));
    db.prepare(
      `UPDATE integration_sync_events SET status='cancelled',last_error='INTEGRATION_DISCONNECTED',updated_at=CURRENT_TIMESTAMP
       WHERE integration_id=? AND status IN ('pending','processing')`
    ).run(integration.id);
    recordAudit({ businessId: fromBusiness(req), actorId: req.user.id, action: 'integration.disconnected', details: { provider } });
  })();
  res.json({ provider, status: 'disconnected', disconnected: true });
});

app.get('/api/integrations/history', authRequired, requirePermission('settings.manage'), (req, res) => {
  const rows = db.prepare(
    `SELECT id, action, details, created_at FROM audit_logs
     WHERE business_id = ? AND action LIKE 'integration.%' ORDER BY created_at DESC LIMIT 100`
  ).all(fromBusiness(req));
  res.json(rows.map((row) => ({ ...row, details: JSON.parse(row.details || '{}') })));
});

const integrationSecret = z.string().min(1).max(2048)
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), 'Secret contains invalid characters');
const integrationWebhookSecret = z.string().min(16).max(1024)
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), 'Secret contains invalid characters');
const integrationConfigSchemas = {
  woocommerce: z.object({
    baseUrl: z.string().trim().min(1).max(2048),
    credentials: z.object({
      consumerKey: integrationSecret,
      consumerSecret: integrationSecret,
      webhookSecret: integrationWebhookSecret,
    }).strict(),
  }).strict(),
  shopify: z.object({
    baseUrl: z.string().trim().min(1).max(2048),
    credentials: z.object({
      accessToken: integrationSecret,
      webhookSecret: integrationWebhookSecret,
    }).strict(),
  }).strict(),
  custom: z.object({
    baseUrl: z.string().trim().min(1).max(2048),
    credentials: z.object({
      token: integrationSecret,
      webhookSecret: integrationWebhookSecret,
    }).strict(),
  }).strict(),
};

app.put('/api/integrations/:provider', authRequired, requirePermission('settings.manage'), (req, res) => {
  const provider = req.params.provider;
  const schema = integrationConfigSchemas[provider];
  if (!schema) return res.status(404).json({ code: 'UNSUPPORTED_PROVIDER', message: 'Unsupported integration provider.' });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ code: 'INVALID_CONFIGURATION', message: 'Invalid integration configuration.' });
  let baseUrl;
  let encrypted;
  try {
    baseUrl = validateIntegrationBaseUrl(parsed.data.baseUrl, provider);
    encrypted = encryptIntegrationCredentials(parsed.data.credentials);
  } catch (error) {
    if (error.code === 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED') {
      return res.status(503).json({ code: error.code, message: error.message });
    }
    return res.status(400).json({
      code: error.code || 'INVALID_CONFIGURATION',
      message: error.message || 'Invalid integration configuration.',
    });
  }
  const businessId = fromBusiness(req);
  const integrationId = randomUUID();
  const metadata = JSON.stringify({ baseUrl: baseUrl.origin });
  db.transaction(() => {
    db.prepare(
      `INSERT INTO integrations (id, business_id, provider, status, metadata, credentials_encrypted, updated_at)
       VALUES (?, ?, ?, 'configured', ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT (business_id, provider) DO UPDATE SET
         status = 'configured', metadata = excluded.metadata,
         credentials_encrypted = excluded.credentials_encrypted, updated_at = CURRENT_TIMESTAMP`
    ).run(integrationId, businessId, provider, metadata, encrypted);
    recordAudit({
      businessId, actorId: req.user.id, action: 'integration.configured',
      details: { provider, baseUrl: baseUrl.origin },
    });
  })();
  const saved = db.prepare('SELECT id FROM integrations WHERE business_id = ? AND provider = ?').get(businessId, provider);
  res.status(200).json({ provider, status: 'configured', configured: true, baseUrl: baseUrl.origin, integrationId: saved.id });
});

async function testSavedIntegration(req, res) {
  const provider = req.params.provider;
  if (!integrationProviders.includes(provider)) {
    return res.status(404).json({ code: 'UNSUPPORTED_PROVIDER', message: 'Unsupported integration provider.' });
  }
  const businessId = fromBusiness(req);
  const integration = db.prepare(
    'SELECT * FROM integrations WHERE business_id = ? AND provider = ?'
  ).get(businessId, provider);
  if (!integration?.credentials_encrypted) {
    return res.status(409).json({ code: 'CONFIGURATION_REQUIRED', message: 'Configure this integration before testing it.' });
  }
  try {
    const result = await runIntegrationSmokeTest(integration);
    db.prepare("UPDATE integrations SET status = 'connected', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?")
      .run(integration.id, businessId);
    recordAudit({
      businessId, actorId: req.user.id, action: 'integration.connection_test_succeeded',
      details: { provider, statusCode: result.statusCode },
    });
    return res.json({ provider, status: 'connected', tested: true, statusCode: result.statusCode });
  } catch (error) {
    db.prepare("UPDATE integrations SET status = 'error', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?")
      .run(integration.id, businessId);
    recordAudit({
      businessId, actorId: req.user.id, action: 'integration.connection_test_failed',
      details: { provider, code: error.code || 'CONNECTION_FAILED', statusCode: error.statusCode || null },
    });
    const code = error.code || 'CONNECTION_FAILED';
    const status = code === 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED' ? 503
      : (code === 'INVALID_URL' || code === 'SSRF_BLOCKED' ? 400 : 502);
    const messages = {
      INTEGRATION_ENCRYPTION_NOT_CONFIGURED: 'Integration secret encryption is not configured.',
      INVALID_URL: 'The configured integration URL is invalid.',
      SSRF_BLOCKED: 'The integration host resolves to a private or reserved address.',
      DNS_FAILURE: 'The integration host could not be resolved.',
      PROVIDER_REJECTED: 'The provider did not accept the connection test.',
    };
    return res.status(status).json({
      code,
      message: messages[code] || 'The integration connection test failed.',
      ...(error.statusCode ? { statusCode: error.statusCode } : {}),
    });
  }
}

app.post('/api/integrations/:provider/test', authRequired, requirePermission('settings.manage'), integrationTestRateLimit, testSavedIntegration);

app.get('/api/barcodes', authRequired, requirePermission('products.view'), (req, res) => {
  res.json(db.prepare('SELECT id AS product_id, name, sku, barcode FROM products WHERE business_id = ? ORDER BY name').all(fromBusiness(req)));
});

app.patch('/api/products/:productId/barcode', authRequired, requirePermission('products.manage'), (req, res) => {
  const parsed = z.object({ barcode: z.string().trim().min(1).max(100) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid barcode payload' });
  const businessId = fromBusiness(req);
  const product = db.prepare('SELECT id FROM products WHERE id = ? AND business_id = ?').get(req.params.productId, businessId);
  if (!product) return res.status(404).json({ message: 'Product not found' });
  const duplicate = db.prepare('SELECT id FROM products WHERE business_id = ? AND barcode = ? AND id != ?').get(businessId, parsed.data.barcode, product.id);
  if (duplicate) return res.status(409).json({ message: 'Barcode is already assigned to another product.' });
  db.prepare('UPDATE products SET barcode = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND business_id = ?')
    .run(parsed.data.barcode, product.id, businessId);
  recordAudit({ businessId, actorId: req.user.id, action: 'product.barcode_updated', details: { productId: product.id } });
  res.json(db.prepare('SELECT id AS product_id, name, sku, barcode FROM products WHERE id = ?').get(product.id));
});

app.post('/api/integrations/:provider/connect', authRequired, requirePermission('settings.manage'), integrationTestRateLimit, (req, res) => {
  const envKeys = { paystack: 'PAYSTACK_SECRET_KEY', stripe: 'STRIPE_SECRET_KEY' };
  const envKey = envKeys[req.params.provider];
  if (envKey && !process.env[envKey]) {
    return res.status(503).json({ code: 'PROVIDER_NOT_CONFIGURED', message: `${req.params.provider} credentials are not configured on this server.` });
  }
  if (envKey) {
    return res.status(501).json({ code: 'PROVIDER_ADAPTER_UNAVAILABLE', message: `${req.params.provider} credentials exist, but no provider adapter is enabled.` });
  }
  return testSavedIntegration(req, res);
});

function validateProviderWebhook(provider, req, secret) {
  let eventId = '';
  let timestamp = null;
  let supplied = '';
  if (provider === 'custom') {
    timestamp = req.get('x-posimara-timestamp') || '';
    eventId = req.get('x-posimara-event-id') || '';
    supplied = (req.get('x-posimara-signature') || '').replace(/^sha256=/, '');
    if (!/^\d{10}$/.test(timestamp)
      || Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > WEBHOOK_MAX_AGE_SECONDS) return false;
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(eventId)) return false;
  } else if (provider === 'woocommerce') {
    eventId = req.get('x-wc-webhook-delivery-id') || '';
    supplied = req.get('x-wc-webhook-signature') || '';
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(eventId)) return false;
  } else {
    eventId = req.get('x-shopify-webhook-id') || '';
    supplied = req.get('x-shopify-hmac-sha256') || '';
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(eventId)) return false;
  }
  if (provider === 'custom' && !/^[a-f0-9]{64}$/i.test(supplied)) return false;
  if (provider !== 'custom' && !/^[A-Za-z0-9+/=_-]{40,100}$/.test(supplied)) return false;
  const expected = createHmac('sha256', secret)
    .update(provider === 'custom' ? `${timestamp}.` : '')
    .update(req.rawBody)
    .digest();
  let provided;
  try { provided = Buffer.from(supplied, provider === 'custom' ? 'hex' : 'base64'); } catch { return false; }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return false;
  return { eventId, timestamp };
}

function normalizeWebsiteOrder(provider, req, payload) {
  const order = payload && payload.order && typeof payload.order === 'object' ? payload.order : payload;
  const externalOrderId = order?.id ?? order?.order_id;
  if (externalOrderId === undefined || externalOrderId === null || String(externalOrderId).length > 200) {
    throw Object.assign(new Error('External order ID is required.'), { code: 'INVALID_ORDER' });
  }
  const rawItems = order.line_items || order.items;
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 200) {
    throw Object.assign(new Error('Order items are invalid.'), { code: 'INVALID_ORDER' });
  }
  const items = rawItems.map((item) => {
    const externalProductId = item.product_id ?? item.productId ?? item.variant_id;
    const quantity = Number(item.quantity);
    if (externalProductId === undefined || externalProductId === null || String(externalProductId).length > 200
      || !Number.isInteger(quantity) || quantity <= 0 || quantity > 10000) {
      throw Object.assign(new Error('Order items are invalid.'), { code: 'INVALID_ORDER' });
    }
    return { externalProductId: String(externalProductId), quantity };
  });
  const rawPayment = String(order.financial_status || order.payment_status || order.paymentStatus || order.status || 'pending').toLowerCase();
  const paymentStatus = ['paid', 'processing', 'completed'].includes(rawPayment) ? 'paid'
    : ['refunded', 'partially_refunded'].includes(rawPayment) ? rawPayment
      : ['failed', 'cancelled', 'canceled'].includes(rawPayment) ? 'failed' : 'pending';
  const rawFulfilment = String(order.fulfillment_status || order.fulfilment_status || order.fulfilmentStatus || order.status || '').toLowerCase();
  const fulfilmentStatus = ['fulfilled', 'completed'].includes(rawFulfilment) ? 'completed'
    : ['processing', 'shipped'].includes(rawFulfilment) ? 'processing'
      : ['cancelled', 'canceled'].includes(rawFulfilment) ? 'cancelled' : 'pending';
  const customerId = order.customer?.id ?? order.customer_id ?? null;
  const billing = order.billing && typeof order.billing === 'object' ? order.billing : {};
  const customer = order.customer && typeof order.customer === 'object' ? order.customer : {};
  const customerName = customer.name
    || [customer.first_name || billing.first_name, customer.last_name || billing.last_name].filter(Boolean).join(' ')
    || order.customer_name || '';
  const customerEmail = customer.email || billing.email || order.customer_email || '';
  if ((customerId !== null && String(customerId).length > 200)
    || (customerName && (typeof customerName !== 'string' || customerName.length > 200))
    || (customerEmail && (typeof customerEmail !== 'string' || customerEmail.length > 254))) {
    throw Object.assign(new Error('Website customer details are invalid.'), { code: 'INVALID_ORDER' });
  }
  const wooLocalId = Array.isArray(order.meta_data)
    ? order.meta_data.find((item) => item?.key === 'posimara_order_id')?.value : null;
  const shopifyLocalId = Array.isArray(order.note_attributes)
    ? order.note_attributes.find((item) => item?.name === 'posimara_order_id')?.value : null;
  const localOrderId = order.posimaraOrderId ?? order.local_order_id ?? wooLocalId ?? shopifyLocalId ?? null;
  return {
    externalOrderId: String(externalOrderId),
    externalCustomerId: customerId === null ? null : String(customerId),
    externalCustomerName: String(customerName || '').trim(),
    externalCustomerEmail: String(customerEmail || '').trim(),
    localOrderId: localOrderId === null ? null : String(localOrderId),
    items, paymentStatus, fulfilmentStatus,
  };
}

function applyWebsiteOrder(integration, eventId, payloadHash, normalized) {
  let existing = db.prepare(
    'SELECT * FROM orders WHERE website_integration_id=? AND external_order_id=?'
  ).get(integration.id, normalized.externalOrderId);
  if (!existing) {
    const mappedOrder = db.prepare(
      `SELECT o.* FROM integration_external_mappings m
       JOIN orders o ON o.id=m.local_id AND o.business_id=m.business_id
       WHERE m.integration_id=? AND m.business_id=? AND m.object_type='order' AND m.external_id=?`
    ).get(integration.id, integration.business_id, normalized.externalOrderId);
    existing = mappedOrder || (normalized.localOrderId
      ? db.prepare('SELECT * FROM orders WHERE id=? AND business_id=?').get(normalized.localOrderId, integration.business_id)
      : null);
    if (existing && !existing.website_integration_id) {
      const localMapping = getExternalMappingDetails(integration.id, 'order', existing.id);
      if (localMapping && localMapping.external_id !== normalized.externalOrderId) {
        throw Object.assign(new Error('Local order is already mapped to a different external order.'), { code: 'ORDER_MAPPING_CONFLICT' });
      }
      saveExternalMapping(integration, 'order', normalized.externalOrderId, existing.id);
      db.prepare(
        `UPDATE orders SET website_integration_id=?,external_order_id=?,external_customer_id=?,
         external_customer_name=?,external_customer_email=?,
         website_stock_state=CASE WHEN website_stock_state='none' AND payment_status='paid'
           THEN 'committed' WHEN website_stock_state='none' THEN 'reserved' ELSE website_stock_state END
         WHERE id=? AND business_id=?`
      ).run(integration.id, normalized.externalOrderId, normalized.externalCustomerId,
        normalized.externalCustomerName, normalized.externalCustomerEmail, existing.id, integration.business_id);
      existing.website_integration_id = integration.id;
      existing.external_order_id = normalized.externalOrderId;
    }
  }
  if (existing) {
    const previousPaymentStatus = existing.payment_status;
    const items = db.prepare('SELECT product_id,quantity FROM order_items WHERE order_id=?').all(existing.id);
    if (['reserved', 'released'].includes(existing.website_stock_state) && normalized.paymentStatus === 'paid') {
      for (const item of items) {
        const stock = getInventoryEntry(item.product_id, integration.business_id, existing.branch_id);
        const mustUnreserve = existing.website_stock_state === 'reserved';
        if (!stock || (mustUnreserve && stock.reserved < item.quantity)
          || stock.quantity - (mustUnreserve ? 0 : stock.reserved) < item.quantity) {
          throw Object.assign(new Error('Reserved inventory is no longer available.'), { code: 'INSUFFICIENT_STOCK' });
        }
        if (mustUnreserve) {
          db.prepare('UPDATE inventory SET quantity=quantity-?,reserved=reserved-?,updated_at=CURRENT_TIMESTAMP WHERE id=?')
            .run(item.quantity, item.quantity, stock.id);
        } else {
          db.prepare('UPDATE inventory SET quantity=quantity-?,updated_at=CURRENT_TIMESTAMP WHERE id=?')
            .run(item.quantity, stock.id);
        }
        db.prepare('UPDATE products SET quantity=quantity-?,updated_at=CURRENT_TIMESTAMP WHERE id=?')
          .run(item.quantity, item.product_id);
        db.prepare(
          `INSERT INTO inventory_movements(id,business_id,product_id,branch_id,change,reason,created_by)
           VALUES(?,?,?,?,?,'website_sale',NULL)`
        ).run(randomUUID(), integration.business_id, item.product_id, existing.branch_id, -item.quantity);
        const stockAfter = getInventoryEntry(item.product_id, integration.business_id, existing.branch_id);
        if (stockAfter) notifyLowStock({
          businessId: integration.business_id, productId: item.product_id, branchId: existing.branch_id,
          previousQuantity: stock.quantity, quantity: stockAfter.quantity,
        });
      }
      db.prepare("UPDATE orders SET website_stock_state='committed' WHERE id=?").run(existing.id);
    } else if (existing.website_stock_state === 'reserved'
      && (['failed', 'refunded', 'partially_refunded'].includes(normalized.paymentStatus)
        || normalized.fulfilmentStatus === 'cancelled')) {
      for (const item of items) {
        const stock = getInventoryEntry(item.product_id, integration.business_id, existing.branch_id);
        if (stock) db.prepare('UPDATE inventory SET reserved=MAX(reserved-?,0),updated_at=CURRENT_TIMESTAMP WHERE id=?')
          .run(item.quantity, stock.id);
      }
      db.prepare("UPDATE orders SET website_stock_state='released' WHERE id=?").run(existing.id);
    }
    db.prepare(
      `UPDATE orders SET external_customer_id=?,external_customer_name=?,external_customer_email=?,
       external_payment_status=?,external_fulfilment_status=?,
       payment_status=?,fulfilment_status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND business_id=?`
    ).run(normalized.externalCustomerId, normalized.externalCustomerName, normalized.externalCustomerEmail,
      normalized.paymentStatus, normalized.fulfilmentStatus,
      normalized.paymentStatus, normalized.fulfilmentStatus, existing.id, integration.business_id);
    db.prepare(
      `UPDATE payments SET status=?,updated_at=CURRENT_TIMESTAMP
       WHERE order_id=? AND business_id=?`
    ).run(normalized.paymentStatus, existing.id, integration.business_id);
    if (normalized.paymentStatus === 'paid') {
      const payment = db.prepare(
        'SELECT reference FROM payments WHERE order_id = ? AND business_id = ? ORDER BY created_at DESC LIMIT 1'
      ).get(existing.id, integration.business_id);
      if (payment) ensureReceipt({
        businessId: integration.business_id, orderId: existing.id, paymentReference: payment.reference,
      });
      if (previousPaymentStatus !== 'paid') {
        createBusinessNotifications({
          businessId: integration.business_id, branchId: existing.branch_id, category: 'sales', type: 'website_sale_paid',
          title: 'Website payment received',
          message: `Website order ${existing.order_number} is paid and its stock has been updated.`,
          dedupeKey: `website-sale:${existing.id}`, resourceType: 'order', resourceId: existing.id,
        });
      }
    } else if (previousPaymentStatus !== 'pending' && normalized.paymentStatus === 'pending') {
      createBusinessNotifications({
        businessId: integration.business_id, branchId: existing.branch_id, category: 'pendingPayments', type: 'payment_pending',
        title: 'Website payment is pending',
        message: `Website order ${existing.order_number} is waiting for payment confirmation.`,
        dedupeKey: `website-payment-pending:${existing.id}`, resourceType: 'order', resourceId: existing.id,
      });
    }
    return { orderId: existing.id, duplicateOrder: true };
  }

  const branchId = db.prepare(
    'SELECT id FROM branches WHERE business_id=? AND is_active=1 ORDER BY created_at ASC LIMIT 1'
  ).get(integration.business_id)?.id;
  if (!branchId) {
    throw Object.assign(new Error('No active branch is available.'), { code: 'BRANCH_UNAVAILABLE' });
  }
  const quantities = new Map();
  for (const item of normalized.items) {
    const mapping = db.prepare(
      `SELECT m.local_id FROM integration_external_mappings m
       JOIN products p ON p.id=m.local_id AND p.business_id=m.business_id
       WHERE m.integration_id=? AND m.business_id=? AND m.object_type='product' AND m.external_id=? AND p.status='active'`
    ).get(integration.id, integration.business_id, item.externalProductId);
    if (!mapping) throw Object.assign(new Error('An order item has no valid product mapping.'), { code: 'PRODUCT_MAPPING_NOT_FOUND' });
    quantities.set(mapping.local_id, (quantities.get(mapping.local_id) || 0) + item.quantity);
  }
  const resolved = [];
  let total = 0;
  for (const [productId, quantity] of quantities) {
    const product = db.prepare('SELECT * FROM products WHERE id=? AND business_id=? AND status=?')
      .get(productId, integration.business_id, 'active');
    const stock = getInventoryEntry(productId, integration.business_id, branchId);
    if (!product || !stock || stock.quantity - stock.reserved < quantity) {
      throw Object.assign(new Error('Insufficient stock for an order item.'), { code: 'INSUFFICIENT_STOCK' });
    }
    total += product.selling_price * quantity;
    resolved.push({ product, stock, quantity });
  }
  const orderId = randomUUID();
  const orderNumber = `WEB-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 8).toUpperCase()}`;
  const committed = normalized.paymentStatus === 'paid';
  db.prepare(
    `INSERT INTO orders(id,business_id,branch_id,cashier_id,customer_id,order_number,source,subtotal,total,
       payment_status,fulfilment_status,website_integration_id,external_order_id,external_customer_id,
       external_customer_name,external_customer_email,external_payment_status,external_fulfilment_status,website_stock_state)
     VALUES(?,?,?,NULL,NULL,?,'online',?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(orderId, integration.business_id, branchId, orderNumber, total, total, normalized.paymentStatus,
    normalized.fulfilmentStatus, integration.id, normalized.externalOrderId, normalized.externalCustomerId,
    normalized.externalCustomerName, normalized.externalCustomerEmail, normalized.paymentStatus,
    normalized.fulfilmentStatus, committed ? 'committed' : 'reserved');
  for (const { product, stock, quantity } of resolved) {
    const lineTotal = product.selling_price * quantity;
    db.prepare(
     'INSERT INTO order_items(id,order_id,product_id,product_name,quantity,unit_price,total,unit_cost) VALUES(?,?,?,?,?,?,?,?)'
    ).run(randomUUID(), orderId, product.id, product.name, quantity, product.selling_price, lineTotal, product.cost_price);
    if (committed) {
      db.prepare('UPDATE inventory SET quantity=quantity-?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(quantity, stock.id);
      db.prepare('UPDATE products SET quantity=quantity-?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(quantity, product.id);
      db.prepare(
        'INSERT INTO inventory_movements(id,business_id,product_id,branch_id,change,reason,created_by) VALUES(?,?,?,?,?,?,NULL)'
      ).run(randomUUID(), integration.business_id, product.id, branchId, -quantity, 'website_sale');
    } else {
      db.prepare('UPDATE inventory SET reserved=reserved+?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(quantity, stock.id);
      db.prepare(
        'INSERT INTO inventory_movements(id,business_id,product_id,branch_id,change,reason,created_by) VALUES(?,?,?,?,?,?,NULL)'
      ).run(randomUUID(), integration.business_id, product.id, branchId, 0, 'website_reservation');
    }
  }
  const reference = `WEBPAY-${randomUUID()}`;
  db.prepare(
    `INSERT INTO payments(id,business_id,order_id,reference,provider,method,amount,status,external_reference)
     VALUES(?,?,?,?,?,'card',?,?,?)`
  ).run(randomUUID(), integration.business_id, orderId, reference, integration.provider, total, normalized.paymentStatus, normalized.externalOrderId);
  if (committed) {
    const business = db.prepare('SELECT currency FROM businesses WHERE id = ?').get(integration.business_id);
    ensureReceipt({ businessId: integration.business_id, orderId, paymentReference: reference });
    createBusinessNotifications({
      businessId: integration.business_id, branchId, category: 'sales', type: 'website_sale_paid',
      title: 'Website payment received',
      message: `Website order ${orderNumber} was paid for ${formatMoney(total)} ${business.currency}.`,
      dedupeKey: `website-sale:${orderId}`, resourceType: 'order', resourceId: orderId,
    });
  } else {
    createBusinessNotifications({
      businessId: integration.business_id, branchId, category: 'pendingPayments', type: 'payment_pending',
      title: 'Website payment is pending',
      message: `Website order ${orderNumber} is waiting for payment confirmation.`,
      dedupeKey: `website-payment-pending:${orderId}`, resourceType: 'order', resourceId: orderId,
    });
  }
  if (committed) {
    for (const { product, stock, quantity } of resolved) {
      notifyLowStock({
        businessId: integration.business_id, productId: product.id, branchId,
        previousQuantity: stock.quantity, quantity: stock.quantity - quantity,
      });
    }
  }
  return { orderId, duplicateOrder: false };
}

app.post('/api/integrations/webhooks/:provider/:integrationId', integrationWebhookRateLimit, (req, res) => {
  const { provider, integrationId } = req.params;
  if (!integrationProviders.includes(provider)) {
    return res.status(404).json({ code: 'UNSUPPORTED_PROVIDER', message: 'Unsupported integration provider.' });
  }
  if (!Buffer.isBuffer(req.rawBody) || req.rawBody.length === 0) {
    return res.status(400).json({ code: 'INVALID_WEBHOOK', message: 'A JSON webhook body is required.' });
  }
  const integration = db.prepare(
    `SELECT id, business_id, provider, status, credentials_encrypted
     FROM integrations WHERE id = ? AND provider = ?`
  ).get(integrationId, provider);
  if (!integration?.credentials_encrypted || integration.status === 'disconnected') {
    return res.status(404).json({ code: 'INTEGRATION_NOT_FOUND', message: 'Webhook integration not found.' });
  }
  if (!effectiveFeature(db, {
    feature: 'integrations', businessId: integration.business_id,
  }).enabled) {
    return res.status(403).json({
      code: 'FEATURE_DISABLED',
      feature: 'integrations',
      message: 'Third-party integrations require a Business plan.',
    });
  }
  let credentials;
  try {
    credentials = decryptIntegrationCredentials(integration.credentials_encrypted);
  } catch {
    return res.status(503).json({ code: 'WEBHOOK_UNAVAILABLE', message: 'Webhook verification is not configured.' });
  }
  const verified = validateProviderWebhook(provider, req, credentials.webhookSecret);
  if (!verified) {
    return res.status(401).json({ code: 'INVALID_WEBHOOK_AUTH', message: 'Webhook authentication failed.' });
  }
  const { eventId } = verified;
  const payloadHash = createHash('sha256').update(req.rawBody).digest('hex');
  let normalized;
  try {
    normalized = normalizeWebsiteOrder(provider, req, JSON.parse(req.rawBody.toString('utf8')));
    const result = db.transaction(() => {
      db.prepare(
        `INSERT INTO integration_webhook_events (id, business_id, integration_id, event_id, payload_hash)
         VALUES (?, ?, ?, ?, ?)`
      ).run(randomUUID(), integration.business_id, integration.id, eventId, payloadHash);
      const applied = applyWebsiteOrder(integration, eventId, payloadHash, normalized);
      recordAudit({
        businessId: integration.business_id, actorId: null, action: 'integration.website_order_received',
        details: { provider, eventId, orderId: applied.orderId, duplicateOrder: applied.duplicateOrder },
      });
      return applied;
    })();
    return res.json({ received: true, duplicate: false, synchronized: true, orderId: result.orderId, duplicateOrder: result.duplicateOrder });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      const prior = db.prepare(
        'SELECT payload_hash FROM integration_webhook_events WHERE integration_id = ? AND event_id = ?'
      ).get(integration.id, eventId);
      if (prior?.payload_hash === payloadHash) {
        return res.json({ received: true, duplicate: true, synchronized: false });
      }
      if (prior) {
        return res.status(409).json({ code: 'WEBHOOK_EVENT_CONFLICT', message: 'Webhook event ID was already used with a different payload.' });
      }
      const existingOrder = normalized && db.prepare(
        'SELECT id FROM orders WHERE website_integration_id=? AND external_order_id=?'
      ).get(integration.id, normalized.externalOrderId);
      if (existingOrder) return res.json({ received: true, duplicate: true, synchronized: true, orderId: existingOrder.id });
      return res.status(409).json({ code: 'WEBHOOK_EVENT_CONFLICT', message: 'Webhook event ID was already used with a different payload.' });
    }
    const status = error.code === 'INSUFFICIENT_STOCK' ? 409
      : error.code === 'ORDER_MAPPING_CONFLICT' ? 409
      : error.code === 'PRODUCT_MAPPING_NOT_FOUND' ? 422
        : error.code === 'BRANCH_UNAVAILABLE' ? 503 : 400;
    const messages = {
      INSUFFICIENT_STOCK: 'Insufficient stock for one or more order items.',
      PRODUCT_MAPPING_NOT_FOUND: 'One or more order products are not mapped.',
      ORDER_MAPPING_CONFLICT: 'The local order is already associated with a different external order.',
      BRANCH_UNAVAILABLE: 'No active branch is available to fulfill the order.',
      INVALID_ORDER: 'Invalid website order payload.',
    };
    return res.status(status).json({ code: error.code || 'INVALID_ORDER', message: messages[error.code] || 'Unable to process website order.' });
  }
});

// Offline uploads use a client-supplied idempotency key and are processed as cash sales.
app.post('/api/offline/sync', authRequired, requirePermission('orders.create'),
  enforceFeature(db, 'offline_sync'), (req, res) => {
  const parsed = z.object({
    clientId: z.string().trim().min(8).max(120),
    orders: z.array(z.object({
      customerId: z.string().nullable().optional(), branchId: z.string().nullable().optional(),
      items: z.array(z.object({
        productId: z.string().min(1),
        quantity: z.number().int().positive().max(10000),
        unitPrice: z.number().finite().min(0).max(1000000000).optional(),
      })).min(1),
      paymentMethod: z.literal('cash').default('cash'),
    }).strict()).min(1).max(50),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid offline sync payload', errors: parsed.error.flatten() });
  const { clientId, orders } = parsed.data; const businessId = fromBusiness(req);
  let enabledPaymentMethods;
  try {
    enabledPaymentMethods = getPaymentMethodSettings(businessId);
  } catch (error) {
    return res.status(409).json({ message: error.message || 'Invalid payment method configuration.' });
  }
  if (!enabledPaymentMethods.cash) {
    return res.status(409).json({ message: 'Cash payments are disabled for this business. Offline sales cannot be synchronized.' });
  }
  const payloadHash = createHash('sha256').update(JSON.stringify(orders)).digest('hex');
  const prior = db.prepare('SELECT payload_hash, response_json FROM offline_sync_events WHERE business_id = ? AND user_id = ? AND client_id = ?')
    .get(businessId, req.user.id, clientId);
  if (prior) {
    if (prior.payload_hash !== payloadHash) return res.status(409).json({ message: 'This clientId was already used with a different payload.' });
    return res.json({ ...JSON.parse(prior.response_json), replayed: true });
  }
  try {
    const output = db.transaction(() => {
      const createdOrders = [];
      for (const [index, orderPayload] of orders.entries()) {
        const branchId = orderPayload.branchId || getDefaultBranchId(businessId);
        if (orderPayload.customerId && !db.prepare('SELECT id FROM customers WHERE id = ? AND business_id = ?').get(orderPayload.customerId, businessId)) {
          throw Object.assign(new Error('Customer not found.'), { status: 404 });
        }
        if (!branchId || !db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1').get(branchId, businessId)) {
          throw Object.assign(new Error('Branch not found.'), { status: 404 });
        }
        if (!userCanAccessBranch(req.user.id, businessId, branchId)) {
          throw Object.assign(new Error('This staff account is not assigned to the selected branch.'), { status: 403 });
        }
        let total = 0; const lines = []; const requestedByProduct = new Map(); const priceByProduct = new Map();
        for (const line of orderPayload.items) {
          const product = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ? AND status = ?').get(line.productId, businessId, 'active');
          const stock = getInventoryEntry(line.productId, businessId, branchId);
          if (!product || !stock) throw Object.assign(new Error('Product or branch inventory not found.'), { status: 404 });
          const unitPrice = line.unitPrice === undefined ? product.selling_price : toCents(line.unitPrice);
          if (product.open_market) {
            if (line.unitPrice === undefined || unitPrice < product.minimum_price || unitPrice > product.maximum_price) {
              throw Object.assign(new Error(`${product.name} requires a sale price within its allowed range.`), { status: 400 });
            }
          } else if (unitPrice !== product.selling_price) {
            throw Object.assign(new Error(`${product.name} does not allow a custom sale price.`), { status: 400 });
          }
          if (priceByProduct.has(product.id) && priceByProduct.get(product.id) !== unitPrice) {
            throw Object.assign(new Error('A product cannot have different prices within one offline sale.'), { status: 400 });
          }
          priceByProduct.set(product.id, unitPrice);
          const requestedQuantity = (requestedByProduct.get(product.id) || 0) + line.quantity;
          requestedByProduct.set(product.id, requestedQuantity);
          if (stock.quantity < requestedQuantity) throw Object.assign(new Error(`Insufficient stock for ${product.name}.`), { status: 409 });
          const amount = unitPrice * line.quantity;
          if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(total + amount)) {
            throw Object.assign(new Error('Order amount exceeds the supported precision.'), { status: 400 });
          }
          total += amount;
          lines.push({ line, product, stock, unitPrice, amount });
        }
        const orderId = randomUUID();
        const orderNumber = `OFF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 6).toUpperCase()}`;
        db.prepare(`INSERT INTO orders (id,business_id,branch_id,cashier_id,customer_id,order_number,source,subtotal,total,payment_status,fulfilment_status)
          VALUES (?,?,?,?,?,?, 'offline', ?, ?, 'paid', 'completed')`)
          .run(orderId, businessId, branchId, req.user.id, orderPayload.customerId || null, orderNumber, total, total);
        for (const { line, product, stock, unitPrice, amount } of lines) {
          db.prepare('INSERT INTO order_items (id,order_id,product_id,product_name,quantity,unit_price,total,unit_cost) VALUES (?,?,?,?,?,?,?,?)')
            .run(randomUUID(), orderId, product.id, product.name, line.quantity, unitPrice, amount, product.cost_price);
          db.prepare('UPDATE inventory SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(line.quantity, stock.id);
          db.prepare('UPDATE products SET quantity = quantity - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(line.quantity, product.id);
          db.prepare('INSERT INTO inventory_movements (id,business_id,product_id,branch_id,change,reason,created_by) VALUES (?,?,?,?,?,?,?)')
            .run(randomUUID(), businessId, product.id, branchId, -line.quantity, 'offline_sale', req.user.id);
        }
        const reference = `OFFPAY-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
        db.prepare('INSERT INTO payments (id,business_id,order_id,reference,provider,method,amount,status) VALUES (?,?,?,?,?,?,?,?)')
          .run(randomUUID(), businessId, orderId, reference, 'manual', 'cash', total, 'paid');
        const receiptId = randomUUID();
        db.prepare('INSERT INTO receipts (id,business_id,order_id,receipt_number,payment_reference) VALUES (?,?,?,?,?)')
          .run(receiptId, businessId, orderId, `RCPT-${randomUUID().slice(0, 8).toUpperCase()}`, reference);
        createdOrders.push({ orderId, orderNumber, receiptId, total: formatMoney(total) });
      }
      const response = { clientId, synced: createdOrders.length, orders: createdOrders, replayed: false };
      db.prepare('INSERT INTO offline_sync_events (id,business_id,user_id,client_id,payload_hash,response_json) VALUES (?,?,?,?,?,?)')
        .run(randomUUID(), businessId, req.user.id, clientId, payloadHash, JSON.stringify(response));
      recordAudit({ businessId, actorId: req.user.id, action: 'offline.sync.completed', details: { clientId, count: createdOrders.length } });
      return response;
    })();
    return res.status(201).json(output);
  } catch (error) {
    recordAudit({ businessId, actorId: req.user.id, action: 'offline.sync.failed', details: { clientId, message: error.message || 'Sync failed' } });
    return res.status(error.status || 409).json({ message: error.message || 'Offline sync failed' });
  }
});

app.get('/api/offline/sync', authRequired, requirePermission('orders.view'), (req, res) => {
  const rows = db.prepare('SELECT client_id, created_at FROM offline_sync_events WHERE business_id = ? ORDER BY created_at DESC LIMIT 100').all(fromBusiness(req));
  res.json(rows);
});

app.get('/api/offline/sales', authRequired, requirePermission('orders.view'), (req, res) => {
  res.json(listOrders(fromBusiness(req)).filter((order) => order.source === 'offline'));
});

if (process.env.NODE_ENV === 'production') {
  mountFrontend(app, path.join(__dirname, '../frontend/dist'));
}

app.use((error, req, res, next) => {
  const quota = String(error?.message || '').match(/PIM_QUOTA:(branches|products|seats)/);
  if (quota) {
    const kind = quota[1];
    return res.status(403).json({
      code: QUOTA_CODES[kind],
      quota: kind,
      message: `Your plan limit for ${kind} has been reached. Upgrade your plan or remove existing ${kind}.`,
    });
  }
  console.error(error);
  res.status(500).json({ message: 'Internal server error' });
});

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`POS.IMARA backend listening on port ${PORT}`);
  });
}

module.exports = {
  app, db, createTables, generateToken, sanitizeUser,
  configureIntegrationDependencies, drainIntegrationSyncQueue, startIntegrationSyncWorker, stopIntegrationSyncWorker,
  configureBachsDependencies, drainBachsAccountQueue, startBachsAccountWorker, stopBachsAccountWorker,
};
