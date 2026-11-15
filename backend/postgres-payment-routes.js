'use strict';

const {
  createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, timingSafeEqual,
} = require('node:crypto');
const { z } = require('zod');

const money = (value) => Number((Number(value || 0) / 100).toFixed(2));
const failure = (status, message, code) => Object.assign(new Error(message), { status, code });
const receiptNumberFor = (order) => `RCP-${order.order_number}`;

function getEncryptionKey(env) {
  const configured = env.INTEGRATION_ENCRYPTION_KEY;
  if (typeof configured !== 'string' || !/^[a-f0-9]{64}$/i.test(configured)) {
    throw failure(503, 'Configure the backend encryption key to access saved bank accounts.', 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED');
  }
  return Buffer.from(configured, 'hex');
}

function encryptAccountNumber(value, env) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getEncryptionKey(env), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify({ accountNumber: value }), 'utf8'), cipher.final()]);
  return JSON.stringify({
    version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  });
}

function decryptAccountNumber(value, env) {
  const envelope = JSON.parse(value);
  if (envelope.version !== 1) throw failure(503, 'Saved bank account details cannot be decrypted.', 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED');
  try {
    const decipher = createDecipheriv('aes-256-gcm', getEncryptionKey(env), Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final(),
    ]).toString('utf8');
    const result = JSON.parse(plaintext);
    if (typeof result.accountNumber !== 'string') throw new Error('Invalid encrypted account payload');
    return result.accountNumber;
  } catch {
    throw failure(503, 'Saved bank account details cannot be decrypted.', 'INTEGRATION_ENCRYPTION_NOT_CONFIGURED');
  }
}

function hmacMatches(rawBody, supplied, secret) {
  if (!Buffer.isBuffer(rawBody) || typeof supplied !== 'string' || !secret) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  let actual;
  try { actual = Buffer.from(supplied, 'hex'); } catch { return false; }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function mountPostgresPaymentRoutes(app, { database, authRequired, requirePermission, env = process.env }) {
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
  async function allowedBranch(userId, businessId, branchId) {
    const member = await database.query(
      'SELECT branch_scope_enabled FROM staff_members WHERE business_id=$1 AND user_id=$2',
      [businessId, userId],
    );
    if (!member.rows[0]?.branch_scope_enabled) return true;
    const rows = await database.query(
      'SELECT branch_id FROM staff_branch_assignments WHERE business_id=$1 AND user_id=$2',
      [businessId, userId],
    );
    return rows.rows.some((row) => row.branch_id === branchId);
  }

  async function findReceipt(tx, businessId, orderId) {
    const result = await tx.query(
      'SELECT * FROM receipts WHERE business_id=$1 AND order_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE',
      [businessId, orderId],
    );
    return result.rows[0] || null;
  }

  async function settleMockPayment(tx, req, order, payment, externalReference, auditAction) {
    const lines = await tx.query('SELECT * FROM order_items WHERE order_id=$1 ORDER BY product_id FOR UPDATE', [order.id]);
    if (!lines.rows.length) throw failure(409, 'Order has no items to fulfill.');
    const inventory = [];
    for (const item of lines.rows) {
      const stockResult = await tx.query(
        'SELECT * FROM inventory WHERE business_id=$1 AND product_id=$2 AND branch_id=$3 FOR UPDATE',
        [order.business_id, item.product_id, order.branch_id],
      );
      const stock = stockResult.rows[0];
      if (!stock || Number(stock.quantity) < Number(item.quantity) || Number(stock.reserved) < Number(item.quantity)) {
        throw failure(409, 'Reserved stock changed; payment was not recorded.');
      }
      inventory.push({ item, stock });
    }

    const updated = await tx.query(
      `UPDATE payments SET status='paid',external_reference=$1,updated_at=CURRENT_TIMESTAMP
       WHERE id=$2 AND business_id=$3 AND status='pending' RETURNING *`,
      [externalReference || null, payment.id, order.business_id],
    );
    if (!updated.rows[0]) throw failure(409, 'This payment is no longer pending.');
    for (const { item, stock } of inventory) {
      await tx.query(
        'UPDATE inventory SET quantity=quantity-$1,reserved=reserved-$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2',
        [item.quantity, stock.id],
      );
      await tx.query(
        'UPDATE products SET quantity=quantity-$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND business_id=$3',
        [item.quantity, item.product_id, order.business_id],
      );
      await tx.query(
        `INSERT INTO inventory_movements (id,business_id,product_id,branch_id,change,reason,created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [randomUUID(), order.business_id, item.product_id, order.branch_id, -Number(item.quantity), auditAction, req?.user?.id || null],
      );
    }
    await tx.query(
      `UPDATE orders SET payment_status='paid',fulfilment_status='completed',updated_at=CURRENT_TIMESTAMP
       WHERE id=$1 AND business_id=$2 AND payment_status='pending'`,
      [order.id, order.business_id],
    );
    let receipt = await findReceipt(tx, order.business_id, order.id);
    if (!receipt) {
      const inserted = await tx.query(
        `INSERT INTO receipts (id,business_id,order_id,receipt_number,payment_reference)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [randomUUID(), order.business_id, order.id, receiptNumberFor(order), payment.reference],
      );
      receipt = inserted.rows[0];
    }
    if (req?.user) {
      await audit(tx, req, auditAction === 'manual_payment_confirmed' ? 'payment.manual_confirmed' : 'payment.verified', {
        orderId: order.id, paymentReference: payment.reference, method: payment.method,
      });
    }
    return { receipt, payment: updated.rows[0] };
  }

  const initiateSchema = z.object({
    orderId: z.string().min(1), method: z.enum(['card', 'transfer', 'qr', 'ussd', 'cash']).default('card'),
    provider: z.enum(['mock', 'paystack', 'stripe', 'bachs']),
  }).strict();
  app.post('/api/payments/initiate', authRequired, requirePermission('payments.create'), async (req, res) => {
    const parsed = initiateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid payment payload' });
    if (parsed.data.provider !== 'mock' || env.NODE_ENV !== 'test') {
      return res.status(503).json({
        code: 'PROVIDER_ADAPTER_UNAVAILABLE',
        message: 'Payment collection is disabled until a reviewed provider adapter is configured. No payment was initiated.',
      });
    }
    try {
      const businessId = businessIdFor(req);
      const result = await database.transaction(async (tx) => {
        const found = await tx.query('SELECT * FROM orders WHERE id=$1 AND business_id=$2 FOR UPDATE', [parsed.data.orderId, businessId]);
        const order = found.rows[0];
        if (!order) throw failure(404, 'Order not found.');
        if (order.source !== 'pos' || order.payment_status !== 'pending' || order.fulfilment_status === 'cancelled') {
          throw failure(409, 'Only pending, non-cancelled POS orders can start a mock payment.');
        }
        if (!(await allowedBranch(req.user.id, businessId, order.branch_id))) {
          throw failure(403, 'This staff account is not assigned to the selected branch.');
        }
        const methods = await tx.query(
          'SELECT setting_value FROM business_settings WHERE business_id=$1 AND setting_key=$2',
          [businessId, 'payment_methods'],
        );
        const enabled = methods.rows[0]?.setting_value || { cash: true, card: true, transfer: true, qr: true };
        if (!enabled[parsed.data.method]) throw failure(409, 'This payment method is disabled for the business.');
        const existing = await tx.query(
          `SELECT * FROM payments WHERE business_id=$1 AND order_id=$2 AND provider='mock'
           AND method=$3 AND status='pending' ORDER BY created_at DESC,id DESC LIMIT 1`,
          [businessId, order.id, parsed.data.method],
        );
        if (existing.rows[0]) return { order, payment: existing.rows[0], alreadyInitiated: true };
        const id = randomUUID();
        const reference = `MOCK-${randomUUID().replaceAll('-', '').toUpperCase()}`;
        await tx.query(
          `UPDATE payments SET status='cancelled',updated_at=CURRENT_TIMESTAMP
           WHERE business_id=$1 AND order_id=$2 AND status='pending'`,
          [businessId, order.id],
        );
        const created = await tx.query(
          `INSERT INTO payments (id,business_id,order_id,reference,provider,method,amount,status)
           VALUES ($1,$2,$3,$4,'mock',$5,$6,'pending') RETURNING *`,
          [id, businessId, order.id, reference, parsed.data.method, order.total],
        );
        await audit(tx, req, 'payment.mock_initiated', { orderId: order.id, paymentReference: reference, method: parsed.data.method });
        return { order, payment: created.rows[0], alreadyInitiated: false };
      });
      return res.status(result.alreadyInitiated ? 200 : 201).json({
        orderId: result.order.id, paymentReference: result.payment.reference,
        amount: money(result.payment.amount), status: result.payment.status, provider: 'mock',
        checkoutUrl: null, testOnly: true, alreadyInitiated: result.alreadyInitiated,
      });
    } catch (error) { return sendError(res, error); }
  });

  app.post('/api/payments/manual-confirm', authRequired, requirePermission('payments.confirm_manual'), async (req, res) => {
    if (env.NODE_ENV !== 'test') {
      return res.status(503).json({ code: 'MANUAL_CONFIRMATION_DISABLED', message: 'Manual payment confirmation is disabled without a reviewed real-money workflow.' });
    }
    const parsed = z.object({
      orderId: z.string().min(1), method: z.enum(['card', 'transfer']),
      externalReference: z.string().trim().max(120).optional().default(''),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'A pending card or transfer order is required.' });
    try {
      const businessId = businessIdFor(req);
      const outcome = await database.transaction(async (tx) => {
        const orderResult = await tx.query('SELECT * FROM orders WHERE id=$1 AND business_id=$2 FOR UPDATE', [parsed.data.orderId, businessId]);
        const order = orderResult.rows[0];
        if (!order) throw failure(404, 'Order not found.');
        const paymentResult = await tx.query(
          `SELECT * FROM payments WHERE order_id=$1 AND business_id=$2 AND provider='manual' AND method=$3
           ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE`,
          [order.id, businessId, parsed.data.method],
        );
        const payment = paymentResult.rows[0];
        if (!payment) throw failure(404, 'Pending manual payment not found.');
        if (payment.status === 'paid' && order.payment_status === 'paid') {
          return { payment, receipt: await findReceipt(tx, businessId, order.id), alreadyConfirmed: true };
        }
        if (payment.status !== 'pending' || order.payment_status !== 'pending') {
          throw failure(409, 'This payment is no longer pending.');
        }
        const completed = await settleMockPayment(tx, req, order, payment, parsed.data.externalReference, 'manual_payment_confirmed');
        return { payment: completed.payment, receipt: completed.receipt, alreadyConfirmed: false };
      });
      if (!outcome.receipt) throw failure(409, 'A receipt could not be issued for this payment.');
      return res.json({
        orderId: parsed.data.orderId, paymentReference: outcome.payment.reference,
        status: 'paid', receipt: outcome.receipt, alreadyConfirmed: outcome.alreadyConfirmed,
      });
    } catch (error) { return sendError(res, error); }
  });

  app.post('/api/payments/verify', authRequired, requirePermission('payments.verify'), async (req, res) => {
    if (env.NODE_ENV !== 'test') {
      return res.status(503).json({
        code: 'PROVIDER_NOT_CONFIGURED',
        message: 'Sandbox payment verification is test-only until a real provider adapter is configured.',
      });
    }
    const parsed = z.object({
      paymentReference: z.string().min(1), amount: z.number().finite().nonnegative().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid verification payload' });
    try {
      const businessId = businessIdFor(req);
      const preview = await database.query(
        'SELECT * FROM payments WHERE reference=$1 AND business_id=$2',
        [parsed.data.paymentReference, businessId],
      );
      if (!preview.rows[0]) return res.status(404).json({ message: 'Payment not found' });
      if (preview.rows[0].provider !== 'mock') return res.status(503).json({ code: 'PROVIDER_ADAPTER_UNAVAILABLE', message: 'Only synthetic mock payments can be verified in tests.' });
      if (parsed.data.amount !== undefined && Math.round(parsed.data.amount * 100) !== Number(preview.rows[0].amount)) {
        return res.status(400).json({ message: 'Amount mismatch; payment verification rejected.' });
      }
      const result = await database.transaction(async (tx) => {
        const orderResult = await tx.query('SELECT * FROM orders WHERE id=$1 AND business_id=$2 FOR UPDATE', [preview.rows[0].order_id, businessId]);
        const order = orderResult.rows[0];
        if (!order) throw failure(404, 'Order not found');
        const paymentResult = await tx.query('SELECT * FROM payments WHERE id=$1 AND business_id=$2 FOR UPDATE', [preview.rows[0].id, businessId]);
        const payment = paymentResult.rows[0];
        if (payment.status === 'paid') return { payment, receipt: await findReceipt(tx, businessId, order.id), alreadyVerified: true };
        if (payment.status !== 'pending' || order.payment_status !== 'pending') throw failure(409, 'This order is no longer awaiting payment.');
        const completed = await settleMockPayment(tx, req, order, payment, payment.external_reference, 'payment_verified');
        return { payment: completed.payment, receipt: completed.receipt, alreadyVerified: false };
      });
      return res.json({
        paymentReference: result.payment.reference, status: 'paid', orderId: result.payment.order_id,
        receipt: result.receipt, alreadyVerified: result.alreadyVerified,
      });
    } catch (error) { return sendError(res, error); }
  });

  const testWebhookSecret = env.NODE_ENV === 'test' ? env.POSTGRES_TEST_WEBHOOK_SECRET : null;
  const mockWebhook = async (req, res) => {
    if (env.NODE_ENV !== 'test' || !testWebhookSecret) {
      return res.status(503).json({ code: 'WEBHOOK_ADAPTER_UNAVAILABLE', message: 'No provider webhook is enabled.' });
    }
    if (!hmacMatches(req.rawBody, req.get('x-posimara-mock-signature'), testWebhookSecret)) {
      return res.status(401).json({ code: 'INVALID_WEBHOOK_SIGNATURE', message: 'Webhook signature is invalid.' });
    }
    const parsed = z.object({
      eventId: z.string().min(1).max(200), paymentReference: z.string().min(1),
      status: z.literal('paid'), externalReference: z.string().max(120).optional().default(''),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid mock webhook payload' });
    const bodyHash = createHmac('sha256', testWebhookSecret).update(req.rawBody).digest('hex');
    try {
      const preview = await database.query(
        'SELECT * FROM payments WHERE reference=$1',
        [parsed.data.paymentReference],
      );
      if (!preview.rows[0] || preview.rows[0].provider !== 'mock') {
        return res.status(404).json({ message: 'Mock payment not found.' });
      }
      const businessId = preview.rows[0].business_id;
      const outcome = await database.transaction(async (tx) => {
        const orderResult = await tx.query('SELECT * FROM orders WHERE id=$1 AND business_id=$2 FOR UPDATE', [preview.rows[0].order_id, businessId]);
        const order = orderResult.rows[0];
        if (!order) throw failure(404, 'Order not found.');
        const paymentResult = await tx.query('SELECT * FROM payments WHERE id=$1 AND business_id=$2 FOR UPDATE', [preview.rows[0].id, businessId]);
        const payment = paymentResult.rows[0];
        const registered = await tx.query(
          `INSERT INTO payment_webhook_events (id,business_id,provider,event_id,payload_hash,payment_id)
           VALUES ($1,$2,'mock',$3,$4,$5)
           ON CONFLICT (business_id,provider,event_id) DO NOTHING RETURNING id`,
          [randomUUID(), businessId, parsed.data.eventId, bodyHash, payment.id],
        );
        if (!registered.rows[0]) {
          const seen = await tx.query(
            'SELECT payload_hash FROM payment_webhook_events WHERE business_id=$1 AND provider=$2 AND event_id=$3 FOR UPDATE',
            [businessId, 'mock', parsed.data.eventId],
          );
          if (seen.rows[0]?.payload_hash !== bodyHash) {
            throw failure(409, 'Webhook event ID was reused with a different payload.');
          }
          return { duplicate: true, payment, receipt: await findReceipt(tx, businessId, order.id) };
        }
        if (payment.status === 'paid') {
          await tx.query(
            'UPDATE payment_webhook_events SET processed_at=CURRENT_TIMESTAMP WHERE business_id=$1 AND provider=$2 AND event_id=$3',
            [businessId, 'mock', parsed.data.eventId],
          );
          return { duplicate: true, payment, receipt: await findReceipt(tx, businessId, order.id) };
        }
        if (payment.status !== 'pending' || order.payment_status !== 'pending') throw failure(409, 'Payment is no longer pending.');
        const completed = await settleMockPayment(tx, null, order, payment, parsed.data.externalReference, 'mock_webhook_paid');
        await tx.query(
          'UPDATE payment_webhook_events SET processed_at=CURRENT_TIMESTAMP WHERE business_id=$1 AND provider=$2 AND event_id=$3',
          [businessId, 'mock', parsed.data.eventId],
        );
        return { duplicate: false, payment: completed.payment, receipt: completed.receipt };
      });
      return res.json({ received: true, duplicate: outcome.duplicate, completed: true, receiptId: outcome.receipt?.id || null });
    } catch (error) { return sendError(res, error); }
  };
  app.post('/api/payments/mock/webhook', mockWebhook);
  app.post('/api/payments/bachs/webhook', (req, res) => res.status(503).json({
    code: 'BACHS_WEBHOOK_UNAVAILABLE', message: 'Bachs payment webhooks are disabled until signature verification and provider integration are implemented.',
  }));
  app.post('/api/webhooks/bachs', (req, res) => res.status(503).json({
    code: 'BACHS_WEBHOOK_UNAVAILABLE', message: 'Bachs payment webhooks are disabled until signature verification and provider integration are implemented.',
  }));

  app.get('/api/payments/providers', authRequired, requirePermission('payments.view'), (req, res) => {
    const providers = [
      { provider: 'paystack', configured: false, adapterAvailable: false },
      { provider: 'stripe', configured: false, adapterAvailable: false },
      { provider: 'bachs', configured: false, adapterAvailable: false, status: 'setup_required', blockers: ['PROVIDER_ADAPTER_UNAVAILABLE'] },
    ];
    if (env.NODE_ENV === 'test') providers.push({
      provider: 'mock', configured: true, adapterAvailable: true, status: 'test_only',
    });
    return res.json(providers);
  });

  app.get('/api/payments/transfer-destinations', authRequired, requirePermission('payments.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const setting = await database.query(
        'SELECT setting_value FROM business_settings WHERE business_id=$1 AND setting_key=$2',
        [businessId, 'payment_methods'],
      );
      const methods = setting.rows[0]?.setting_value || { transfer: true };
      if (!methods.transfer) return res.json([]);
      const result = await database.query(
        `SELECT id,bank_name,account_name,account_number_encrypted,account_number_last4,currency
         FROM business_bank_accounts WHERE business_id=$1 AND is_active=TRUE ORDER BY created_at,id`,
        [businessId],
      );
      const destinations = result.rows.map((row) => ({
        id: row.id, bankName: row.bank_name, accountName: row.account_name,
        accountNumber: decryptAccountNumber(row.account_number_encrypted, env),
        accountNumberLast4: row.account_number_last4, currency: row.currency,
      }));
      return res.json(destinations);
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/settings/bank-accounts', authRequired, requirePermission('settings.manage'), async (req, res) => {
    try {
      const rows = await database.query(
        `SELECT id,bank_name,account_name,account_number_encrypted,account_number_last4,currency,is_active,created_at
         FROM business_bank_accounts WHERE business_id=$1 ORDER BY created_at DESC,id DESC`,
        [businessIdFor(req)],
      );
      const accounts = rows.rows.map((row) => ({
        id: row.id, bankName: row.bank_name, accountName: row.account_name,
        accountNumber: decryptAccountNumber(row.account_number_encrypted, env),
        accountNumberLast4: row.account_number_last4, currency: row.currency,
        isActive: Boolean(row.is_active), createdAt: row.created_at,
      }));
      return res.json(accounts);
    } catch (error) { return sendError(res, error); }
  });
  app.post('/api/settings/bank-accounts', authRequired, requirePermission('settings.manage'), async (req, res) => {
    const parsed = z.object({
      bankName: z.string().trim().min(2).max(100),
      accountName: z.string().trim().min(2).max(160),
      accountNumber: z.string().trim().regex(/^\d{6,34}$/),
      currency: z.string().regex(/^[A-Z]{3}$/).default('NGN'),
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Enter a bank, account holder, valid account number, and ISO currency code.', errors: parsed.error.flatten() });
    }
    let encrypted;
    try { encrypted = encryptAccountNumber(parsed.data.accountNumber, env); }
    catch (error) { return sendError(res, error); }
    try {
      const id = randomUUID();
      const result = await database.transaction(async (tx) => {
        const inserted = await tx.query(
          `INSERT INTO business_bank_accounts
           (id,business_id,bank_name,account_name,account_number_encrypted,account_number_last4,currency)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id,bank_name,account_name,account_number_last4,currency,is_active,created_at`,
          [id, businessIdFor(req), parsed.data.bankName, parsed.data.accountName, encrypted, parsed.data.accountNumber.slice(-4), parsed.data.currency],
        );
        await audit(tx, req, 'payment_transfer_destination.created', {
          id, bankName: parsed.data.bankName, currency: parsed.data.currency,
          accountNumberLast4: parsed.data.accountNumber.slice(-4),
        });
        return inserted.rows[0];
      });
      return res.status(201).json({
        id: result.id, bankName: result.bank_name, accountName: result.account_name,
        accountNumber: parsed.data.accountNumber, accountNumberLast4: result.account_number_last4,
        currency: result.currency, isActive: Boolean(result.is_active),
      });
    } catch (error) { return sendError(res, error); }
  });
  app.delete('/api/settings/bank-accounts/:id', authRequired, requirePermission('settings.manage'), async (req, res) => {
    try {
      const result = await database.transaction(async (tx) => {
        const deleted = await tx.query(
          'DELETE FROM business_bank_accounts WHERE id=$1 AND business_id=$2 RETURNING id',
          [req.params.id, businessIdFor(req)],
        );
        if (!deleted.rows[0]) return false;
        await audit(tx, req, 'payment_transfer_destination.deleted', { id: req.params.id });
        return true;
      });
      if (!result) return res.status(404).json({ message: 'Bank transfer destination not found.' });
      return res.status(204).end();
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/payments/:reference', authRequired, requirePermission('payments.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const found = await database.query(
        `SELECT p.*,o.order_number,o.payment_status AS order_payment_status,o.fulfilment_status,o.branch_id,
           o.source,o.subtotal,o.discount,o.tax,o.total,c.name AS customer_name,b.currency,br.name AS branch_name,
           receipt.id AS receipt_id,receipt.receipt_number
         FROM payments p JOIN orders o ON o.id=p.order_id AND o.business_id=p.business_id
         JOIN businesses b ON b.id=p.business_id
         LEFT JOIN customers c ON c.id=o.customer_id AND c.business_id=o.business_id
         LEFT JOIN branches br ON br.id=o.branch_id AND br.business_id=o.business_id
         LEFT JOIN receipts receipt ON receipt.order_id=o.id AND receipt.business_id=o.business_id
         WHERE p.business_id=$1 AND (p.reference=$2 OR p.id=$2 OR o.id=$2 OR o.order_number=$2)
         ORDER BY receipt.created_at DESC NULLS LAST LIMIT 1`,
        [businessId, req.params.reference],
      );
      const payment = found.rows[0];
      if (!payment) return res.status(404).json({ message: 'Payment not found.' });
      if (!(await allowedBranch(req.user.id, businessId, payment.branch_id))) {
        return res.status(404).json({ message: 'Payment not found.' });
      }
      const [items, refunds] = await Promise.all([
        database.query('SELECT product_id,product_name,quantity,unit_price,total FROM order_items WHERE order_id=$1 ORDER BY created_at,id', [payment.order_id]),
        database.query(
          'SELECT id,amount,reason,status,created_at,updated_at FROM refunds WHERE business_id=$1 AND payment_id=$2 ORDER BY created_at DESC,id DESC',
          [businessId, payment.id],
        ),
      ]);
      const confirmationSource = payment.status !== 'paid' && !['partially_refunded', 'refunded'].includes(payment.status)
        ? 'awaiting_confirmation'
        : payment.provider === 'mock' ? 'test_verified'
          : payment.provider === 'manual' && payment.method === 'cash' ? 'cash_recorded'
            : payment.provider === 'manual' ? 'staff_attested' : 'unverified_source';
      return res.json({
        id: payment.id, reference: payment.reference, provider: payment.provider, method: payment.method,
        amount: money(payment.amount), currency: payment.currency, status: payment.status,
        externalReference: payment.external_reference, confirmationSource, orderId: payment.order_id,
        receiptId: payment.receipt_id, createdAt: payment.created_at, updatedAt: payment.updated_at,
        checkoutUrl: null, collectionAvailable: false,
        receipt: payment.receipt_id ? { id: payment.receipt_id, receiptNumber: payment.receipt_number } : null,
        order: {
          id: payment.order_id, orderNumber: payment.order_number, paymentStatus: payment.order_payment_status,
          fulfilmentStatus: payment.fulfilment_status, salesChannel: payment.source, branchName: payment.branch_name,
          customerName: payment.customer_name, subtotal: money(payment.subtotal), discount: money(payment.discount),
          tax: money(payment.tax), total: money(payment.total),
          items: items.rows.map((item) => ({
            productId: item.product_id, productName: item.product_name,
            quantity: Number(item.quantity), unitPrice: money(item.unit_price), total: money(item.total),
          })),
        },
        refunds: refunds.rows.map((refund) => ({
          id: refund.id, amount: money(refund.amount), reason: refund.reason, status: refund.status,
          createdAt: refund.created_at, updatedAt: refund.updated_at,
        })),
      });
    } catch (error) { return sendError(res, error); }
  });
}

module.exports = { mountPostgresPaymentRoutes, encryptAccountNumber, decryptAccountNumber, hmacMatches };
