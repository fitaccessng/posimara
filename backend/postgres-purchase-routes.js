'use strict';

const { randomUUID } = require('node:crypto');
const { z } = require('zod');

const money = (value) => Number((Number(value || 0) / 100).toFixed(2));
const failure = (status, message) => Object.assign(new Error(message), { status });

function mountPostgresPurchaseRoutes(app, { database, authRequired, requirePermission }) {
  const businessIdFor = (req) => req.user.business_id;
  const branchScope = async (userId, businessId) => {
    const member = await database.query('SELECT branch_scope_enabled FROM staff_members WHERE business_id=$1 AND user_id=$2', [businessId, userId]);
    if (!member.rows[0]?.branch_scope_enabled) return null;
    const rows = await database.query('SELECT branch_id FROM staff_branch_assignments WHERE business_id=$1 AND user_id=$2', [businessId, userId]);
    return rows.rows.map((row) => row.branch_id);
  };
  const audit = (tx, req, action, details) => tx.query(
    `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [randomUUID(), businessIdFor(req), req.user.id, action, JSON.stringify(details)],
  );
  const errorResponse = (res, error) => res.status(error.status || 500)
    .json({ message: error.status ? error.message : 'Internal server error' });
  async function serializePurchase(databaseLike, purchase) {
    const items = await databaseLike.query(
      'SELECT id,product_id,product_name,quantity,received_quantity,unit_cost FROM purchase_items WHERE purchase_id=$1 ORDER BY created_at,id',
      [purchase.id],
    );
    return {
      ...purchase,
      total_cost: money(purchase.total_cost),
      items: items.rows.map((item) => ({
        ...item, unit_cost: money(item.unit_cost), productId: item.product_id,
        productName: item.product_name, receivedQuantity: item.received_quantity,
        unitCost: money(item.unit_cost),
      })),
    };
  }

  app.get('/api/suppliers', authRequired, requirePermission('suppliers.view'), async (req, res) => {
    const parsed = z.object({ q: z.string().trim().max(200).optional(), includeInactive: z.enum(['true', 'false']).optional() }).safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid supplier query' });
    const canManage = ['Owner', 'Administrator', 'Manager'].includes(req.user.role);
    if (parsed.data.includeInactive === 'true' && !canManage) return res.status(403).json({ message: 'You do not have permission to view inactive suppliers.' });
    try {
      const result = await database.query(
        `SELECT * FROM suppliers WHERE business_id=$1 AND ($2::boolean OR status='active')
         AND ($3::text IS NULL OR name ILIKE $3 OR contact_name ILIKE $3 OR email ILIKE $3 OR phone ILIKE $3)
         ORDER BY name`,
        [businessIdFor(req), parsed.data.includeInactive === 'true', parsed.data.q ? `%${parsed.data.q}%` : null],
      );
      return res.json(result.rows);
    } catch (error) { return errorResponse(res, error); }
  });

  app.post('/api/suppliers', authRequired, requirePermission('suppliers.manage'), async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(160), contactName: z.string().trim().max(160).default(''),
      email: z.union([z.string().trim().email().max(254), z.literal('')]).default(''),
      phone: z.string().trim().max(60).default(''), address: z.string().trim().max(500).default(''),
      notes: z.string().trim().max(2000).default(''),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid supplier payload', errors: parsed.error.flatten() });
    try {
      const id = randomUUID();
      const supplier = await database.transaction(async (tx) => {
        const row = await tx.query(
          `INSERT INTO suppliers (id,business_id,name,contact_name,email,phone,address,notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
          [id, businessIdFor(req), parsed.data.name, parsed.data.contactName, parsed.data.email, parsed.data.phone, parsed.data.address, parsed.data.notes],
        );
        await audit(tx, req, 'supplier.created', { supplierId: id });
        return row.rows[0];
      });
      return res.status(201).json(supplier);
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ message: 'A supplier with this name already exists.' });
      return errorResponse(res, error);
    }
  });

  app.put('/api/suppliers/:supplierId', authRequired, requirePermission('suppliers.manage'), async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(160).optional(), contactName: z.string().trim().max(160).optional(),
      email: z.union([z.string().trim().email().max(254), z.literal('')]).optional(),
      phone: z.string().trim().max(60).optional(), address: z.string().trim().max(500).optional(),
      notes: z.string().trim().max(2000).optional(), status: z.enum(['active', 'inactive']).optional(),
    }).refine((value) => Object.keys(value).length > 0).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid supplier payload', errors: parsed.error.flatten() });
    try {
      const columns = { name: 'name', contactName: 'contact_name', email: 'email', phone: 'phone', address: 'address', notes: 'notes', status: 'status' };
      const fields = Object.entries(parsed.data);
      const result = await database.transaction(async (tx) => {
        const row = await tx.query(
          `UPDATE suppliers SET ${fields.map(([key], i) => `${columns[key]}=$${i + 1}`).join(',')},updated_at=CURRENT_TIMESTAMP
           WHERE id=$${fields.length + 1} AND business_id=$${fields.length + 2} RETURNING *`,
          [...fields.map(([, value]) => value), req.params.supplierId, businessIdFor(req)],
        );
        if (!row.rows[0]) throw failure(404, 'Supplier not found');
        await audit(tx, req, 'supplier.updated', { supplierId: req.params.supplierId });
        return row.rows[0];
      });
      return res.json(result);
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ message: 'A supplier with this name already exists.' });
      return errorResponse(res, error);
    }
  });

  app.get('/api/purchases', authRequired, requirePermission('purchases.view'), async (req, res) => {
    const parsed = z.object({ status: z.enum(['ordered', 'received']).optional(), supplierId: z.string().min(1).optional() }).safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid purchase query' });
    try {
      const result = await database.query(
        `SELECT p.*,s.name AS supplier_name,b.name AS branch_name FROM purchases p
         JOIN suppliers s ON s.id=p.supplier_id AND s.business_id=p.business_id
         JOIN branches b ON b.id=p.branch_id AND b.business_id=p.business_id
         WHERE p.business_id=$1 AND ($2::text IS NULL OR p.status=$2) AND ($3::text IS NULL OR p.supplier_id=$3)
         ORDER BY p.created_at DESC,p.id DESC`,
        [businessIdFor(req), parsed.data.status || null, parsed.data.supplierId || null],
      );
      const scope = await branchScope(req.user.id, businessIdFor(req));
      const purchases = [];
      for (const purchase of result.rows) {
        if (scope !== null && !scope.includes(purchase.branch_id)) continue;
        purchases.push(await serializePurchase(database, purchase));
      }
      return res.json(purchases);
    } catch (error) { return errorResponse(res, error); }
  });

  app.post('/api/purchases', authRequired, requirePermission('purchases.create'), async (req, res) => {
    const parsed = z.object({
      supplierId: z.string().min(1), branchId: z.string().min(1).optional(), notes: z.string().trim().max(2000).default(''),
      items: z.array(z.object({ productId: z.string().min(1), quantity: z.number().int().min(1).max(1_000_000), unitCost: z.number().finite().min(0).max(1_000_000_000) }))
        .min(1).max(500).refine((items) => new Set(items.map((item) => item.productId)).size === items.length, 'Each product may only appear once'),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid purchase payload', errors: parsed.error.flatten() });
    try {
      const businessId = businessIdFor(req);
      const branchId = parsed.data.branchId || (await database.query(
        'SELECT id FROM branches WHERE business_id=$1 AND is_active=TRUE ORDER BY created_at,id LIMIT 1', [businessId],
      )).rows[0]?.id;
      const purchaseId = randomUUID();
      const scope = await branchScope(req.user.id, businessId);
      if (scope !== null && !scope.includes(branchId)) return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
      const created = await database.transaction(async (tx) => {
        const supplier = await tx.query("SELECT id FROM suppliers WHERE id=$1 AND business_id=$2 AND status='active'", [parsed.data.supplierId, businessId]);
        if (!supplier.rows.length) throw failure(404, 'Active supplier not found');
        const branch = await tx.query('SELECT id FROM branches WHERE id=$1 AND business_id=$2 AND is_active=TRUE', [branchId, businessId]);
        if (!branch.rows.length) throw failure(404, 'Active branch not found');
        let totalCost = 0;
        const lines = [];
        for (const item of parsed.data.items) {
          const product = await tx.query("SELECT id,name FROM products WHERE id=$1 AND business_id=$2 AND status='active'", [item.productId, businessId]);
          if (!product.rows[0]) throw failure(404, 'One or more active products were not found');
          const unitCost = Math.round(item.unitCost * 100);
          totalCost += item.quantity * unitCost;
          if (!Number.isSafeInteger(totalCost)) throw failure(400, 'Purchase total is too large');
          lines.push({ ...item, unitCost, product: product.rows[0] });
        }
        await tx.query(
          `INSERT INTO purchases (id,business_id,supplier_id,branch_id,total_cost,notes,created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [purchaseId, businessId, parsed.data.supplierId, branchId, totalCost, parsed.data.notes, req.user.id],
        );
        for (const line of lines) {
          await tx.query(
            `INSERT INTO purchase_items (id,purchase_id,product_id,product_name,quantity,unit_cost)
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [randomUUID(), purchaseId, line.product.id, line.product.name, line.quantity, line.unitCost],
          );
        }
        await audit(tx, req, 'purchase.created', { purchaseId, supplierId: parsed.data.supplierId, itemCount: lines.length });
        const row = await tx.query(
          `SELECT p.*,s.name AS supplier_name,b.name AS branch_name FROM purchases p
           JOIN suppliers s ON s.id=p.supplier_id JOIN branches b ON b.id=p.branch_id WHERE p.id=$1`,
          [purchaseId],
        );
        return row.rows[0];
      });
      return res.status(201).json(await serializePurchase(database, created));
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/purchases/:purchaseId', authRequired, requirePermission('purchases.view'), async (req, res) => {
    try {
      const result = await database.query(
        `SELECT p.*,s.name AS supplier_name,b.name AS branch_name FROM purchases p
         JOIN suppliers s ON s.id=p.supplier_id JOIN branches b ON b.id=p.branch_id
         WHERE p.id=$1 AND p.business_id=$2`,
        [req.params.purchaseId, businessIdFor(req)],
      );
      if (!result.rows[0]) return res.status(404).json({ message: 'Purchase not found' });
      const scope = await branchScope(req.user.id, businessIdFor(req));
      if (scope !== null && !scope.includes(result.rows[0].branch_id)) return res.status(404).json({ message: 'Purchase not found' });
      return res.json(await serializePurchase(database, result.rows[0]));
    } catch (error) { return errorResponse(res, error); }
  });

  app.post('/api/purchases/:purchaseId/receive', authRequired, requirePermission('purchases.receive'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const result = await database.transaction(async (tx) => {
        const found = await tx.query('SELECT * FROM purchases WHERE id=$1 AND business_id=$2 FOR UPDATE', [req.params.purchaseId, businessId]);
        const purchase = found.rows[0];
        if (!purchase) throw failure(404, 'Purchase not found');
        const scope = await branchScope(req.user.id, businessId);
        if (scope !== null && !scope.includes(purchase.branch_id)) throw failure(404, 'Purchase not found');
        if (purchase.status === 'received') return { purchase, alreadyReceived: true };
        const items = await tx.query('SELECT * FROM purchase_items WHERE purchase_id=$1 ORDER BY product_id FOR UPDATE', [purchase.id]);
        if (!items.rows.length) throw failure(409, 'Purchase contains no receiveable items.');
        const branch = await tx.query('SELECT id FROM branches WHERE id=$1 AND business_id=$2 AND is_active=TRUE', [purchase.branch_id, businessId]);
        if (!branch.rows.length) throw failure(409, 'Purchase branch is no longer active');
        for (const item of items.rows) {
          await tx.query('SELECT id FROM products WHERE id=$1 AND business_id=$2 FOR UPDATE', [item.product_id, businessId]);
          const stock = await tx.query('SELECT * FROM inventory WHERE business_id=$1 AND product_id=$2 AND branch_id=$3 FOR UPDATE', [businessId, item.product_id, purchase.branch_id]);
          if (!stock.rows[0]) {
            await tx.query('INSERT INTO inventory (id,business_id,product_id,branch_id,quantity,reserved) VALUES ($1,$2,$3,$4,$5,0)', [randomUUID(), businessId, item.product_id, purchase.branch_id, item.quantity]);
          } else {
            await tx.query('UPDATE inventory SET quantity=quantity+$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2', [item.quantity, stock.rows[0].id]);
          }
          await tx.query('UPDATE products SET quantity=quantity+$1,cost_price=$2,updated_at=CURRENT_TIMESTAMP WHERE id=$3 AND business_id=$4', [item.quantity, item.unit_cost, item.product_id, businessId]);
          await tx.query(
            `INSERT INTO inventory_movements (id,business_id,product_id,branch_id,change,reason,created_by)
             VALUES ($1,$2,$3,$4,$5,'purchase_receive',$6)`,
            [randomUUID(), businessId, item.product_id, purchase.branch_id, item.quantity, req.user.id],
          );
          await tx.query('UPDATE purchase_items SET received_quantity=quantity WHERE id=$1', [item.id]);
        }
        await tx.query(
          `UPDATE purchases SET status='received',received_by=$1,received_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP
           WHERE id=$2 AND business_id=$3`,
          [req.user.id, purchase.id, businessId],
        );
        await audit(tx, req, 'purchase.received', { purchaseId: purchase.id, itemCount: items.rows.length });
        return { purchase: { ...purchase, status: 'received' }, alreadyReceived: false };
      });
      const fresh = await database.query(
        `SELECT p.*,s.name AS supplier_name,b.name AS branch_name FROM purchases p
         JOIN suppliers s ON s.id=p.supplier_id JOIN branches b ON b.id=p.branch_id WHERE p.id=$1`,
        [result.purchase.id],
      );
      return res.json({ ...(await serializePurchase(database, fresh.rows[0])), alreadyReceived: result.alreadyReceived });
    } catch (error) { return errorResponse(res, error); }
  });
}

module.exports = { mountPostgresPurchaseRoutes };
