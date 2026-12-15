'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { createHmac, randomUUID } = require('node:crypto');
const { z } = require('zod');
const {
  PERMISSION_FEATURES, permissionFeature,
} = require('./plan-catalog');

const FEATURE_CATALOG = [
  ['orders', 'Orders', 'Order creation and management'],
  ['products', 'Products', 'Product catalog'],
  ['inventory', 'Inventory', 'Stock and inventory operations'],
  ['customers', 'Customers', 'Customer directory and management'],
  ['payments', 'Payments', 'Payment operations'],
  ['refunds', 'Refunds', 'Refund management'],
  ['reports', 'Reports', 'Business reports'],
  ['branches', 'Branches', 'Branch operations'],
  ['staff', 'Staff', 'Staff and user management'],
  ['expenses', 'Expenses', 'Expense tracking'],
  ['suppliers', 'Suppliers', 'Supplier management'],
  ['purchases', 'Purchases', 'Purchase orders and receiving'],
  ['settings', 'Settings', 'Business settings'],
  ['stock_transfers', 'Stock transfers', 'Inter-branch stock transfers'],
  ['advanced_reports', 'Advanced reports', 'Detailed and operational reports'],
  ['api_keys', 'API keys', 'Programmatic API access'],
  ['offline_sync', 'Offline sync', 'Offline cash-sale synchronization'],
  ['integrations', 'Integrations', 'Third-party integrations'],
];

function ensurePlatformSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_admins (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
      auth_version INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS platform_admin_audit_logs (
      id TEXT PRIMARY KEY,
      platform_admin_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      details TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (platform_admin_id) REFERENCES platform_admins(id)
    );
    CREATE INDEX IF NOT EXISTS idx_platform_audit_created
      ON platform_admin_audit_logs(created_at DESC);
    CREATE TABLE IF NOT EXISTS feature_catalog (
      feature_key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      default_enabled INTEGER NOT NULL DEFAULT 1 CHECK (default_enabled IN (0,1))
    );
    CREATE TABLE IF NOT EXISTS feature_entitlement_overrides (
      id TEXT PRIMARY KEY,
      feature_key TEXT NOT NULL,
      scope_type TEXT NOT NULL CHECK (scope_type IN ('business','user','branch')),
      scope_id TEXT NOT NULL,
      enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
      reason TEXT NOT NULL,
      expires_at TEXT,
      limits_json TEXT NOT NULL DEFAULT '{}',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (feature_key, scope_type, scope_id),
      FOREIGN KEY (feature_key) REFERENCES feature_catalog(feature_key),
      FOREIGN KEY (created_by) REFERENCES platform_admins(id)
    );
    CREATE INDEX IF NOT EXISTS idx_feature_overrides_scope
      ON feature_entitlement_overrides(scope_type, scope_id, feature_key);
  `);
  const insert = db.prepare(
    'INSERT OR IGNORE INTO feature_catalog (feature_key, name, description, default_enabled) VALUES (?, ?, ?, 1)'
  );
  const seed = db.transaction(() => FEATURE_CATALOG.forEach((row) => insert.run(...row)));
  seed();
}

function effectiveFeature(db, { feature, businessId, userId, branchId }) {
  const featureRow = db.prepare(
    'SELECT default_enabled FROM feature_catalog WHERE feature_key = ?'
  ).get(feature);
  if (!featureRow) return { enabled: false, limits: {} };
  const subscription = businessId && db.prepare(
    `SELECT p.features_json,s.status,p.price FROM business_subscriptions s
     JOIN plan_catalog p ON p.id=s.plan_id
     WHERE s.business_id=?`
  ).get(businessId);
  if (!subscription || subscription.status !== 'active'
    || !Number.isFinite(Number(subscription.price)) || Number(subscription.price) <= 0) {
    return { enabled: false, limits: {}, source: 'subscription' };
  }
  const scopes = [];
  if (branchId) scopes.push(['branch', branchId, 0]);
  if (userId) scopes.push(['user', userId, 1]);
  if (businessId) scopes.push(['business', businessId, 2]);
  if (!scopes.length) return { enabled: Boolean(featureRow.default_enabled), limits: {} };
  const values = scopes.flatMap(([type, id]) => [type, id]);
  const predicate = scopes.map(() => '(scope_type = ? AND scope_id = ?)').join(' OR ');
  const override = db.prepare(
    `SELECT enabled, expires_at, limits_json FROM feature_entitlement_overrides
     WHERE feature_key = ? AND (${predicate})
       AND (expires_at IS NULL OR julianday(expires_at) > julianday('now'))
     ORDER BY CASE scope_type WHEN 'branch' THEN 0 WHEN 'user' THEN 1 ELSE 2 END LIMIT 1`
  ).get(feature, ...values);
  if (!override) {
    let planFeatures = [];
    try { planFeatures = JSON.parse(subscription.features_json || '[]'); } catch { /* fail closed below */ }
    if (Array.isArray(planFeatures)) {
      return { enabled: planFeatures.includes(feature), limits: {}, source: 'plan' };
    }
    return { enabled: false, limits: {}, source: 'subscription' };
  }
  let limits = {};
  try {
    const parsed = JSON.parse(override.limits_json || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) limits = parsed;
  } catch { /* malformed limits fail closed only for limits, not feature availability */ }
  return { enabled: Boolean(override.enabled), limits };
}

function featureForPermission(permission) {
  return PERMISSION_FEATURES[permission] || null;
}

function enforceFeature(db, permission) {
  const feature = permissionFeature(permission) || featureForPermission(permission)
    || (FEATURE_CATALOG.some(([key]) => key === permission) ? permission : null);
  if (!feature) return (_req, _res, next) => next();
  return (req, res, next) => {
    const businessId = req.user?.business_id;
    const userId = req.user?.id;
    let branchId = req.params?.branchId || req.params?.branch_id
      || req.body?.branchId || req.body?.branch_id
      || req.query?.branchId || req.query?.branch_id || null;
    if (branchId && !db.prepare(
      'SELECT id FROM branches WHERE id = ? AND business_id = ?'
    ).get(branchId, businessId)) branchId = null;
    const entitlement = effectiveFeature(db, { feature, businessId, userId, branchId });
    if (!entitlement.enabled) {
      return res.status(403).json({
        message: entitlement.source === 'subscription'
          ? 'An active paid plan is required to use business features.'
          : `This feature requires a plan that includes ${feature}.`,
        code: entitlement.source === 'subscription' ? 'SUBSCRIPTION_REQUIRED' : 'FEATURE_DISABLED',
        feature,
      });
    }
    return next();
  };
}

function installPlatformAdminRoutes(app, db, jwtSecret) {
  const router = express.Router();
  const platformJwtSecret = createHmac('sha256', jwtSecret)
    .update('posimara/platform-admin/jwt/v1')
    .digest();
  const loginRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
  });
  const adminApiRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false,
  });
  const cleanAdmin = ({ id, email, name, status, created_at }) => ({ id, email, name, status, created_at });
  const audit = (adminId, action, targetType, targetId, details = {}) => db.prepare(
    `INSERT INTO platform_admin_audit_logs
      (id, platform_admin_id, action, target_type, target_id, details)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(randomUUID(), adminId, action, targetType || null, targetId || null, JSON.stringify(details));
  const authenticate = (req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ message: 'Platform admin authentication required' });
    try {
      const claims = jwt.verify(token, platformJwtSecret);
      if (claims.token_type !== 'platform_admin' || !claims.platform_admin_id) {
        return res.status(401).json({ message: 'Invalid platform admin session' });
      }
      const admin = db.prepare('SELECT * FROM platform_admins WHERE id = ?')
        .get(claims.platform_admin_id);
      if (!admin || admin.status !== 'active'
        || claims.auth_version !== admin.auth_version) {
        return res.status(401).json({ message: 'Platform admin session is no longer valid' });
      }
      req.platformAdmin = cleanAdmin(admin);
      req.platformAdminAuthVersion = admin.auth_version;
      return next();
    } catch {
      return res.status(401).json({ message: 'Invalid or expired platform admin session' });
    }
  };

  router.post('/auth/login', loginRateLimit, (req, res) => {
    const parsed = z.object({
      email: z.string().email().max(254),
      password: z.string().min(1).max(200),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid login payload' });
    const admin = db.prepare('SELECT * FROM platform_admins WHERE email = ? COLLATE NOCASE')
      .get(parsed.data.email.trim().toLowerCase());
    if (!admin || admin.status !== 'active' || !bcrypt.compareSync(parsed.data.password, admin.password_hash)) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }
    const token = jwt.sign({
      token_type: 'platform_admin',
      platform_admin_id: admin.id,
      auth_version: admin.auth_version,
    }, platformJwtSecret, { expiresIn: '8h' });
    audit(admin.id, 'platform_admin.login', 'platform_admin', admin.id);
    return res.json({ admin: cleanAdmin(admin), token });
  });

  router.use(authenticate);
  router.use(adminApiRateLimit);
  router.get('/auth/session', (req, res) => res.json({ admin: req.platformAdmin }));
  router.post('/auth/logout', (req, res) => {
    db.transaction(() => {
      db.prepare(
        'UPDATE platform_admins SET auth_version = auth_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
      ).run(req.platformAdmin.id);
      audit(req.platformAdmin.id, 'platform_admin.logout', 'platform_admin', req.platformAdmin.id);
    })();
    return res.json({ ok: true });
  });

  router.get('/capabilities', (_req, res) => res.json({
    supported: ['overview', 'businesses', 'users', 'branches', 'business_activity', 'operations_summary', 'orders', 'payments', 'refunds', 'products', 'inventory', 'plans', 'subscriptions', 'feature_entitlements', 'support_tickets', 'announcements_read', 'audit', 'health'],
    unavailable: ['global_settings', 'global_announcement_management'],
    notes: {
      subscriptions: 'Assignments are manual. Recurring billing and payment collection are not integrated.',
      postgres: 'Platform-admin authentication and plan-assignment APIs are SQLite-only.',
      announcements: 'Existing announcements can be listed, but are business-scoped and require a business user as creator; platform-admin publishing is not supported.',
      settings: 'Existing settings are tenant-scoped; no platform-global settings schema exists.',
    },
  }));
  router.get('/plans', (_req, res) => res.json({
    items: db.prepare(
      'SELECT id,name,price,currency,billing_interval,limits_json,features_json FROM plan_catalog ORDER BY price'
    ).all().map((row) => ({
      id: row.id,
      name: row.name,
      price: row.price,
      currency: row.currency,
      interval: row.billing_interval,
      limits: JSON.parse(row.limits_json),
      features: JSON.parse(row.features_json),
    })),
  }));
  router.get('/subscriptions', (req, res) => {
    const { page, limit, offset } = pagination(req);
    const q = searchPattern(req);
    const where = `WHERE b.name LIKE ? OR COALESCE(b.email,'') LIKE ? OR b.id LIKE ?`;
    const params = [q, q, q];
    const total = db.prepare(
      `SELECT COUNT(*) AS count FROM business_subscriptions s
       JOIN businesses b ON b.id=s.business_id ${where}`
    ).get(...params).count;
    const rows = db.prepare(
      `SELECT s.business_id AS businessId,b.name AS businessName,s.plan_id AS planId,
              s.status,s.assignment_source AS assignmentSource,s.assigned_by AS assignedBy,
              s.created_at AS createdAt,s.updated_at AS updatedAt
       FROM business_subscriptions s JOIN businesses b ON b.id=s.business_id ${where}
       ORDER BY b.name COLLATE NOCASE,s.business_id LIMIT ? OFFSET ?`
    ).all(...params, limit, offset);
    return directoryResponse(res, rows, total, page, limit);
  });
  const assignPlan = (req, res) => {
    const parsed = z.object({ planId: z.string().trim().min(1).max(40) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'A valid planId is required.' });
    const plan = db.prepare('SELECT id FROM plan_catalog WHERE id=?').get(parsed.data.planId);
    if (!plan) return res.status(400).json({ code: 'INVALID_PLAN', message: 'Unknown plan ID.' });
    const business = db.prepare('SELECT id FROM businesses WHERE id=?').get(req.params.businessId);
    if (!business) return res.status(404).json({ message: 'Business not found.' });
    const before = db.prepare(
      'SELECT plan_id,status,assignment_source FROM business_subscriptions WHERE business_id=?'
    ).get(business.id);
    const changed = !before || before.plan_id !== plan.id
      || before.status !== 'active' || before.assignment_source !== 'manual';
    db.transaction(() => {
      db.prepare(`
        INSERT INTO business_subscriptions (business_id,plan_id,status,assignment_source,assigned_by)
        VALUES (?,?,'active','manual',?)
        ON CONFLICT(business_id) DO UPDATE SET plan_id=excluded.plan_id,
          status='active',assignment_source='manual',assigned_by=excluded.assigned_by,
          updated_at=CURRENT_TIMESTAMP
        WHERE business_subscriptions.plan_id<>excluded.plan_id
           OR business_subscriptions.status<>'active'
           OR business_subscriptions.assignment_source<>'manual'
      `).run(business.id, plan.id, req.platformAdmin.id);
      if (changed) {
        audit(req.platformAdmin.id, 'business.plan.assigned', 'business', business.id, {
          previousPlanId: before?.plan_id || null,
          planId: plan.id,
          source: 'manual',
        });
      }
    })();
    const subscription = db.prepare(
      `SELECT business_id AS businessId,plan_id AS planId,status,
              assignment_source AS assignmentSource,assigned_by AS assignedBy,
              created_at AS createdAt,updated_at AS updatedAt
       FROM business_subscriptions WHERE business_id=?`
    ).get(business.id);
    return res.json({ subscription, changed });
  };
  router.put('/subscriptions/:businessId', assignPlan);
  router.put('/businesses/:businessId/subscription', assignPlan);
  router.get('/health', (_req, res) => {
    try {
      db.prepare('SELECT 1 AS ok').get();
      res.json({ ok: true, database: 'ok', time: new Date().toISOString() });
    } catch {
      res.status(503).json({ ok: false, database: 'unavailable' });
    }
  });
  router.get('/overview', (_req, res) => {
    const count = (sql) => db.prepare(sql).get().count;
    const metrics = {
      businesses: {
        total: count('SELECT COUNT(*) AS count FROM businesses'),
      },
      users: {
        total: count('SELECT COUNT(*) AS count FROM users'),
        active: count("SELECT COUNT(*) AS count FROM users WHERE status = 'active'"),
      },
      branches: {
        total: count('SELECT COUNT(*) AS count FROM branches'),
        active: count('SELECT COUNT(*) AS count FROM branches WHERE is_active = 1'),
      },
      orders: {
        total: count('SELECT COUNT(*) AS count FROM orders'),
        paid: count("SELECT COUNT(*) AS count FROM orders WHERE payment_status = 'paid'"),
        grossRevenueCents: db.prepare(
          "SELECT COALESCE(SUM(total), 0) AS value FROM orders WHERE payment_status = 'paid'"
        ).get().value,
      },
      payments: {
        total: count('SELECT COUNT(*) AS count FROM payments'),
        paid: count("SELECT COUNT(*) AS count FROM payments WHERE status = 'paid'"),
        paidAmountCents: db.prepare(
          "SELECT COALESCE(SUM(amount), 0) AS value FROM payments WHERE status = 'paid'"
        ).get().value,
      },
      refunds: {
        total: count('SELECT COUNT(*) AS count FROM refunds'),
        pending: count("SELECT COUNT(*) AS count FROM refunds WHERE status = 'pending'"),
        approved: count("SELECT COUNT(*) AS count FROM refunds WHERE status = 'approved'"),
        approvedAmountCents: db.prepare(
          "SELECT COALESCE(SUM(amount), 0) AS value FROM refunds WHERE status = 'approved'"
        ).get().value,
      },
      products: {
        total: count('SELECT COUNT(*) AS count FROM products'),
        active: count("SELECT COUNT(*) AS count FROM products WHERE status = 'active'"),
      },
      inventory: {
        trackedProducts: count('SELECT COUNT(DISTINCT product_id) AS count FROM inventory'),
        availableUnits: db.prepare(
          'SELECT COALESCE(SUM(quantity - reserved), 0) AS value FROM inventory'
        ).get().value,
        lowStockProducts: db.prepare(
          `SELECT COUNT(*) AS count FROM (
             SELECT p.id FROM products p
             LEFT JOIN inventory i ON i.product_id = p.id
             GROUP BY p.id, p.min_stock
             HAVING CASE WHEN COUNT(i.id) = 0 THEN p.quantity
                         ELSE COALESCE(SUM(i.quantity - i.reserved), 0) END <= p.min_stock
           )`
        ).get().count,
      },
      supportTickets: {
        total: count('SELECT COUNT(*) AS count FROM support_tickets'),
        open: count("SELECT COUNT(*) AS count FROM support_tickets WHERE status IN ('open','in_progress')"),
      },
    };
    return res.json(metrics);
  });

  function pagination(req) {
    const page = Math.max(1, Math.min(Number.parseInt(req.query.page, 10) || 1, 1000000));
    const limit = Math.max(1, Math.min(Number.parseInt(req.query.limit, 10) || 25, 100));
    return { page, limit, offset: (page - 1) * limit };
  }
  function searchPattern(req) {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    return q ? `%${q}%` : '%';
  }
  function directoryResponse(res, rows, total, page, limit) {
    return res.json({ items: rows, pagination: { page, limit, total } });
  }
  router.get('/businesses', (req, res) => {
    const { page, limit, offset } = pagination(req); const q = searchPattern(req);
    const where = `WHERE b.name LIKE ? OR COALESCE(b.email,'') LIKE ? OR COALESCE(b.phone,'') LIKE ?`;
    const params = [q, q, q];
    const total = db.prepare(`SELECT COUNT(*) AS count FROM businesses b ${where}`).get(...params).count;
    const rows = db.prepare(
      `SELECT b.id, b.name, b.email, b.phone, b.currency, b.timezone, b.created_at,
        (SELECT COUNT(*) FROM users u WHERE u.business_id = b.id) AS user_count,
        (SELECT COUNT(*) FROM branches br WHERE br.business_id = b.id) AS branch_count,
        (SELECT COUNT(*) FROM orders o WHERE o.business_id = b.id) AS order_count
       FROM businesses b ${where} ORDER BY b.created_at DESC, b.id LIMIT ? OFFSET ?`
    ).all(...params, limit, offset);
    return directoryResponse(res, rows, total, page, limit);
  });
  router.get('/users', (req, res) => {
    const { page, limit, offset } = pagination(req); const q = searchPattern(req);
    const where = `WHERE u.name LIKE ? OR u.email LIKE ? OR b.name LIKE ?`;
    const params = [q, q, q];
    const total = db.prepare(
      `SELECT COUNT(*) AS count FROM users u JOIN businesses b ON b.id = u.business_id ${where}`
    ).get(...params).count;
    const rows = db.prepare(
      `SELECT u.id, u.business_id, b.name AS business_name, u.name, u.email, u.role,
              u.status, u.created_at
       FROM users u JOIN businesses b ON b.id = u.business_id ${where}
       ORDER BY u.created_at DESC, u.id LIMIT ? OFFSET ?`
    ).all(...params, limit, offset);
    return directoryResponse(res, rows, total, page, limit);
  });
  router.get('/branches', (req, res) => {
    const { page, limit, offset } = pagination(req); const q = searchPattern(req);
    const where = `WHERE br.name LIKE ? OR COALESCE(br.address,'') LIKE ? OR b.name LIKE ?`;
    const params = [q, q, q];
    const total = db.prepare(
      `SELECT COUNT(*) AS count FROM branches br JOIN businesses b ON b.id = br.business_id ${where}`
    ).get(...params).count;
    const rows = db.prepare(
      `SELECT br.id, br.business_id, b.name AS business_name, br.name, br.address,
              br.is_active, br.created_at,
              (SELECT COUNT(*) FROM orders o WHERE o.business_id = br.business_id AND o.branch_id = br.id) AS order_count,
              (SELECT COUNT(*) FROM products p WHERE p.business_id = br.business_id AND p.branch_id = br.id) AS product_count
       FROM branches br JOIN businesses b ON b.id = br.business_id ${where}
       ORDER BY br.created_at DESC, br.id LIMIT ? OFFSET ?`
    ).all(...params, limit, offset);
    return directoryResponse(res, rows, total, page, limit);
  });
  router.get('/operations/summary', (_req, res) => {
    const scalar = (sql) => db.prepare(sql).get().value;
    return res.json({
      sales: {
        paidOrders: db.prepare("SELECT COUNT(*) AS value FROM orders WHERE payment_status = 'paid'").get().value,
        grossRevenueCents: scalar("SELECT COALESCE(SUM(total), 0) AS value FROM orders WHERE payment_status = 'paid'"),
      },
      orders: {
        total: db.prepare('SELECT COUNT(*) AS value FROM orders').get().value,
        pending: db.prepare("SELECT COUNT(*) AS value FROM orders WHERE payment_status = 'pending'").get().value,
        paid: db.prepare("SELECT COUNT(*) AS value FROM orders WHERE payment_status = 'paid'").get().value,
        refunded: db.prepare("SELECT COUNT(*) AS value FROM orders WHERE payment_status = 'refunded'").get().value,
      },
      payments: {
        total: db.prepare('SELECT COUNT(*) AS value FROM payments').get().value,
        paid: db.prepare("SELECT COUNT(*) AS value FROM payments WHERE status = 'paid'").get().value,
        paidAmountCents: scalar("SELECT COALESCE(SUM(amount), 0) AS value FROM payments WHERE status = 'paid'"),
      },
      refunds: {
        total: db.prepare('SELECT COUNT(*) AS value FROM refunds').get().value,
        pending: db.prepare("SELECT COUNT(*) AS value FROM refunds WHERE status = 'pending'").get().value,
        approved: db.prepare("SELECT COUNT(*) AS value FROM refunds WHERE status = 'approved'").get().value,
        approvedAmountCents: scalar("SELECT COALESCE(SUM(amount), 0) AS value FROM refunds WHERE status = 'approved'"),
      },
      products: {
        total: db.prepare('SELECT COUNT(*) AS value FROM products').get().value,
        active: db.prepare("SELECT COUNT(*) AS value FROM products WHERE status = 'active'").get().value,
      },
      inventory: {
        trackedProducts: db.prepare('SELECT COUNT(DISTINCT product_id) AS value FROM inventory').get().value,
        availableUnits: scalar('SELECT COALESCE(SUM(quantity - reserved), 0) AS value FROM inventory'),
      },
    });
  });
  const operationDirectory = (table, joins, where, select, orderBy) => (req, res) => {
    const { page, limit, offset } = pagination(req);
    const q = searchPattern(req);
    const params = where ? [q, q, q] : [];
    const filter = where ? `WHERE ${where}` : '';
    const total = db.prepare(`SELECT COUNT(*) AS count FROM ${table} ${joins} ${filter}`).get(...params).count;
    const rows = db.prepare(
      `SELECT ${select} FROM ${table} ${joins} ${filter} ORDER BY ${orderBy} LIMIT ? OFFSET ?`
    ).all(...params, limit, offset);
    return directoryResponse(res, rows, total, page, limit);
  };
  router.get('/operations/orders', operationDirectory(
    'orders o',
    'JOIN businesses b ON b.id = o.business_id LEFT JOIN branches br ON br.id = o.branch_id',
    'o.order_number LIKE ? OR b.name LIKE ? OR COALESCE(br.name, \'\') LIKE ?',
    `o.id, o.business_id, b.name AS business_name, o.branch_id, br.name AS branch_name,
     o.order_number, o.source, o.subtotal, o.discount, o.tax, o.total,
     o.payment_status, o.fulfilment_status, o.created_at`,
    'o.created_at DESC, o.id'
  ));
  router.get('/operations/payments', operationDirectory(
    'payments p',
    'JOIN businesses b ON b.id = p.business_id JOIN orders o ON o.id = p.order_id',
    'p.reference LIKE ? OR COALESCE(p.external_reference, \'\') LIKE ? OR b.name LIKE ?',
    `p.id, p.business_id, b.name AS business_name, p.order_id, o.order_number,
     p.reference, p.external_reference, p.provider, p.method, p.amount, p.status, p.created_at`,
    'p.created_at DESC, p.id'
  ));
  router.get('/operations/refunds', operationDirectory(
    'refunds r',
    'JOIN businesses b ON b.id = r.business_id JOIN orders o ON o.id = r.order_id',
    'COALESCE(r.reason, \'\') LIKE ? OR o.order_number LIKE ? OR b.name LIKE ?',
    `r.id, r.business_id, b.name AS business_name, r.order_id, o.order_number,
     r.payment_id, r.amount, r.reason, r.status, r.created_at, r.updated_at`,
    'r.created_at DESC, r.id'
  ));
  router.get('/operations/products', operationDirectory(
    'products p',
    'JOIN businesses b ON b.id = p.business_id LEFT JOIN branches br ON br.id = p.branch_id',
    'p.name LIKE ? OR COALESCE(p.sku, \'\') LIKE ? OR b.name LIKE ?',
    `p.id, p.business_id, b.name AS business_name, p.branch_id, br.name AS branch_name,
     p.name, p.sku, p.barcode, p.category, p.selling_price, p.cost_price, p.quantity,
     p.min_stock, p.status, p.created_at, p.updated_at`,
    'p.created_at DESC, p.id'
  ));
  router.get('/operations/inventory', operationDirectory(
    'inventory i',
    `JOIN businesses b ON b.id = i.business_id JOIN products p ON p.id = i.product_id
     LEFT JOIN branches br ON br.id = i.branch_id`,
    'p.name LIKE ? OR COALESCE(p.sku, \'\') LIKE ? OR b.name LIKE ?',
    `i.id, i.business_id, b.name AS business_name, i.product_id, p.name AS product_name,
     p.sku, i.branch_id, br.name AS branch_name, i.quantity, i.reserved,
     (i.quantity - i.reserved) AS available_quantity, i.created_at, i.updated_at`,
    'i.updated_at DESC, i.id'
  ));
  router.get('/businesses/:businessId/activity', (req, res) => {
    const business = db.prepare('SELECT id FROM businesses WHERE id = ?').get(req.params.businessId);
    if (!business) return res.status(404).json({ message: 'Business not found' });
    const { page, limit, offset } = pagination(req);
    const total = db.prepare('SELECT COUNT(*) AS count FROM audit_logs WHERE business_id = ?')
      .get(business.id).count;
    const rows = db.prepare(
      `SELECT id, business_id, actor_id, action, details, created_at FROM audit_logs
       WHERE business_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`
    ).all(business.id, limit, offset);
    return directoryResponse(res, rows, total, page, limit);
  });
  router.get('/features', (_req, res) => {
    const features = db.prepare(
      'SELECT feature_key, name, description, default_enabled FROM feature_catalog ORDER BY feature_key'
    ).all().map((row) => ({ ...row, default_enabled: Boolean(row.default_enabled) }));
    res.json({ features });
  });
  router.get('/features/overrides', (req, res) => {
    const { page, limit, offset } = pagination(req);
    const total = db.prepare('SELECT COUNT(*) AS count FROM feature_entitlement_overrides').get().count;
    const rows = db.prepare(
      `SELECT id, feature_key, scope_type, scope_id, enabled, reason, expires_at, limits_json, created_by, created_at, updated_at
       FROM feature_entitlement_overrides ORDER BY updated_at DESC, id LIMIT ? OFFSET ?`
    ).all(limit, offset).map((row) => {
      let limits = {};
      try { limits = JSON.parse(row.limits_json); } catch { /* retain safe empty limits */ }
      const { limits_json, ...rest } = row;
      return { ...rest, enabled: Boolean(row.enabled), limits };
    });
    return directoryResponse(res, rows, total, page, limit);
  });
  router.put('/features/:featureKey/overrides', (req, res) => {
    const parsed = z.object({
      scope: z.enum(['business', 'user', 'branch']),
      scopeId: z.string().min(1).max(128),
      enabled: z.boolean(),
      reason: z.string().trim().min(3).max(500),
      expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
      limits: z.record(z.string(), z.union([z.number().finite().nonnegative(), z.boolean(), z.string().max(100)])).default({}),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid feature override', errors: parsed.error.flatten() });
    if (!db.prepare('SELECT feature_key FROM feature_catalog WHERE feature_key = ?').get(req.params.featureKey)) {
      return res.status(404).json({ message: 'Feature not found' });
    }
    const { scope, scopeId, enabled, reason, expiresAt, limits } = parsed.data;
    const table = scope === 'business' ? 'businesses' : scope === 'user' ? 'users' : 'branches';
    const target = db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(scopeId);
    if (!target) return res.status(404).json({ message: `${scope} not found` });
    const expires = expiresAt || null;
    const overrideId = randomUUID();
    const save = db.transaction(() => {
      const previous = db.prepare(
        `SELECT enabled, reason, expires_at, limits_json FROM feature_entitlement_overrides
         WHERE feature_key = ? AND scope_type = ? AND scope_id = ?`
      ).get(req.params.featureKey, scope, scopeId);
      db.prepare(
        `INSERT INTO feature_entitlement_overrides
          (id, feature_key, scope_type, scope_id, enabled, reason, expires_at, limits_json, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(feature_key, scope_type, scope_id) DO UPDATE SET
           enabled = excluded.enabled, reason = excluded.reason, expires_at = excluded.expires_at,
           limits_json = excluded.limits_json, created_by = excluded.created_by,
           updated_at = CURRENT_TIMESTAMP`
      ).run(overrideId, req.params.featureKey, scope, scopeId, enabled ? 1 : 0,
        reason, expires, JSON.stringify(limits), req.platformAdmin.id);
      const row = db.prepare(
        `SELECT id FROM feature_entitlement_overrides
         WHERE feature_key = ? AND scope_type = ? AND scope_id = ?`
      ).get(req.params.featureKey, scope, scopeId);
      audit(req.platformAdmin.id, 'feature.override.updated', scope, scopeId, {
        feature: req.params.featureKey,
        previous: previous ? {
          enabled: Boolean(previous.enabled), reason: previous.reason, expiresAt: previous.expires_at,
        } : null,
        next: { enabled, reason, expiresAt: expires, limits },
      });
      return row;
    });
    const saved = save();
    return res.json({
      id: saved.id, feature: req.params.featureKey, scope, scopeId, enabled,
      reason, expiresAt: expires, limits,
    });
  });
  router.delete('/features/:featureKey/overrides/:scope/:scopeId', (req, res) => {
    if (!['business', 'user', 'branch'].includes(req.params.scope)) {
      return res.status(400).json({ message: 'Invalid override scope' });
    }
    const remove = db.transaction(() => {
      const previous = db.prepare(
        `SELECT enabled, reason, expires_at, limits_json FROM feature_entitlement_overrides
         WHERE feature_key = ? AND scope_type = ? AND scope_id = ?`
      ).get(req.params.featureKey, req.params.scope, req.params.scopeId);
      if (!previous) return false;
      db.prepare(
        `DELETE FROM feature_entitlement_overrides
         WHERE feature_key = ? AND scope_type = ? AND scope_id = ?`
      ).run(req.params.featureKey, req.params.scope, req.params.scopeId);
      audit(req.platformAdmin.id, 'feature.override.removed', req.params.scope, req.params.scopeId, {
        feature: req.params.featureKey,
        previous: { enabled: Boolean(previous.enabled), reason: previous.reason, expiresAt: previous.expires_at },
      });
      return true;
    });
    if (!remove()) return res.status(404).json({ message: 'Feature override not found' });
    return res.json({ ok: true });
  });
  router.get('/support/tickets', (req, res) => {
    const { page, limit, offset } = pagination(req);
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const q = searchPattern(req);
    const clauses = ['(t.subject LIKE ? OR t.message LIKE ? OR b.name LIKE ?)'];
    const params = [q, q, q];
    if (['open', 'in_progress', 'resolved'].includes(status)) {
      clauses.push('t.status = ?'); params.push(status);
    }
    const where = `WHERE ${clauses.join(' AND ')}`;
    const total = db.prepare(
      `SELECT COUNT(*) AS count FROM support_tickets t JOIN businesses b ON b.id=t.business_id ${where}`
    ).get(...params).count;
    const rows = db.prepare(
      `SELECT t.id, t.business_id, b.name AS business_name, t.user_id, u.name AS user_name,
              t.subject, t.message, t.status, t.staff_response, t.created_at, t.updated_at
       FROM support_tickets t JOIN businesses b ON b.id=t.business_id
       JOIN users u ON u.id=t.user_id ${where}
       ORDER BY t.updated_at DESC, t.id LIMIT ? OFFSET ?`
    ).all(...params, limit, offset);
    return directoryResponse(res, rows, total, page, limit);
  });
  router.patch('/support/tickets/:ticketId', (req, res) => {
    const parsed = z.object({
      status: z.enum(['open', 'in_progress', 'resolved']).optional(),
      staffResponse: z.string().max(10000).optional(),
    }).strict().refine((value) => Object.keys(value).length > 0).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid support ticket update' });
    const existing = db.prepare('SELECT id, status, staff_response FROM support_tickets WHERE id = ?')
      .get(req.params.ticketId);
    if (!existing) return res.status(404).json({ message: 'Support ticket not found' });
    const status = parsed.data.status ?? existing.status;
    const response = parsed.data.staffResponse ?? existing.staff_response;
    db.transaction(() => {
      db.prepare(
        'UPDATE support_tickets SET status = ?, staff_response = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
      ).run(status, response, existing.id);
      audit(req.platformAdmin.id, 'support.ticket.updated', 'support_ticket', existing.id, {
        previousStatus: existing.status, status,
        responseChanged: Object.hasOwn(parsed.data, 'staffResponse'),
      });
    })();
    return res.json({ id: existing.id, status, staff_response: response });
  });
  router.get('/announcements', (req, res) => {
    const { page, limit, offset } = pagination(req); const q = searchPattern(req);
    const where = `WHERE a.title LIKE ? OR a.message LIKE ? OR b.name LIKE ?`;
    const params = [q, q, q];
    const total = db.prepare(
      `SELECT COUNT(*) AS count FROM system_announcements a
       JOIN businesses b ON b.id = a.business_id ${where}`
    ).get(...params).count;
    const rows = db.prepare(
      `SELECT a.id, a.business_id, b.name AS business_name, a.title, a.message,
              a.severity, a.expires_at, a.created_by, u.name AS creator_name, a.created_at
       FROM system_announcements a JOIN businesses b ON b.id = a.business_id
       JOIN users u ON u.id = a.created_by ${where}
       ORDER BY a.created_at DESC, a.id LIMIT ? OFFSET ?`
    ).all(...params, limit, offset);
    return directoryResponse(res, rows, total, page, limit);
  });
  router.get('/audit', (req, res) => {
    const { page, limit, offset } = pagination(req);
    const total = db.prepare('SELECT COUNT(*) AS count FROM platform_admin_audit_logs').get().count;
    const rows = db.prepare(
      `SELECT l.id, l.platform_admin_id, a.email AS admin_email, l.action,
              l.target_type, l.target_id, l.details, l.created_at
       FROM platform_admin_audit_logs l JOIN platform_admins a ON a.id=l.platform_admin_id
       ORDER BY l.created_at DESC, l.rowid DESC LIMIT ? OFFSET ?`
    ).all(limit, offset);
    return directoryResponse(res, rows, total, page, limit);
  });
  app.use('/api/platform-admin', router);
  // Keep the initial MVP alias while clients migrate to the documented prefix.
  app.use('/api/platform', router);
}

module.exports = {
  ensurePlatformSchema,
  effectiveFeature,
  enforceFeature,
  featureForPermission,
  installPlatformAdminRoutes,
};
