'use strict';

const { createHash, randomBytes, randomUUID } = require('node:crypto');
const QRCode = require('qrcode');
const { rateLimit } = require('express-rate-limit');
const { z } = require('zod');

const failure = (status, message) => Object.assign(new Error(message), { status });
const receiptPaymentStatuses = new Set(['paid', 'partially_refunded', 'refunded']);
const receiptSelect = `
  SELECT r.id,r.business_id,r.order_id,r.receipt_number,r.payment_reference,r.pdf_url,r.created_at,
         o.order_number,o.customer_id,o.subtotal,o.discount,o.tax,o.total,
         o.payment_status AS order_payment_status,o.created_at AS order_date,
         b.currency,b.logo_data_url AS business_logo_data_url,
         COALESCE(NULLIF(s.business_name,''),b.name) AS business_name,
         COALESCE(NULLIF(s.address,''),b.address) AS address,
         COALESCE(NULLIF(s.phone,''),b.phone) AS phone,
         COALESCE(NULLIF(s.email,''),b.email) AS email,
         s.header,s.footer,COALESCE(s.show_tax,TRUE) AS show_tax,
         p.reference AS transaction_reference,p.method AS payment_method,
         COALESCE(p.status,o.payment_status) AS payment_status
  FROM receipts r
  JOIN orders o ON o.id=r.order_id AND o.business_id=r.business_id
  JOIN businesses b ON b.id=r.business_id
  LEFT JOIN receipt_settings s ON s.business_id=r.business_id
  LEFT JOIN payments p ON p.business_id=r.business_id AND p.order_id=r.order_id
    AND p.reference=r.payment_reference
`;

function validPublicAppUrl(env) {
  const configured = String(env?.PUBLIC_APP_URL || '').trim();
  if (!configured) return null;
  try {
    const parsed = new URL(configured);
    if (!['http:', 'https:'].includes(parsed.protocol)
      || (env.NODE_ENV === 'production' && parsed.protocol !== 'https:')
      || !parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash
      || configured.includes('?') || configured.includes('#')) return null;
    return configured.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function money(value) {
  return Number((Number(value || 0) / 100).toFixed(2));
}

function serializeReceipt(receipt, items) {
  return {
    ...receipt,
    subtotal: money(receipt.subtotal),
    discount: money(receipt.discount),
    tax: money(receipt.tax),
    total: money(receipt.total),
    show_tax: Boolean(receipt.show_tax),
    items: items.map((item) => ({
      ...item,
      unit_price: money(item.unit_price),
      total: money(item.total),
    })),
  };
}

function mountPostgresTenantRoutes(app, {
  database, authRequired, requirePermission, env = process.env,
}) {
  if (!database || typeof database.query !== 'function'
    || typeof database.transaction !== 'function') {
    throw new TypeError('A PostgreSQL database is required.');
  }
  const businessIdFor = (req) => req.user.business_id;
  const audit = (tx, req, action, details) => tx.query(
    `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [randomUUID(), businessIdFor(req), req.user.id, action, JSON.stringify(details || {})],
  );
  const errorResponse = (res, error) => res.status(error.status || 500)
    .json({ message: error.status ? error.message : 'Internal server error' });

  async function getReceiptDetails(db, receiptId, businessId) {
    const result = await db.query(`${receiptSelect} WHERE r.id=$1 AND r.business_id=$2`, [receiptId, businessId]);
    const receipt = result.rows[0];
    if (!receipt) return null;
    const itemResult = await db.query(
      `SELECT oi.* FROM order_items oi JOIN orders o ON o.id=oi.order_id
       WHERE oi.order_id=$1 AND o.business_id=$2 ORDER BY oi.created_at,oi.id`,
      [receipt.order_id, businessId],
    );
    return serializeReceipt(receipt, itemResult.rows);
  }

  const shareRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
  });
  const publicRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false,
  });

  app.get('/api/receipts', authRequired, requirePermission('orders.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const result = await database.query(
        `${receiptSelect} WHERE r.business_id=$1 ORDER BY r.created_at DESC,r.id DESC LIMIT 500`,
        [businessId],
      );
      const rows = result.rows;
      if (!rows.length) return res.json([]);
      const orderIds = rows.map((row) => row.order_id);
      const itemResult = await database.query(
        `SELECT oi.* FROM order_items oi JOIN orders o ON o.id=oi.order_id
         WHERE o.business_id=$1 AND oi.order_id=ANY($2::text[]) ORDER BY oi.created_at,oi.id`,
        [businessId, orderIds],
      );
      const itemsByOrder = new Map();
      for (const item of itemResult.rows) {
        const items = itemsByOrder.get(item.order_id) || [];
        items.push(item);
        itemsByOrder.set(item.order_id, items);
      }
      return res.json(rows.map((receipt) => serializeReceipt(
        receipt, itemsByOrder.get(receipt.order_id) || [],
      )));
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/receipts/:receiptId', authRequired, requirePermission('orders.view'), async (req, res) => {
    try {
      const receipt = await getReceiptDetails(database, req.params.receiptId, businessIdFor(req));
      if (!receipt) return res.status(404).json({ message: 'Receipt not found' });
      return res.json(receipt);
    } catch (error) { return errorResponse(res, error); }
  });

  app.post('/api/receipts/:receiptId/share', authRequired, requirePermission('orders.view'), shareRateLimit, async (req, res) => {
    const publicAppUrl = validPublicAppUrl(env);
    if (!publicAppUrl) {
      return res.status(503).json({
        code: 'PUBLIC_APP_URL_NOT_CONFIGURED',
        message: 'Configure a valid public application URL before sharing receipts.',
      });
    }
    try {
      const businessId = businessIdFor(req);
      const initialReceipt = await getReceiptDetails(database, req.params.receiptId, businessId);
      if (!initialReceipt) return res.status(404).json({ message: 'Receipt not found' });
      if (!receiptPaymentStatuses.has(initialReceipt.payment_status)) {
        return res.status(409).json({ message: 'Only confirmed sales can be shared as receipts.' });
      }

      const token = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const expiresAt = Math.floor(Date.now() / 1000) + (30 * 24 * 60 * 60);
      const url = `${publicAppUrl}/receipt/${token}`;
      const qrCode = await QRCode.toDataURL(url, {
        errorCorrectionLevel: 'M', margin: 2, width: 256,
      });
      await database.transaction(async (tx) => {
        const locked = await tx.query(
          'SELECT id FROM receipts WHERE id=$1 AND business_id=$2 FOR UPDATE',
          [req.params.receiptId, businessId],
        );
        if (!locked.rows[0]) throw failure(404, 'Receipt not found');
        const currentReceipt = await getReceiptDetails(tx, req.params.receiptId, businessId);
        if (!currentReceipt) throw failure(404, 'Receipt not found');
        if (!receiptPaymentStatuses.has(currentReceipt.payment_status)) {
          throw failure(409, 'Only confirmed sales can be shared as receipts.');
        }
        await tx.query(
          'UPDATE receipts SET share_token_hash=$1,share_expires_at=$2 WHERE id=$3 AND business_id=$4',
          [tokenHash, expiresAt, req.params.receiptId, businessId],
        );
        await audit(tx, req, 'receipt.shared', { receiptId: req.params.receiptId, expiresAt });
      });
      return res.json({ url, qrCode, expiresAt: new Date(expiresAt * 1000).toISOString() });
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/public/receipts/:token', publicRateLimit, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const token = req.params.token;
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
      return res.status(404).json({ message: 'Receipt not found or share link expired.' });
    }
    try {
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const result = await database.query(
        `SELECT id,business_id FROM receipts
         WHERE share_token_hash=$1 AND share_expires_at > FLOOR(EXTRACT(EPOCH FROM CURRENT_TIMESTAMP))::bigint`,
        [tokenHash],
      );
      const receipt = result.rows[0];
      if (!receipt) return res.status(404).json({ message: 'Receipt not found or share link expired.' });
      const details = await getReceiptDetails(database, receipt.id, receipt.business_id);
      if (!details || !receiptPaymentStatuses.has(details.payment_status)) {
        return res.status(404).json({ message: 'Receipt not found or share link expired.' });
      }
      const { business_id: _businessId, customer_id: _customerId, ...publicDetails } = details;
      return res.json(publicDetails);
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/notifications', authRequired, async (req, res) => {
    const parsed = z.object({ limit: z.string().optional() }).safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid notification query.' });
    const requestedLimit = Number.parseInt(parsed.data.limit, 10) || 30;
    const limit = Math.min(Math.max(requestedLimit, 1), 100);
    try {
      const businessId = businessIdFor(req);
      const [notifications, unread] = await Promise.all([
        database.query(
          `SELECT id,category,type,title,message,resource_type,resource_id,read_at,created_at
           FROM notifications WHERE business_id=$1 AND user_id=$2 AND dismissed_at IS NULL
           ORDER BY created_at DESC,id DESC LIMIT $3`,
          [businessId, req.user.id, limit],
        ),
        database.query(
          `SELECT COUNT(*)::integer AS count FROM notifications
           WHERE business_id=$1 AND user_id=$2 AND dismissed_at IS NULL AND read_at IS NULL`,
          [businessId, req.user.id],
        ),
      ]);
      return res.json({ notifications: notifications.rows, unreadCount: unread.rows[0]?.count || 0 });
    } catch (error) { return errorResponse(res, error); }
  });

  app.patch('/api/notifications/:notificationId', authRequired, async (req, res) => {
    const parsed = z.object({ action: z.enum(['read', 'dismiss']) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Choose read or dismiss for this notification.' });
    try {
      const result = await database.transaction(async (tx) => {
        const update = parsed.data.action === 'read'
          ? `UPDATE notifications SET read_at=COALESCE(read_at,CURRENT_TIMESTAMP)
             WHERE id=$1 AND business_id=$2 AND user_id=$3 AND dismissed_at IS NULL RETURNING id`
          : `UPDATE notifications SET read_at=COALESCE(read_at,CURRENT_TIMESTAMP),dismissed_at=CURRENT_TIMESTAMP
             WHERE id=$1 AND business_id=$2 AND user_id=$3 AND dismissed_at IS NULL RETURNING id`;
        const updated = await tx.query(update, [req.params.notificationId, businessIdFor(req), req.user.id]);
        if (!updated.rows[0]) return null;
        await audit(tx, req, `notification.${parsed.data.action}`, { notificationId: updated.rows[0].id });
        return { id: updated.rows[0].id, action: parsed.data.action };
      });
      if (!result) return res.status(404).json({ message: 'Notification not found.' });
      return res.json(result);
    } catch (error) { return errorResponse(res, error); }
  });

  app.post('/api/notifications/read-all', authRequired, async (req, res) => {
    try {
      const result = await database.transaction(async (tx) => {
        const updated = await tx.query(
          `UPDATE notifications SET read_at=COALESCE(read_at,CURRENT_TIMESTAMP)
           WHERE business_id=$1 AND user_id=$2 AND dismissed_at IS NULL AND read_at IS NULL
           RETURNING id`,
          [businessIdFor(req), req.user.id],
        );
        if (updated.rowCount) {
          await audit(tx, req, 'notification.read_all', { updated: updated.rowCount });
        }
        return updated.rowCount;
      });
      return res.json({ updated: result });
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/support/tickets', authRequired, async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const canViewBusinessTickets = ['Owner', 'Administrator', 'Manager'].includes(req.user.role);
      const result = canViewBusinessTickets
        ? await database.query(
          `SELECT id,subject,message,status,staff_response,created_at,updated_at
           FROM support_tickets WHERE business_id=$1 ORDER BY updated_at DESC LIMIT 100`,
          [businessId],
        )
        : await database.query(
          `SELECT id,subject,message,status,staff_response,created_at,updated_at
           FROM support_tickets WHERE business_id=$1 AND user_id=$2 ORDER BY updated_at DESC LIMIT 100`,
          [businessId, req.user.id],
        );
      return res.json(result.rows);
    } catch (error) { return errorResponse(res, error); }
  });

  app.post('/api/support/tickets', authRequired, async (req, res) => {
    const parsed = z.object({
      subject: z.string().trim().min(3).max(160),
      message: z.string().trim().min(10).max(5000),
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Enter a subject and at least 10 characters describing the issue.',
        errors: parsed.error.flatten(),
      });
    }
    try {
      const businessId = businessIdFor(req);
      const id = randomUUID();
      const ticket = await database.transaction(async (tx) => {
        await tx.query(
          'INSERT INTO support_tickets (id,business_id,user_id,subject,message) VALUES ($1,$2,$3,$4,$5)',
          [id, businessId, req.user.id, parsed.data.subject, parsed.data.message],
        );
        await audit(tx, req, 'support.ticket.created', { ticketId: id });
        const result = await tx.query(
          `SELECT id,subject,message,status,staff_response,created_at,updated_at
           FROM support_tickets WHERE id=$1 AND business_id=$2`,
          [id, businessId],
        );
        return result.rows[0];
      });
      return res.status(201).json(ticket);
    } catch (error) { return errorResponse(res, error); }
  });

  app.patch('/api/support/tickets/:ticketId', authRequired, requirePermission('settings.manage'), async (req, res) => {
    const parsed = z.object({
      status: z.enum(['open', 'in_progress', 'resolved']),
      staffResponse: z.string().trim().max(5000).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid ticket update.', errors: parsed.error.flatten() });
    }
    try {
      const businessId = businessIdFor(req);
      const ticket = await database.transaction(async (tx) => {
        const updated = await tx.query(
          `UPDATE support_tickets SET status=$1,staff_response=COALESCE($2,staff_response),
           updated_at=CURRENT_TIMESTAMP WHERE id=$3 AND business_id=$4 RETURNING id`,
          [parsed.data.status, parsed.data.staffResponse ?? null, req.params.ticketId, businessId],
        );
        if (!updated.rows[0]) return null;
        await audit(tx, req, 'support.ticket.updated', {
          ticketId: req.params.ticketId, status: parsed.data.status,
        });
        const result = await tx.query(
          `SELECT id,subject,message,status,staff_response,created_at,updated_at
           FROM support_tickets WHERE id=$1 AND business_id=$2`,
          [req.params.ticketId, businessId],
        );
        return result.rows[0];
      });
      if (!ticket) return res.status(404).json({ message: 'Support ticket not found.' });
      return res.json(ticket);
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/announcements', authRequired, async (req, res) => {
    try {
      const result = await database.query(
        `SELECT id,title,message,severity,expires_at,created_at FROM system_announcements
         WHERE business_id=$1 AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP)
         ORDER BY created_at DESC LIMIT 50`,
        [businessIdFor(req)],
      );
      return res.json(result.rows);
    } catch (error) { return errorResponse(res, error); }
  });

  app.post('/api/announcements', authRequired, requirePermission('settings.manage'), async (req, res) => {
    const parsed = z.object({
      title: z.string().trim().min(3).max(160),
      message: z.string().trim().min(5).max(5000),
      severity: z.enum(['info', 'warning', 'critical']).default('info'),
      expiresAt: z.string().datetime().nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid system announcement.', errors: parsed.error.flatten() });
    }
    try {
      const businessId = businessIdFor(req);
      const id = randomUUID();
      const announcement = await database.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO system_announcements
           (id,business_id,title,message,severity,expires_at,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [id, businessId, parsed.data.title, parsed.data.message, parsed.data.severity,
            parsed.data.expiresAt || null, req.user.id],
        );
        await audit(tx, req, 'system.announcement.created', { announcementId: id });
        const result = await tx.query(
          `SELECT id,title,message,severity,expires_at,created_at
           FROM system_announcements WHERE id=$1 AND business_id=$2`,
          [id, businessId],
        );
        return result.rows[0];
      });
      return res.status(201).json(announcement);
    } catch (error) { return errorResponse(res, error); }
  });
}

module.exports = { mountPostgresTenantRoutes, validPublicAppUrl };
