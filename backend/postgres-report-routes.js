'use strict';

const { z } = require('zod');
const { requirePostgresFeature } = require('./postgres-plan-entitlements');

const PAID = "'paid','partially_refunded','refunded'";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ROLES = ['Owner', 'Administrator', 'Manager', 'Cashier', 'Inventory Staff', 'Accountant'];
const ROLE_PERMISSIONS = {
  Owner: ['*'],
  Administrator: ['*'],
  Manager: ['orders.create', 'orders.view', 'orders.manage', 'products.view', 'products.manage', 'inventory.manage', 'inventory.view', 'inventory.adjust', 'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.receive', 'customers.view', 'customers.manage', 'reports.view', 'payments.view', 'payments.create', 'payments.verify', 'refunds.manage', 'staff.view', 'staff.manage', 'branches.view', 'branches.manage', 'expenses.view', 'expenses.manage', 'settings.manage'],
  Cashier: ['orders.create', 'orders.view', 'products.view', 'customers.view', 'customers.manage', 'payments.create', 'payments.view', 'payments.confirm_manual'],
  'Inventory Staff': ['products.view', 'products.manage', 'inventory.manage', 'inventory.view', 'inventory.adjust', 'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.create', 'purchases.receive', 'branches.view'],
  Accountant: ['orders.view', 'payments.view', 'payments.verify', 'refunds.manage', 'reports.view', 'expenses.view', 'expenses.manage'],
};

const money = (value) => Number((Number(value || 0) / 100).toFixed(2));
const failure = (status, message) => Object.assign(new Error(message), { status });
const errorResponse = (res, error) => res.status(error.status || 500)
  .json({ message: error.status ? error.message : 'Internal server error' });

function validDate(value) {
  if (!value) return true;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function parseDetails(value) {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(value || '{}'); } catch { return {}; }
}

function mountPostgresReportRoutes(app, { database, authRequired, requirePermission }) {
  const businessIdFor = (req) => req.user.business_id;

  async function branchScope(userId, businessId) {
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

  async function canAccessBranch(userId, businessId, branchId) {
    const scope = await branchScope(userId, businessId);
    return scope === null || scope.includes(branchId);
  }

  async function assertBranchFilter(req, businessId, branchId) {
    if (!branchId) return;
    const branch = await database.query(
      'SELECT id FROM branches WHERE id=$1 AND business_id=$2',
      [branchId, businessId],
    );
    if (!branch.rows[0]) throw failure(404, 'Branch not found.');
    if (!(await canAccessBranch(req.user.id, businessId, branchId))) {
      throw failure(403, 'This staff account is not assigned to the selected branch.');
    }
  }

  async function ordersForBranch(req, branchId) {
    const businessId = businessIdFor(req);
    const branchResult = await database.query(
      'SELECT id FROM branches WHERE id=$1 AND business_id=$2',
      [branchId, businessId],
    );
    if (!branchResult.rows[0]) throw failure(404, 'Branch not found');
    if (!(await canAccessBranch(req.user.id, businessId, branchId))) {
      throw failure(403, 'This staff account is not assigned to the selected branch.');
    }
    const result = await database.query(
      `SELECT o.*,c.name AS customer_name,u.name AS cashier_name,
              latest.reference AS payment_reference,latest.id AS payment_id,
              COALESCE(refunds.amount,0)::bigint AS approved_refunds
       FROM orders o
       LEFT JOIN customers c ON c.id=o.customer_id AND c.business_id=o.business_id
       LEFT JOIN users u ON u.id=o.cashier_id AND u.business_id=o.business_id
       LEFT JOIN LATERAL (
         SELECT p.id,p.reference FROM payments p
         WHERE p.order_id=o.id AND p.business_id=o.business_id
         ORDER BY p.created_at DESC,p.id DESC LIMIT 1
       ) latest ON TRUE
       LEFT JOIN LATERAL (
         SELECT SUM(r.amount)::bigint AS amount FROM refunds r
         WHERE r.order_id=o.id AND r.business_id=o.business_id AND r.status='approved'
       ) refunds ON TRUE
       WHERE o.business_id=$1 AND o.branch_id=$2
       ORDER BY o.created_at DESC,o.id DESC`,
      [businessId, branchId],
    );
    const orders = [];
    for (const order of result.rows) {
      const items = await database.query(
        'SELECT * FROM order_items WHERE order_id=$1 ORDER BY created_at,id',
        [order.id],
      );
      orders.push({
        ...order,
        subtotal: money(order.subtotal), discount: money(order.discount), tax: money(order.tax),
        total: money(order.total), approved_refunds: money(order.approved_refunds),
        net_total: money(Number(order.total) - Number(order.approved_refunds)),
        sales_channel: order.source,
        items: items.rows.map((item) => ({
          ...item, unit_price: money(item.unit_price), total: money(item.total),
        })),
      });
    }
    return orders;
  }

  app.get('/api/dashboard', authRequired, requirePostgresFeature(database, 'reports'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const scope = await branchScope(req.user.id, businessId);
      const [sales, transactions, stock, best] = await Promise.all([
        database.query(
          `SELECT COALESCE(SUM(total),0)::bigint AS total FROM orders
           WHERE business_id=$1 AND (created_at AT TIME ZONE 'UTC')::date=CURRENT_DATE
             AND payment_status IN (${PAID}) AND ($2::text[] IS NULL OR branch_id=ANY($2::text[]))`,
          [businessId, scope],
        ),
        database.query(
          `SELECT COUNT(*)::int AS count FROM orders
           WHERE business_id=$1 AND ($2::text[] IS NULL OR branch_id=ANY($2::text[]))`,
          [businessId, scope],
        ),
        database.query(
          `SELECT p.id,p.name,p.sku,p.min_stock,p.selling_price,p.cost_price,
                  COALESCE(SUM(i.quantity),0)::bigint AS quantity,
                  COALESCE(SUM(i.reserved),0)::bigint AS reserved
           FROM products p LEFT JOIN inventory i ON i.product_id=p.id AND i.business_id=p.business_id
             AND ($2::text[] IS NULL OR i.branch_id=ANY($2::text[]))
           WHERE p.business_id=$1 AND p.status='active'
           GROUP BY p.id ORDER BY p.name`,
          [businessId, scope],
        ),
        database.query(
          `SELECT p.name,SUM(oi.quantity)::bigint AS sold_count,SUM(oi.total)::bigint AS revenue
           FROM order_items oi JOIN orders o ON o.id=oi.order_id
           JOIN products p ON p.id=oi.product_id AND p.business_id=o.business_id
           WHERE o.business_id=$1 AND o.payment_status IN (${PAID})
             AND ($2::text[] IS NULL OR o.branch_id=ANY($2::text[]))
           GROUP BY p.id,p.name ORDER BY sold_count DESC,p.name LIMIT 5`,
          [businessId, scope],
        ),
      ]);
      const products = stock.rows;
      const lowStock = products.filter((item) => Number(item.quantity) <= Number(item.min_stock));
      return res.json({
        salesToday: money(sales.rows[0]?.total),
        transactionCount: Number(transactions.rows[0]?.count || 0),
        grossProfit: money(products.reduce((sum, item) =>
          sum + Number(item.quantity) * (Number(item.selling_price) - Number(item.cost_price)), 0)),
        lowStock: lowStock.length,
        topProducts: best.rows.map((row) => ({
          ...row, sold_count: Number(row.sold_count), revenue: money(row.revenue),
        })),
        lowStockItems: lowStock.map((item) => ({
          ...item, quantity: Number(item.quantity), reserved: Number(item.reserved),
          selling_price: money(item.selling_price), cost_price: money(item.cost_price),
        })),
      });
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/reports/branches', authRequired, requirePermission('reports.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const scope = await branchScope(req.user.id, businessId);
      const result = await database.query(
        `SELECT b.id AS branch_id,b.name,COUNT(o.id)::int AS order_count,
                COALESCE(SUM(o.total),0)::bigint AS sales
         FROM branches b LEFT JOIN orders o ON o.branch_id=b.id AND o.business_id=b.business_id
           AND o.payment_status IN (${PAID})
         WHERE b.business_id=$1 AND ($2::text[] IS NULL OR b.id=ANY($2::text[]))
         GROUP BY b.id ORDER BY sales DESC,b.name`,
        [businessId, scope],
      );
      return res.json(result.rows.map((row) => ({ ...row, sales: money(row.sales) })));
    } catch (error) { return errorResponse(res, error); }
  });
  app.get('/api/reports/branch-performance', authRequired, requirePermission('reports.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const scope = await branchScope(req.user.id, businessId);
      const result = await database.query(
        `SELECT b.id AS branch_id,b.name,COUNT(o.id)::int AS order_count,
                COALESCE(SUM(o.total),0)::bigint AS sales
         FROM branches b LEFT JOIN orders o ON o.branch_id=b.id AND o.business_id=b.business_id
           AND o.payment_status IN (${PAID})
         WHERE b.business_id=$1 AND ($2::text[] IS NULL OR b.id=ANY($2::text[]))
         GROUP BY b.id ORDER BY sales DESC,b.name`,
        [businessId, scope],
      );
      return res.json(result.rows.map((row) => ({ ...row, sales: money(row.sales) })));
    } catch (error) { return errorResponse(res, error); }
  });

  const profitAndLoss = async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const scope = await branchScope(req.user.id, businessId);
      const [revenue, grossCost, refunds, returnedCost, expenses] = await Promise.all([
        database.query(
          `SELECT COALESCE(SUM(total),0)::bigint AS amount FROM orders o
           WHERE o.business_id=$1 AND o.payment_status IN (${PAID})
             AND ($2::text[] IS NULL OR o.branch_id=ANY($2::text[]))`,
          [businessId, scope],
        ),
        database.query(
          `SELECT COALESCE(SUM(oi.quantity*COALESCE(oi.unit_cost,p.cost_price)),0)::bigint AS amount
           FROM order_items oi JOIN orders o ON o.id=oi.order_id
           JOIN products p ON p.id=oi.product_id AND p.business_id=o.business_id
           WHERE o.business_id=$1 AND o.payment_status IN (${PAID})
             AND ($2::text[] IS NULL OR o.branch_id=ANY($2::text[]))`,
          [businessId, scope],
        ),
        database.query(
          `SELECT COALESCE(SUM(r.amount),0)::bigint AS amount
           FROM refunds r JOIN orders o ON o.id=r.order_id AND o.business_id=r.business_id
           WHERE r.business_id=$1 AND r.status='approved'
             AND ($2::text[] IS NULL OR o.branch_id=ANY($2::text[]))`,
          [businessId, scope],
        ),
        database.query(
          `SELECT COALESCE(SUM(ri.quantity*COALESCE(oi.unit_cost,p.cost_price)),0)::bigint AS amount
           FROM refunds r JOIN orders o ON o.id=r.order_id AND o.business_id=r.business_id
           JOIN refund_items ri ON ri.refund_id=r.id AND ri.restock=TRUE
           JOIN order_items oi ON oi.order_id=o.id AND oi.product_id=ri.product_id
           JOIN products p ON p.id=ri.product_id AND p.business_id=o.business_id
           WHERE r.business_id=$1 AND r.status='approved'
             AND ($2::text[] IS NULL OR o.branch_id=ANY($2::text[]))`,
          [businessId, scope],
        ),
        database.query(
          `SELECT COALESCE(SUM(e.amount),0)::bigint AS amount FROM expenses e
           WHERE e.business_id=$1 AND ($2::text[] IS NULL OR e.branch_id=ANY($2::text[]))`,
          [businessId, scope],
        ),
      ]);
      const totalRevenue = Number(revenue.rows[0]?.amount || 0);
      const refundAmount = Number(refunds.rows[0]?.amount || 0);
      const cost = Number(grossCost.rows[0]?.amount || 0) - Number(returnedCost.rows[0]?.amount || 0);
      const expenseAmount = Number(expenses.rows[0]?.amount || 0);
      return res.json({
        revenue: money(totalRevenue), refunds: money(refundAmount),
        netRevenue: money(totalRevenue - refundAmount), costOfGoods: money(cost),
        expenses: money(expenseAmount),
        grossProfit: money(totalRevenue - refundAmount - cost),
        netProfit: money(totalRevenue - refundAmount - cost - expenseAmount),
      });
    } catch (error) { return errorResponse(res, error); }
  };
  app.get('/api/reports/profit-and-loss', authRequired, requirePermission('reports.view'), profitAndLoss);
  app.get('/api/reports/profit-loss', authRequired, requirePermission('reports.view'), profitAndLoss);

  const cashiers = async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const scope = await branchScope(req.user.id, businessId);
      const result = await database.query(
        `SELECT u.id AS cashier_id,u.name AS cashier_name,COUNT(o.id)::int AS order_count,
                COALESCE(SUM(CASE WHEN o.payment_status IN (${PAID}) THEN o.total ELSE 0 END),0)::bigint AS sales
         FROM orders o LEFT JOIN users u ON u.id=o.cashier_id AND u.business_id=o.business_id
         WHERE o.business_id=$1 AND ($2::text[] IS NULL OR o.branch_id=ANY($2::text[]))
         GROUP BY o.cashier_id,u.id,u.name ORDER BY sales DESC`,
        [businessId, scope],
      );
      return res.json(result.rows.map((row) => ({ ...row, sales: money(row.sales) })));
    } catch (error) { return errorResponse(res, error); }
  };
  app.get('/api/reports/cashiers', authRequired, requirePermission('reports.view'), cashiers);
  app.get('/api/reports/cashier-performance', authRequired, requirePermission('reports.view'), cashiers);

  const analyticsSchema = z.object({
    from: z.string().regex(DATE).optional(), to: z.string().regex(DATE).optional(),
    branchId: z.string().min(1).optional(), productId: z.string().min(1).optional(),
    staffId: z.string().min(1).optional(),
  }).strict();
  app.get('/api/reports/analytics', authRequired, requirePermission('reports.view'), async (req, res) => {
    const parsed = analyticsSchema.safeParse(req.query);
    if (!parsed.success || !validDate(parsed.data?.from) || !validDate(parsed.data?.to)
      || (parsed.data?.from && parsed.data?.to && parsed.data.from > parsed.data.to)
      || (parsed.data?.from && parsed.data?.to
        && (Date.parse(`${parsed.data.to}T00:00:00Z`) - Date.parse(`${parsed.data.from}T00:00:00Z`)) / 86400000 > 365)) {
      return res.status(400).json({ message: 'Invalid report filters' });
    }
    try {
      const businessId = businessIdFor(req);
      const today = new Date().toISOString().slice(0, 10);
      const period = {
        from: parsed.data.from || new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10),
        to: parsed.data.to || today,
      };
      await assertBranchFilter(req, businessId, parsed.data.branchId);
      if (parsed.data.productId) {
        const found = await database.query('SELECT id FROM products WHERE id=$1 AND business_id=$2', [parsed.data.productId, businessId]);
        if (!found.rows[0]) return res.status(404).json({ message: 'Product not found.' });
      }
      if (parsed.data.staffId) {
        const found = await database.query(
          `SELECT u.id FROM users u JOIN staff_members s ON s.user_id=u.id AND s.business_id=u.business_id
           WHERE u.id=$1 AND u.business_id=$2`,
          [parsed.data.staffId, businessId],
        );
        if (!found.rows[0]) return res.status(404).json({ message: 'Staff member not found.' });
      }
      const scope = await branchScope(req.user.id, businessId);
      const branchId = parsed.data.branchId || null;
      const staffId = parsed.data.staffId || null;
      const productId = parsed.data.productId || null;
      const params = [businessId, period.from, period.to, branchId, staffId, scope, productId];
      const [summary, refunds, costs, returnedCost, expenses, dailyRows, dailyRefundRows,
        products, inventory, inventoryRows, payments, branches, staff, transactions, refundStatuses,
        branchRows, productRows, staffRows, currency] = await Promise.all([
        database.query(
          `SELECT COALESCE(SUM(CASE WHEN payment_status IN (${PAID}) THEN total ELSE 0 END),0)::bigint AS gross_sales,
                  COUNT(*) FILTER (WHERE payment_status IN (${PAID}))::int AS transaction_count,
                  COUNT(*) FILTER (WHERE payment_status='pending')::int AS pending_count,
                  COUNT(*) FILTER (WHERE payment_status IN ('failed','cancelled') OR fulfilment_status='cancelled')::int AS cancelled_count
           FROM orders o WHERE o.business_id=$1 AND (o.created_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
             AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.product_id=$7))`,
          params,
        ),
        database.query(
          `SELECT COALESCE(SUM(r.amount),0)::bigint AS amount FROM refunds r
           JOIN orders o ON o.id=r.order_id AND o.business_id=r.business_id
           WHERE r.business_id=$1 AND r.status='approved'
             AND (r.updated_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
             AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.product_id=$7))`,
          params,
        ),
        database.query(
          `SELECT COALESCE(SUM(i.quantity*i.unit_cost),0)::bigint AS amount
           FROM order_items i JOIN orders o ON o.id=i.order_id
           WHERE o.business_id=$1 AND o.payment_status IN (${PAID})
             AND (o.created_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
             AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items fi WHERE fi.order_id=o.id AND fi.product_id=$7))`,
          params,
        ),
        database.query(
          `SELECT COALESCE(SUM(ri.quantity*oi.unit_cost),0)::bigint AS amount
           FROM refunds r JOIN orders o ON o.id=r.order_id
           JOIN refund_items ri ON ri.refund_id=r.id AND ri.restock=TRUE
           JOIN order_items oi ON oi.order_id=o.id AND oi.product_id=ri.product_id
           WHERE r.business_id=$1 AND r.status='approved'
             AND (r.updated_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
             AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items fi WHERE fi.order_id=o.id AND fi.product_id=$7))`,
          params,
        ),
        database.query(
          `SELECT COALESCE(SUM(e.amount),0)::bigint AS amount FROM expenses e
           WHERE e.business_id=$1 AND e.expense_date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR e.branch_id=$4) AND ($6::text[] IS NULL OR e.branch_id=ANY($6::text[]))`,
          params,
        ),
        database.query(
          `SELECT to_char((o.created_at AT TIME ZONE 'UTC')::date,'YYYY-MM-DD') AS day,
                  COALESCE(SUM(CASE WHEN o.payment_status IN (${PAID}) THEN o.total ELSE 0 END),0)::bigint AS gross_sales,
                  COUNT(*) FILTER (WHERE o.payment_status IN (${PAID}))::int AS orders
           FROM orders o WHERE o.business_id=$1 AND (o.created_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
             AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.product_id=$7))
           GROUP BY day ORDER BY day`,
          params,
        ),
        database.query(
          `SELECT to_char((r.updated_at AT TIME ZONE 'UTC')::date,'YYYY-MM-DD') AS day,
                  COALESCE(SUM(r.amount),0)::bigint AS refunds
           FROM refunds r JOIN orders o ON o.id=r.order_id
           WHERE r.business_id=$1 AND r.status='approved'
             AND (r.updated_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
             AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.product_id=$7))
           GROUP BY day`,
          params,
        ),
        database.query(
          `SELECT p.id AS product_id,p.name,p.sku,p.cost_price,
                  COALESCE(SUM(CASE WHEN o.payment_status IN (${PAID}) THEN i.quantity ELSE 0 END),0)::bigint AS sold_count,
                  COALESCE(SUM(CASE WHEN o.payment_status IN (${PAID}) THEN i.total ELSE 0 END),0)::bigint AS revenue,
                  COALESCE(SUM(CASE WHEN o.payment_status IN (${PAID}) THEN i.quantity*i.unit_cost ELSE 0 END),0)::bigint AS cost_of_goods,
                  MAX(CASE WHEN o.payment_status IN (${PAID}) THEN o.created_at END) AS last_sold_at
           FROM products p LEFT JOIN order_items i ON i.product_id=p.id
           LEFT JOIN orders o ON o.id=i.order_id AND o.business_id=p.business_id
             AND (o.created_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
             AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items fi WHERE fi.order_id=o.id AND fi.product_id=$7))
           WHERE p.business_id=$1 AND p.status='active' AND ($7::text IS NULL OR p.id=$7)
           GROUP BY p.id ORDER BY sold_count DESC,p.name LIMIT 500`,
          params,
        ),
        database.query(
          `SELECT COALESCE(SUM(i.quantity),0)::bigint AS units,COALESCE(SUM(i.reserved),0)::bigint AS reserved_units,
                  COALESCE(SUM(i.quantity*p.cost_price),0)::bigint AS value_at_cost,
                  COUNT(*) FILTER (WHERE i.quantity<=p.min_stock)::int AS low_stock_lines
           FROM inventory i JOIN products p ON p.id=i.product_id
           WHERE i.business_id=$1 AND p.status='active' AND ($4::text IS NULL OR i.branch_id=$4)
             AND ($6::text[] IS NULL OR i.branch_id=ANY($6::text[])) AND ($7::text IS NULL OR i.product_id=$7)`,
          params,
        ),
        database.query(
          `SELECT p.id AS product_id,p.name,p.sku,b.id AS branch_id,b.name AS branch_name,
                  i.quantity,i.reserved,p.min_stock,p.cost_price,(i.quantity*p.cost_price)::bigint AS value_at_cost
           FROM inventory i JOIN products p ON p.id=i.product_id
           LEFT JOIN branches b ON b.id=i.branch_id
           WHERE i.business_id=$1 AND p.status='active' AND ($4::text IS NULL OR i.branch_id=$4)
             AND ($6::text[] IS NULL OR i.branch_id=ANY($6::text[])) AND ($7::text IS NULL OR i.product_id=$7)
           ORDER BY (i.quantity<=p.min_stock) DESC,p.name LIMIT 500`,
          params,
        ),
        database.query(
          `SELECT p.method,p.status,COUNT(*)::int AS count,COALESCE(SUM(p.amount),0)::bigint AS amount
           FROM payments p JOIN orders o ON o.id=p.order_id AND o.business_id=p.business_id
           WHERE p.business_id=$1 AND (o.created_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
             AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.product_id=$7))
           GROUP BY p.method,p.status ORDER BY p.method,p.status`,
          params,
        ),
        database.query(
          `SELECT b.id AS branch_id,b.name,COUNT(o.id) FILTER (WHERE o.payment_status IN (${PAID}))::int AS transaction_count,
                  COALESCE(SUM(CASE WHEN o.payment_status IN (${PAID}) THEN o.total ELSE 0 END),0)::bigint AS gross_sales
           FROM branches b LEFT JOIN orders o ON o.branch_id=b.id AND o.business_id=b.business_id
             AND (o.created_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
             AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.product_id=$7))
           WHERE b.business_id=$1 AND ($6::text[] IS NULL OR b.id=ANY($6::text[]))
             AND ($4::text IS NULL OR b.id=$4)
           GROUP BY b.id ORDER BY gross_sales DESC,b.name`,
          params,
        ),
        database.query(
          `SELECT o.cashier_id AS staff_id,u.name AS staff_name,
                  COUNT(o.id) FILTER (WHERE o.payment_status IN (${PAID}))::int AS transaction_count,
                  COALESCE(SUM(CASE WHEN o.payment_status IN (${PAID}) THEN o.total ELSE 0 END),0)::bigint AS gross_sales
           FROM orders o LEFT JOIN users u ON u.id=o.cashier_id AND u.business_id=o.business_id
           WHERE o.business_id=$1 AND (o.created_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
             AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.product_id=$7))
           GROUP BY o.cashier_id,u.name ORDER BY gross_sales DESC,u.name`,
          params,
        ),
        database.query(
          `SELECT o.id,o.order_number,o.created_at,o.source,o.payment_status,o.fulfilment_status,o.total,
                  b.name AS branch_name,u.name AS staff_name,c.name AS customer_name,
                  COALESCE((SELECT SUM(r.amount) FROM refunds r WHERE r.order_id=o.id AND r.status='approved'),0)::bigint AS approved_refunds
           FROM orders o LEFT JOIN branches b ON b.id=o.branch_id AND b.business_id=o.business_id
           LEFT JOIN users u ON u.id=o.cashier_id AND u.business_id=o.business_id
           LEFT JOIN customers c ON c.id=o.customer_id AND c.business_id=o.business_id
           WHERE o.business_id=$1 AND (o.created_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
             AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.product_id=$7))
           ORDER BY o.created_at DESC LIMIT 1000`,
          params,
        ),
        database.query(
          `SELECT r.status,COUNT(*)::int AS count,COALESCE(SUM(r.amount),0)::bigint AS amount
           FROM refunds r JOIN orders o ON o.id=r.order_id
           WHERE r.business_id=$1 AND (r.updated_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
             AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.product_id=$7))
           GROUP BY r.status ORDER BY r.status`,
          params,
        ),
        database.query(
          `SELECT id,name,is_active FROM branches WHERE business_id=$1 AND ($2::text[] IS NULL OR id=ANY($2::text[])) ORDER BY name`,
          [businessId, scope],
        ),
        database.query(
          `SELECT id,name,sku FROM products WHERE business_id=$1 AND status='active' AND ($2::text IS NULL OR id=$2) ORDER BY name`,
          [businessId, productId],
        ),
        database.query(
          `SELECT DISTINCT u.id,u.name FROM users u JOIN orders o ON o.cashier_id=u.id AND o.business_id=u.business_id
           WHERE o.business_id=$1 AND (o.created_at AT TIME ZONE 'UTC')::date BETWEEN $2::date AND $3::date
             AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::text IS NULL OR o.cashier_id=$5)
             AND ($6::text[] IS NULL OR o.branch_id=ANY($6::text[]))
           ORDER BY u.name`,
          params,
        ),
        database.query('SELECT currency FROM businesses WHERE id=$1', [businessId]),
      ]);
      const summaryRow = summary.rows[0] || {};
      const grossSales = Number(summaryRow.gross_sales || 0);
      const refundAmount = Number(refunds.rows[0]?.amount || 0);
      const costOfGoods = Number(costs.rows[0]?.amount || 0) - Number(returnedCost.rows[0]?.amount || 0);
      const expenseAmount = Number(expenses.rows[0]?.amount || 0);
      const refundByDay = new Map(dailyRefundRows.rows.map((row) => [row.day, Number(row.refunds)]));
      const salesByDay = new Map(dailyRows.rows.map((row) => [row.day, row]));
      const daily = [];
      for (let cursor = Date.parse(`${period.from}T00:00:00Z`), end = Date.parse(`${period.to}T00:00:00Z`);
        cursor <= end; cursor += 86400000) {
        const day = new Date(cursor).toISOString().slice(0, 10);
        const row = salesByDay.get(day) || {};
        const gross = Number(row.gross_sales || 0);
        const dayRefunds = refundByDay.get(day) || 0;
        daily.push({
          day, gross_sales: money(gross), refunds: money(dayRefunds),
          net_sales: money(gross - dayRefunds), transactions: Number(row.orders || 0),
        });
      }
      const inventoryRow = inventory.rows[0] || {};
      return res.json({
        currency: currency.rows[0]?.currency || 'NGN', period,
        filters: { branches: branchRows.rows, products: productRows.rows, staff: staffRows.rows },
        summary: {
          ...summaryRow, gross_sales: money(grossSales), approved_refunds: money(refundAmount),
          net_revenue: money(grossSales - refundAmount),
          average_transaction: money(summaryRow.transaction_count ? Math.round(grossSales / Number(summaryRow.transaction_count)) : 0),
          cost_of_goods: money(costOfGoods), gross_profit: money(grossSales - refundAmount - costOfGoods),
          expenses: money(expenseAmount), net_profit: money(grossSales - refundAmount - costOfGoods - expenseAmount),
        },
        daily,
        products: products.rows.map((row) => ({
          ...row, cost_price: money(row.cost_price), revenue: money(row.revenue),
          cost_of_goods: money(row.cost_of_goods),
          gross_profit: money(Number(row.revenue) - Number(row.cost_of_goods)),
          sold_count: Number(row.sold_count),
        })),
        inventory: {
          units: Number(inventoryRow.units || 0), reserved_units: Number(inventoryRow.reserved_units || 0),
          available_units: Number(inventoryRow.units || 0) - Number(inventoryRow.reserved_units || 0),
          value_at_cost: money(inventoryRow.value_at_cost), low_stock_lines: Number(inventoryRow.low_stock_lines || 0),
          rows: inventoryRows.rows.map((row) => ({
            ...row, cost_price: money(row.cost_price), value_at_cost: money(row.value_at_cost),
          })),
        },
        payments: payments.rows.map((row) => ({ ...row, amount: money(row.amount) })),
        branches: branches.rows.map((row) => ({ ...row, gross_sales: money(row.gross_sales) })),
        staff: staff.rows.map((row) => ({ ...row, gross_sales: money(row.gross_sales) })),
        refunds: refundStatuses.rows.map((row) => ({ ...row, amount: money(row.amount) })),
        transactions: transactions.rows.map((row) => ({
          ...row, total: money(row.total), approved_refunds: money(row.approved_refunds),
          net_total: money(Number(row.total) - Number(row.approved_refunds)),
        })),
        transactions_truncated: transactions.rows.length === 1000,
      });
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/branches/:branchId/sales', authRequired, requirePermission('reports.view'), async (req, res) => {
    try { return res.json(await ordersForBranch(req, req.params.branchId)); }
    catch (error) { return errorResponse(res, error); }
  });
  app.get('/api/branches/:branchId/inventory', authRequired, requirePermission('inventory.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      await assertBranchFilter(req, businessId, req.params.branchId);
      const result = await database.query(
        `SELECT i.*,p.name AS product_name,p.sku,p.min_stock,p.selling_price
         FROM inventory i JOIN products p ON p.id=i.product_id AND p.business_id=i.business_id
         WHERE i.business_id=$1 AND i.branch_id=$2 ORDER BY p.name`,
        [businessId, req.params.branchId],
      );
      return res.json(result.rows.map((row) => ({ ...row, selling_price: money(row.selling_price) })));
    } catch (error) { return errorResponse(res, error); }
  });

  app.get('/api/staff/roles', authRequired, requirePermission('staff.view'), requirePostgresFeature(database, 'staff'), (req, res) => {
    return res.json(ROLES.map((name) => ({ name, permissions: ROLE_PERMISSIONS[name] || [] })));
  });
  app.get('/api/staff/activity', authRequired, requirePermission('staff.view'), requirePostgresFeature(database, 'staff'), async (req, res) => {
    const parsed = z.object({
      limit: z.coerce.number().int().min(1).max(200).default(100),
      before: z.string().max(100).optional(),
    }).strict().safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid activity query' });
    try {
      const result = await database.query(
        `SELECT a.id,a.actor_id,u.name AS actor_name,a.action,a.details,a.created_at
         FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id AND u.business_id=a.business_id
         WHERE a.business_id=$1 AND ($2::text IS NULL OR a.created_at<$2::timestamptz)
         ORDER BY a.created_at DESC,a.id DESC LIMIT $3`,
        [businessIdFor(req), parsed.data.before || null, parsed.data.limit],
      );
      return res.json(result.rows.map((row) => ({ ...row, details: parseDetails(row.details) })));
    } catch (error) { return errorResponse(res, error); }
  });
  app.get('/api/staff/:staffId/sales', authRequired, requirePermission('reports.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const member = await database.query(
        `SELECT u.id FROM users u JOIN staff_members s ON s.user_id=u.id AND s.business_id=u.business_id
         WHERE (u.id=$1 OR s.id=$1) AND u.business_id=$2`,
        [req.params.staffId, businessId],
      );
      const userId = member.rows[0]?.id;
      if (!userId) return res.status(404).json({ message: 'Staff member not found' });
      const scope = await branchScope(req.user.id, businessId);
      if (scope !== null && scope.length) {
        const assigned = await database.query(
          `SELECT 1 FROM staff_branch_assignments WHERE business_id=$1 AND user_id=$2 AND branch_id=ANY($3::text[]) LIMIT 1`,
          [businessId, userId, scope],
        );
        if (!assigned.rows[0]) return res.status(404).json({ message: 'Staff member not found' });
      } else if (scope !== null) {
        return res.status(404).json({ message: 'Staff member not found' });
      }
      const result = await database.query(
        `SELECT o.*,c.name AS customer_name,u.name AS cashier_name,
                latest.reference AS payment_reference,latest.id AS payment_id,
                COALESCE(refunds.amount,0)::bigint AS approved_refunds
         FROM orders o
         LEFT JOIN customers c ON c.id=o.customer_id AND c.business_id=o.business_id
         LEFT JOIN users u ON u.id=o.cashier_id AND u.business_id=o.business_id
         LEFT JOIN LATERAL (
           SELECT p.id,p.reference FROM payments p WHERE p.order_id=o.id AND p.business_id=o.business_id
           ORDER BY p.created_at DESC,p.id DESC LIMIT 1
         ) latest ON TRUE
         LEFT JOIN LATERAL (
           SELECT SUM(r.amount)::bigint AS amount FROM refunds r
           WHERE r.order_id=o.id AND r.business_id=o.business_id AND r.status='approved'
         ) refunds ON TRUE
         WHERE o.business_id=$1 AND o.cashier_id=$2
           AND ($3::text[] IS NULL OR o.branch_id=ANY($3::text[]))
         ORDER BY o.created_at DESC,o.id DESC`,
        [businessId, userId, scope],
      );
      const rows = [];
      for (const order of result.rows) {
        const items = await database.query(
          'SELECT * FROM order_items WHERE order_id=$1 ORDER BY created_at,id',
          [order.id],
        );
        rows.push({
          ...order, subtotal: money(order.subtotal), discount: money(order.discount),
          tax: money(order.tax), total: money(order.total), sales_channel: order.source,
          approved_refunds: money(order.approved_refunds),
          net_total: money(Number(order.total) - Number(order.approved_refunds)),
          items: items.rows.map((item) => ({
            ...item, unit_price: money(item.unit_price), total: money(item.total),
          })),
        });
      }
      return res.json(rows);
    } catch (error) { return errorResponse(res, error); }
  });
}

module.exports = { mountPostgresReportRoutes, money, validDate };
