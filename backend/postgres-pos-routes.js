'use strict';

const bcrypt = require('bcryptjs');
const { randomUUID, randomBytes } = require('node:crypto');
const { z } = require('zod');
const {
  isValidProductImage,
  isValidProductImages,
  normalizeProductImages,
  serializeProductImages,
  MAX_PRODUCT_IMAGES,
} = require('./product-validation');
const {
  quotaResponse, resolvePostgresEntitlement,
} = require('./postgres-plan-entitlements');

const ROLES = ['Owner', 'Administrator', 'Manager', 'Cashier', 'Inventory Staff', 'Accountant'];
const cents = (value) => Math.round(Number(value || 0) * 100);
const money = (value) => Number((Number(value || 0) / 100).toFixed(2));
const fail = (status, message) => Object.assign(new Error(message), { status });
const userPermissions = {
  Owner: ['*'],
  Administrator: ['*'],
  Manager: ['orders.create', 'orders.view', 'orders.manage', 'products.view', 'products.manage', 'inventory.manage', 'inventory.view', 'inventory.adjust', 'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.receive', 'customers.view', 'customers.manage', 'reports.view', 'payments.view', 'payments.create', 'payments.verify', 'refunds.manage', 'staff.view', 'staff.manage', 'branches.view', 'branches.manage', 'expenses.view', 'expenses.manage', 'settings.manage'],
  Cashier: ['orders.create', 'orders.view', 'products.view', 'customers.view', 'customers.manage', 'payments.create', 'payments.view'],
  'Inventory Staff': ['products.view', 'products.manage', 'inventory.manage', 'inventory.view', 'inventory.adjust', 'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.receive', 'branches.view'],
  Accountant: ['orders.view', 'payments.view', 'payments.verify', 'refunds.manage', 'reports.view', 'expenses.view', 'expenses.manage'],
};

function mountPostgresPosRoutes(app, { database, authRequired, requirePermission }) {
  const businessIdFor = (req) => req.user.business_id;
  const readSetting = async (businessId, key, fallback) => {
    const result = await database.query(
      'SELECT setting_value FROM business_settings WHERE business_id=$1 AND setting_key=$2',
      [businessId, key],
    );
    return result.rows[0]?.setting_value ?? fallback;
  };
  const log = async (tx, req, action, details) => tx.query(
    `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [randomUUID(), businessIdFor(req), req.user.id, action, JSON.stringify(details)],
  );
  const branchScope = async (userId, businessId) => {
    const result = await database.query(
      'SELECT branch_scope_enabled FROM staff_members WHERE business_id=$1 AND user_id=$2',
      [businessId, userId],
    );
    if (!result.rows[0]?.branch_scope_enabled) return null;
    const assigned = await database.query(
      'SELECT branch_id FROM staff_branch_assignments WHERE business_id=$1 AND user_id=$2',
      [businessId, userId],
    );
    return assigned.rows.map((row) => row.branch_id);
  };
  const canAccessBranch = async (userId, businessId, branchId) => {
    const scoped = await branchScope(userId, businessId);
    return scoped === null || scoped.includes(branchId);
  };
  const defaultBranch = async (businessId) => {
    const result = await database.query(
      'SELECT id FROM branches WHERE business_id=$1 AND is_active=TRUE ORDER BY created_at,id LIMIT 1',
      [businessId],
    );
    return result.rows[0]?.id || null;
  };
  const sendError = (res, error) => {
    if (quotaResponse(res, error)) return;
    return res.status(error.status || 500)
      .json({ message: error.status ? error.message : 'Internal server error' });
  };

  app.get('/api/branches', authRequired, requirePermission('branches.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const scoped = await branchScope(req.user.id, businessId);
      const result = scoped === null
        ? await database.query('SELECT * FROM branches WHERE business_id=$1 ORDER BY created_at DESC', [businessId])
        : await database.query('SELECT * FROM branches WHERE business_id=$1 AND id=ANY($2::text[]) ORDER BY created_at DESC', [businessId, scoped]);
      return res.json(result.rows);
    } catch (error) { return sendError(res, error); }
  });

  app.post('/api/branches', authRequired, requirePermission('branches.manage'), async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(120), address: z.string().trim().max(500).default(''),
      contactName: z.string().trim().max(160).default(''), phone: z.string().trim().max(40).default(''),
      email: z.union([z.string().trim().email().max(254), z.literal('')]).default(''),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid branch payload', errors: parsed.error.flatten() });
    try {
      const businessId = businessIdFor(req);
      if (await branchScope(req.user.id, businessId) !== null) {
        return res.status(403).json({ message: 'Only an unrestricted branch manager can create a new branch.' });
      }
      const branch = parsed.data;
      const id = randomUUID();
      const result = await database.transaction(async (tx) => {
        const inserted = await tx.query(
          `INSERT INTO branches (id,business_id,name,address,contact_name,phone,email)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [id, businessId, branch.name, branch.address, branch.contactName, branch.phone, branch.email],
        );
        await log(tx, req, 'branch.created', { branchId: id });
        return inserted.rows[0];
      });
      return res.status(201).json(result);
    } catch (error) { return sendError(res, error); }
  });

  app.patch('/api/branches/:branchId', authRequired, requirePermission('branches.manage'), async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(120).optional(), address: z.string().trim().max(500).optional(),
      contactName: z.string().trim().max(160).optional(), phone: z.string().trim().max(40).optional(),
      email: z.union([z.string().trim().email().max(254), z.literal('')]).optional(),
      isActive: z.boolean().optional(),
    }).refine((value) => Object.keys(value).length > 0).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid branch payload', errors: parsed.error.flatten() });
    try {
      const businessId = businessIdFor(req);
      const current = await database.query('SELECT * FROM branches WHERE id=$1 AND business_id=$2', [req.params.branchId, businessId]);
      const branch = current.rows[0];
      if (!branch) return res.status(404).json({ message: 'Branch not found' });
      const scoped = await branchScope(req.user.id, businessId);
      if (!(await canAccessBranch(req.user.id, businessId, branch.id))) {
        return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
      }
      if (parsed.data.isActive !== undefined && parsed.data.isActive !== branch.is_active && scoped !== null) {
        return res.status(403).json({ message: 'Only an unrestricted branch manager can change branch status.' });
      }
      if (parsed.data.isActive === false && branch.is_active) {
        const active = await database.query('SELECT COUNT(*)::int AS count FROM branches WHERE business_id=$1 AND is_active=TRUE', [businessId]);
        if (active.rows[0].count <= 1) return res.status(409).json({ message: 'A business must retain at least one active branch.' });
        const pending = await database.query(
          `SELECT COUNT(*)::int AS count FROM orders WHERE business_id=$1 AND branch_id=$2
           AND (payment_status='pending' OR fulfilment_status IN ('pending','processing'))`,
          [businessId, branch.id],
        );
        if (pending.rows[0].count) return res.status(409).json({ message: 'Resolve pending orders and fulfilments before deactivating this branch.' });
      }
      const columns = { name: 'name', address: 'address', contactName: 'contact_name', phone: 'phone', email: 'email', isActive: 'is_active' };
      const fields = Object.entries(parsed.data);
      const assignments = fields.map(([key], i) => `${columns[key]}=$${i + 1}`).join(',');
      const values = fields.map(([key, value]) => key === 'isActive' ? value : value);
      const result = await database.transaction(async (tx) => {
        const updated = await tx.query(
          `UPDATE branches SET ${assignments},updated_at=CURRENT_TIMESTAMP WHERE id=$${values.length + 1} AND business_id=$${values.length + 2} RETURNING *`,
          [...values, branch.id, businessId],
        );
        await log(tx, req, 'branch.updated', { branchId: branch.id, ...parsed.data });
        return updated.rows[0];
      });
      return res.json(result);
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/branches/:branchId', authRequired, requirePermission('branches.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const found = await database.query('SELECT * FROM branches WHERE id=$1 AND business_id=$2', [req.params.branchId, businessId]);
      const branch = found.rows[0];
      if (!branch) return res.status(404).json({ message: 'Branch not found' });
      if (!(await canAccessBranch(req.user.id, businessId, branch.id))) {
        return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
      }
      const [sales, refunds, stock] = await Promise.all([
        database.query(
          `SELECT COUNT(*)::int AS order_count,COALESCE(SUM(total),0)::bigint AS sales
           FROM orders WHERE business_id=$1 AND branch_id=$2 AND payment_status IN ('paid','partially_refunded','refunded')`,
          [businessId, branch.id],
        ),
        database.query(
          `SELECT COALESCE(SUM(r.amount),0)::bigint AS amount
           FROM refunds r JOIN orders o ON o.id=r.order_id AND o.business_id=r.business_id
           WHERE r.business_id=$1 AND r.status='approved' AND o.branch_id=$2`,
          [businessId, branch.id],
        ),
        database.query(
          `SELECT COALESCE(SUM(i.quantity),0)::bigint AS quantity,COUNT(*)::int AS product_count,
                  COALESCE(SUM(i.quantity*p.cost_price),0)::bigint AS inventory_value
           FROM inventory i JOIN products p ON p.id=i.product_id
           WHERE i.business_id=$1 AND i.branch_id=$2`,
          [businessId, branch.id],
        ),
      ]);
      const totals = sales.rows[0];
      const approvedRefunds = Number(refunds.rows[0]?.amount || 0);
      const inventory = stock.rows[0];
      return res.json({
        ...branch, sales: money(totals.sales), gross_sales: money(totals.sales),
        approved_refunds: money(approvedRefunds), net_sales: money(Number(totals.sales) - approvedRefunds),
        order_count: totals.order_count,
        stock_quantity: inventory.quantity, product_count: inventory.product_count,
        inventory_value: money(inventory.inventory_value),
      });
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/staff', authRequired, requirePermission('staff.view'), async (req, res) => {
    try {
      const result = await database.query(
        `SELECT u.id,u.business_id,u.name,u.email,u.role,u.status,u.auth_version,u.created_at,
                sm.id AS staff_member_id,sm.branch_scope_enabled
         FROM users u JOIN staff_members sm ON sm.user_id=u.id AND sm.business_id=u.business_id
         WHERE u.business_id=$1 ORDER BY u.created_at DESC`,
        [businessIdFor(req)],
      );
      const scoped = await branchScope(req.user.id, businessIdFor(req));
      const rows = [];
      for (const user of result.rows) {
        const assigned = await database.query(
          `SELECT b.id,b.name FROM staff_branch_assignments a JOIN branches b ON b.id=a.branch_id
           WHERE a.business_id=$1 AND a.user_id=$2 ORDER BY b.name`,
          [businessIdFor(req), user.id],
        );
        if (scoped !== null && !assigned.rows.some((branch) => scoped.includes(branch.id))) continue;
        rows.push({ ...user, branches: assigned.rows });
      }
      return res.json(rows);
    } catch (error) { return sendError(res, error); }
  });

  app.post('/api/staff', authRequired, requirePermission('staff.manage'), async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(160), email: z.string().email().transform((value) => value.toLowerCase()),
      password: z.string().min(8), role: z.enum(ROLES).default('Cashier'),
      branchIds: z.array(z.string().min(1)).max(100).optional(),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid staff payload', errors: parsed.error.flatten() });
    if (parsed.data.role !== 'Cashier') {
      try {
        const entitlement = await resolvePostgresEntitlement(database, businessIdFor(req), 'staff');
        if (!entitlement.enabled) {
          return res.status(403).json({
            message: 'Custom staff roles require a Pro plan.',
            code: 'FEATURE_DISABLED',
            feature: 'staff',
          });
        }
      } catch (error) { return sendError(res, error); }
    }
    const { name, email, password, role } = parsed.data;
    if (['Owner', 'Administrator', 'Manager'].includes(role) && !['Owner', 'Administrator'].includes(req.user.role)) {
      return res.status(403).json({ message: 'Only an owner or administrator can grant elevated staff roles.' });
    }
    const branchIds = [...new Set(parsed.data.branchIds || [])];
    if (branchIds.length !== (parsed.data.branchIds || []).length) return res.status(400).json({ message: 'Branch assignments must be unique.' });
    try {
      const businessId = businessIdFor(req);
      const scope = await branchScope(req.user.id, businessId);
      if (scope !== null && (!branchIds.length || branchIds.some((id) => !scope.includes(id)))) {
        return res.status(403).json({ message: 'A branch-scoped manager must assign staff to branches within their access.' });
      }
      if (branchIds.length) {
        const active = await database.query(
          'SELECT id FROM branches WHERE business_id=$1 AND is_active=TRUE AND id=ANY($2::text[])',
          [businessId, branchIds],
        );
        if (active.rows.length !== branchIds.length) return res.status(400).json({ message: 'Every assigned branch must be active and belong to this business.' });
      }
      const passwordHash = await bcrypt.hash(password, 10);
      const userId = randomUUID();
      const staffId = randomUUID();
      const user = await database.transaction(async (tx) => {
        const inserted = await tx.query(
          `INSERT INTO users (id,business_id,name,email,password_hash,role,status)
           VALUES ($1,$2,$3,$4,$5,$6,'active') RETURNING *`,
          [userId, businessId, name, email, passwordHash, role],
        );
        await tx.query(
          `INSERT INTO staff_members (id,business_id,user_id,role,status,created_by,branch_scope_enabled)
           VALUES ($1,$2,$3,$4,'active',$5,$6)`,
          [staffId, businessId, userId, role, req.user.id, branchIds.length > 0],
        );
        for (const branchId of branchIds) {
          await tx.query(
            'INSERT INTO staff_branch_assignments (business_id,user_id,branch_id) VALUES ($1,$2,$3)',
            [businessId, userId, branchId],
          );
        }
        await log(tx, req, 'staff.created', { userId, role });
        await log(tx, req, 'staff.branch_assignments_updated', { userId, branchIds });
        return inserted.rows[0];
      });
      const { password_hash: _, ...safeUser } = user;
      return res.status(201).json({ user: safeUser, role, staff_member_id: staffId });
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ message: 'A user with this email already exists.' });
      return sendError(res, error);
    }
  });

  app.get('/api/categories', authRequired, requirePermission('products.view'), async (req, res) => {
    try {
      const result = await database.query(
        `SELECT c.*,COUNT(p.id)::int AS product_count FROM categories c
         LEFT JOIN products p ON p.business_id=c.business_id AND p.category=c.name
         WHERE c.business_id=$1 GROUP BY c.id ORDER BY c.name`,
        [businessIdFor(req)],
      );
      return res.json(result.rows);
    } catch (error) { return sendError(res, error); }
  });

  app.post('/api/categories', authRequired, requirePermission('products.manage'), async (req, res) => {
    const parsed = z.object({ name: z.string().trim().min(2).max(80) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid category payload', errors: parsed.error.flatten() });
    try {
      const businessId = businessIdFor(req);
      const id = randomUUID();
      const result = await database.transaction(async (tx) => {
        const row = await tx.query('INSERT INTO categories (id,business_id,name) VALUES ($1,$2,$3) RETURNING *', [id, businessId, parsed.data.name]);
        await log(tx, req, 'category.created', { categoryId: id });
        return row.rows[0];
      });
      return res.status(201).json(result);
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ message: 'A category with this name already exists.' });
      return sendError(res, error);
    }
  });

  app.patch('/api/categories/:categoryId', authRequired, requirePermission('products.manage'), async (req, res) => {
    const parsed = z.object({ name: z.string().trim().min(2).max(80) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid category payload', errors: parsed.error.flatten() });
    try {
      const businessId = businessIdFor(req);
      const current = await database.query('SELECT * FROM categories WHERE id=$1 AND business_id=$2', [req.params.categoryId, businessId]);
      if (!current.rows[0]) return res.status(404).json({ message: 'Category not found' });
      if (current.rows[0].name.toLowerCase() !== parsed.data.name.toLowerCase()) {
        const duplicate = await database.query('SELECT id FROM categories WHERE business_id=$1 AND lower(name)=lower($2) AND id<>$3', [businessId, parsed.data.name, req.params.categoryId]);
        if (duplicate.rows.length) return res.status(409).json({ message: 'A category with this name already exists.' });
      }
      const row = await database.transaction(async (tx) => {
        await tx.query('UPDATE products SET category=$1,updated_at=CURRENT_TIMESTAMP WHERE business_id=$2 AND category=$3', [parsed.data.name, businessId, current.rows[0].name]);
        const updated = await tx.query('UPDATE categories SET name=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 RETURNING *', [parsed.data.name, req.params.categoryId]);
        await log(tx, req, 'category.updated', { categoryId: req.params.categoryId });
        return updated.rows[0];
      });
      return res.json(row);
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ message: 'A category with this name already exists.' });
      return sendError(res, error);
    }
  });

  app.delete('/api/categories/:categoryId', authRequired, requirePermission('products.manage'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const current = await database.query('SELECT * FROM categories WHERE id=$1 AND business_id=$2', [req.params.categoryId, businessId]);
      if (!current.rows[0]) return res.status(404).json({ message: 'Category not found' });
      const count = await database.query('SELECT COUNT(*)::int AS count FROM products WHERE business_id=$1 AND category=$2', [businessId, current.rows[0].name]);
      if (count.rows[0].count) return res.status(409).json({ message: 'Move or recategorize products before deleting this category.', productCount: count.rows[0].count });
      await database.transaction(async (tx) => {
        await tx.query('DELETE FROM categories WHERE id=$1 AND business_id=$2', [req.params.categoryId, businessId]);
        await log(tx, req, 'category.deleted', { categoryId: req.params.categoryId });
      });
      return res.status(204).end();
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/products', authRequired, requirePermission('products.view'), async (req, res) => {
    const parsed = z.object({ q: z.string().trim().max(200).optional(), includeInactive: z.enum(['true', 'false']).optional() }).safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid product query' });
    if (parsed.data.includeInactive === 'true' && !(userPermissions[req.user.role] || []).some((permission) => ['*', 'products.manage'].includes(permission))) {
      return res.status(403).json({ message: 'You do not have permission to view inactive products.' });
    }
    try {
      const businessId = businessIdFor(req);
      const branchId = await defaultBranch(businessId);
      const result = await database.query(
        `SELECT p.*,COALESCE(i.quantity-i.reserved,0)::bigint AS available_quantity
         FROM products p LEFT JOIN inventory i ON i.product_id=p.id AND i.business_id=p.business_id AND i.branch_id=$2
         WHERE p.business_id=$1 AND ($3::text IS NULL OR p.name ILIKE $3 OR p.sku ILIKE $3 OR p.barcode ILIKE $3)
           AND ($4::boolean OR p.status='active') ORDER BY p.created_at DESC`,
        [businessId, branchId, parsed.data.q ? `%${parsed.data.q}%` : null, parsed.data.includeInactive === 'true'],
      );
      return res.json(result.rows.map((product) => ({
        ...serializeProductImages(product, { includeDataUrls: false }),
        selling_price: money(product.selling_price),
        cost_price: money(product.cost_price),
        minimum_price: money(product.minimum_price),
        maximum_price: money(product.maximum_price),
      })));
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/products/:productId', authRequired, requirePermission('products.view'), async (req, res) => {
    try {
      const result = await database.query('SELECT * FROM products WHERE id=$1 AND business_id=$2', [req.params.productId, businessIdFor(req)]);
      if (!result.rows[0]) return res.status(404).json({ message: 'Product not found' });
      return res.json({
        ...serializeProductImages(result.rows[0]),
        selling_price: money(result.rows[0].selling_price),
        cost_price: money(result.rows[0].cost_price),
        minimum_price: money(result.rows[0].minimum_price),
        maximum_price: money(result.rows[0].maximum_price),
      });
    } catch (error) { return sendError(res, error); }
  });

  app.post('/api/products', authRequired, requirePermission('products.manage'), async (req, res) => {
    const body = { ...req.body };
    for (const [field, alias] of [['sellingPrice', 'selling_price'], ['costPrice', 'cost_price'], ['quantity', 'initialStock'], ['minStock', 'min_stock']]) {
      if (body[field] === undefined && body[alias] !== undefined) body[field] = body[alias];
      if (typeof body[field] === 'string' && body[field].trim()) body[field] = Number(body[field]);
    }
    const parsed = z.object({
      name: z.string().trim().min(2).max(200), description: z.string().default(''), sku: z.string().default(''),
      barcode: z.string().default(''), category: z.string().default('General'),
      image: z.string().refine(isValidProductImage, 'Image must be a URL or a PNG, JPEG, or WebP image up to 512 KB.').optional(),
      images: z.array(
        z.string().refine(isValidProductImage, 'Each image must be a URL or a PNG, JPEG, or WebP image up to 512 KB.'),
      ).max(MAX_PRODUCT_IMAGES).refine(isValidProductImages, 'Images must contain at most 5 supported images and 2.5 MB of image data.').optional(),
      sellingPrice: z.number().finite().min(0).max(1e9), costPrice: z.number().finite().min(0).max(1e9),
      quantity: z.number().int().min(0).max(1e9), minStock: z.number().int().min(0).max(1e9).default(5),
      openMarket: z.boolean().default(false),
      minimumPrice: z.number().finite().min(0).max(1e9).default(0),
      maximumPrice: z.number().finite().min(0).max(1e9).default(0),
    }).refine((item) => !item.openMarket
      || (item.minimumPrice <= item.sellingPrice
        && item.sellingPrice <= item.maximumPrice
        && item.minimumPrice <= item.maximumPrice), {
      message: 'Open-market prices must satisfy minimum price ≤ selling price ≤ maximum price.',
      path: ['minimumPrice'],
    }).safeParse(body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid product payload', errors: parsed.error.flatten() });
    try {
      const businessId = businessIdFor(req);
      const branchId = await defaultBranch(businessId);
      if (!branchId) return res.status(409).json({ message: 'Create an active branch before adding products.' });
      const item = parsed.data;
      item.images = normalizeProductImages(item.image, item.images);
      item.image = item.images[0] || '';
      const id = randomUUID();
      const product = await database.transaction(async (tx) => {
        const inserted = await tx.query(
          `INSERT INTO products (id,business_id,branch_id,name,description,sku,barcode,category,image,images_json,
             selling_price,cost_price,quantity,min_stock,status,open_market,minimum_price,maximum_price)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'active',$15,$16,$17) RETURNING *`,
          [id, businessId, branchId, item.name, item.description, item.sku || `SKU-${randomUUID().slice(0, 8).toUpperCase()}`,
            item.barcode || `BAR-${randomUUID().slice(0, 8).toUpperCase()}`, item.category, item.image || '',
            JSON.stringify(item.images), cents(item.sellingPrice), cents(item.costPrice), item.quantity, item.minStock,
            item.openMarket, cents(item.minimumPrice), cents(item.maximumPrice)],
        );
        await tx.query(
          'INSERT INTO inventory (id,business_id,product_id,branch_id,quantity,reserved) VALUES ($1,$2,$3,$4,$5,0)',
          [randomUUID(), businessId, id, branchId, item.quantity],
        );
        if (item.quantity) await tx.query(
          `INSERT INTO inventory_movements (id,business_id,product_id,branch_id,change,reason,created_by)
           VALUES ($1,$2,$3,$4,$5,'initial_stock',$6)`,
          [randomUUID(), businessId, id, branchId, item.quantity, req.user.id],
        );
        await log(tx, req, 'product.created', { productId: id });
        return inserted.rows[0];
      });
      return res.status(201).json({
        ...serializeProductImages(product),
        selling_price: money(product.selling_price),
        cost_price: money(product.cost_price),
        minimum_price: money(product.minimum_price),
        maximum_price: money(product.maximum_price),
      });
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ message: 'SKU or barcode is already assigned to another product.' });
      return sendError(res, error);
    }
  });

  app.patch('/api/products/:productId', authRequired, requirePermission('products.manage'), async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(160).optional(), description: z.string().max(2000).optional(),
      sku: z.string().max(100).optional(), barcode: z.string().max(100).optional(),
      category: z.string().max(80).optional(),
      image: z.string().refine(isValidProductImage, 'Image must be a URL or a PNG, JPEG, or WebP image up to 512 KB.').optional(),
      images: z.array(
        z.string().refine(isValidProductImage, 'Each image must be a URL or a PNG, JPEG, or WebP image up to 512 KB.'),
      ).max(MAX_PRODUCT_IMAGES).refine(isValidProductImages, 'Images must contain at most 5 supported images and 2.5 MB of image data.').optional(),
      sellingPrice: z.number().finite().min(0).optional(), costPrice: z.number().finite().min(0).optional(),
      minStock: z.number().int().min(0).optional(), openMarket: z.boolean().optional(),
      minimumPrice: z.number().finite().min(0).max(1e9).optional(),
      maximumPrice: z.number().finite().min(0).max(1e9).optional(),
      status: z.enum(['active', 'inactive']).optional(),
    }).refine((value) => Object.keys(value).length > 0).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid product payload', errors: parsed.error.flatten() });
    try {
      const businessId = businessIdFor(req);
      const keys = {
        name: 'name', description: 'description', sku: 'sku', barcode: 'barcode', category: 'category',
        image: 'image', images_json: 'images_json',
        sellingPrice: 'selling_price', costPrice: 'cost_price', minStock: 'min_stock',
        openMarket: 'open_market', minimumPrice: 'minimum_price', maximumPrice: 'maximum_price', status: 'status',
      };
      const fields = Object.entries(parsed.data).filter(([key]) => key !== 'image' && key !== 'images');
      const values = fields.map(([key, value]) => (
        ['sellingPrice', 'costPrice', 'minimumPrice', 'maximumPrice'].includes(key) ? cents(value) : value
      ));
      if (parsed.data.image !== undefined || parsed.data.images !== undefined) {
        const images = normalizeProductImages(parsed.data.image, parsed.data.images);
        fields.push(['image', images[0] || ''], ['images_json', JSON.stringify(images)]);
        values.push(images[0] || '', JSON.stringify(images));
      }
      const result = await database.transaction(async (tx) => {
        const currentResult = await tx.query(
          'SELECT * FROM products WHERE id=$1 AND business_id=$2 FOR UPDATE',
          [req.params.productId, businessId],
        );
        const current = currentResult.rows[0];
        if (!current) throw fail(404, 'Product not found');
        const openMarket = parsed.data.openMarket ?? current.open_market;
        const minimumPrice = parsed.data.minimumPrice === undefined ? money(current.minimum_price) : parsed.data.minimumPrice;
        const maximumPrice = parsed.data.maximumPrice === undefined ? money(current.maximum_price) : parsed.data.maximumPrice;
        const sellingPrice = parsed.data.sellingPrice === undefined ? money(current.selling_price) : parsed.data.sellingPrice;
        if (openMarket && !(minimumPrice <= sellingPrice
          && sellingPrice <= maximumPrice
          && minimumPrice <= maximumPrice)) {
          throw fail(400, 'Open-market prices must satisfy minimum price ≤ selling price ≤ maximum price.');
        }
        const updated = await tx.query(
          `UPDATE products SET ${fields.map(([key], i) => `${keys[key]}=$${i + 1}`).join(',')},updated_at=CURRENT_TIMESTAMP
           WHERE id=$${values.length + 1} AND business_id=$${values.length + 2} RETURNING *`,
          [...values, req.params.productId, businessId],
        );
        if (!updated.rows[0]) throw fail(404, 'Product not found');
        await log(tx, req, 'product.updated', { productId: req.params.productId, fields: fields.map(([key]) => key) });
        return updated.rows[0];
      });
      return res.json({
        ...serializeProductImages(result),
        selling_price: money(result.selling_price),
        cost_price: money(result.cost_price),
        minimum_price: money(result.minimum_price),
        maximum_price: money(result.maximum_price),
      });
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ message: 'SKU or barcode is already assigned to another product.' });
      return sendError(res, error);
    }
  });

  app.get('/api/inventory', authRequired, requirePermission('inventory.view'), async (req, res) => {
    const parsed = z.object({ branchId: z.string().optional(), lowStock: z.enum(['true', 'false']).optional() }).safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid inventory query' });
    try {
      const businessId = businessIdFor(req);
      const result = await database.query(
        `SELECT i.*,p.name AS product_name,p.selling_price,p.min_stock
         FROM inventory i JOIN products p ON p.id=i.product_id
         WHERE i.business_id=$1 AND ($2::text IS NULL OR i.branch_id=$2)
           AND ($3::boolean=FALSE OR i.quantity<=p.min_stock) ORDER BY p.name`,
        [businessId, parsed.data.branchId || null, parsed.data.lowStock === 'true'],
      );
      const scoped = await branchScope(req.user.id, businessId);
      if (parsed.data.branchId && !result.rows.some((row) => row.branch_id === parsed.data.branchId)) {
        const exists = await database.query('SELECT id FROM branches WHERE id=$1 AND business_id=$2', [parsed.data.branchId, businessId]);
        if (!exists.rows.length) return res.status(404).json({ message: 'Branch not found' });
      }
      if (parsed.data.branchId && scoped !== null && !scoped.includes(parsed.data.branchId)) {
        return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
      }
      return res.json(result.rows.filter((row) => scoped === null || scoped.includes(row.branch_id))
        .map((row) => ({ ...row, selling_price: money(row.selling_price) })));
    } catch (error) { return sendError(res, error); }
  });

  app.post('/api/inventory/adjustments', authRequired, requirePermission('inventory.adjust'), async (req, res) => {
    const body = { ...req.body, quantity: req.body?.quantity ?? req.body?.quantityDelta ?? req.body?.change };
    const parsed = z.object({
      productId: z.string().min(1), branchId: z.string().optional(), quantity: z.number().int().safe().refine((n) => n !== 0),
      reason: z.string().trim().min(2).max(200).default('stock adjustment'),
    }).safeParse(body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid adjustment payload' });
    try {
      const businessId = businessIdFor(req);
      const branchId = parsed.data.branchId || await defaultBranch(businessId);
      if (!branchId || !(await canAccessBranch(req.user.id, businessId, branchId))) {
        return res.status(403).json({ message: 'This staff account is not assigned to the selected branch.' });
      }
      const result = await database.transaction(async (tx) => {
        const product = await tx.query(
          'SELECT id FROM products WHERE business_id=$1 AND id=$2 FOR UPDATE',
          [businessId, parsed.data.productId],
        );
        if (!product.rows.length) throw fail(404, 'Product not found');
        const inventory = await tx.query(
          'SELECT * FROM inventory WHERE business_id=$1 AND product_id=$2 AND branch_id=$3 FOR UPDATE',
          [businessId, parsed.data.productId, branchId],
        );
        if (!inventory.rows[0]) throw fail(404, 'Inventory record not found');
        const next = Number(inventory.rows[0].quantity) + parsed.data.quantity;
        if (!Number.isSafeInteger(next) || next < 0) throw fail(409, 'Adjustment would make inventory negative or exceed the supported quantity.');
        await tx.query('UPDATE inventory SET quantity=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2', [next, inventory.rows[0].id]);
        await tx.query('UPDATE products SET quantity=quantity+$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND business_id=$3', [parsed.data.quantity, parsed.data.productId, businessId]);
        await tx.query(
          `INSERT INTO inventory_movements (id,business_id,product_id,branch_id,change,reason,created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [randomUUID(), businessId, parsed.data.productId, branchId, parsed.data.quantity, parsed.data.reason, req.user.id],
        );
        await log(tx, req, 'inventory.adjusted', { productId: parsed.data.productId, branchId, quantity: parsed.data.quantity });
        return { productId: parsed.data.productId, quantity: next };
      });
      return res.json(result);
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/checkout/config', authRequired, requirePermission('orders.create'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const [tax, methods] = await Promise.all([
        readSetting(businessId, 'tax', { enabled: false, rate: 0, mode: 'exclusive', label: 'Tax' }),
        readSetting(businessId, 'payment_methods', { cash: true, card: true, transfer: true, qr: true }),
      ]);
      const paymentMethods = [
        { value: 'cash', label: 'Cash — paid at checkout' },
        { value: 'card', label: 'Card — external terminal or enabled provider' },
        { value: 'transfer', label: 'Bank transfer — verify funds received' },
        { value: 'qr', label: 'QR scan-to-pay — provider required' },
      ].filter((method) => methods[method.value]);
      return res.json({ tax, canApplyDiscount: ['Owner', 'Administrator', 'Manager'].includes(req.user.role), paymentMethods });
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/checkout/branches', authRequired, requirePermission('orders.create'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const scoped = await branchScope(req.user.id, businessId);
      const result = scoped === null
        ? await database.query('SELECT id,name FROM branches WHERE business_id=$1 AND is_active=TRUE ORDER BY name', [businessId])
        : await database.query('SELECT id,name FROM branches WHERE business_id=$1 AND is_active=TRUE AND id=ANY($2::text[]) ORDER BY name', [businessId, scoped]);
      if (!result.rows.length) return res.status(403).json({ message: 'No active branch is assigned to this staff account.' });
      const preferred = await defaultBranch(businessId);
      return res.json({
        branches: result.rows,
        defaultBranchId: result.rows.some((branch) => branch.id === preferred) ? preferred : result.rows[0].id,
      });
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/orders', authRequired, requirePermission('orders.view'), async (req, res) => {
    try {
      const result = await database.query('SELECT * FROM orders WHERE business_id=$1 ORDER BY created_at DESC LIMIT 500', [businessIdFor(req)]);
      const orders = [];
      for (const order of result.rows) {
        const [items, payment] = await Promise.all([
          database.query('SELECT * FROM order_items WHERE order_id=$1 ORDER BY created_at,id', [order.id]),
          database.query('SELECT id,reference,method,provider,status FROM payments WHERE order_id=$1 ORDER BY created_at DESC LIMIT 1', [order.id]),
        ]);
        orders.push({
          ...order, subtotal: money(order.subtotal), discount: money(order.discount), tax: money(order.tax), total: money(order.total),
          payment_reference: payment.rows[0]?.reference || null, payment_id: payment.rows[0]?.id || null,
          items: items.rows.map((item) => ({ ...item, unit_price: money(item.unit_price), total: money(item.total) })),
        });
      }
      return res.json(orders);
    } catch (error) { return sendError(res, error); }
  });

  app.patch('/api/orders/:orderId/fulfilment', authRequired, requirePermission('orders.manage'), async (req, res) => {
    const parsed = z.object({ status: z.enum(['pending', 'processing', 'completed', 'cancelled']) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ code: 'INVALID_FULFILMENT_STATUS', message: 'Invalid fulfilment status.' });
    try {
      const businessId = businessIdFor(req);
      await database.transaction(async (tx) => {
        const found = await tx.query('SELECT * FROM orders WHERE id=$1 AND business_id=$2 FOR UPDATE', [req.params.orderId, businessId]);
        const order = found.rows[0];
        if (!order) throw fail(404, 'Order not found.');
        if (order.fulfilment_status === parsed.data.status) return;
        if (['completed', 'cancelled'].includes(order.fulfilment_status)) {
          throw fail(409, 'Completed or cancelled orders cannot change fulfilment status.');
        }
        if (parsed.data.status === 'cancelled' && order.payment_status === 'pending') {
          const itemResult = await tx.query('SELECT product_id,quantity FROM order_items WHERE order_id=$1 ORDER BY product_id', [order.id]);
          for (const item of itemResult.rows) {
            const stock = await tx.query(
              'SELECT * FROM inventory WHERE business_id=$1 AND product_id=$2 AND branch_id=$3 FOR UPDATE',
              [businessId, item.product_id, order.branch_id],
            );
            if (!stock.rows[0] || Number(stock.rows[0].reserved) < Number(item.quantity)) {
              throw fail(409, 'Reserved stock is inconsistent; the order was not cancelled.');
            }
            await tx.query('UPDATE inventory SET reserved=reserved-$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2', [item.quantity, stock.rows[0].id]);
            await tx.query(
              `INSERT INTO inventory_movements (id,business_id,product_id,branch_id,change,reason,created_by)
               VALUES ($1,$2,$3,$4,0,'order_cancelled',$5)`,
              [randomUUID(), businessId, item.product_id, order.branch_id, req.user.id],
            );
          }
        }
        await tx.query(
          'UPDATE orders SET fulfilment_status=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND business_id=$3',
          [parsed.data.status, order.id, businessId],
        );
        await log(tx, req, 'order.fulfilment_updated', {
          orderId: order.id, from: order.fulfilment_status, to: parsed.data.status,
        });
      });
      const updated = await database.query('SELECT * FROM orders WHERE id=$1 AND business_id=$2', [req.params.orderId, businessId]);
      return res.json(updated.rows[0] || null);
    } catch (error) { return sendError(res, error); }
  });

  app.post('/api/orders', authRequired, requirePermission('orders.create'), async (req, res) => {
    if (req.body && ['subtotal', 'tax', 'total'].some((key) => Object.hasOwn(req.body, key))
      || (Array.isArray(req.body?.items) && req.body.items.some((item) => item && ['price', 'total'].some((key) => Object.hasOwn(item, key))))) {
      return res.status(400).json({ message: 'Order prices and totals are calculated by the server.' });
    }
    if (Object.hasOwn(req.body || {}, 'discount') && !['Owner', 'Administrator', 'Manager'].includes(req.user.role)) {
      return res.status(403).json({ message: 'You do not have permission to apply order discounts.' });
    }
    const parsed = z.object({
      customerId: z.string().nullable().optional(), branchId: z.string().nullable().optional(),
      source: z.enum(['pos', 'online']).default('pos'),
      items: z.array(z.object({
        productId: z.string().min(1),
        quantity: z.number().int().min(1).max(10000),
        unitPrice: z.number().finite().min(0).max(1e9).optional(),
      })).min(1).max(200),
      paymentMethod: z.enum(['cash', 'card', 'transfer', 'qr', 'ussd']).default('cash'),
      discount: z.discriminatedUnion('type', [
        z.object({ type: z.literal('fixed'), value: z.number().finite().min(0).max(1e9) }).strict(),
        z.object({ type: z.literal('percent'), value: z.number().finite().min(0).max(100) }).strict(),
      ]).optional(),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid order payload', errors: parsed.error.flatten() });
    try {
      const businessId = businessIdFor(req);
      const { customerId, source, items, paymentMethod, discount } = parsed.data;
      const [taxPolicy, discountPolicy, paymentMethods] = await Promise.all([
        readSetting(businessId, 'tax', { enabled: false, rate: 0, mode: 'exclusive', label: 'Tax' }),
        readSetting(businessId, 'discounts', { maxPercent: 100, maxAmount: 1_000_000_000 }),
        readSetting(businessId, 'payment_methods', { cash: true, card: true, transfer: true, qr: true }),
      ]);
      if (discount && ((discount.type === 'percent' && discount.value > discountPolicy.maxPercent)
        || (discount.type === 'fixed' && discount.value > discountPolicy.maxAmount))) {
        return res.status(403).json({ code: 'DISCOUNT_LIMIT_EXCEEDED', message: 'This discount exceeds the business maximum.' });
      }
      if (!paymentMethods[paymentMethod]) {
        return res.status(409).json({ code: 'PAYMENT_METHOD_DISABLED', message: 'This payment method is disabled for the business.' });
      }
      const branchId = parsed.data.branchId || await defaultBranch(businessId);
      const orderId = randomUUID();
      const orderNumber = `POS-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(2).toString('hex').toUpperCase()}`;
      const created = await database.transaction(async (tx) => {
        const branch = await tx.query('SELECT id FROM branches WHERE id=$1 AND business_id=$2 AND is_active=TRUE', [branchId, businessId]);
        if (!branch.rows.length) throw fail(404, 'Branch not found');
        if (!(await canAccessBranch(req.user.id, businessId, branchId))) throw fail(403, 'This staff account is not assigned to the selected branch.');
        if (customerId) {
          const customer = await tx.query('SELECT id FROM customers WHERE id=$1 AND business_id=$2', [customerId, businessId]);
          if (!customer.rows.length) throw fail(404, 'Customer not found');
        }
        const requested = new Map();
        for (const item of items) {
          requested.set(item.productId, (requested.get(item.productId) || 0) + item.quantity);
        }
        const products = new Map();
        for (const productId of [...requested.keys()].sort()) {
          const productResult = await tx.query('SELECT * FROM products WHERE id=$1 AND business_id=$2 FOR UPDATE', [productId, businessId]);
          const product = productResult.rows[0];
          if (!product) throw fail(404, `Product ${productId} not found`);
          if (product.status !== 'active') throw fail(409, `${product.name} is not available for sale.`);
          products.set(productId, product);
        }
        let subtotal = 0;
        const lines = items.map((item) => {
          const product = products.get(item.productId);
          const unitPrice = item.unitPrice === undefined
            ? Number(product.selling_price)
            : cents(item.unitPrice);
          if (product.open_market) {
            if (item.unitPrice === undefined) throw fail(400, `${product.name} requires a sale price.`);
            if (unitPrice < Number(product.minimum_price) || unitPrice > Number(product.maximum_price)) {
              throw fail(400, `${product.name} must be priced between ${money(product.minimum_price)} and ${money(product.maximum_price)}.`);
            }
          } else if (unitPrice !== Number(product.selling_price)) {
            throw fail(400, `${product.name} does not allow a custom sale price.`);
          }
          const total = unitPrice * item.quantity;
          if (!Number.isSafeInteger(total)) throw fail(400, 'Order amount exceeds the supported precision.');
          subtotal += total;
          return { ...item, product, unitPrice, total };
        });
        if (!Number.isSafeInteger(subtotal)) throw fail(400, 'Order amount exceeds the supported precision.');
        let discountCents = discount
          ? (discount.type === 'fixed' ? cents(discount.value) : Math.round(subtotal * discount.value / 100))
          : 0;
        if (discountCents > subtotal) throw fail(400, 'Discount cannot exceed the order subtotal.');
        if (!Number.isSafeInteger(discountCents)) throw fail(400, 'Order amount exceeds the supported precision.');
        const discounted = subtotal - discountCents;
        const rate = taxPolicy.enabled ? Number(taxPolicy.rate) : 0;
        const tax = !rate ? 0
          : taxPolicy.mode === 'inclusive'
            ? Math.round(discounted * rate / (100 + rate))
            : Math.round(discounted * rate / 100);
        const total = taxPolicy.mode === 'inclusive' && taxPolicy.enabled ? discounted : discounted + tax;
        if (!Number.isSafeInteger(tax) || !Number.isSafeInteger(total)) throw fail(400, 'Order amount exceeds the supported precision.');
        const stockByProduct = new Map();
        for (const [productId, quantity] of requested) {
          const inventory = await tx.query(
            'SELECT * FROM inventory WHERE business_id=$1 AND product_id=$2 AND branch_id=$3 FOR UPDATE',
            [businessId, productId, branchId],
          );
          const row = inventory.rows[0];
          if (!row) throw fail(400, `No inventory record found for ${products.get(productId).name}`);
          if (Number(row.quantity) - Number(row.reserved) < quantity) throw fail(409, `Insufficient stock for ${products.get(productId).name}`);
          stockByProduct.set(productId, row);
        }
        await tx.query(
          `INSERT INTO orders (id,business_id,branch_id,cashier_id,customer_id,order_number,source,subtotal,discount,tax,total,payment_status,fulfilment_status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending','pending')`,
          [orderId, businessId, branchId, req.user.id, customerId || null, orderNumber, source, subtotal, discountCents, tax, total],
        );
        for (const line of lines) {
          await tx.query(
            'INSERT INTO order_items (id,order_id,product_id,product_name,quantity,unit_price,total,unit_cost) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
            [randomUUID(), orderId, line.product.id, line.product.name, line.quantity, line.unitPrice, line.total, line.product.cost_price],
          );
          const stock = stockByProduct.get(line.product.id);
          const consumed = paymentMethod === 'cash';
          await tx.query(
            `UPDATE inventory SET ${consumed ? 'quantity=quantity-$1' : 'reserved=reserved+$1'},updated_at=CURRENT_TIMESTAMP WHERE id=$2`,
            [line.quantity, stock.id],
          );
          if (consumed) await tx.query(
            'UPDATE products SET quantity=quantity-$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2',
            [line.quantity, line.product.id],
          );
          await tx.query(
            `INSERT INTO inventory_movements (id,business_id,product_id,branch_id,change,reason,created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [randomUUID(), businessId, line.product.id, branchId, consumed ? -line.quantity : 0, consumed ? 'sale' : 'reservation', req.user.id],
          );
        }
        const paymentId = randomUUID();
        const reference = `PAY-${randomBytes(8).toString('hex').toUpperCase()}`;
        const paid = paymentMethod === 'cash';
        await tx.query(
          `INSERT INTO payments (id,business_id,order_id,reference,provider,method,amount,status)
           VALUES ($1,$2,$3,$4,'manual',$5,$6,$7)`,
          [paymentId, businessId, orderId, reference, paymentMethod, total, paid ? 'paid' : 'pending'],
        );
        await tx.query(
          'UPDATE orders SET payment_status=$1,fulfilment_status=$2,updated_at=CURRENT_TIMESTAMP WHERE id=$3',
          [paid ? 'paid' : 'pending', paid ? 'completed' : 'pending', orderId],
        );
        let receipt = null;
        if (paid) {
          const receiptId = randomUUID();
          const receiptNumber = `RCP-${orderNumber}`;
          await tx.query(
            'INSERT INTO receipts (id,business_id,order_id,receipt_number,payment_reference) VALUES ($1,$2,$3,$4,$5)',
            [receiptId, businessId, orderId, receiptNumber, reference],
          );
          receipt = { id: receiptId, receipt_number: receiptNumber, payment_reference: reference };
        }
        await log(tx, req, 'order.created', { orderId, orderNumber, paymentMethod, total });
        if (discountCents) await log(tx, req, 'order.discount_applied', { orderId, discountAmount: discountCents });
        return {
          receipt,
          order: {
            id: orderId, business_id: businessId, branch_id: branchId, cashier_id: req.user.id,
            customer_id: customerId || null, order_number: orderNumber, source, subtotal, discount: discountCents,
            tax, total, payment_status: paid ? 'paid' : 'pending', fulfilment_status: paid ? 'completed' : 'pending',
            payment_reference: reference, payment_id: paymentId,
            items: lines.map((line) => ({
              product_id: line.product.id, product_name: line.product.name, quantity: line.quantity,
              unit_price: money(line.product.selling_price), total: money(line.total),
            })),
          },
        };
      });
      return res.status(201).json({ ...created, message: 'Order created successfully' });
    } catch (error) { return sendError(res, error); }
  });
}

module.exports = { mountPostgresPosRoutes };
