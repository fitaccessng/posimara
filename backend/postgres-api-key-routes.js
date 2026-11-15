'use strict';

const { createHash, randomBytes, randomUUID } = require('node:crypto');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');

const API_KEY_PREFIX = 'pim_live_';
const KEY_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;

const ROLE_PERMISSIONS = {
  Owner: ['*'],
  Administrator: ['*'],
  Manager: ['orders.create', 'orders.view', 'orders.manage', 'products.view', 'products.manage', 'inventory.manage', 'inventory.view', 'inventory.adjust', 'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.receive', 'customers.view', 'customers.manage', 'reports.view', 'payments.view', 'payments.create', 'payments.verify', 'refunds.manage', 'staff.view', 'staff.manage', 'branches.view', 'branches.manage', 'expenses.view', 'expenses.manage', 'settings.manage'],
  Cashier: ['orders.create', 'orders.view', 'products.view', 'customers.view', 'customers.manage', 'payments.create', 'payments.view'],
  'Inventory Staff': ['products.view', 'products.manage', 'inventory.manage', 'inventory.view', 'inventory.adjust', 'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.receive', 'branches.view'],
  Accountant: ['orders.view', 'payments.view', 'payments.verify', 'refunds.manage', 'reports.view', 'expenses.view', 'expenses.manage'],
};

function permissionFingerprint(role) {
  const permissions = [...(ROLE_PERMISSIONS[role] || [])].sort();
  return createHash('sha256')
    .update(JSON.stringify({ role, permissions }))
    .digest('hex');
}

function mountPostgresApiKeyRoutes(app, { database, authRequired, requirePermission } = {}) {
  if (!app || typeof app.get !== 'function' || typeof app.post !== 'function'
    || typeof app.delete !== 'function') {
    throw new TypeError('An Express-compatible app is required.');
  }
  if (!database || typeof database.query !== 'function'
    || typeof database.transaction !== 'function') {
    throw new TypeError('A PostgreSQL database is required.');
  }
  if (typeof authRequired !== 'function' || typeof requirePermission !== 'function') {
    throw new TypeError('Authentication and permission middleware are required.');
  }

  const managementRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
  });
  const manageSettings = requirePermission('settings.manage');
  const middleware = [authRequired, manageSettings, managementRateLimit];
  const sendError = (res) => res.status(500).json({ message: 'Internal server error' });

  function audit(tx, businessId, actorId, action, details) {
    return tx.query(
      `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
       VALUES ($1,$2,$3,$4,$5::jsonb)`,
      [randomUUID(), businessId, actorId || null, action, JSON.stringify(details)],
    );
  }

  app.get(['/api/developer-keys', '/api/api-keys'], ...middleware, async (req, res) => {
    const businessId = req.user.business_id;
    try {
      const { rows } = await database.query(
        `SELECT k.id AS api_key_id,k.business_id AS api_key_business_id,k.creator_id,
                k.creator_role,k.permissions_hash,k.creator_auth_version,
                u.business_id AS creator_business_id,u.role AS creator_current_role,
                u.status AS creator_status,u.auth_version AS current_auth_version
         FROM api_keys k LEFT JOIN users u ON u.id=k.creator_id
         WHERE k.business_id=$1 AND k.creator_id=$2 AND k.revoked_at IS NULL`,
        [businessId, req.user.id],
      );

      await database.transaction(async (tx) => {
        for (const key of rows) {
          let reason = null;
          if (!key.creator_business_id) reason = 'creator_deleted';
          else if (key.creator_business_id !== key.api_key_business_id) reason = 'creator_business_changed';
          else if (key.creator_status !== 'active') reason = 'creator_disabled';
          else if (key.creator_current_role !== key.creator_role
            || permissionFingerprint(key.creator_current_role) !== key.permissions_hash) {
            reason = 'creator_role_or_permissions_changed';
          } else if ((key.current_auth_version ?? 0) !== key.creator_auth_version) {
            reason = 'creator_credentials_changed';
          }
          if (!reason) continue;

          const updated = await tx.query(
            `UPDATE api_keys SET revoked_at=CURRENT_TIMESTAMP,revocation_reason=$1
             WHERE id=$2 AND business_id=$3 AND creator_id=$4 AND revoked_at IS NULL`,
            [reason, key.api_key_id, businessId, req.user.id],
          );
          if (updated.rowCount) {
            await audit(tx, businessId, null, 'api_key.invalidated', {
              keyId: key.api_key_id, creatorId: key.creator_id, reason,
            });
          }
        }
      });

      const result = await database.query(
        `SELECT id,name,prefix,created_at,last_used_at,revoked_at
         FROM api_keys WHERE business_id=$1 AND creator_id=$2
         ORDER BY created_at DESC,id DESC`,
        [businessId, req.user.id],
      );
      return res.json({
        keys: result.rows.map((key) => ({
          id: key.id,
          name: key.name,
          prefix: key.prefix || '',
          createdAt: key.created_at,
          lastUsedAt: key.last_used_at,
          ...(key.revoked_at ? { revokedAt: key.revoked_at } : {}),
        })),
      });
    } catch {
      return sendError(res);
    }
  });

  app.post(['/api/developer-keys', '/api/api-keys'], ...middleware, async (req, res) => {
    const parsed = z.object({ name: z.string().trim().min(2).max(100) })
      .strict().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid API key payload' });
    }

    const businessId = req.user.business_id;
    const id = randomUUID();
    const secret = `${API_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
    const prefix = secret.slice(0, 17);
    const tokenHash = createHash('sha256').update(secret).digest('hex');
    const expiresAt = new Date(Date.now() + KEY_LIFETIME_MS).toISOString();
    try {
      const created = await database.transaction(async (tx) => {
        const inserted = await tx.query(
          `INSERT INTO api_keys
           (id,business_id,creator_id,name,token_hash,creator_role,permissions_hash,
            creator_auth_version,expires_at,prefix)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           RETURNING id,name,prefix,created_at`,
          [
            id, businessId, req.user.id, parsed.data.name, tokenHash, req.user.role,
            permissionFingerprint(req.user.role), req.user.auth_version || 0,
            expiresAt, prefix,
          ],
        );
        await audit(tx, businessId, req.user.id, 'api_key.created', {
          keyId: id, name: parsed.data.name, prefix, expiresAt,
        });
        return inserted.rows[0];
      });
      if (!created) return sendError(res);
      return res.status(201).json({
        key: {
          id: created.id,
          name: created.name,
          prefix: created.prefix,
          createdAt: created.created_at,
        },
        secret,
      });
    } catch {
      return sendError(res);
    }
  });

  async function revoke(req, res, keyId) {
    const businessId = req.user.business_id;
    try {
      return await database.transaction(async (tx) => {
        const found = await tx.query(
          `SELECT id FROM api_keys
           WHERE id=$1 AND business_id=$2 AND creator_id=$3`,
          [keyId, businessId, req.user.id],
        );
        if (!found.rows.length) return res.status(404).json({ message: 'API key not found' });

        const updated = await tx.query(
          `UPDATE api_keys SET revoked_at=CURRENT_TIMESTAMP,revoked_by=$1,revocation_reason='manual'
           WHERE id=$2 AND business_id=$3 AND creator_id=$4 AND revoked_at IS NULL`,
          [req.user.id, keyId, businessId, req.user.id],
        );
        if (updated.rowCount) {
          await audit(tx, businessId, req.user.id, 'api_key.revoked', { keyId });
        }
        return res.json({ message: 'API key revoked' });
      });
    } catch {
      return sendError(res);
    }
  }

  app.delete('/api/developer-keys/:id', ...middleware,
    (req, res) => revoke(req, res, req.params.id));
  app.post('/api/api-keys/:keyId/revoke', ...middleware,
    (req, res) => revoke(req, res, req.params.keyId));
}

module.exports = {
  mountPostgresApiKeyRoutes,
  permissionFingerprint,
  ROLE_PERMISSIONS,
};
