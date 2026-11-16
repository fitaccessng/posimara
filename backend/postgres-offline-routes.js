'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { z } = require('zod');

const fail = (status, code, message) => Object.assign(new Error(message), { status, code });
const cents = (value) => Math.round(Number(value) * 100);
const money = (cents) => Number((Number(cents || 0) / 100).toFixed(2));
const safeCodes = new Set([
  'INVALID_PAYLOAD', 'CASH_DISABLED', 'CUSTOMER_NOT_FOUND', 'BRANCH_NOT_FOUND',
  'BRANCH_FORBIDDEN', 'PRODUCT_NOT_FOUND', 'INSUFFICIENT_STOCK',
  'IDEMPOTENCY_MISMATCH', 'SYNC_FAILED',
]);

const payloadSchema = z.object({
  clientId: z.string().trim().min(8).max(120),
  orders: z.array(z.object({
    customerId: z.string().nullable().optional(),
    branchId: z.string().nullable().optional(),
    items: z.array(z.object({
      productId: z.string().min(1).max(160),
      quantity: z.number().int().positive().max(10000),
      unitPrice: z.number().finite().min(0).max(1e9).optional(),
    }).strict()).min(1).max(500),
    paymentMethod: z.literal('cash').default('cash'),
  }).strict()).min(1).max(50),
}).strict();

function mountPostgresOfflineRoutes(app, { database, authRequired, requirePermission }) {
  if (!database || typeof database.query !== 'function' || typeof database.transaction !== 'function') {
    throw new TypeError('A PostgreSQL database is required.');
  }
  const businessIdFor = (req) => req.user.business_id;

  async function branchScope(db, userId, businessId) {
    const member = await db.query(
      'SELECT branch_scope_enabled FROM staff_members WHERE business_id=$1 AND user_id=$2',
      [businessId, userId],
    );
    if (!member.rows[0]?.branch_scope_enabled) return null;
    const assigned = await db.query(
      'SELECT branch_id FROM staff_branch_assignments WHERE business_id=$1 AND user_id=$2',
      [businessId, userId],
    );
    return assigned.rows.map((row) => row.branch_id);
  }

  async function auditFailure(req, clientId, code) {
    try {
      await database.query(
        `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
         VALUES ($1,$2,$3,'offline.sync.failed',$4::jsonb)`,
        [randomUUID(), businessIdFor(req), req.user.id, JSON.stringify({
          code: safeCodes.has(code) ? code : 'SYNC_FAILED',
          ...(clientId ? { clientId } : {}),
        })],
      );
    } catch {
      // A failure audit must not expose driver details or mask the safe API error.
    }
  }

  function respondError(res, error) {
    const isKnown = Number.isInteger(error.status) && safeCodes.has(error.code);
    return res.status(isKnown ? error.status : 500).json({
      code: isKnown ? error.code : 'SYNC_FAILED',
      message: isKnown ? error.message : 'Offline sync failed.',
    });
  }

  async function replayIfPresent(db, businessId, userId, clientId, payloadHash) {
    const prior = await db.query(
      `SELECT payload_hash,response_json FROM offline_sync_events
       WHERE business_id=$1 AND user_id=$2 AND client_id=$3`,
      [businessId, userId, clientId],
    );
    if (!prior.rows[0]) return null;
    if (prior.rows[0].payload_hash !== payloadHash) {
      throw fail(409, 'IDEMPOTENCY_MISMATCH', 'This clientId was already used with a different payload.');
    }
    return { ...JSON.parse(prior.rows[0].response_json), replayed: true };
  }

  app.get('/api/offline/status', authRequired, requirePermission('orders.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const [syncs, failures] = await Promise.all([
        database.query(
          'SELECT COUNT(*)::int AS successful_syncs,MAX(created_at) AS last_sync FROM offline_sync_events WHERE business_id=$1',
          [businessId],
        ),
        database.query(
          `SELECT COUNT(*)::int AS count FROM audit_logs
           WHERE business_id=$1 AND action='offline.sync.failed'`,
          [businessId],
        ),
      ]);
      return res.json({
        ...(syncs.rows[0] || { successful_syncs: 0, last_sync: null }),
        failed_syncs: failures.rows[0]?.count || 0,
      });
    } catch {
      return res.status(500).json({ code: 'SYNC_FAILED', message: 'Offline status is unavailable.' });
    }
  });

  app.get('/api/offline/errors', authRequired, requirePermission('orders.view'), async (req, res) => {
    try {
      const result = await database.query(
        `SELECT id,actor_id,details,created_at FROM audit_logs
         WHERE business_id=$1 AND action='offline.sync.failed'
         ORDER BY created_at DESC LIMIT 100`,
        [businessIdFor(req)],
      );
      return res.json(result.rows.map((row) => {
        let details = row.details;
        if (typeof details === 'string') {
          try { details = JSON.parse(details); } catch { details = {}; }
        }
        const code = safeCodes.has(details?.code) ? details.code : 'SYNC_FAILED';
        return {
          id: row.id,
          actor_id: row.actor_id,
          details: {
            code,
            ...(typeof details?.clientId === 'string' ? { clientId: details.clientId } : {}),
          },
          created_at: row.created_at,
        };
      }));
    } catch {
      return res.status(500).json({ code: 'SYNC_FAILED', message: 'Offline errors are unavailable.' });
    }
  });

  app.get('/api/offline/sync', authRequired, requirePermission('orders.view'), async (req, res) => {
    try {
      const result = await database.query(
        `SELECT client_id,created_at FROM offline_sync_events
         WHERE business_id=$1 ORDER BY created_at DESC LIMIT 100`,
        [businessIdFor(req)],
      );
      return res.json(result.rows);
    } catch {
      return res.status(500).json({ code: 'SYNC_FAILED', message: 'Offline sync history is unavailable.' });
    }
  });

  app.get('/api/offline/sales', authRequired, requirePermission('orders.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const scope = await branchScope(database, req.user.id, businessId);
      const result = scope === null
        ? await database.query(
          `SELECT * FROM orders WHERE business_id=$1 AND source='offline' ORDER BY created_at DESC`,
          [businessId],
        )
        : await database.query(
          `SELECT * FROM orders WHERE business_id=$1 AND source='offline'
           AND branch_id=ANY($2::text[]) ORDER BY created_at DESC`,
          [businessId, scope],
        );
      return res.json(result.rows);
    } catch {
      return res.status(500).json({ code: 'SYNC_FAILED', message: 'Offline sales are unavailable.' });
    }
  });

  app.post('/api/offline/sync', authRequired, requirePermission('orders.create'), async (req, res) => {
    const parsed = payloadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        code: 'INVALID_PAYLOAD',
        message: 'Invalid offline sync payload.',
        errors: parsed.error.flatten(),
      });
    }
    const { clientId, orders } = parsed.data;
    const businessId = businessIdFor(req);
    const payloadHash = createHash('sha256').update(JSON.stringify(orders)).digest('hex');
    let response;
    try {
      const methods = await database.query(
        'SELECT setting_value FROM business_settings WHERE business_id=$1 AND setting_key=$2',
        [businessId, 'payment_methods'],
      );
      const enabledMethods = methods.rows[0]?.setting_value || { cash: true };
      if (enabledMethods.cash !== true) {
        throw fail(409, 'CASH_DISABLED', 'Cash payments are disabled for this business. Offline sales cannot be synchronized.');
      }

      response = await replayIfPresent(database, businessId, req.user.id, clientId, payloadHash);
      if (response) return res.json(response);

      response = await database.transaction(async (tx) => {
        const inTransaction = await replayIfPresent(tx, businessId, req.user.id, clientId, payloadHash);
        if (inTransaction) return inTransaction;

        const createdOrders = [];
        for (const orderPayload of orders) {
          let branchId = orderPayload.branchId || null;
          if (!branchId) {
            const defaultBranch = await tx.query(
              'SELECT id FROM branches WHERE business_id=$1 AND is_active=TRUE ORDER BY created_at,id LIMIT 1',
              [businessId],
            );
            branchId = defaultBranch.rows[0]?.id || null;
          }
          const branch = branchId ? await tx.query(
            'SELECT id FROM branches WHERE id=$1 AND business_id=$2 AND is_active=TRUE',
            [branchId, businessId],
          ) : { rows: [] };
          if (!branch.rows[0]) throw fail(404, 'BRANCH_NOT_FOUND', 'Branch not found.');

          const scope = await branchScope(tx, req.user.id, businessId);
          if (scope !== null && !scope.includes(branchId)) {
            throw fail(403, 'BRANCH_FORBIDDEN', 'This staff account is not assigned to the selected branch.');
          }
          if (orderPayload.customerId) {
            const customer = await tx.query(
              'SELECT id FROM customers WHERE id=$1 AND business_id=$2',
              [orderPayload.customerId, businessId],
            );
            if (!customer.rows[0]) throw fail(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
          }

          const requested = new Map();
          const submittedPrices = new Map();
          for (const line of orderPayload.items) {
            requested.set(line.productId, (requested.get(line.productId) || 0) + line.quantity);
            if (line.unitPrice !== undefined) {
              const price = cents(line.unitPrice);
              if (submittedPrices.has(line.productId) && submittedPrices.get(line.productId) !== price) {
                throw fail(400, 'INVALID_PAYLOAD', 'A product cannot have different prices within one offline sale.');
              }
              submittedPrices.set(line.productId, price);
            }
          }
          const productIds = [...requested.keys()].sort();
          const products = new Map();
          for (const productId of productIds) {
            const found = await tx.query(
              `SELECT id,name,selling_price,cost_price,open_market,minimum_price,maximum_price FROM products
               WHERE id=$1 AND business_id=$2 AND status='active'`,
              [productId, businessId],
            );
            if (!found.rows[0]) throw fail(404, 'PRODUCT_NOT_FOUND', 'Product or branch inventory not found.');
            products.set(productId, found.rows[0]);
          }

          const inventory = new Map();
          for (const productId of productIds) {
            const found = await tx.query(
              `SELECT * FROM inventory
               WHERE business_id=$1 AND product_id=$2 AND branch_id=$3 FOR UPDATE`,
              [businessId, productId, branchId],
            );
            const stock = found.rows[0];
            if (!stock) throw fail(404, 'PRODUCT_NOT_FOUND', 'Product or branch inventory not found.');
            const available = Number(stock.quantity) - Number(stock.reserved || 0);
            if (available < requested.get(productId)) {
              throw fail(409, 'INSUFFICIENT_STOCK', `Insufficient stock for ${products.get(productId).name}.`);
            }
            inventory.set(productId, stock);
          }

          const lines = productIds.map((productId) => {
            const product = products.get(productId);
            const quantity = requested.get(productId);
            const submittedPrice = submittedPrices.get(productId);
            if (product.open_market && submittedPrice === undefined) {
              throw fail(400, 'INVALID_PAYLOAD', `${product.name} requires a sale price.`);
            }
            if (product.open_market && (submittedPrice < Number(product.minimum_price)
              || submittedPrice > Number(product.maximum_price))) {
              throw fail(400, 'INVALID_PAYLOAD', `${product.name} is outside its allowed sale price range.`);
            }
            if (!product.open_market && submittedPrice !== undefined && submittedPrice !== Number(product.selling_price)) {
              throw fail(400, 'INVALID_PAYLOAD', `${product.name} does not allow a custom sale price.`);
            }
            const unitPrice = submittedPrice ?? Number(product.selling_price);
            const unitCost = Number(product.cost_price);
            const amount = unitPrice * quantity;
            if (!Number.isSafeInteger(unitPrice) || unitPrice < 0
              || !Number.isSafeInteger(unitCost) || unitCost < 0 || !Number.isSafeInteger(amount)) {
              throw fail(409, 'SYNC_FAILED', 'Product pricing is invalid.');
            }
            return { product, quantity, unitPrice, unitCost, amount, stock: inventory.get(productId) };
          });
          const total = lines.reduce((sum, line) => sum + line.amount, 0);
          if (!Number.isSafeInteger(total)) throw fail(409, 'SYNC_FAILED', 'Order total is invalid.');

          const orderId = randomUUID();
          const orderNumber = `OFF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 6).toUpperCase()}`;
          await tx.query(
            `INSERT INTO orders
             (id,business_id,branch_id,cashier_id,customer_id,order_number,source,subtotal,total,payment_status,fulfilment_status)
             VALUES ($1,$2,$3,$4,$5,$6,'offline',$7,$7,'paid','completed')`,
            [orderId, businessId, branchId, req.user.id, orderPayload.customerId || null, orderNumber, total],
          );
          for (const line of lines) {
            await tx.query(
              `INSERT INTO order_items
               (id,order_id,product_id,product_name,quantity,unit_price,total,unit_cost)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
              [randomUUID(), orderId, line.product.id, line.product.name, line.quantity,
                line.unitPrice, line.amount, line.unitCost],
            );
            const updated = await tx.query(
              `UPDATE inventory SET quantity=quantity-$1,updated_at=CURRENT_TIMESTAMP
               WHERE id=$2 AND quantity-reserved >= $1 RETURNING id`,
              [line.quantity, line.stock.id],
            );
            if (!updated.rows[0]) throw fail(409, 'INSUFFICIENT_STOCK', 'Stock changed while syncing the sale.');
            await tx.query(
              `UPDATE products SET quantity=quantity-$1,updated_at=CURRENT_TIMESTAMP
               WHERE id=$2 AND business_id=$3`,
              [line.quantity, line.product.id, businessId],
            );
            await tx.query(
              `INSERT INTO inventory_movements
               (id,business_id,product_id,branch_id,change,reason,created_by)
               VALUES ($1,$2,$3,$4,$5,'offline_sale',$6)`,
              [randomUUID(), businessId, line.product.id, branchId, -line.quantity, req.user.id],
            );
          }
          const reference = `OFFPAY-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
          await tx.query(
            `INSERT INTO payments (id,business_id,order_id,reference,provider,method,amount,status)
             VALUES ($1,$2,$3,$4,'manual','cash',$5,'paid')`,
            [randomUUID(), businessId, orderId, reference, total],
          );
          const receiptId = randomUUID();
          await tx.query(
            `INSERT INTO receipts (id,business_id,order_id,receipt_number,payment_reference)
             VALUES ($1,$2,$3,$4,$5)`,
            [receiptId, businessId, orderId, `RCPT-${randomUUID().slice(0, 8).toUpperCase()}`, reference],
          );
          createdOrders.push({ orderId, orderNumber, receiptId, total: money(total) });
        }

        const output = { clientId, synced: createdOrders.length, orders: createdOrders, replayed: false };
        await tx.query(
          `INSERT INTO offline_sync_events
           (id,business_id,user_id,client_id,payload_hash,response_json)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [randomUUID(), businessId, req.user.id, clientId, payloadHash, JSON.stringify(output)],
        );
        await tx.query(
          `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
           VALUES ($1,$2,$3,'offline.sync.completed',$4::jsonb)`,
          [randomUUID(), businessId, req.user.id, JSON.stringify({ clientId, count: createdOrders.length })],
        );
        return output;
      });
      return res.status(response.replayed ? 200 : 201).json(response);
    } catch (error) {
      const code = safeCodes.has(error.code) ? error.code : 'SYNC_FAILED';
      await auditFailure(req, clientId, code);
      // A concurrent identical request may win the unique idempotency constraint.
      if (error.code === '23505') {
        try {
          const replay = await replayIfPresent(database, businessId, req.user.id, clientId, payloadHash);
          if (replay) return res.json(replay);
        } catch (mismatch) {
          return respondError(res, mismatch);
        }
      }
      return respondError(res, error);
    }
  });
}

module.exports = { mountPostgresOfflineRoutes };
