'use strict';

const { randomUUID } = require('node:crypto');
const { z } = require('zod');
const { quotaResponse, resolvePostgresEntitlement } = require('./postgres-plan-entitlements');

const SETTINGS = {
  workspace: {
    schema: z.object({ defaultMinStock: z.number().int().min(0).max(1_000_000) }).strict(),
    fallback: { defaultMinStock: 5 },
    audit: 'workspace_settings.updated',
  },
  discounts: {
    schema: z.object({ maxPercent: z.number().finite().min(0).max(100), maxAmount: z.number().finite().min(0).max(1_000_000_000) }).strict(),
    fallback: { maxPercent: 100, maxAmount: 1_000_000_000 },
    audit: 'discount_policy.updated',
  },
  tax: {
    schema: z.object({ enabled: z.boolean(), rate: z.number().finite().min(0).max(100), mode: z.enum(['exclusive', 'inclusive']), label: z.string().trim().min(1).max(40) }).strict(),
    fallback: { enabled: false, rate: 0, mode: 'exclusive', label: 'Tax' },
    audit: 'tax_policy.updated',
  },
  payment_methods: {
    schema: z.object({ cash: z.boolean(), card: z.boolean(), transfer: z.boolean(), qr: z.boolean() }).strict()
      .refine((value) => Object.values(value).some(Boolean), { message: 'At least one payment method must remain enabled.' }),
    fallback: { cash: true, card: true, transfer: true, qr: true },
    audit: 'payment_methods.updated',
  },
  notifications: {
    schema: z.object({
      sales: z.boolean(), lowStock: z.boolean(), refunds: z.boolean(),
      pendingPayments: z.boolean(), system: z.boolean(),
    }).strict(),
    fallback: { sales: true, lowStock: true, refunds: true, pendingPayments: true, system: true },
    audit: 'notification_preferences.updated',
  },
};

async function branchScopeFor(database, userId, businessId) {
  const member = await database.query(
    'SELECT branch_scope_enabled FROM staff_members WHERE business_id=$1 AND user_id=$2',
    [businessId, userId],
  );
  if (!member.rows[0]?.branch_scope_enabled) return null;
  const result = await database.query(
    'SELECT branch_id FROM staff_branch_assignments WHERE business_id=$1 AND user_id=$2',
    [businessId, userId],
  );
  return result.rows.map((row) => row.branch_id);
}

function parseJson(value) {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(value || '{}'); } catch { return {}; }
}

function mountPostgresAccountRoutes(app, { database, authRequired, requirePermission }) {
  const businessIdFor = (req) => req.user.business_id;
  const sendError = (res, error) => {
    if (quotaResponse(res, error)) return;
    return res.status(500).json({ message: 'Internal server error' });
  };
  const audit = (tx, req, action, details) => tx.query(
    `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [randomUUID(), businessIdFor(req), req.user.id, action, JSON.stringify(details)],
  );
  const getSetting = async (businessId, key) => {
    const result = await database.query(
      'SELECT setting_value FROM business_settings WHERE business_id=$1 AND setting_key=$2',
      [businessId, key],
    );
    return result.rows[0]?.setting_value ?? SETTINGS[key].fallback;
  };

  app.get('/api/staff/:staffId', authRequired, requirePermission('staff.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const result = await database.query(
        `SELECT u.id,u.business_id,u.name,u.email,u.role,u.status,u.auth_version,u.created_at,
                s.id AS staff_member_id,s.branch_scope_enabled
         FROM users u JOIN staff_members s ON s.user_id=u.id AND s.business_id=u.business_id
         WHERE (u.id=$1 OR s.id=$1) AND u.business_id=$2`,
        [req.params.staffId, businessId],
      );
      const member = result.rows[0];
      if (!member) return res.status(404).json({ message: 'Staff member not found' });
      const scope = await branchScopeFor(database, req.user.id, businessId);
      const assignments = await database.query(
        `SELECT b.id,b.name FROM staff_branch_assignments a JOIN branches b ON b.id=a.branch_id
         WHERE a.business_id=$1 AND a.user_id=$2 ORDER BY b.name`,
        [businessId, member.id],
      );
      if (scope !== null && !assignments.rows.some((row) => scope.includes(row.id))) {
        return res.status(404).json({ message: 'Staff member not found' });
      }
      const activity = await database.query(
        'SELECT id,action,details,created_at FROM audit_logs WHERE business_id=$1 AND actor_id=$2 ORDER BY created_at DESC LIMIT 20',
        [businessId, member.id],
      );
      return res.json({
        ...member, branches: assignments.rows,
        activity: activity.rows.map((row) => ({ ...row, details: parseJson(row.details) })),
      });
    } catch (error) { return sendError(res, error); }
  });

  app.patch('/api/staff/:staffId', authRequired, requirePermission('staff.manage'), async (req, res) => {
    const parsed = z.object({
      role: z.enum(['Owner', 'Administrator', 'Manager', 'Cashier', 'Inventory Staff', 'Accountant']).optional(),
      status: z.enum(['active', 'inactive']).optional(),
      branchIds: z.array(z.string().min(1)).max(100).optional(),
    }).refine((value) => Object.keys(value).length > 0).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid staff update payload', errors: parsed.error.flatten() });
    try {
      const businessId = businessIdFor(req);
      const found = await database.query(
        `SELECT u.id,u.role,s.id AS staff_member_id FROM users u
         JOIN staff_members s ON s.user_id=u.id AND s.business_id=u.business_id
         WHERE (u.id=$1 OR s.id=$1) AND u.business_id=$2`,
        [req.params.staffId, businessId],
      );
      const member = found.rows[0];
      if (!member) return res.status(404).json({ message: 'Staff member not found' });
      if (parsed.data.role !== undefined) {
        const entitlement = await resolvePostgresEntitlement(database, businessId, 'staff');
        if (!entitlement.enabled) {
          return res.status(403).json({
            message: 'Staff role management requires a Pro plan.',
            code: 'FEATURE_DISABLED',
            feature: 'staff',
          });
        }
      }
      if (['Owner', 'Administrator'].includes(member.role) && !['Owner', 'Administrator'].includes(req.user.role)) {
        return res.status(403).json({ message: 'Only an owner or administrator can modify an owner or administrator account.' });
      }
      if (member.id === req.user.id && parsed.data.status === 'inactive') {
        return res.status(400).json({ message: 'You cannot deactivate your own account.' });
      }
      if (member.id === req.user.id && parsed.data.role && parsed.data.role !== req.user.role) {
        return res.status(400).json({ message: 'You cannot change your own role.' });
      }
      if (parsed.data.role && ['Owner', 'Administrator', 'Manager'].includes(parsed.data.role)
        && !['Owner', 'Administrator'].includes(req.user.role)) {
        return res.status(403).json({ message: 'Only an owner or administrator can grant elevated staff roles.' });
      }
      let replacementBranches;
      if (parsed.data.branchIds) {
        replacementBranches = [...new Set(parsed.data.branchIds)];
        if (replacementBranches.length !== parsed.data.branchIds.length) {
          return res.status(400).json({ message: 'Branch assignments must be unique.' });
        }
        const scope = await branchScopeFor(database, req.user.id, businessId);
        if (scope !== null && (!replacementBranches.length || replacementBranches.some((id) => !scope.includes(id)))) {
          return res.status(403).json({ message: 'You cannot assign staff outside your branch access.' });
        }
        if (replacementBranches.length) {
          const valid = await database.query(
            'SELECT id FROM branches WHERE business_id=$1 AND is_active=TRUE AND id=ANY($2::text[])',
            [businessId, replacementBranches],
          );
          if (valid.rows.length !== replacementBranches.length) {
            return res.status(400).json({ message: 'Every assigned branch must be active and belong to this business.' });
          }
        }
      }
      await database.transaction(async (tx) => {
        if (parsed.data.role) {
          await tx.query('UPDATE users SET role=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND business_id=$3', [parsed.data.role, member.id, businessId]);
          await tx.query('UPDATE staff_members SET role=$1,updated_at=CURRENT_TIMESTAMP WHERE user_id=$2 AND business_id=$3', [parsed.data.role, member.id, businessId]);
        }
        if (parsed.data.status) {
          await tx.query('UPDATE users SET status=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND business_id=$3', [parsed.data.status, member.id, businessId]);
          await tx.query('UPDATE staff_members SET status=$1,updated_at=CURRENT_TIMESTAMP WHERE user_id=$2 AND business_id=$3', [parsed.data.status, member.id, businessId]);
        }
        if (replacementBranches) {
          await tx.query('DELETE FROM staff_branch_assignments WHERE user_id=$1 AND business_id=$2', [member.id, businessId]);
          for (const branchId of replacementBranches) {
            await tx.query('INSERT INTO staff_branch_assignments (business_id,user_id,branch_id) VALUES ($1,$2,$3)', [businessId, member.id, branchId]);
          }
          await tx.query(
            'UPDATE staff_members SET branch_scope_enabled=$1,updated_at=CURRENT_TIMESTAMP WHERE user_id=$2 AND business_id=$3',
            [replacementBranches.length > 0, member.id, businessId],
          );
        }
        await audit(tx, req, 'staff.updated', { staffId: member.id, ...parsed.data });
      });
      const result = await database.query(
        `SELECT u.id,u.business_id,u.name,u.email,u.role,u.status,u.auth_version,u.created_at,
                s.id AS staff_member_id,s.branch_scope_enabled
         FROM users u JOIN staff_members s ON s.user_id=u.id AND s.business_id=u.business_id
         WHERE u.id=$1 AND u.business_id=$2`,
        [member.id, businessId],
      );
      return res.json(result.rows[0] || null);
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/customers', authRequired, requirePermission('customers.view'), async (req, res) => {
    const parsed = z.object({ q: z.string().trim().max(120).optional() }).safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid customer search query' });
    try {
      const q = parsed.data.q ? `%${parsed.data.q}%` : null;
      const result = await database.query(
        `SELECT c.*,
          (SELECT COUNT(*)::int FROM orders o WHERE o.business_id=c.business_id AND o.customer_id=c.id AND o.payment_status IN ('paid','partially_refunded','refunded')) AS order_count,
          COALESCE((SELECT SUM(o.total) FROM orders o WHERE o.business_id=c.business_id AND o.customer_id=c.id AND o.payment_status IN ('paid','partially_refunded','refunded')),0)
          - COALESCE((SELECT SUM(r.amount) FROM refunds r JOIN orders ro ON ro.id=r.order_id WHERE ro.business_id=c.business_id AND ro.customer_id=c.id AND r.status='approved'),0) AS total_spend,
          (SELECT MAX(o.created_at) FROM orders o WHERE o.business_id=c.business_id AND o.customer_id=c.id AND o.payment_status IN ('paid','partially_refunded','refunded')) AS last_purchase_at
         FROM customers c WHERE c.business_id=$1 AND ($2::text IS NULL OR c.name ILIKE $2 OR c.phone ILIKE $2 OR c.email ILIKE $2)
         ORDER BY c.created_at DESC LIMIT 1000`,
        [businessIdFor(req), q],
      );
      return res.json(result.rows.map((row) => ({
        ...row, order_count: Number(row.order_count || 0), total_spend: Number((Number(row.total_spend || 0) / 100).toFixed(2)),
        frequent_customer: Number(row.order_count || 0) >= 3,
      })));
    } catch { return sendError(res); }
  });

  app.post('/api/customers', authRequired, requirePermission('customers.manage'), async (req, res) => {
    const parsed = z.object({
      name: z.string().min(2), phone: z.string().default(''), email: z.union([z.string().email(), z.literal('')]).optional(),
      address: z.string().default(''), notes: z.string().max(2000).default(''),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid customer payload' });
    try {
      const id = randomUUID();
      const row = await database.transaction(async (tx) => {
        const inserted = await tx.query(
          `INSERT INTO customers (id,business_id,name,phone,email,address,notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [id, businessIdFor(req), parsed.data.name, parsed.data.phone, parsed.data.email || '', parsed.data.address, parsed.data.notes],
        );
        await audit(tx, req, 'customer.created', { customerId: id });
        return inserted.rows[0];
      });
      return res.status(201).json(row);
    } catch { return sendError(res); }
  });

  app.get('/api/customers/:customerId', authRequired, requirePermission('customers.view'), async (req, res) => {
    try {
      const result = await database.query(
        `SELECT c.*,
          (SELECT COUNT(*)::int FROM orders o WHERE o.business_id=c.business_id AND o.customer_id=c.id AND o.payment_status IN ('paid','partially_refunded','refunded')) AS order_count,
          COALESCE((SELECT SUM(o.total) FROM orders o WHERE o.business_id=c.business_id AND o.customer_id=c.id AND o.payment_status IN ('paid','partially_refunded','refunded')),0)
          - COALESCE((SELECT SUM(r.amount) FROM refunds r JOIN orders ro ON ro.id=r.order_id WHERE ro.business_id=c.business_id AND ro.customer_id=c.id AND r.status='approved'),0) AS total_spend,
          (SELECT MAX(o.created_at) FROM orders o WHERE o.business_id=c.business_id AND o.customer_id=c.id AND o.payment_status IN ('paid','partially_refunded','refunded')) AS last_purchase_at
         FROM customers c WHERE c.id=$1 AND c.business_id=$2`,
        [req.params.customerId, businessIdFor(req)],
      );
      const customer = result.rows[0];
      if (!customer) return res.status(404).json({ message: 'Customer not found' });
      return res.json({
        ...customer, order_count: Number(customer.order_count || 0),
        total_spend: Number((Number(customer.total_spend || 0) / 100).toFixed(2)),
        frequent_customer: Number(customer.order_count || 0) >= 3,
      });
    } catch { return sendError(res); }
  });

  app.patch('/api/customers/:customerId', authRequired, requirePermission('customers.manage'), async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(160).optional(), phone: z.string().max(40).optional(),
      email: z.union([z.string().email(), z.literal('')]).optional(), address: z.string().max(500).optional(),
      notes: z.string().max(2000).optional(),
    }).refine((value) => Object.keys(value).length > 0).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid customer payload', errors: parsed.error.flatten() });
    try {
      const columns = { name: 'name', phone: 'phone', email: 'email', address: 'address', notes: 'notes' };
      const entries = Object.entries(parsed.data);
      const values = entries.map(([, value]) => value);
      const row = await database.transaction(async (tx) => {
        const updated = await tx.query(
          `UPDATE customers SET ${entries.map(([key], i) => `${columns[key]}=$${i + 1}`).join(',')},updated_at=CURRENT_TIMESTAMP
           WHERE id=$${values.length + 1} AND business_id=$${values.length + 2} RETURNING *`,
          [...values, req.params.customerId, businessIdFor(req)],
        );
        if (!updated.rows[0]) return null;
        await audit(tx, req, 'customer.updated', { customerId: req.params.customerId });
        return updated.rows[0];
      });
      if (!row) return res.status(404).json({ message: 'Customer not found' });
      return res.json(row);
    } catch { return sendError(res); }
  });

  app.get('/api/settings', authRequired, requirePermission('settings.manage'), async (req, res) => {
    try {
      const result = await database.query(
        'SELECT setting_key,setting_value FROM business_settings WHERE business_id=$1 ORDER BY setting_key',
        [businessIdFor(req)],
      );
      return res.json(Object.fromEntries(result.rows.map((row) => [row.setting_key, row.setting_value])));
    } catch { return sendError(res); }
  });

  for (const [key, config] of Object.entries(SETTINGS)) {
    const routePath = key === 'payment_methods' ? '/api/settings/payment-methods' : `/api/settings/${key}`;
    const readPermission = key === 'workspace' ? 'products.view' : 'settings.manage';
    app.get(routePath, authRequired, requirePermission(readPermission), async (req, res) => {
      try {
        const value = await getSetting(businessIdFor(req), key);
        const parsed = config.schema.safeParse(value);
        if (!parsed.success) return res.status(409).json({ code: `INVALID_${key.toUpperCase()}_CONFIGURATION`, message: 'Stored business setting is invalid.' });
        return res.json(parsed.data);
      } catch { return sendError(res); }
    });
    app.put(routePath, authRequired, requirePermission('settings.manage'), async (req, res) => {
      const parsed = config.schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: `Invalid ${key} settings`, errors: parsed.error.flatten() });
      try {
        await database.transaction(async (tx) => {
          await tx.query(
            `INSERT INTO business_settings (business_id,setting_key,setting_value)
             VALUES ($1,$2,$3::jsonb)
             ON CONFLICT (business_id,setting_key) DO UPDATE SET setting_value=EXCLUDED.setting_value,updated_at=CURRENT_TIMESTAMP`,
            [businessIdFor(req), key, JSON.stringify(parsed.data)],
          );
          await audit(tx, req, config.audit, parsed.data);
        });
        return res.json(parsed.data);
      } catch { return sendError(res); }
    });
  }

  app.get('/api/settings/receipt', authRequired, requirePermission('settings.manage'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const [stored, business] = await Promise.all([
        database.query('SELECT setting_value FROM business_settings WHERE business_id=$1 AND setting_key=$2', [businessId, 'receipt']),
        database.query('SELECT name,email,phone FROM businesses WHERE id=$1', [businessId]),
      ]);
      if (!business.rows[0]) return res.status(404).json({ message: 'Business not found' });
      const value = stored.rows[0]?.setting_value || {
        businessName: business.rows[0].name, address: '', phone: business.rows[0].phone || '',
        email: business.rows[0].email || '', header: '', footer: '', showTax: true,
      };
      return res.json({
        business_id: businessId, business_name: value.businessName, address: value.address,
        phone: value.phone, email: value.email, header: value.header, footer: value.footer,
        show_tax: value.showTax,
      });
    } catch { return sendError(res); }
  });
  app.put('/api/settings/receipt', authRequired, requirePermission('settings.manage'), async (req, res) => {
    const parsed = z.object({
      businessName: z.string().trim().min(2).max(160), address: z.string().max(500).default(''),
      phone: z.string().max(40).default(''), email: z.union([z.string().email(), z.literal('')]).default(''),
      header: z.string().max(1000).default(''), footer: z.string().max(1000).default(''),
      showTax: z.boolean().default(true),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid receipt settings', errors: parsed.error.flatten() });
    try {
      const businessId = businessIdFor(req);
      await database.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO business_settings (business_id,setting_key,setting_value)
           VALUES ($1,'receipt',$2::jsonb)
           ON CONFLICT (business_id,setting_key) DO UPDATE SET setting_value=EXCLUDED.setting_value,updated_at=CURRENT_TIMESTAMP`,
          [businessId, JSON.stringify(parsed.data)],
        );
        await audit(tx, req, 'receipt_settings.updated', parsed.data);
      });
      return res.json({
        business_id: businessId, business_name: parsed.data.businessName, address: parsed.data.address,
        phone: parsed.data.phone, email: parsed.data.email, header: parsed.data.header,
        footer: parsed.data.footer, show_tax: parsed.data.showTax,
      });
    } catch { return sendError(res); }
  });
}

module.exports = { mountPostgresAccountRoutes, SETTINGS };
