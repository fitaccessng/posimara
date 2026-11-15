'use strict';

const { randomUUID } = require('node:crypto');
const net = require('node:net');
const { z } = require('zod');

const PROVIDERS = ['woocommerce', 'shopify', 'custom'];
const SYNC_STATUSES = ['pending', 'processing', 'succeeded', 'failed', 'cancelled'];
const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

function safeBaseUrl(value, provider) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw fail(400, 'INVALID_URL', 'baseUrl must be a public HTTPS origin.');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const blockedSuffixes = [
    '.localhost', '.local', '.internal', '.test', '.invalid', '.example',
    '.example.com', '.example.net', '.example.org', '.arpa', '.onion',
  ];
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
    || (url.port && url.port !== '443') || url.pathname !== '/' || !hostname
    || hostname === 'localhost' || blockedSuffixes.some((suffix) => hostname.endsWith(suffix))
    || ['example.com', 'example.net', 'example.org'].includes(hostname)) {
    throw fail(400, 'INVALID_URL', 'baseUrl must be a public HTTPS origin without credentials, path, query, or fragment.');
  }
  const ipVersion = net.isIP(hostname);
  if (ipVersion === 4) {
    const octets = hostname.split('.').map(Number);
    const address = (((octets[0] * 256 + octets[1]) * 256 + octets[2]) * 256 + octets[3]) >>> 0;
    const inRange = (network, prefix) => {
      const base = network.split('.').map(Number);
      const target = (((base[0] * 256 + base[1]) * 256 + base[2]) * 256 + base[3]) >>> 0;
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      return (address & mask) === (target & mask);
    };
    const blockedRanges = [
      ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
      ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
      ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
      ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
    ];
    if (blockedRanges.some(([network, prefix]) => inRange(network, prefix))) {
      throw fail(400, 'INVALID_URL', 'Private or reserved network targets are not allowed.');
    }
  } else if (ipVersion === 6) {
    const groups = hostname.toLowerCase().split(':');
    const first = parseInt(groups[0] || '0', 16);
    const second = parseInt(groups[1] || '0', 16);
    if ((first & 0xe000) !== 0x2000 || (first === 0x2001 && (second & 0xfff0) === 0x0db0)) {
      throw fail(400, 'INVALID_URL', 'Private or reserved network targets are not allowed.');
    }
  }
  if (provider === 'shopify' && !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.myshopify\.com$/.test(hostname)) {
    throw fail(400, 'INVALID_URL', 'Shopify baseUrl must use the store’s .myshopify.com domain.');
  }
  return `${url.origin}/`;
}

function mountPostgresIntegrationRoutes(app, { database, authRequired, requirePermission }) {
  if (!database || typeof database.query !== 'function' || typeof database.transaction !== 'function') {
    throw new TypeError('A PostgreSQL database is required.');
  }
  if (typeof authRequired !== 'function' || typeof requirePermission !== 'function') {
    throw new TypeError('Authentication and permission middleware are required.');
  }
  const authorized = [authRequired, requirePermission('settings.manage')];
  const businessIdFor = (req) => req.user.business_id;
  const sendError = (res, error) => res.status(error.status || 500).json({
    ...(error.code ? { code: error.code } : {}),
    message: error.status ? error.message : 'Internal server error',
  });
  const audit = (tx, req, action, details) => tx.query(
    `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [randomUUID(), businessIdFor(req), req.user.id, action, JSON.stringify(details)],
  );
  const integrationFor = async (tx, businessId, provider, lock = false) => {
    if (!PROVIDERS.includes(provider)) return null;
    const result = await tx.query(
      `SELECT id,provider,status,metadata,credentials_encrypted,updated_at
       FROM integrations WHERE business_id=$1 AND provider=$2${lock ? ' FOR UPDATE' : ''}`,
      [businessId, provider],
    );
    return result.rows[0] || null;
  };
  const safeIntegration = (row, counts = {}) => {
    let metadata = {};
    try {
      metadata = typeof row.metadata === 'string' ? JSON.parse(row.metadata || '{}') : (row.metadata || {});
    } catch { /* malformed legacy metadata is not exposed */ }
    return {
      integrationId: row.id,
      provider: row.provider,
      status: row.status,
      baseUrl: typeof metadata.baseUrl === 'string' ? metadata.baseUrl : null,
      configured: Boolean(row.credentials_encrypted),
      ...(counts.pendingSyncCount === undefined ? {} : { pendingSyncCount: Number(counts.pendingSyncCount) }),
      ...(counts.failedSyncCount === undefined ? {} : { failedSyncCount: Number(counts.failedSyncCount) }),
      updatedAt: row.updated_at,
    };
  };
  const validProvider = (provider, res) => {
    if (!PROVIDERS.includes(provider)) {
      res.status(404).json({ code: 'UNSUPPORTED_PROVIDER', message: 'Unsupported integration provider.' });
      return false;
    }
    return true;
  };

  app.get('/api/integrations', ...authorized, async (req, res) => {
    try {
      const { rows } = await database.query(
        `SELECT i.id,i.provider,i.status,i.metadata,i.credentials_encrypted,i.updated_at,
           (SELECT COUNT(*) FROM integration_sync_events e WHERE e.integration_id=i.id
             AND e.business_id=i.business_id AND e.status IN ('pending','processing'))::int AS pending_count,
           (SELECT COUNT(*) FROM integration_sync_events e WHERE e.integration_id=i.id
             AND e.business_id=i.business_id AND e.status='failed')::int AS failed_count
         FROM integrations i WHERE i.business_id=$1 AND i.provider=ANY($2::text[])
         ORDER BY i.provider`,
        [businessIdFor(req), PROVIDERS],
      );
      return res.json({
        providers: PROVIDERS,
        integrations: rows.map((row) => safeIntegration(row, {
          pendingSyncCount: row.pending_count, failedSyncCount: row.failed_count,
        })),
      });
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/integrations/sync-history', ...authorized, async (req, res) => {
    const parsed = z.object({
      provider: z.enum(PROVIDERS).optional(),
      status: z.enum(SYNC_STATUSES).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(100),
    }).strict().safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ code: 'INVALID_QUERY', message: 'Invalid synchronization history query.' });
    try {
      const { provider, status, limit } = parsed.data;
      const { rows } = await database.query(
        `SELECT e.id,e.integration_id AS "integrationId",i.provider,e.event_type AS "eventType",
           e.entity_type AS "entityType",e.entity_id AS "entityId",e.status,e.attempts AS "attemptCount",
           e.next_attempt_at AS "nextAttemptAt",e.last_error AS "lastError",
           e.created_at AS "createdAt",e.updated_at AS "updatedAt"
         FROM integration_sync_events e
         JOIN integrations i ON i.id=e.integration_id AND i.business_id=e.business_id
         WHERE e.business_id=$1 AND ($2::text IS NULL OR i.provider=$2)
           AND ($3::text IS NULL OR e.status=$3)
         ORDER BY e.created_at DESC,e.id DESC LIMIT $4`,
        [businessIdFor(req), provider || null, status || null, limit],
      );
      const attempts = rows.length ? await database.query(
        `SELECT a.event_id AS "eventId",a.attempt,a.result,a.error_code AS "errorCode",
           a.status_code AS "statusCode",a.created_at AS "createdAt"
         FROM integration_sync_attempts a
         JOIN integration_sync_events e ON e.id=a.event_id
         WHERE e.business_id=$1 AND a.event_id=ANY($2::text[])
         ORDER BY a.created_at,a.attempt`,
        [businessIdFor(req), rows.map((row) => row.id)],
      ) : { rows: [] };
      const byEvent = new Map();
      for (const attempt of attempts.rows) {
        const history = byEvent.get(attempt.eventId) || [];
        history.push(attempt);
        byEvent.set(attempt.eventId, history);
      }
      return res.json({ events: rows.map((row) => ({ ...row, attemptHistory: byEvent.get(row.id) || [] })) });
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/integrations/history', ...authorized, async (req, res) => {
    try {
      const { rows } = await database.query(
        `SELECT id,action,details,created_at AS "createdAt" FROM audit_logs
         WHERE business_id=$1 AND action LIKE 'integration.%'
         ORDER BY created_at DESC LIMIT 100`,
        [businessIdFor(req)],
      );
      return res.json(rows.map((row) => ({
        ...row,
        details: typeof row.details === 'string' ? JSON.parse(row.details || '{}') : (row.details || {}),
      })));
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/integrations/:provider', ...authorized, async (req, res) => {
    if (!validProvider(req.params.provider, res)) return;
    try {
      const row = await integrationFor(database, businessIdFor(req), req.params.provider);
      if (!row) return res.status(404).json({ code: 'INTEGRATION_NOT_FOUND', message: 'Integration not found.' });
      const counts = await database.query(
        `SELECT COUNT(*) FILTER (WHERE status IN ('pending','processing'))::int AS pending_count,
           COUNT(*) FILTER (WHERE status='failed')::int AS failed_count
         FROM integration_sync_events WHERE business_id=$1 AND integration_id=$2`,
        [businessIdFor(req), row.id],
      );
      return res.json(safeIntegration(row, {
        pendingSyncCount: counts.rows[0]?.pending_count || 0,
        failedSyncCount: counts.rows[0]?.failed_count || 0,
      }));
    } catch (error) { return sendError(res, error); }
  });

  app.put('/api/integrations/:provider/metadata', ...authorized, async (req, res) => {
    if (!validProvider(req.params.provider, res)) return;
    const parsed = z.object({ baseUrl: z.string().trim().min(1).max(2048) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'INVALID_METADATA', message: 'Invalid integration metadata.' });
    let baseUrl;
    try { baseUrl = safeBaseUrl(parsed.data.baseUrl, req.params.provider); } catch (error) { return sendError(res, error); }
    try {
      const result = await database.transaction(async (tx) => {
        const row = await integrationFor(tx, businessIdFor(req), req.params.provider, true);
        if (!row) throw fail(404, 'INTEGRATION_NOT_FOUND', 'Integration not found.');
        await tx.query(
          `UPDATE integrations SET metadata=$1,updated_at=CURRENT_TIMESTAMP
           WHERE id=$2 AND business_id=$3`,
          [JSON.stringify({ baseUrl }), row.id, businessIdFor(req)],
        );
        await audit(tx, req, 'integration.metadata_updated', { provider: row.provider, baseUrl });
        return { integrationId: row.id, provider: row.provider, baseUrl };
      });
      return res.json(result);
    } catch (error) { return sendError(res, error); }
  });

  const providerTransportUnavailable = (req, res) => {
    if (!validProvider(req.params.provider, res)) return;
    return res.status(503).json({
      code: 'PROVIDER_TRANSPORT_UNAVAILABLE',
      message: 'Provider connection testing is not available in this API slice.',
    });
  };
  app.post('/api/integrations/:provider/test', ...authorized, providerTransportUnavailable);
  app.post('/api/integrations/:provider/connect', ...authorized, providerTransportUnavailable);

  app.get('/api/integrations/:provider/mappings', ...authorized, async (req, res) => {
    if (!validProvider(req.params.provider, res)) return;
    try {
      const integration = await integrationFor(database, businessIdFor(req), req.params.provider);
      if (!integration) return res.status(404).json({ code: 'INTEGRATION_NOT_FOUND', message: 'Integration not found.' });
      const { rows } = await database.query(
        `SELECT object_type AS "objectType",external_id AS "externalId",local_id AS "localId",
           updated_at AS "updatedAt"
         FROM integration_external_mappings WHERE business_id=$1 AND integration_id=$2
         ORDER BY object_type,local_id`,
        [businessIdFor(req), integration.id],
      );
      return res.json({ mappings: rows });
    } catch (error) { return sendError(res, error); }
  });

  app.put('/api/integrations/:provider/mappings', ...authorized, async (req, res) => {
    if (!validProvider(req.params.provider, res)) return;
    const parsed = z.object({
      objectType: z.enum(['product', 'order']),
      externalId: z.string().trim().min(1).max(200),
      localId: z.string().trim().min(1).max(200),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'INVALID_MAPPING', message: 'Invalid external mapping.' });
    try {
      const saved = await database.transaction(async (tx) => {
        const businessId = businessIdFor(req);
        const integration = await integrationFor(tx, businessId, req.params.provider, true);
        if (!integration) throw fail(404, 'INTEGRATION_NOT_FOUND', 'Integration not found.');
        const table = parsed.data.objectType === 'product' ? 'products' : 'orders';
        const local = await tx.query(`SELECT id FROM ${table} WHERE id=$1 AND business_id=$2`, [parsed.data.localId, businessId]);
        if (!local.rows[0]) throw fail(404, 'LOCAL_ENTITY_NOT_FOUND', 'Local entity not found.');
        const conflict = await tx.query(
          `SELECT id FROM integration_external_mappings
           WHERE business_id=$1 AND integration_id=$2 AND object_type=$3
             AND (external_id=$4 OR local_id=$5) AND local_id<>$5`,
          [businessId, integration.id, parsed.data.objectType, parsed.data.externalId, parsed.data.localId],
        );
        if (conflict.rows[0]) throw fail(409, 'MAPPING_CONFLICT', 'External ID or local entity is already mapped.');
        await tx.query(
          `INSERT INTO integration_external_mappings
             (id,business_id,integration_id,object_type,external_id,local_id)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (integration_id,object_type,local_id)
           DO UPDATE SET external_id=EXCLUDED.external_id,updated_at=CURRENT_TIMESTAMP`,
          [randomUUID(), businessId, integration.id, parsed.data.objectType, parsed.data.externalId, parsed.data.localId],
        );
        await audit(tx, req, 'integration.mapping_updated', {
          provider: integration.provider, objectType: parsed.data.objectType,
          externalId: parsed.data.externalId, localId: parsed.data.localId,
        });
        return parsed.data;
      });
      return res.json(saved);
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ code: 'MAPPING_CONFLICT', message: 'External ID or local entity is already mapped.' });
      return sendError(res, error);
    }
  });

  app.post('/api/integrations/:provider/sync', ...authorized, async (req, res) => {
    if (!validProvider(req.params.provider, res)) return;
    try {
      const queued = await database.transaction(async (tx) => {
        const businessId = businessIdFor(req);
        const integration = await integrationFor(tx, businessId, req.params.provider, true);
        if (!integration?.credentials_encrypted || !['configured', 'connected'].includes(integration.status)) {
          throw fail(409, 'INTEGRATION_NOT_READY', 'Connect and test this store before starting synchronization.');
        }
        const products = await tx.query(
          `SELECT p.id FROM products p WHERE p.business_id=$1 AND p.status='active'
           AND NOT EXISTS (
             SELECT 1 FROM integration_sync_events e WHERE e.business_id=$1 AND e.integration_id=$2
               AND e.entity_type='product' AND e.entity_id=p.id AND e.status IN ('pending','processing')
           ) ORDER BY p.created_at,p.id`,
          [businessId, integration.id],
        );
        for (const product of products.rows) {
          await tx.query(
            `INSERT INTO integration_sync_events
               (id,business_id,integration_id,event_type,entity_type,entity_id)
             VALUES ($1,$2,$3,'product.upsert','product',$4)`,
            [randomUUID(), businessId, integration.id, product.id],
          );
        }
        await audit(tx, req, 'integration.catalog_sync_queued', {
          provider: integration.provider, productCount: products.rows.length,
        });
        return products.rows.length;
      });
      return res.status(202).json({
        provider: req.params.provider, queued, status: 'queued',
        message: 'Synchronization is queued; provider transport is not available in this API slice.',
      });
    } catch (error) { return sendError(res, error); }
  });

  app.post('/api/integrations/:provider/retry-failed', ...authorized, async (req, res) => {
    if (!validProvider(req.params.provider, res)) return;
    try {
      const retried = await database.transaction(async (tx) => {
        const businessId = businessIdFor(req);
        const integration = await integrationFor(tx, businessId, req.params.provider, true);
        if (!integration?.credentials_encrypted || !['configured', 'connected'].includes(integration.status)) {
          throw fail(409, 'INTEGRATION_NOT_READY', 'Connect and test this store before retrying synchronization.');
        }
        const result = await tx.query(
          `UPDATE integration_sync_events SET status='pending',attempts=0,
             next_attempt_at=CURRENT_TIMESTAMP,last_error=NULL,updated_at=CURRENT_TIMESTAMP
           WHERE business_id=$1 AND integration_id=$2 AND status='failed'`,
          [businessId, integration.id],
        );
        const count = result.rowCount || 0;
        await audit(tx, req, 'integration.sync_retry_queued', { provider: integration.provider, retried: count });
        return count;
      });
      return res.status(202).json({
        provider: req.params.provider, retried, status: 'queued',
        message: 'Failed events are queued for retry; provider transport is not available in this API slice.',
      });
    } catch (error) { return sendError(res, error); }
  });
}

module.exports = { mountPostgresIntegrationRoutes };
