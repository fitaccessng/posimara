'use strict';

const { randomUUID } = require('node:crypto');
const { z } = require('zod');

const money = (value) => Number((Number(value || 0) / 100).toFixed(2));
const failure = (status, message) => Object.assign(new Error(message), { status });
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value) {
  if (!value) return true;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function mountPostgresOperationsRoutes(app, { database, authRequired, requirePermission }) {
  const businessIdFor = (req) => req.user.business_id;
  const errorResponse = (res, error) => res.status(error.status || 500)
    .json({ message: error.status ? error.message : 'Internal server error' });
  const audit = (tx, req, action, details) => tx.query(
    `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [randomUUID(), businessIdFor(req), req.user.id, action, JSON.stringify(details)],
  );
  async function branchScope(userId, businessId) {
    const member = await database.query(
      'SELECT branch_scope_enabled FROM staff_members WHERE business_id=$1 AND user_id=$2',
      [businessId, userId],
    );
    if (!member.rows[0]?.branch_scope_enabled) return null;
    const rows = await database.query(
      'SELECT branch_id FROM staff_branch_assignments WHERE business_id=$1 AND user_id=$2',
      [businessId, userId],
    );
    return rows.rows.map((row) => row.branch_id);
  }
  async function branchAllowed(userId, businessId, branchId) {
    const scope = await branchScope(userId, businessId);
    return scope === null || scope.includes(branchId);
  }

  async function serializeRefund(db, refund) {
    const [items, details] = await Promise.all([
      db.query(
        `SELECT ri.product_id AS "productId",p.name AS "productName",ri.quantity,ri.restock
         FROM refund_items ri JOIN products p ON p.id=ri.product_id
         WHERE ri.refund_id=$1 ORDER BY p.name`,
        [refund.id],
      ),
      db.query(
        `SELECT o.order_number,p.reference AS payment_reference,
                requested.name AS requested_by_name,resolved.name AS resolved_by_name
         FROM orders o LEFT JOIN payments p ON p.id=$1 AND p.business_id=o.business_id
         LEFT JOIN users requested ON requested.id=$2
         LEFT JOIN users resolved ON resolved.id=$3
         WHERE o.id=$4 AND o.business_id=$5`,
        [refund.payment_id, refund.requested_by, refund.resolved_by, refund.order_id, refund.business_id],
      ),
    ]);
    return {
      ...refund, ...details.rows[0],
      amount: money(refund.amount),
      returnedItems: items.rows.map((item) => ({ ...item, restock: Boolean(item.restock) })),
    };
  }

  const refundRoutes = ['/api/refunds', '/api/returns'];
  app.post(refundRoutes, authRequired, requirePermission('refunds.manage'), async (req, res) => {
    const parsed = z.object({
      orderId: z.string().min(1), paymentId: z.string().min(1).optional(),
      reason: z.string().trim().min(2).max(500).default('customer request'),
      amount: z.number().finite().positive().max(1_000_000_000).optional(),
      returnedItems: z.array(z.object({
        productId: z.string().min(1), quantity: z.number().int().positive().max(1_000_000),
        restock: z.boolean().default(false),
      })).max(200).default([]),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid refund payload', errors: parsed.error.flatten() });

    try {
      const businessId = businessIdFor(req);
      const refundId = randomUUID();
      const created = await database.transaction(async (tx) => {
        const orderResult = await tx.query(
          'SELECT * FROM orders WHERE id=$1 AND business_id=$2 FOR UPDATE',
          [parsed.data.orderId, businessId],
        );
        const order = orderResult.rows[0];
        if (!order) throw failure(404, 'Order not found');
        const paymentResult = parsed.data.paymentId
          ? await tx.query('SELECT * FROM payments WHERE id=$1 AND business_id=$2 AND order_id=$3 FOR UPDATE', [parsed.data.paymentId, businessId, order.id])
          : await tx.query(
            `SELECT * FROM payments WHERE order_id=$1 AND business_id=$2
             ORDER BY CASE WHEN status IN ('paid','partially_refunded') THEN 0 ELSE 1 END,created_at DESC,id DESC
             LIMIT 1 FOR UPDATE`,
            [order.id, businessId],
          );
        const payment = paymentResult.rows[0];
        if (!payment) throw failure(404, 'Payment record not found for this order');
        if (!['paid', 'partially_refunded'].includes(payment.status)) {
          throw failure(409, 'Only paid payments can be refunded.');
        }

        const pending = await tx.query(
          `SELECT COALESCE(SUM(amount),0)::bigint AS amount FROM refunds
           WHERE payment_id=$1 AND status IN ('pending','approved')`,
          [payment.id],
        );
        const remaining = Number(payment.amount) - Number(pending.rows[0].amount);
        if (remaining <= 0) throw failure(409, 'No refundable balance remains for this payment.');

        const merged = new Map();
        for (const item of parsed.data.returnedItems) {
          const prior = merged.get(item.productId) || { quantity: 0, restock: false };
          prior.quantity += item.quantity;
          prior.restock ||= item.restock;
          if (!Number.isSafeInteger(prior.quantity)) throw failure(400, 'Returned quantity is too large.');
          merged.set(item.productId, prior);
        }
        const purchasedResult = await tx.query(
          `SELECT product_id,SUM(quantity)::bigint AS quantity,SUM(total)::bigint AS line_total
           FROM order_items WHERE order_id=$1 GROUP BY product_id`,
          [order.id],
        );
        const purchased = new Map(purchasedResult.rows.map((row) => [row.product_id, row]));
        const previouslyReturned = await tx.query(
          `SELECT ri.product_id,SUM(ri.quantity)::bigint AS quantity
           FROM refund_items ri JOIN refunds r ON r.id=ri.refund_id
           WHERE r.order_id=$1 AND r.status IN ('pending','approved') GROUP BY ri.product_id`,
          [order.id],
        );
        const reserved = new Map(previouslyReturned.rows.map((row) => [row.product_id, Number(row.quantity)]));
        for (const [productId, returned] of merged) {
          const bought = purchased.get(productId);
          if (!bought || (reserved.get(productId) || 0) + returned.quantity > Number(bought.quantity)) {
            throw failure(409, 'Returned quantity exceeds the unreturned quantity purchased on this order.');
          }
        }
        const totalLines = purchasedResult.rows.reduce((sum, item) => sum + Number(item.line_total), 0);
        const maxItemRefund = merged.size
          ? Math.min(remaining, purchasedResult.rows.reduce((sum, item) => {
            const returned = merged.get(item.product_id);
            if (!returned || totalLines <= 0) return sum;
            const productTotal = Math.round(Number(order.total) * Number(item.line_total) / totalLines);
            return sum + Math.round(productTotal * returned.quantity / Number(item.quantity));
          }, 0))
          : remaining;
        if (parsed.data.amount === undefined && !merged.size) {
          throw failure(400, 'Enter an amount when creating a refund without returned items.');
        }
        const refundAmount = parsed.data.amount === undefined
          ? maxItemRefund : Math.round(parsed.data.amount * 100);
        if (!Number.isSafeInteger(refundAmount) || refundAmount <= 0) {
          throw failure(400, 'Refund amount must be at least one cent.');
        }
        if (refundAmount > maxItemRefund) {
          throw failure(409, 'Refund amount exceeds the value of the selected returned items or remaining balance.');
        }
        await tx.query(
          `INSERT INTO refunds (id,business_id,order_id,payment_id,amount,reason,status,requested_by)
           VALUES ($1,$2,$3,$4,$5,$6,'pending',$7)`,
          [refundId, businessId, order.id, payment.id, refundAmount, parsed.data.reason, req.user.id],
        );
        for (const [productId, item] of merged) {
          await tx.query(
            'INSERT INTO refund_items (id,refund_id,product_id,quantity,restock) VALUES ($1,$2,$3,$4,$5)',
            [randomUUID(), refundId, productId, item.quantity, item.restock],
          );
        }
        await audit(tx, req, 'refund.requested', {
          orderId: order.id, refundId, amount: refundAmount, reason: parsed.data.reason,
          returnedItems: [...merged].map(([productId, item]) => ({ productId, ...item })),
        });
        const inserted = await tx.query('SELECT * FROM refunds WHERE id=$1 AND business_id=$2', [refundId, businessId]);
        return inserted.rows[0];
      });
      return res.status(201).json(await serializeRefund(database, created));
    } catch (error) { return errorResponse(res, error); }
  });

  app.get(refundRoutes, authRequired, requirePermission('refunds.manage'), async (req, res) => {
    try {
      const result = await database.query(
        `SELECT r.*,o.order_number,p.reference AS payment_reference
         FROM refunds r JOIN orders o ON o.id=r.order_id AND o.business_id=r.business_id
         LEFT JOIN payments p ON p.id=r.payment_id AND p.business_id=r.business_id
         WHERE r.business_id=$1 ORDER BY r.created_at DESC,r.id DESC`,
        [businessIdFor(req)],
      );
      const rows = [];
      for (const refund of result.rows) rows.push(await serializeRefund(database, refund));
      return res.json(rows);
    } catch (error) { return errorResponse(res, error); }
  });
  app.patch(['/api/refunds/:refundId', '/api/returns/:refundId'], authRequired, requirePermission('refunds.manage'), async (req, res) => {
    const parsed = z.object({ status: z.enum(['approved', 'rejected']) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Refund status must be approved or rejected.' });
    try {
      const businessId = businessIdFor(req);
      const refund = await database.transaction(async (tx) => {
        const preview = await tx.query(
          'SELECT * FROM refunds WHERE id=$1 AND business_id=$2',
          [req.params.refundId, businessId],
        );
        if (!preview.rows[0]) throw failure(404, 'Refund not found.');
        const orderLock = await tx.query(
          'SELECT * FROM orders WHERE id=$1 AND business_id=$2 FOR UPDATE',
          [preview.rows[0].order_id, businessId],
        );
        if (!orderLock.rows[0]) throw failure(404, 'Order not found.');
        const paymentResult = await tx.query(
          'SELECT * FROM payments WHERE id=$1 AND business_id=$2 FOR UPDATE',
          [preview.rows[0].payment_id, businessId],
        );
        const payment = paymentResult.rows[0];
        if (!payment) throw failure(404, 'Payment record not found.');
        if (payment.order_id !== preview.rows[0].order_id) throw failure(409, 'Payment does not belong to this order.');
        const found = await tx.query(
          'SELECT * FROM refunds WHERE id=$1 AND business_id=$2 FOR UPDATE',
          [req.params.refundId, businessId],
        );
        const current = found.rows[0];
        if (!current) throw failure(404, 'Refund not found.');
        if (current.status !== 'pending') throw failure(409, 'Only pending refunds can be approved or rejected.');
        if (parsed.data.status === 'approved') {
          const approved = await tx.query(
            `SELECT COALESCE(SUM(amount),0)::bigint AS amount FROM refunds
             WHERE payment_id=$1 AND status='approved'`,
            [payment.id],
          );
          if (Number(approved.rows[0].amount) + Number(current.amount) > Number(payment.amount)) {
            throw failure(409, 'Approved refunds would exceed the original payment amount.');
          }
          const order = orderLock.rows[0];
          const returned = await tx.query(
            'SELECT product_id,quantity FROM refund_items WHERE refund_id=$1 AND restock=TRUE ORDER BY product_id',
            [current.id],
          );
          for (const item of returned.rows) {
            const stockResult = await tx.query(
              'SELECT * FROM inventory WHERE business_id=$1 AND product_id=$2 AND branch_id=$3 FOR UPDATE',
              [businessId, item.product_id, order.branch_id],
            );
            const stock = stockResult.rows[0];
            if (!stock) throw failure(409, 'Inventory record not found for a returned product.');
            await tx.query('UPDATE inventory SET quantity=quantity+$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2', [item.quantity, stock.id]);
            await tx.query('UPDATE products SET quantity=quantity+$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND business_id=$3', [item.quantity, item.product_id, businessId]);
            await tx.query(
              `INSERT INTO inventory_movements (id,business_id,product_id,branch_id,change,reason,created_by)
               VALUES ($1,$2,$3,$4,$5,'refund_return',$6)`,
              [randomUUID(), businessId, item.product_id, order.branch_id, item.quantity, req.user.id],
            );
          }
          const paymentStatus = Number(approved.rows[0].amount) + Number(current.amount) >= Number(payment.amount)
            ? 'refunded' : 'partially_refunded';
          await tx.query('UPDATE payments SET status=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND business_id=$3', [paymentStatus, payment.id, businessId]);
          const orderRefunds = await tx.query(
            `SELECT COALESCE(SUM(amount),0)::bigint AS amount FROM refunds
             WHERE order_id=$1 AND status='approved'`,
            [order.id],
          );
          const orderStatus = Number(orderRefunds.rows[0].amount) + Number(current.amount) >= Number(order.total)
            ? 'refunded' : 'partially_refunded';
          await tx.query('UPDATE orders SET payment_status=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND business_id=$3', [orderStatus, order.id, businessId]);
          await audit(tx, req, 'refund.approved', { refundId: current.id, orderId: order.id, amount: current.amount });
        } else {
          await audit(tx, req, 'refund.rejected', { refundId: current.id, orderId: current.order_id });
        }
        await tx.query(
          'UPDATE refunds SET status=$1,resolved_by=$2,updated_at=CURRENT_TIMESTAMP WHERE id=$3 AND business_id=$4',
          [parsed.data.status, req.user.id, current.id, businessId],
        );
        const fresh = await tx.query('SELECT * FROM refunds WHERE id=$1 AND business_id=$2', [current.id, businessId]);
        return fresh.rows[0];
      });
      return res.json(await serializeRefund(database, refund));
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/inventory/damaged', authRequired, requirePermission('inventory.view'), async (req, res) => {
    const parsed = z.object({
      branchId: z.string().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(100),
    }).strict().safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid damaged inventory query' });
    try {
      const businessId = businessIdFor(req);
      if (parsed.data.branchId) {
        const branch = await database.query('SELECT id FROM branches WHERE id=$1 AND business_id=$2', [parsed.data.branchId, businessId]);
        if (!branch.rows.length) return res.status(404).json({ message: 'Branch not found' });
        if (!(await branchAllowed(req.user.id, businessId, parsed.data.branchId))) {
          return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
        }
      }
      const scope = await branchScope(req.user.id, businessId);
      const result = await database.query(
        `SELECT m.*,p.name AS product_name,u.name AS actor_name,b.name AS branch_name
         FROM inventory_movements m JOIN products p ON p.id=m.product_id
         LEFT JOIN users u ON u.id=m.created_by LEFT JOIN branches b ON b.id=m.branch_id
         WHERE m.business_id=$1 AND m.reason='damaged_stock'
           AND ($2::text IS NULL OR m.branch_id=$2)
           AND ($3::text[] IS NULL OR m.branch_id=ANY($3::text[]))
         ORDER BY m.created_at DESC,m.id DESC LIMIT $4`,
        [businessId, parsed.data.branchId || null, scope, parsed.data.limit],
      );
      return res.json(result.rows);
    } catch (error) { return errorResponse(res, error); }
  });

  app.post('/api/inventory/damaged', authRequired, requirePermission('inventory.adjust'), async (req, res) => {
    const parsed = z.object({
      productId: z.string().min(1), branchId: z.string().min(1).optional(),
      quantity: z.number().int().positive().max(1_000_000),
      reason: z.string().trim().min(2).max(200).default('damaged stock'),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid damaged stock payload' });
    try {
      const businessId = businessIdFor(req);
      const branchId = parsed.data.branchId || (await database.query(
        'SELECT id FROM branches WHERE business_id=$1 AND is_active=TRUE ORDER BY created_at,id LIMIT 1',
        [businessId],
      )).rows[0]?.id;
      if (!branchId) throw failure(404, 'Active branch not found');
      if (parsed.data.branchId) {
        const branch = await database.query('SELECT id FROM branches WHERE id=$1 AND business_id=$2', [branchId, businessId]);
        if (!branch.rows[0]) throw failure(404, 'Branch not found');
      }
      if (!(await branchAllowed(req.user.id, businessId, branchId))) {
        return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
      }
      const result = await database.transaction(async (tx) => {
        const product = await tx.query('SELECT id FROM products WHERE id=$1 AND business_id=$2 FOR UPDATE', [parsed.data.productId, businessId]);
        if (!product.rows[0]) throw failure(404, 'Product not found');
        const found = await tx.query(
          'SELECT * FROM inventory WHERE business_id=$1 AND product_id=$2 AND branch_id=$3 FOR UPDATE',
          [businessId, parsed.data.productId, branchId],
        );
        const stock = found.rows[0];
        if (!stock) throw failure(404, 'Inventory record not found');
        const available = Number(stock.quantity) - Number(stock.reserved);
        if (available < parsed.data.quantity) throw failure(409, 'Damaged quantity exceeds available unreserved stock.');
        const quantity = Number(stock.quantity) - parsed.data.quantity;
        await tx.query('UPDATE inventory SET quantity=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2', [quantity, stock.id]);
        await tx.query('UPDATE products SET quantity=quantity-$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND business_id=$3', [parsed.data.quantity, parsed.data.productId, businessId]);
        await tx.query(
          `INSERT INTO inventory_movements (id,business_id,product_id,branch_id,change,reason,created_by,note)
           VALUES ($1,$2,$3,$4,$5,'damaged_stock',$6,$7)`,
          [randomUUID(), businessId, parsed.data.productId, branchId, -parsed.data.quantity, req.user.id, parsed.data.reason],
        );
        await audit(tx, req, 'inventory.damaged', {
          productId: parsed.data.productId, branchId, quantity: parsed.data.quantity, reason: parsed.data.reason,
        });
        return quantity;
      });
      return res.status(201).json({
        message: 'Damaged stock recorded', productId: parsed.data.productId, branchId,
        quantity: result, damagedQuantity: parsed.data.quantity,
      });
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/expenses', authRequired, requirePermission('expenses.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const scope = await branchScope(req.user.id, businessId);
      const result = await database.query(
        `SELECT e.*,b.name AS branch_name,u.name AS created_by_name
         FROM expenses e LEFT JOIN branches b ON b.id=e.branch_id
         LEFT JOIN users u ON u.id=e.created_by
         WHERE e.business_id=$1 AND ($2::text[] IS NULL OR e.branch_id=ANY($2::text[]))
         ORDER BY e.expense_date DESC,e.created_at DESC LIMIT 500`,
        [businessId, scope],
      );
      return res.json(result.rows.map((expense) => ({ ...expense, amount: money(expense.amount) })));
    } catch (error) { return errorResponse(res, error); }
  });

  app.post('/api/expenses', authRequired, requirePermission('expenses.manage'), async (req, res) => {
    const parsed = z.object({
      description: z.string().trim().min(2).max(200),
      category: z.string().trim().min(2).max(80),
      amount: z.number().finite().positive().max(1_000_000_000),
      expenseDate: z.string().regex(DATE).refine(validDate).default(new Date().toISOString().slice(0, 10)),
      branchId: z.string().min(1).nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid expense payload', errors: parsed.error.flatten() });
    }
    try {
      const businessId = businessIdFor(req);
      const { amount, branchId } = parsed.data;
      const amountCents = Math.round(amount * 100);
      if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
        return res.status(400).json({ message: 'Expense amount must be at least one cent.' });
      }
      if (branchId) {
        const branch = await database.query(
          'SELECT id FROM branches WHERE id=$1 AND business_id=$2',
          [branchId, businessId],
        );
        if (!branch.rows[0]) return res.status(404).json({ message: 'Branch not found' });
        if (!(await branchAllowed(req.user.id, businessId, branchId))) {
          return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
        }
      }
      const id = randomUUID();
      await database.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO expenses
           (id,business_id,branch_id,created_by,description,category,amount,expense_date)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [id, businessId, branchId || null, req.user.id, parsed.data.description,
            parsed.data.category, amountCents, parsed.data.expenseDate],
        );
        await audit(tx, req, 'expense.created', { expenseId: id, amount: amountCents });
      });
      return res.status(201).json({
        id, business_id: businessId, ...parsed.data,
      });
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/inventory/transfers', authRequired, requirePermission('inventory.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const scope = await branchScope(req.user.id, businessId);
      const result = await database.query(
        `SELECT t.*,p.name AS product_name,f.name AS from_branch_name,b.name AS to_branch_name
         FROM stock_transfers t JOIN products p ON p.id=t.product_id
         JOIN branches f ON f.id=t.from_branch_id JOIN branches b ON b.id=t.to_branch_id
         WHERE t.business_id=$1
           AND ($2::text[] IS NULL OR (t.from_branch_id=ANY($2::text[]) AND t.to_branch_id=ANY($2::text[])))
         ORDER BY t.created_at DESC LIMIT 200`,
        [businessId, scope],
      );
      return res.json(result.rows);
    } catch (error) { return errorResponse(res, error); }
  });

  app.post('/api/inventory/transfers', authRequired, requirePermission('inventory.adjust'), async (req, res) => {
    const parsed = z.object({
      productId: z.string().min(1),
      fromBranchId: z.string().min(1),
      toBranchId: z.string().min(1),
      quantity: z.number().int().positive().max(1_000_000),
      note: z.string().max(500).default(''),
    }).strict().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid stock transfer payload', errors: parsed.error.flatten() });
    }
    const { productId, fromBranchId, toBranchId, quantity, note } = parsed.data;
    if (fromBranchId === toBranchId) {
      return res.status(400).json({ message: 'Source and destination branches must differ.' });
    }
    try {
      const businessId = businessIdFor(req);
      if (!(await branchAllowed(req.user.id, businessId, fromBranchId))
        || !(await branchAllowed(req.user.id, businessId, toBranchId))) {
        return res.status(403).json({ message: 'This staff account must be assigned to both transfer branches.' });
      }
      const result = await database.transaction(async (tx) => {
        const product = await tx.query(
          'SELECT id FROM products WHERE id=$1 AND business_id=$2 FOR UPDATE',
          [productId, businessId],
        );
        const branches = await tx.query(
          `SELECT id FROM branches WHERE business_id=$1 AND is_active=TRUE
           AND id=ANY($2::text[]) FOR SHARE`,
          [businessId, [fromBranchId, toBranchId]],
        );
        if (!product.rows[0] || branches.rows.length !== 2) {
          throw failure(404, 'Product or branch not found.');
        }
        const source = await tx.query(
          `SELECT * FROM inventory
           WHERE business_id=$1 AND product_id=$2 AND branch_id=$3 FOR UPDATE`,
          [businessId, productId, fromBranchId],
        );
        const sourceStock = source.rows[0];
        if (!sourceStock || Number(sourceStock.quantity) - Number(sourceStock.reserved) < quantity) {
          throw failure(409, 'Insufficient available source branch stock.');
        }
        let destination = await tx.query(
          `SELECT * FROM inventory
           WHERE business_id=$1 AND product_id=$2 AND branch_id=$3 FOR UPDATE`,
          [businessId, productId, toBranchId],
        );
        if (!destination.rows[0]) {
          destination = await tx.query(
            `INSERT INTO inventory (id,business_id,product_id,branch_id,quantity,reserved)
             VALUES ($1,$2,$3,$4,0,0) RETURNING *`,
            [randomUUID(), businessId, productId, toBranchId],
          );
        }
        const transferId = randomUUID();
        const sourceQuantity = Number(sourceStock.quantity) - quantity;
        const destinationQuantity = Number(destination.rows[0].quantity) + quantity;
        await tx.query(
          'UPDATE inventory SET quantity=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2',
          [sourceQuantity, sourceStock.id],
        );
        await tx.query(
          'UPDATE inventory SET quantity=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2',
          [destinationQuantity, destination.rows[0].id],
        );
        await tx.query(
          `INSERT INTO stock_transfers
           (id,business_id,product_id,from_branch_id,to_branch_id,quantity,note,created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [transferId, businessId, productId, fromBranchId, toBranchId, quantity, note, req.user.id],
        );
        await tx.query(
          `INSERT INTO inventory_movements
           (id,business_id,product_id,branch_id,change,reason,created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7),($8,$2,$3,$9,$10,$11,$7)`,
          [
            randomUUID(), businessId, productId, fromBranchId, -quantity,
            `transfer:${transferId}:out`, req.user.id,
            randomUUID(), toBranchId, quantity, `transfer:${transferId}:in`,
          ],
        );
        await audit(tx, req, 'inventory.transferred', {
          transferId, productId, quantity, fromBranchId, toBranchId,
        });
        return { transferId, sourceQuantity, destinationQuantity };
      });
      return res.status(201).json(result);
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/inventory/history', authRequired, requirePermission('inventory.view'), async (req, res) => {
    const parsed = z.object({
      productId: z.string().min(1).optional(), branchId: z.string().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(100),
      before: z.string().datetime({ offset: true }).optional(),
    }).strict().safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid inventory history query' });
    try {
      const businessId = businessIdFor(req);
      if (parsed.data.branchId) {
        const branch = await database.query('SELECT id FROM branches WHERE id=$1 AND business_id=$2', [parsed.data.branchId, businessId]);
        if (!branch.rows.length) return res.status(404).json({ message: 'Branch not found' });
        if (!(await branchAllowed(req.user.id, businessId, parsed.data.branchId))) {
          return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
        }
      }
      if (parsed.data.productId) {
        const product = await database.query('SELECT id FROM products WHERE id=$1 AND business_id=$2', [parsed.data.productId, businessId]);
        if (!product.rows.length) return res.status(404).json({ message: 'Product not found' });
      }
      const scope = await branchScope(req.user.id, businessId);
      const rows = await database.query(
        `SELECT m.*,p.name AS product_name,u.name AS actor_name,b.name AS branch_name
         FROM inventory_movements m JOIN products p ON p.id=m.product_id
         LEFT JOIN users u ON u.id=m.created_by LEFT JOIN branches b ON b.id=m.branch_id
         WHERE m.business_id=$1 AND ($2::text IS NULL OR m.product_id=$2)
           AND ($3::text IS NULL OR m.branch_id=$3)
           AND ($4::timestamptz IS NULL OR m.created_at<$4)
           AND ($5::text[] IS NULL OR m.branch_id=ANY($5::text[]))
         ORDER BY m.created_at DESC,m.id DESC LIMIT $6`,
        [businessId, parsed.data.productId || null, parsed.data.branchId || null, parsed.data.before || null, scope, parsed.data.limit],
      );
      return res.json(rows.rows);
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/reports/expenses', authRequired, requirePermission('reports.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const scope = await branchScope(req.user.id, businessId);
      const result = await database.query(
        `SELECT e.expense_date AS day,e.category,SUM(e.amount)::bigint AS total,COUNT(*)::int AS count
         FROM expenses e WHERE e.business_id=$1
           AND ($2::text[] IS NULL OR e.branch_id=ANY($2::text[]))
         GROUP BY e.expense_date,e.category ORDER BY day DESC LIMIT 500`,
        [businessId, scope],
      );
      return res.json(result.rows.map((row) => ({ ...row, total: money(row.total) })));
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/customers/:customerId/purchases', authRequired, requirePermission('customers.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const customer = await database.query('SELECT id FROM customers WHERE id=$1 AND business_id=$2', [req.params.customerId, businessId]);
      if (!customer.rows[0]) return res.status(404).json({ message: 'Customer not found' });
      const orders = await database.query(
        'SELECT * FROM orders WHERE business_id=$1 AND customer_id=$2 ORDER BY created_at DESC LIMIT 500',
        [businessId, req.params.customerId],
      );
      const result = [];
      for (const order of orders.rows) {
        const [items, payment] = await Promise.all([
          database.query('SELECT * FROM order_items WHERE order_id=$1 ORDER BY created_at,id', [order.id]),
          database.query('SELECT id,reference,method,provider,status FROM payments WHERE order_id=$1 ORDER BY created_at DESC LIMIT 1', [order.id]),
        ]);
        result.push({
          ...order, subtotal: money(order.subtotal), discount: money(order.discount), tax: money(order.tax), total: money(order.total),
          payment_reference: payment.rows[0]?.reference || null, payment_id: payment.rows[0]?.id || null,
          items: items.rows.map((item) => ({ ...item, unit_price: money(item.unit_price), total: money(item.total) })),
        });
      }
      return res.json(result);
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/payments', authRequired, requirePermission('payments.view'), async (req, res) => {
    const parsed = z.object({
      q: z.string().trim().max(120).default(''),
      status: z.enum(['pending', 'paid', 'failed', 'cancelled', 'partially_refunded', 'refunded']).optional(),
      method: z.enum(['cash', 'card', 'transfer', 'qr', 'ussd']).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
      offset: z.coerce.number().int().min(0).max(100000).default(0),
    }).strict().safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ code: 'INVALID_PAYMENT_QUERY', message: 'Payment filters or pagination are invalid.' });
    try {
      const businessId = businessIdFor(req);
      const scope = await branchScope(req.user.id, businessId);
      const search = parsed.data.q ? `%${parsed.data.q}%` : null;
      const values = [businessId, parsed.data.status || null, parsed.data.method || null, search, scope];
      const where = `p.business_id=$1 AND ($2::text IS NULL OR p.status=$2) AND ($3::text IS NULL OR p.method=$3)
        AND ($4::text IS NULL OR p.reference ILIKE $4 OR COALESCE(p.external_reference,'') ILIKE $4
          OR o.order_number ILIKE $4 OR COALESCE(c.name,'') ILIKE $4)
        AND ($5::text[] IS NULL OR o.branch_id=ANY($5::text[]))`;
      const total = await database.query(
        `SELECT COUNT(*)::int AS total FROM payments p JOIN orders o ON o.id=p.order_id AND o.business_id=p.business_id
         LEFT JOIN customers c ON c.id=o.customer_id AND c.business_id=o.business_id WHERE ${where}`,
        values,
      );
      const rows = await database.query(
        `SELECT p.id,p.reference,p.provider,p.method,p.amount,p.status,p.external_reference,p.created_at,p.updated_at,
           o.id AS order_id,o.order_number,o.payment_status AS order_payment_status,o.fulfilment_status,
           o.source AS sales_channel,c.name AS customer_name,b.currency
         FROM payments p JOIN orders o ON o.id=p.order_id AND o.business_id=p.business_id
         JOIN businesses b ON b.id=p.business_id
         LEFT JOIN customers c ON c.id=o.customer_id AND c.business_id=o.business_id
         WHERE ${where} ORDER BY p.created_at DESC,p.id DESC LIMIT $6 OFFSET $7`,
        [...values, parsed.data.limit, parsed.data.offset],
      );
      const payments = rows.rows.map((p) => ({
        id: p.id, reference: p.reference, provider: p.provider, method: p.method, amount: money(p.amount),
        currency: p.currency, status: p.status, externalReference: p.external_reference,
        createdAt: p.created_at, updatedAt: p.updated_at, orderId: p.order_id, orderNumber: p.order_number,
        orderPaymentStatus: p.order_payment_status, fulfilmentStatus: p.fulfilment_status,
        salesChannel: p.sales_channel, customerName: p.customer_name,
        confirmationSource: p.status !== 'paid' && !['partially_refunded', 'refunded'].includes(p.status)
          ? 'awaiting_confirmation' : p.provider === 'manual' && p.method === 'cash' ? 'cash_recorded'
            : p.provider === 'manual' ? 'staff_attested' : p.provider === 'bachs' ? 'provider_verified' : 'unverified_source',
      }));
      const count = Number(total.rows[0]?.total || 0);
      return res.json({ payments, pagination: { total: count, limit: parsed.data.limit, offset: parsed.data.offset, hasMore: parsed.data.offset + payments.length < count } });
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/reports/inventory', authRequired, requirePermission('reports.view'), async (req, res) => {
    try {
      const scope = await branchScope(req.user.id, businessIdFor(req));
      const result = await database.query(
        `SELECT i.product_id,p.name,i.branch_id,b.name AS branch_name,i.quantity,i.reserved,p.min_stock
         FROM inventory i JOIN products p ON p.id=i.product_id
         LEFT JOIN branches b ON b.id=i.branch_id WHERE i.business_id=$1
           AND ($2::text[] IS NULL OR i.branch_id=ANY($2::text[]))
         ORDER BY (i.quantity<=p.min_stock) DESC,p.name`,
        [businessIdFor(req), scope],
      );
      return res.json(result.rows);
    } catch (error) { return errorResponse(res, error); }
  });
  app.get('/api/reports/payments', authRequired, requirePermission('reports.view'), async (req, res) => {
    try {
      const scope = await branchScope(req.user.id, businessIdFor(req));
      const result = await database.query(
        `SELECT p.method,p.provider,p.status,COUNT(*)::int AS count,COALESCE(SUM(p.amount),0)::bigint AS total
         FROM payments p JOIN orders o ON o.id=p.order_id AND o.business_id=p.business_id
         WHERE p.business_id=$1 AND ($2::text[] IS NULL OR o.branch_id=ANY($2::text[]))
         GROUP BY p.method,p.provider,p.status ORDER BY p.method,p.status`,
        [businessIdFor(req), scope],
      );
      return res.json(result.rows.map((row) => ({ ...row, total: money(row.total) })));
    } catch (error) { return errorResponse(res, error); }
  });
  app.get('/api/reports/refunds', authRequired, requirePermission('reports.view'), async (req, res) => {
    try {
      const scope = await branchScope(req.user.id, businessIdFor(req));
      const result = await database.query(
        `SELECT r.status,COUNT(*)::int AS count,COALESCE(SUM(r.amount),0)::bigint AS total
         FROM refunds r JOIN orders o ON o.id=r.order_id AND o.business_id=r.business_id
         WHERE r.business_id=$1 AND ($2::text[] IS NULL OR o.branch_id=ANY($2::text[]))
         GROUP BY r.status ORDER BY r.status`,
        [businessIdFor(req), scope],
      );
      return res.json(result.rows.map((row) => ({ ...row, total: money(row.total) })));
    } catch (error) { return errorResponse(res, error); }
  });
  app.get('/api/reports/products', authRequired, requirePermission('reports.view'), async (req, res) => {
    try {
      const scope = await branchScope(req.user.id, businessIdFor(req));
      const result = await database.query(
        `SELECT p.id AS product_id,p.name,COALESCE(SUM(CASE WHEN o.payment_status IN ('paid','partially_refunded','refunded') THEN oi.quantity ELSE 0 END),0)::bigint AS sold_count,
           COALESCE(SUM(CASE WHEN o.payment_status IN ('paid','partially_refunded','refunded') THEN oi.total ELSE 0 END),0)::bigint AS revenue
         FROM products p LEFT JOIN order_items oi ON oi.product_id=p.id
         LEFT JOIN orders o ON o.id=oi.order_id AND o.business_id=p.business_id
           AND ($2::text[] IS NULL OR o.branch_id=ANY($2::text[]))
         WHERE p.business_id=$1 GROUP BY p.id ORDER BY sold_count DESC LIMIT 100`,
        [businessIdFor(req), scope],
      );
      return res.json(result.rows.map((row) => ({ ...row, sold_count: Number(row.sold_count), revenue: money(row.revenue) })));
    } catch (error) { return errorResponse(res, error); }
  });

  // Explicitly mark the analytics subset available; payment initiation/provider APIs stay unsupported.
  app.get('/api/reports/sales', authRequired, requirePermission('reports.view'), async (req, res) => {
    const parsed = z.object({
      from: z.string().regex(DATE).optional(), to: z.string().regex(DATE).optional(),
      branchId: z.string().min(1).optional(), productId: z.string().min(1).optional(), staffId: z.string().min(1).optional(),
    }).strict().safeParse(req.query);
    if (!parsed.success || !validDate(parsed.data?.from) || !validDate(parsed.data?.to)
      || (parsed.data?.from && parsed.data?.to && parsed.data.from > parsed.data.to)
      || (parsed.data?.from && parsed.data?.to
        && (Date.parse(`${parsed.data.to}T00:00:00Z`) - Date.parse(`${parsed.data.from}T00:00:00Z`)) / 86400000 > 365)) {
      return res.status(400).json({ message: 'Invalid report filters' });
    }
    try {
      const businessId = businessIdFor(req);
      const scope = await branchScope(req.user.id, businessId);
      if (parsed.data.branchId) {
        const branch = await database.query('SELECT id FROM branches WHERE id=$1 AND business_id=$2', [parsed.data.branchId, businessId]);
        if (!branch.rows[0]) return res.status(404).json({ message: 'Branch not found.' });
        if (!(await branchAllowed(req.user.id, businessId, parsed.data.branchId)) ) {
          return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
        }
      }
      if (parsed.data.productId) {
        const product = await database.query('SELECT id FROM products WHERE id=$1 AND business_id=$2', [parsed.data.productId, businessId]);
        if (!product.rows[0]) return res.status(404).json({ message: 'Product not found.' });
      }
      if (parsed.data.staffId) {
        const staff = await database.query('SELECT id FROM users WHERE id=$1 AND business_id=$2', [parsed.data.staffId, businessId]);
        if (!staff.rows[0]) return res.status(404).json({ message: 'Staff member not found.' });
      }
      const from = parsed.data.from || new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
      const to = parsed.data.to || new Date().toISOString().slice(0, 10);
      const productId = parsed.data.productId || null;
      const filterValues = [businessId, from, to, parsed.data.branchId || null, parsed.data.staffId || null, scope, productId];
      const [result, refundResult] = await Promise.all([database.query(
        `SELECT to_char(o.created_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,
           COALESCE(SUM(CASE WHEN o.payment_status IN ('paid','partially_refunded','refunded') THEN o.total ELSE 0 END),0)::bigint AS revenue,
           COUNT(CASE WHEN o.payment_status IN ('paid','partially_refunded','refunded') THEN 1 END)::int AS orders
         FROM orders o WHERE o.business_id=$1
           AND (o.created_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
           AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
           AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
           AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id=o.id AND oi.product_id=$7))
         GROUP BY day ORDER BY day`,
        filterValues,
      ), database.query(
        `SELECT to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,
           COALESCE(SUM(r.amount),0)::bigint AS refunds
         FROM refunds r JOIN orders o ON o.id=r.order_id AND o.business_id=r.business_id
         WHERE r.business_id=$1 AND r.status='approved'
           AND (r.updated_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
           AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
           AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
           AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id=o.id AND oi.product_id=$7))
         GROUP BY day ORDER BY day`,
        filterValues,
      )]);
      const byDay = new Map(result.rows.map((row) => [row.day, {
        day: row.day, revenue: Number(row.revenue), refunds: 0, orders: Number(row.orders),
      }]));
      for (const row of refundResult.rows) {
        if (!byDay.has(row.day)) byDay.set(row.day, { day: row.day, revenue: 0, refunds: 0, orders: 0 });
        byDay.get(row.day).refunds = Number(row.refunds);
      }
      const daily = [];
      for (let cursor = Date.parse(`${from}T00:00:00Z`); cursor <= Date.parse(`${to}T00:00:00Z`); cursor += 86400000) {
        const day = new Date(cursor).toISOString().slice(0, 10);
        const row = byDay.get(day) || { day, revenue: 0, refunds: 0, orders: 0 };
        daily.push({
          day, revenue: money(row.revenue), refunds: money(row.refunds),
          orders: row.orders, netRevenue: money(row.revenue - row.refunds),
        });
      }
      return res.json(daily);
    } catch (error) { return errorResponse(res, error); }
  });
}

module.exports = { mountPostgresOperationsRoutes, validDate };
