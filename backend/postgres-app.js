'use strict';

const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const { z } = require('zod');
const { PLAN_CATALOG } = require('./plan-catalog');
const {
  requirePostgresFeature,
  requirePostgresPermissionFeature,
  resolvePostgresEntitlement,
} = require('./postgres-plan-entitlements');
const { mountPostgresPosRoutes } = require('./postgres-pos-routes');
const { mountPostgresAccountRoutes } = require('./postgres-account-routes');
const { mountPostgresPurchaseRoutes } = require('./postgres-purchase-routes');
const { mountPostgresOperationsRoutes } = require('./postgres-operations-routes');
const { mountPostgresPaymentRoutes } = require('./postgres-payment-routes');
const { mountPostgresCatalogRoutes } = require('./postgres-catalog-routes');
const { mountPostgresTenantRoutes } = require('./postgres-tenant-routes');
const { mountPostgresOfflineRoutes } = require('./postgres-offline-routes');
const { mountPostgresIntegrationRoutes } = require('./postgres-integration-routes');
const { mountPostgresApiKeyRoutes, permissionFingerprint } = require('./postgres-api-key-routes');
const { mountPostgresReportRoutes } = require('./postgres-report-routes');
const { createPostgresBachsService } = require('./postgres-bachs');

const ROLE_PERMISSIONS = {
  Owner: ['*'],
  Administrator: ['*'],
  Manager: ['orders.create', 'orders.view', 'orders.manage', 'products.view', 'products.manage', 'inventory.manage', 'inventory.view', 'inventory.adjust', 'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.receive', 'customers.view', 'customers.manage', 'reports.view', 'payments.view', 'payments.create', 'payments.confirm_manual', 'payments.verify', 'refunds.manage', 'staff.view', 'staff.manage', 'branches.view', 'branches.manage', 'expenses.view', 'expenses.manage', 'settings.manage'],
  Cashier: ['orders.create', 'orders.view', 'products.view', 'customers.view', 'customers.manage', 'payments.create', 'payments.view'],
  'Inventory Staff': ['products.view', 'products.manage', 'inventory.manage', 'inventory.view', 'inventory.adjust', 'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.receive', 'branches.view'],
  Accountant: ['orders.view', 'payments.view', 'payments.verify', 'refunds.manage', 'reports.view', 'expenses.view', 'expenses.manage'],
};

const BUSINESS_COLUMNS = new Set(['name', 'email', 'phone', 'address', 'currency', 'timezone']);
const BUSINESS_PROFILE_SQL = `
  SELECT id, name, email, phone, address, currency, timezone, logo_data_url, created_at, updated_at
  FROM businesses WHERE id = $1
`;

function sanitizeUser(user) {
  if (!user) return null;
  const { password_hash: passwordHash, ...safeUser } = user;
  return safeUser;
}

function createPostgresApp({ database, jwtSecret, env = process.env, bachsService, bachsDependencies } = {}) {
  if (!database || typeof database.query !== 'function'
    || typeof database.transaction !== 'function') {
    throw new TypeError('A PostgreSQL database is required.');
  }
  if (typeof jwtSecret !== 'string' || jwtSecret.length === 0) {
    throw new TypeError('JWT_SECRET is required.');
  }

  const app = express();
  const bachs = bachsService || createPostgresBachsService({ database, env, dependencies: bachsDependencies });
  app.locals.bachsService = bachs;
  const allowedOrigins = (env.CORS_ORIGINS
    || (env.NODE_ENV === 'production' ? '' : 'http://localhost:5173,http://127.0.0.1:5173'))
    .split(',').map((origin) => origin.trim()).filter(Boolean);
  const authRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.use(cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error('Origin is not allowed by CORS'));
    },
    credentials: true,
  }));
  app.use(express.json({
    limit: '2mb',
    type(req) {
      const pathname = req.originalUrl.split('?')[0];
      if (pathname === '/api/products' || pathname.startsWith('/api/products/')) return false;
      return req.is('application/json');
    },
    verify(req, res, buffer) {
      if ([
        '/api/payments/mock/webhook',
        '/api/webhooks/bachs',
        '/api/payments/bachs/webhook',
      ].includes(req.originalUrl.split('?')[0])) req.rawBody = Buffer.from(buffer);
    },
  }));
  const productJsonParser = express.json({ limit: '5mb' });
  app.use('/api/products', (req, res, next) => {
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

  async function authRequired(req, res, next) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    if (token.startsWith('pim_live_')) {
      if (!/^pim_live_[A-Za-z0-9_-]{43}$/.test(token)) {
        return res.status(401).json({ message: 'Invalid or expired API key' });
      }
      try {
        const tokenHash = createHash('sha256').update(token).digest('hex');
        const result = await database.query(
          `SELECT u.*,k.id AS api_key_id,k.business_id AS api_key_business_id,
                  k.creator_role AS api_key_creator_role,k.permissions_hash AS api_key_permissions_hash,
                  k.creator_auth_version AS api_key_creator_auth_version,
                  k.expires_at AS api_key_expires_at,k.revoked_at AS api_key_revoked_at
           FROM api_keys k JOIN users u
             ON u.id=k.creator_id AND u.business_id=k.business_id
           WHERE k.token_hash=$1 LIMIT 1`,
          [tokenHash],
        );
        const user = result.rows[0];
        if (!user || user.api_key_revoked_at
          || !Number.isFinite(new Date(user.api_key_expires_at).valueOf())
          || new Date(user.api_key_expires_at).valueOf() <= Date.now()) {
          return res.status(401).json({ message: 'Invalid or expired API key' });
        }

        let invalidationReason = null;
        if (user.status !== 'active') invalidationReason = 'creator_disabled';
        else if (user.business_id !== user.api_key_business_id) invalidationReason = 'creator_business_changed';
        else if (user.role !== user.api_key_creator_role
          || permissionFingerprint(user.role) !== user.api_key_permissions_hash) {
          invalidationReason = 'creator_role_or_permissions_changed';
        } else if ((user.auth_version ?? 0) !== user.api_key_creator_auth_version) {
          invalidationReason = 'creator_credentials_changed';
        }
        if (invalidationReason) {
          await database.transaction(async (tx) => {
            const revoked = await tx.query(
              `UPDATE api_keys SET revoked_at=CURRENT_TIMESTAMP,revocation_reason=$1
               WHERE id=$2 AND business_id=$3 AND revoked_at IS NULL RETURNING id`,
              [invalidationReason, user.api_key_id, user.api_key_business_id],
            );
            if (revoked.rows[0]) {
              await tx.query(
                `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
                 VALUES ($1,$2,NULL,'api_key.invalidated',$3::jsonb)`,
                [
                  randomUUID(), user.api_key_business_id,
                  JSON.stringify({
                    keyId: user.api_key_id, creatorId: user.id, reason: invalidationReason,
                  }),
                ],
              );
            }
          });
          return res.status(401).json({ message: 'Invalid or expired API key' });
        }

        const touched = await database.query(
          `UPDATE api_keys SET last_used_at=CURRENT_TIMESTAMP
           WHERE id=$1 AND business_id=$2 AND revoked_at IS NULL
             AND expires_at>CURRENT_TIMESTAMP RETURNING id`,
          [user.api_key_id, user.api_key_business_id],
        );
        if (!touched.rows[0]) return res.status(401).json({ message: 'Invalid or expired API key' });
        const {
          api_key_id: _apiKeyId,
          api_key_business_id: _apiKeyBusinessId,
          api_key_creator_role: _apiKeyCreatorRole,
          api_key_permissions_hash: _apiKeyPermissionsHash,
          api_key_creator_auth_version: _apiKeyCreatorAuthVersion,
          api_key_expires_at: _apiKeyExpiresAt,
          api_key_revoked_at: _apiKeyRevokedAt,
          ...creator
        } = user;
        req.user = sanitizeUser(creator);
        const apiKeyEntitlement = await resolvePostgresEntitlement(
          database, req.user.business_id, 'api_keys',
        );
        if (!apiKeyEntitlement.enabled) {
          return res.status(403).json({
            message: 'API keys require a Business plan.',
            code: 'FEATURE_DISABLED',
            feature: 'api_keys',
          });
        }
        return next();
      } catch (error) {
        return next(error);
      }
    }

    let decoded;
    try {
      decoded = jwt.verify(token, jwtSecret);
    } catch {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    try {
      const { rows } = await database.query('SELECT * FROM users WHERE id = $1', [decoded.id]);
      const user = rows[0];
      if (!user) return res.status(401).json({ message: 'User not found' });
      if (user.status !== 'active') {
        return res.status(401).json({ message: 'User account is inactive' });
      }
      if ((decoded.auth_version ?? 0) !== (user.auth_version ?? 0)) {
        return res.status(401).json({ message: 'Session is no longer valid' });
      }
      req.user = sanitizeUser(user);
      return next();
    } catch (error) {
      return next(error);
    }
  }

  function requirePermission(permission) {
    return (req, res, next) => {
      const permissions = ROLE_PERMISSIONS[req.user?.role] || [];
      if (!req.user) return res.status(401).json({ message: 'Authentication required' });
      if (!permissions.includes('*') && !permissions.includes(permission)) {
        return res.status(403).json({ message: `You do not have permission to ${permission}` });
      }
      return requirePostgresPermissionFeature(database, permission)(req, res, next);
    };
  }

  app.use('/api/offline/sync', authRequired, requirePostgresFeature(database, 'offline_sync'));
  app.use(['/api/api-keys', '/api/developer-keys'], authRequired, requirePostgresFeature(database, 'api_keys'));
  app.use('/api/integrations', authRequired, requirePostgresFeature(database, 'integrations'));
  app.use('/api/inventory/transfers', authRequired, requirePostgresFeature(database, 'stock_transfers'));
  app.use([
    '/api/reports/branches', '/api/reports/branch-performance',
    '/api/reports/profit-and-loss', '/api/reports/profit-loss',
    '/api/reports/cashiers', '/api/reports/cashier-performance',
    '/api/reports/analytics', '/api/reports/expenses',
    '/api/reports/inventory', '/api/reports/payments', '/api/reports/refunds',
    '/api/reports/products', '/api/staff/:staffId/sales',
  ], authRequired, requirePostgresFeature(database, 'advanced_reports'));

  function tokenFor(user) {
    return jwt.sign({
      id: user.id,
      business_id: user.business_id,
      email: user.email,
      role: user.role,
      auth_version: user.auth_version || 0,
    }, jwtSecret, { expiresIn: '7d' });
  }

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, message: 'POS.IMARA PostgreSQL API is running', time: new Date().toISOString() });
  });

  app.post('/api/auth/register', authRateLimit, async (req, res, next) => {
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

    const { businessName, name, password } = parsed.data;
    const email = parsed.data.email.toLowerCase();
    try {
      const existing = await database.query(
        'SELECT id FROM users WHERE lower(email) = lower($1)',
        [email],
      );
      if (existing.rows.length) {
        return res.status(409).json({ message: 'An account with this email already exists.' });
      }

      const businessId = randomUUID();
      const branchId = randomUUID();
      const userId = randomUUID();
      const passwordHash = await bcrypt.hash(password, 10);
      const user = await database.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO businesses (id, name, email, phone, currency, timezone)
           VALUES ($1, $2, $3, '', 'NGN', 'Africa/Lagos')`,
          [businessId, businessName, email],
        );
        await tx.query(
          `INSERT INTO business_subscriptions (business_id,plan_id,status,assignment_source)
           VALUES ($1,'free','active','signup')`,
          [businessId],
        );
        await tx.query(
          `INSERT INTO branches (id, business_id, name, address)
           VALUES ($1, $2, 'Main Branch', 'Head Office')`,
          [branchId, businessId],
        );
        const inserted = await tx.query(
          `INSERT INTO users (id, business_id, name, email, password_hash, role, status)
           VALUES ($1, $2, $3, $4, $5, 'Owner', 'active') RETURNING *`,
          [userId, businessId, name, email, passwordHash],
        );
        await tx.query(
          `INSERT INTO staff_members (id, business_id, user_id, role, status, created_by)
           VALUES ($1, $2, $3, 'Owner', 'active', $3)`,
          [randomUUID(), businessId, userId],
        );
        await tx.query(
          `INSERT INTO bachs_business_accounts (business_id,status,idempotency_key)
           VALUES ($1,'pending',$2)`,
          [businessId, `bachs-account-${businessId}`],
        );
        return inserted.rows[0];
      });
      return res.status(201).json({ user: sanitizeUser(user), token: tokenFor(user) });
    } catch (error) {
      if (error.code === '23505') {
        return res.status(409).json({ message: 'An account with this email already exists.' });
      }
      return next(error);
    }
  });

  app.post('/api/auth/login', authRateLimit, async (req, res, next) => {
    const parsed = z.object({
      email: z.string().email(),
      password: z.string().min(8),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid login payload' });

    try {
      const result = await database.query(
        'SELECT * FROM users WHERE lower(email) = lower($1)',
        [parsed.data.email],
      );
      const user = result.rows[0];
      if (!user || user.status !== 'active'
        || !(await bcrypt.compare(parsed.data.password, user.password_hash))) {
        return res.status(401).json({ message: 'Invalid email or password' });
      }
      return res.json({ user: sanitizeUser(user), token: tokenFor(user) });
    } catch (error) {
      return next(error);
    }
  });

  app.get('/api/auth/session', authRequired, (req, res) => res.json({ user: req.user }));

  app.get('/api/business/subscription', authRequired, async (req, res, next) => {
    try {
      const result = await database.query(
        `SELECT s.business_id AS "businessId",s.plan_id AS "planId",s.status,
                s.updated_at AS "updatedAt",p.name AS "planName",p.price,p.currency,p.billing_interval,
                p.limits_json AS limits,p.features_json AS features
         FROM business_subscriptions s JOIN plan_catalog p ON p.id=s.plan_id
         WHERE s.business_id=$1`,
        [req.user.business_id],
      );
      const subscription = result.rows[0];
      if (!subscription) return res.status(404).json({ message: 'Subscription not found.' });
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
          limits: subscription.limits,
          features: subscription.features,
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  app.get('/api/business/subscription/purchases/:reference', authRequired, async (req, res, next) => {
    const reference = String(req.params.reference || '');
    if (!/^SUB-[A-F0-9]{16}$/.test(reference)) {
      return res.status(400).json({ code: 'INVALID_SUBSCRIPTION_REFERENCE', message: 'A valid payment reference is required.' });
    }
    try {
      const result = await database.query(
        `SELECT plan_id,status,amount,currency,billing_cycle
         FROM subscription_purchases WHERE business_id=$1 AND external_reference=$2`,
        [req.user.business_id, reference],
      );
      const purchase = result.rows[0];
      if (!purchase) return res.status(404).json({ message: 'Plan purchase was not found.' });
      return res.json({
        planId: purchase.plan_id,
        status: purchase.status,
        amount: Number((Number(purchase.amount) / 100).toFixed(2)),
        currency: purchase.currency,
        billingCycle: purchase.billing_cycle,
      });
    } catch (error) {
      return next(error);
    }
  });

  app.post('/api/business/subscription/free-tier', authRequired, async (req, res, next) => {
    if (req.user.role !== 'Owner') {
      return res.status(403).json({ code: 'OWNER_REQUIRED', message: 'Only the business owner can change the workspace plan.' });
    }
    const businessId = req.user.business_id;
    try {
      const result = await database.transaction(async (tx) => {
        await tx.query('SELECT id FROM businesses WHERE id=$1 FOR UPDATE', [businessId]);
        const now = Math.floor(Date.now() / 1000);
        await tx.query(
          `UPDATE subscription_purchases SET status='expired',updated_at=CURRENT_TIMESTAMP
           WHERE business_id=$1 AND status='pending' AND checkout_expires_at IS NOT NULL
             AND checkout_expires_at<=$2`,
          [businessId, now],
        );
        const pending = await tx.query(
          "SELECT id FROM subscription_purchases WHERE business_id=$1 AND status='pending' LIMIT 1 FOR UPDATE",
          [businessId],
        );
        if (pending.rows[0]) return { pending: true };
        const updated = await tx.query(
          `UPDATE business_subscriptions
           SET plan_id='free',status='active',assignment_source='free',assigned_by=NULL,updated_at=CURRENT_TIMESTAMP
           WHERE business_id=$1 RETURNING business_id`,
          [businessId],
        );
        if (!updated.rows[0]) return { missing: true };
        await tx.query(
          `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
           VALUES ($1,$2,$3,'subscription.free_tier.activated',$4::jsonb)`,
          [randomUUID(), businessId, req.user.id, JSON.stringify({ planId: 'free' })],
        );
        return { changed: true };
      });
      if (result.pending) {
        return res.status(409).json({
          code: 'SUBSCRIPTION_CHECKOUT_PENDING',
          message: 'A plan payment is still pending. Complete it or wait for the hosted checkout to expire before switching plans.',
        });
      }
      if (result.missing) return res.status(404).json({ message: 'Subscription not found.' });
      return res.json({ planId: 'free', status: 'active' });
    } catch (error) {
      return next(error);
    }
  });

  function subscriptionCheckoutReadiness() {
    const configuration = bachs.getConfiguration();
    const blockers = [];
    if (!configuration.configured) blockers.push(configuration.code);
    if (!String(env.BACHS_WEBHOOK_SECRET || '').trim()) blockers.push('BACHS_WEBHOOK_SECRET_NOT_CONFIGURED');
    let appUrl = null;
    try {
      const parsed = new URL(String(env.PUBLIC_APP_URL || env.APP_URL || '').trim());
      if (parsed.protocol === 'https:' && parsed.hostname && !parsed.username && !parsed.password
        && !parsed.search && !parsed.hash) appUrl = parsed.toString().replace(/\/+$/, '');
    } catch { /* Missing or invalid public URLs fail closed. */ }
    if (!appUrl) blockers.push('PUBLIC_APP_URL_NOT_CONFIGURED');
    if (env.NODE_ENV === 'production' && configuration.environment !== 'live') {
      blockers.push('BACHS_LIVE_ENVIRONMENT_REQUIRED_FOR_PRODUCTION');
    }
    if (configuration.configured && configuration.environment === 'live'
      && String(env.BACHS_CHECKOUT_EXPIRY_COMPATIBLE || '').toLowerCase() !== 'true') {
      blockers.push('BACHS_CHECKOUT_EXPIRY_NOT_CONFIRMED');
    }
    return {
      available: blockers.length === 0,
      environment: configuration.configured ? configuration.environment : 'not_configured',
      blockers: [...new Set(blockers)],
      appUrl,
    };
  }

  const subscriptionCheckoutRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.get('/api/business/subscription/checkout-readiness', authRequired, (req, res) => {
    const { appUrl, ...readiness } = subscriptionCheckoutReadiness();
    return res.json({
      ...readiness,
      message: readiness.available
        ? 'Secure plan checkout is ready.'
        : 'Plan checkout is not ready. Complete the listed payment setup requirements.',
    });
  });
  app.post('/api/business/subscription/checkout', authRequired, subscriptionCheckoutRateLimit, async (req, res, next) => {
    if (req.user.role !== 'Owner') {
      return res.status(403).json({ code: 'OWNER_REQUIRED', message: 'Only the business owner can purchase a plan.' });
    }
    const parsed = z.object({
      planId: z.enum(['basic', 'pro', 'business']),
      billingCycle: z.enum(['monthly', 'annual']).default('monthly'),
    }).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ code: 'INVALID_PLAN_CHECKOUT', message: 'A valid plan and billing cycle are required.' });
    }

    const businessId = req.user.business_id;
    const plan = PLAN_CATALOG.find((item) => item.id === parsed.data.planId);
    if (!plan) return res.status(400).json({ code: 'INVALID_PLAN', message: 'The requested plan is unavailable.' });
    const amount = Math.round(plan.price * 100
      * (parsed.data.billingCycle === 'annual' ? 12 * 0.8 : 1));
    try {
      const currentResult = await database.query(
        'SELECT plan_id,status FROM business_subscriptions WHERE business_id=$1',
        [businessId],
      );
      if (currentResult.rows[0]?.plan_id === plan.id && currentResult.rows[0].status === 'active') {
        return res.status(409).json({ code: 'PLAN_ALREADY_ACTIVE', message: 'This plan is already active on your workspace.' });
      }

      const readiness = subscriptionCheckoutReadiness();
      if (!readiness.available) {
        const notConfigured = !bachs.getConfiguration().configured;
        return res.status(503).json({
          code: notConfigured ? 'BACHS_NOT_CONFIGURED' : 'BACHS_COLLECTION_NOT_READY',
          message: notConfigured
            ? 'Plan payment is unavailable because Bachs is not configured on this server.'
            : 'Plan payment is unavailable until Bachs checkout setup is complete.',
          blockers: readiness.blockers,
        });
      }

      const purchase = await database.transaction(async (tx) => {
        await tx.query('SELECT id FROM businesses WHERE id=$1 FOR UPDATE', [businessId]);
        const now = Math.floor(Date.now() / 1000);
        await tx.query(
          `UPDATE subscription_purchases SET status='expired',updated_at=CURRENT_TIMESTAMP
           WHERE business_id=$1 AND status='pending' AND checkout_expires_at IS NOT NULL
             AND checkout_expires_at<=$2`,
          [businessId, now],
        );
        const pending = await tx.query(
          `SELECT * FROM subscription_purchases WHERE business_id=$1 AND status='pending'
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [businessId],
        );
        if (pending.rows[0]) {
          const existing = pending.rows[0];
          if (existing.plan_id !== plan.id || existing.billing_cycle !== parsed.data.billingCycle) {
            return { conflict: true };
          }
          return existing;
        }
        const id = randomUUID();
        const reference = `SUB-${randomBytes(8).toString('hex').toUpperCase()}`;
        const inserted = await tx.query(
          `INSERT INTO subscription_purchases
             (id,business_id,plan_id,billing_cycle,amount,currency,status,provider,external_reference)
           VALUES ($1,$2,$3,$4,$5,'USD','pending','bachs',$6) RETURNING *`,
          [id, businessId, plan.id, parsed.data.billingCycle, amount, reference],
        );
        return inserted.rows[0];
      });
      if (purchase.conflict) {
        return res.status(409).json({
          code: 'SUBSCRIPTION_CHECKOUT_PENDING',
          message: 'A plan checkout is already pending. Complete or wait for it to expire before choosing another plan.',
        });
      }
      if (purchase.checkout_url
        && (!purchase.checkout_expires_at || Number(purchase.checkout_expires_at) > Math.floor(Date.now() / 1000))) {
        return res.json({
          checkoutUrl: purchase.checkout_url,
          purchaseId: purchase.id,
          reference: purchase.external_reference,
          amount: Number((Number(purchase.amount) / 100).toFixed(2)),
          currency: purchase.currency,
          status: 'pending',
        });
      }

      const hosted = await bachs.createSubscriptionCheckout({
        purchase,
        businessId,
        planId: plan.id,
        billingCycle: parsed.data.billingCycle,
        appUrl: readiness.appUrl,
      });
      await database.query(
        `UPDATE subscription_purchases
         SET checkout_id=$1,checkout_url=$2,checkout_expires_at=$3,updated_at=CURRENT_TIMESTAMP
         WHERE id=$4 AND business_id=$5 AND status='pending'`,
        [hosted.checkoutId, hosted.checkoutUrl, hosted.checkoutExpiresAt, purchase.id, businessId],
      );
      await database.query(
        `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
         VALUES ($1,$2,$3,'subscription.checkout.created',$4::jsonb)`,
        [randomUUID(), businessId, req.user.id, JSON.stringify({
          purchaseId: purchase.id,
          planId: plan.id,
          billingCycle: parsed.data.billingCycle,
          amount: purchase.amount,
          reference: purchase.external_reference,
        })],
      );
      return res.json({
        checkoutUrl: hosted.checkoutUrl,
        purchaseId: purchase.id,
        reference: purchase.external_reference,
        amount: Number((Number(purchase.amount) / 100).toFixed(2)),
        currency: purchase.currency,
        status: 'pending',
      });
    } catch (error) {
      if (error?.code === '23505') {
        return res.status(409).json({
          code: 'SUBSCRIPTION_CHECKOUT_PENDING',
          message: 'A plan checkout is already pending. Complete or wait for it to expire before choosing another plan.',
        });
      }
      if (error?.code === 'BACHS_TEST_TRANSPORT_REQUIRED') {
        return res.status(503).json({
          code: 'BACHS_TEST_TRANSPORT_REQUIRED',
          message: 'A mocked Bachs transport is required; no provider request was sent.',
        });
      }
      if (/^[A-Z0-9_]{1,60}$/.test(error?.code || '')) {
        return res.status(502).json({
          code: error.code,
          message: 'Bachs checkout could not be created. No payment was taken.',
        });
      }
      return next(error);
    }
  });

  app.get('/api/business', authRequired, requirePermission('settings.manage'), async (req, res, next) => {
    try {
      const result = await database.query(BUSINESS_PROFILE_SQL, [req.user.business_id]);
      if (!result.rows[0]) return res.status(404).json({ message: 'Business not found' });
      const { logo_data_url: logoDataUrl, ...profile } = result.rows[0];
      return res.json({ ...profile, logoDataUrl: logoDataUrl || null });
    } catch (error) {
      return next(error);
    }
  });

  app.patch('/api/business', authRequired, requirePermission('settings.manage'), async (req, res, next) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(160).optional(),
      email: z.union([z.string().email(), z.literal('')]).optional(),
      phone: z.string().max(40).optional(),
      address: z.string().trim().max(500).optional(),
      currency: z.string().regex(/^[A-Z]{3}$/).optional(),
      timezone: z.string().min(1).max(80).optional(),
    }).refine((value) => Object.keys(value).length > 0).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid business profile', errors: parsed.error.flatten() });
    }
    if (parsed.data.timezone) {
      try {
        new Intl.DateTimeFormat('en', { timeZone: parsed.data.timezone });
      } catch {
        return res.status(400).json({ message: 'Invalid business timezone.' });
      }
    }

    const fields = Object.entries(parsed.data);
    if (fields.some(([key]) => !BUSINESS_COLUMNS.has(key))) {
      return res.status(400).json({ message: 'Invalid business profile' });
    }
    const businessId = req.user.business_id;
    try {
      await database.transaction(async (tx) => {
        const assignments = fields.map(([key], index) => `${key} = $${index + 1}`).join(', ');
        await tx.query(
          `UPDATE businesses SET ${assignments}, updated_at = CURRENT_TIMESTAMP WHERE id = $${fields.length + 1}`,
          [...fields.map(([, value]) => value), businessId],
        );
        await tx.query(
          `INSERT INTO audit_logs (id, business_id, actor_id, action, details)
           VALUES ($1, $2, $3, 'business.updated', $4::jsonb)`,
          [randomUUID(), businessId, req.user.id, JSON.stringify({ fields: fields.map(([key]) => key) })],
        );
      });
      const result = await database.query(BUSINESS_PROFILE_SQL, [businessId]);
      if (!result.rows[0]) return res.status(404).json({ message: 'Business not found' });
      const { logo_data_url: logoDataUrl, ...profile } = result.rows[0];
      return res.json({ ...profile, logoDataUrl: logoDataUrl || null });
    } catch (error) {
      return next(error);
    }
  });

  mountPostgresPosRoutes(app, { database, authRequired, requirePermission });
  mountPostgresAccountRoutes(app, { database, authRequired, requirePermission });
  mountPostgresPurchaseRoutes(app, { database, authRequired, requirePermission });
  mountPostgresOperationsRoutes(app, { database, authRequired, requirePermission });
  mountPostgresPaymentRoutes(app, { database, authRequired, requirePermission, env });
  mountPostgresCatalogRoutes(app, { database, authRequired, requirePermission });
  mountPostgresTenantRoutes(app, { database, authRequired, requirePermission, env });
  mountPostgresOfflineRoutes(app, { database, authRequired, requirePermission });
  mountPostgresIntegrationRoutes(app, { database, authRequired, requirePermission });
  mountPostgresApiKeyRoutes(app, { database, authRequired, requirePermission });
  mountPostgresReportRoutes(app, { database, authRequired, requirePermission });
  const bachsOwnerOnly = (req, res, next) => {
    if (req.user?.role !== 'Owner') {
      return res.status(403).json({ message: 'Only the business owner can manage Bachs Connect.' });
    }
    return next();
  };
  const bachsSetupRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.get(['/api/payments/bachs/status', '/api/bachs/account'], authRequired, bachsOwnerOnly, async (req, res, next) => {
    try {
      return res.json(await bachs.status(req.user.business_id));
    } catch (error) {
      return next(error);
    }
  });
  app.post('/api/payments/bachs/provisioning/retry', authRequired, bachsOwnerOnly, bachsSetupRateLimit, async (req, res, next) => {
    try {
      const updated = await bachs.retry(req.user.business_id);
      if (!updated.rows[0]) {
        return res.status(409).json({
          code: 'BACHS_PROVISIONING_NOT_RETRYABLE',
          message: 'No unprovisioned Bachs account is available to retry.',
        });
      }
      bachs.start();
      return res.status(202).json({
        status: 'pending',
        message: 'Bachs account provisioning has been queued. Signup and POS operations remain available.',
      });
    } catch (error) {
      return next(error);
    }
  });
  app.post([
    '/api/payments/bachs/onboarding-link',
    '/api/bachs/onboarding-link',
    '/api/payments/bachs/onboarding-refresh',
    '/api/bachs/onboarding-refresh',
  ], authRequired, bachsOwnerOnly, bachsSetupRateLimit, async (req, res) => {
    try {
      return res.json(await bachs.createOnboardingLink(req.user.business_id));
    } catch (error) {
      const code = /^[A-Z0-9_]{1,60}$/.test(error?.code || '') ? error.code : 'BACHS_REQUEST_FAILED';
      const status = code === 'BACHS_CREDENTIALS_NOT_CONFIGURED' || code === 'PUBLIC_APP_URL_NOT_CONFIGURED'
        ? 503
        : code === 'CONNECTED_ACCOUNT_NOT_READY' ? 409 : 502;
      return res.status(status).json({ code, message: 'Bachs onboarding link could not be created.' });
    }
  });
  const bachsWebhookRateLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.post(['/api/webhooks/bachs', '/api/payments/bachs/webhook'], bachsWebhookRateLimit, async (req, res) => {
    const result = await bachs.handleWebhook({
      headers: req.headers,
      rawBody: req.rawBody,
      event: req.body,
    });
    return res.status(result.status).json(result.body);
  });

  app.get('/api/capabilities', (req, res) => res.json({
    backend: 'postgresql-slice',
    supported: [
      'auth.register', 'auth.login', 'auth.session', 'business.profile',
      'branches.list', 'branches.create', 'branches.update', 'branches.detail',
      'branches.sales', 'branches.inventory',
      'staff.list', 'staff.create', 'staff.update', 'staff.detail',
      'staff.roles', 'staff.activity', 'staff.sales',
      'customers.list', 'customers.create', 'customers.update', 'customers.detail', 'customers.purchases',
      'settings.read', 'settings.receipt.read/update', 'categories.list/create/update/delete',
      'products.list/detail/create/update',
      'inventory.list', 'inventory.adjust', 'inventory.transfers.list/create',
      'expenses.list/create', 'checkout.config', 'checkout.branches',
      'orders.create', 'orders.list', 'orders.fulfilment', 'returns.create/list/resolve',
      'inventory.damaged.list/create', 'inventory.history', 'payments.list',
      'payments.detail', 'payments.providers', 'payments.mock-initiation',
      'payments.manual-confirm.test-only', 'payments.verification.test-only',
      'payments.mock-webhook.test-only', 'settings.bank-accounts', 'payments.transfer-destinations',
      'reports.sales/products/inventory/payments/refunds/expenses',
      'reports.analytics/branches/branch-performance/profit-and-loss/profit-loss/cashiers/cashier-performance',
      'dashboard',
      'suppliers.create/list/update',
      'purchases.create/list/detail/receive',
      'products.variations.list/create/update/deactivate', 'barcodes.list/update',
      'receipts.list/detail/share', 'receipts.public-token-lookup',
      'notifications.list/mark-read/mark-all-read',
      'support-tickets.list/create/update', 'announcements.list/create',
      'offline.status/errors/sync-history/sales', 'offline.cash-sale-sync',
      'integrations.list/detail/metadata/mappings/history/queue-sync/retry-failed',
      'developer-api-keys.list/create/revoke',
      'bachs.account.status/provisioning.retry/onboarding-link',
      'bachs.account.onboarding-refresh/signed-webhook-status',
      'subscription.checkout/readiness/signed-webhook-activation',
    ],
    unsupported: [
      'offline non-cash sales and conflict-resolution workflows',
      'integration provider connect/test, credential handling, actual synchronization workers, and provider webhook processing',
      'support-ticket administration/assignment, announcement update/delete',
      'profile and staff-specific activity history',
      'GET/DELETE /api/suppliers/:supplierId',
      'business logo upload and generic/workspace/discount/notification/payment-method settings routes',
      'GET /api/transactions and GET /api/transactions/:transactionId',
      'Bachs payout readiness, payout destinations/requests/transactions, and production QR payment processing',
      'real-provider payment initiation/confirmation/verification, production manual confirmation, and refund disbursement',
      'only synthetic payment initiation/confirmation/verification and synthetic mock webhooks are available',
    ],
  }));
  app.use((req, res) => res.status(404).json({
    message: 'This route is not available in the current PostgreSQL API slice.',
    capabilities: '/api/capabilities',
  }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    // Driver errors and SQL are intentionally not returned to callers.
    return res.status(500).json({ message: 'Internal server error' });
  });

  return app;
}

module.exports = { createPostgresApp, sanitizeUser };
