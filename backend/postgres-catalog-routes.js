'use strict';

const { randomUUID } = require('node:crypto');
const { z } = require('zod');
const { quotaResponse } = require('./postgres-plan-entitlements');
const { productImagesFromRow, serializeProductImages } = require('./product-validation');

const cents = (value) => Math.round(Number(value) * 100);
const money = (value) => Number((Number(value || 0) / 100).toFixed(2));
const fail = (status, message) => Object.assign(new Error(message), { status });
const PRODUCT_MANAGER_ROLES = new Set(['Owner', 'Administrator', 'Manager', 'Inventory Staff']);

function variationSchema() {
  return z.object({
    optionType: z.enum(['size', 'color', 'pack']),
    optionValue: z.string().trim().min(1).max(100),
    optionType2: z.enum(['size', 'color', 'pack']).optional(),
    optionValue2: z.string().trim().min(1).max(100).optional(),
    sku: z.string().trim().max(100).optional(),
    barcode: z.string().trim().max(100).optional(),
    sellingPrice: z.number().finite().min(0).max(1_000_000_000),
    costPrice: z.number().finite().min(0).max(1_000_000_000),
    quantity: z.number().int().min(0).max(1_000_000_000),
    minStock: z.number().int().min(0).max(1_000_000_000).optional(),
    branchId: z.string().min(1).optional(),
  }).strict()
    .refine((value) => (value.optionType2 === undefined) === (value.optionValue2 === undefined), {
      message: 'optionType2 and optionValue2 must be provided together.',
    })
    .refine((value) => value.optionType2 === undefined || value.optionType2 !== value.optionType, {
      message: 'A variation cannot use the same option axis twice.',
    });
}

function normalizeOptions(type, value, type2, value2) {
  const first = `${type}:${String(value).toLocaleLowerCase('en-US')}`;
  const second = type2 && value2 ? `${type2}:${String(value2).toLocaleLowerCase('en-US')}` : '';
  return second ? [first, second].sort().join('|') : first;
}

function mountPostgresCatalogRoutes(app, { database, authRequired, requirePermission }) {
  const businessIdFor = (req) => req.user.business_id;
  const sendError = (res, error) => {
    if (quotaResponse(res, error)) return;
    return res.status(error.status || 500)
      .json({ message: error.status ? error.message : 'Internal server error' });
  };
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
    const assignments = await database.query(
      'SELECT branch_id FROM staff_branch_assignments WHERE business_id=$1 AND user_id=$2',
      [businessId, userId],
    );
    return assignments.rows.map((row) => row.branch_id);
  }
  async function canAccessBranch(req, businessId, branchId) {
    const scope = await branchScope(req.user.id, businessId);
    return scope === null || scope.includes(branchId);
  }
  async function defaultBranch(businessId) {
    const result = await database.query(
      'SELECT id FROM branches WHERE business_id=$1 AND is_active=TRUE ORDER BY created_at,id LIMIT 1',
      [businessId],
    );
    return result.rows[0]?.id || null;
  }
  async function parentAndVariation(db, parentId, variationId, businessId, lock = false) {
    const suffix = lock ? ' FOR UPDATE' : '';
    const result = await db.query(
      `SELECT p.id AS parent_id,p.name AS parent_name,p.status AS parent_status,
              v.* FROM products p
       JOIN products v ON v.parent_product_id=p.id AND v.business_id=p.business_id
       WHERE p.id=$1 AND p.business_id=$2 AND p.parent_product_id IS NULL AND v.id=$3${suffix}`,
      [parentId, businessId, variationId],
    );
    return result.rows[0] || null;
  }
  async function getVariation(variationId, businessId, branchId) {
    const result = await database.query(
      `SELECT v.*,i.quantity AS stock_quantity,i.reserved AS stock_reserved
       FROM products v LEFT JOIN inventory i
         ON i.product_id=v.id AND i.business_id=v.business_id AND i.branch_id=$3
       WHERE v.id=$1 AND v.business_id=$2 AND v.parent_product_id IS NOT NULL`,
      [variationId, businessId, branchId],
    );
    const row = result.rows[0];
    if (!row) return null;
    const quantity = Number(row.stock_quantity || 0);
    return {
      ...serializeProductImages(row),
      parentProductId: row.parent_product_id,
      optionType: row.variation_type,
      optionValue: row.variation_value,
      optionType2: row.variation_type2,
      optionValue2: row.variation_value2,
      quantity,
      available_quantity: quantity - Number(row.stock_reserved || 0),
      selling_price: money(row.selling_price),
      cost_price: money(row.cost_price),
    };
  }
  async function variationBranch(req, businessId, candidate, { activeOnly = false } = {}) {
    const branchId = candidate || await defaultBranch(businessId);
    if (!branchId) throw fail(404, 'Branch not found.');
    const branch = await database.query(
      `SELECT id FROM branches WHERE id=$1 AND business_id=$2${activeOnly ? ' AND is_active=TRUE' : ''}`,
      [branchId, businessId],
    );
    if (!branch.rows[0]) throw fail(404, 'Branch not found.');
    if (!(await canAccessBranch(req, businessId, branchId))) {
      throw fail(403, 'This staff account is not assigned to the selected branch.');
    }
    return branchId;
  }
  async function duplicateOptions(tx, businessId, parentId, candidate, excludeId = null) {
    const result = await tx.query(
      `SELECT id,variation_type,variation_value,variation_type2,variation_value2
       FROM products WHERE business_id=$1 AND parent_product_id=$2
         AND ($3::text IS NULL OR id<>$3)`,
      [businessId, parentId, excludeId],
    );
    const key = normalizeOptions(
      candidate.optionType, candidate.optionValue, candidate.optionType2, candidate.optionValue2,
    );
    return result.rows.some((row) => normalizeOptions(
      row.variation_type, row.variation_value, row.variation_type2, row.variation_value2,
    ) === key);
  }
  function uniqueConflict(error) {
    return error?.code === '23505';
  }

  app.get('/api/products/:productId/variations', authRequired, requirePermission('products.view'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const parent = await database.query(
        'SELECT id FROM products WHERE id=$1 AND business_id=$2 AND parent_product_id IS NULL',
        [req.params.productId, businessId],
      );
      if (!parent.rows[0]) return res.status(404).json({ message: 'Product not found' });
      const branchId = await variationBranch(req, businessId, req.query.branchId);
      const includeInactive = req.query.includeInactive === 'true';
      if (includeInactive && !PRODUCT_MANAGER_ROLES.has(req.user.role)) {
        return res.status(403).json({ message: 'You do not have permission to view inactive variations.' });
      }
      const variations = await database.query(
        `SELECT id FROM products WHERE business_id=$1 AND parent_product_id=$2
         ${includeInactive ? '' : "AND status='active'"} ORDER BY created_at,id`,
        [businessId, parent.rows[0].id],
      );
      const output = [];
      for (const { id } of variations.rows) output.push(await getVariation(id, businessId, branchId));
      return res.json(output.filter(Boolean));
    } catch (error) { return sendError(res, error); }
  });

  app.post('/api/products/:productId/variations', authRequired, requirePermission('products.manage'), async (req, res) => {
    const parsed = variationSchema().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid variation payload', errors: parsed.error.flatten() });
    }
    const businessId = businessIdFor(req);
    const item = parsed.data;
    try {
      const branchId = await variationBranch(req, businessId, item.branchId, { activeOnly: true });
      const id = randomUUID();
      await database.transaction(async (tx) => {
        const parentResult = await tx.query(
          `SELECT * FROM products WHERE id=$1 AND business_id=$2
           AND parent_product_id IS NULL FOR UPDATE`,
          [req.params.productId, businessId],
        );
        const parent = parentResult.rows[0];
        if (!parent) throw fail(404, 'Product not found');
        if (parent.status !== 'active') throw fail(409, 'Variations cannot be added to an inactive product.');
        if (await duplicateOptions(tx, businessId, parent.id, item)) {
          throw fail(409, 'This option value already exists for the product.');
        }
        const sku = item.sku || `SKU-${randomUUID().slice(0, 8).toUpperCase()}`;
        const barcode = item.barcode || `BAR-${randomUUID().slice(0, 8).toUpperCase()}`;
        const minStock = item.minStock ?? Number(parent.min_stock);
        const name = `${parent.name} (${item.optionValue}${item.optionValue2 ? ` / ${item.optionValue2}` : ''})`;
        await tx.query(
          `INSERT INTO products
           (id,business_id,branch_id,name,description,sku,barcode,category,image,images_json,
            selling_price,cost_price,quantity,min_stock,status,parent_product_id,
            variation_type,variation_value,variation_type2,variation_value2)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'active',$15,$16,$17,$18,$19)`,
          [
            id, businessId, branchId, name, parent.description || '', sku, barcode,
            parent.category || 'General', parent.image || '', JSON.stringify(productImagesFromRow(parent)),
            cents(item.sellingPrice), cents(item.costPrice),
            item.quantity, minStock, parent.id, item.optionType, item.optionValue,
            item.optionType2 || null, item.optionValue2 || null,
          ],
        );
        await tx.query(
          `INSERT INTO inventory (id,business_id,product_id,branch_id,quantity,reserved)
           VALUES ($1,$2,$3,$4,$5,0)`,
          [randomUUID(), businessId, id, branchId, item.quantity],
        );
        if (item.quantity > 0) {
          await tx.query(
            `INSERT INTO inventory_movements
             (id,business_id,product_id,branch_id,change,reason,note,created_by)
             VALUES ($1,$2,$3,$4,$5,'variation_initial_stock',$6,$7)`,
            [
              randomUUID(), businessId, id, branchId, item.quantity,
              `Initial stock for ${item.optionType}: ${item.optionValue}${item.optionValue2 ? `; ${item.optionType2}: ${item.optionValue2}` : ''}`,
              req.user.id,
            ],
          );
        }
        await audit(tx, req, 'product.variation_created', {
          productId: parent.id, variationId: id, optionType: item.optionType,
          optionValue: item.optionValue, optionType2: item.optionType2 || null,
          optionValue2: item.optionValue2 || null, branchId,
        });
      });
      return res.status(201).json(await getVariation(id, businessId, branchId));
    } catch (error) {
      if (uniqueConflict(error)) return res.status(409).json({ message: 'SKU, barcode, or option value is already assigned.' });
      return sendError(res, error);
    }
  });

  app.patch('/api/products/:productId/variations/:variationId', authRequired, requirePermission('products.manage'), async (req, res) => {
    const parsed = z.object({
      optionType: z.enum(['size', 'color', 'pack']).optional(),
      optionValue: z.string().trim().min(1).max(100).optional(),
      sku: z.string().trim().min(1).max(100).optional(),
      barcode: z.string().trim().min(1).max(100).optional(),
      sellingPrice: z.number().finite().min(0).max(1_000_000_000).optional(),
      costPrice: z.number().finite().min(0).max(1_000_000_000).optional(),
      quantity: z.number().int().min(0).max(1_000_000_000).optional(),
      minStock: z.number().int().min(0).max(1_000_000_000).optional(),
      status: z.enum(['active', 'inactive']).optional(),
      branchId: z.string().min(1).optional(),
    }).strict().refine((value) => Object.keys(value).length > 0, 'At least one field is required.')
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid variation payload', errors: parsed.error.flatten() });
    }
    const businessId = businessIdFor(req);
    const item = parsed.data;
    try {
      const branchId = await variationBranch(req, businessId, item.branchId);
      await database.transaction(async (tx) => {
        const found = await parentAndVariation(tx, req.params.productId, req.params.variationId, businessId, true);
        if (!found) throw fail(404, 'Variation not found.');
        const nextType = item.optionType ?? found.variation_type;
        const nextValue = item.optionValue ?? found.variation_value;
        const candidate = {
          optionType: nextType, optionValue: nextValue,
          optionType2: found.variation_type2, optionValue2: found.variation_value2,
        };
        if (await duplicateOptions(tx, businessId, req.params.productId, candidate, found.id)) {
          throw fail(409, 'This option value already exists for the product.');
        }
        if (item.sku && (await tx.query(
          'SELECT id FROM products WHERE business_id=$1 AND lower(sku)=lower($2) AND id<>$3',
          [businessId, item.sku, found.id],
        )).rows[0]) throw fail(409, 'SKU is already assigned to another product.');
        if (item.barcode && (await tx.query(
          'SELECT id FROM products WHERE business_id=$1 AND barcode=$2 AND id<>$3',
          [businessId, item.barcode, found.id],
        )).rows[0]) throw fail(409, 'Barcode is already assigned to another product.');

        if (item.quantity !== undefined) {
          const inventory = await tx.query(
            `SELECT * FROM inventory WHERE business_id=$1 AND product_id=$2 AND branch_id=$3 FOR UPDATE`,
            [businessId, found.id, branchId],
          );
          let stock = inventory.rows[0];
          if (!stock) {
            const inserted = await tx.query(
              `INSERT INTO inventory (id,business_id,product_id,branch_id,quantity,reserved)
               VALUES ($1,$2,$3,$4,0,0) RETURNING *`,
              [randomUUID(), businessId, found.id, branchId],
            );
            stock = inserted.rows[0];
          }
          if (item.quantity < Number(stock.reserved)) {
            throw fail(409, 'Variation stock cannot be set below stock reserved for pending orders.');
          }
          const delta = item.quantity - Number(stock.quantity);
          const productQuantity = Number(found.quantity) + delta;
          if (!Number.isSafeInteger(productQuantity) || productQuantity < 0) {
            throw fail(400, 'Variation stock exceeds the supported quantity.');
          }
          await tx.query('UPDATE inventory SET quantity=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2', [item.quantity, stock.id]);
          await tx.query('UPDATE products SET quantity=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND business_id=$3', [productQuantity, found.id, businessId]);
          if (delta !== 0) {
            await tx.query(
              `INSERT INTO inventory_movements
               (id,business_id,product_id,branch_id,change,reason,note,created_by)
               VALUES ($1,$2,$3,$4,$5,'variation_adjustment',$6,$7)`,
              [randomUUID(), businessId, found.id, branchId, delta, 'Variation stock adjusted via product variations API', req.user.id],
            );
          }
        }
        const fields = {
          optionType: ['variation_type', (value) => value],
          optionValue: ['variation_value', (value) => value],
          sku: ['sku', (value) => value],
          barcode: ['barcode', (value) => value],
          sellingPrice: ['selling_price', cents],
          costPrice: ['cost_price', cents],
          minStock: ['min_stock', (value) => value],
          status: ['status', (value) => value],
        };
        const updates = Object.entries(item).filter(([key]) => fields[key]);
        if (updates.length) {
          const set = updates.map(([key], index) => `${fields[key][0]}=$${index + 1}`);
          const values = updates.map(([key, value]) => fields[key][1](value));
          set.push('updated_at=CURRENT_TIMESTAMP');
          await tx.query(
            `UPDATE products SET ${set.join(',')} WHERE id=$${values.length + 1} AND business_id=$${values.length + 2}`,
            [...values, found.id, businessId],
          );
        }
        if (item.optionValue !== undefined) {
          const nextName = `${found.parent_name} (${nextValue}${found.variation_value2 ? ` / ${found.variation_value2}` : ''})`;
          await tx.query('UPDATE products SET name=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND business_id=$3', [nextName, found.id, businessId]);
        }
        await audit(tx, req, item.status === 'inactive' ? 'product.variation_deactivated' : 'product.variation_updated', {
          productId: req.params.productId, variationId: found.id, fields: Object.keys(item), branchId,
        });
      });
      return res.json(await getVariation(req.params.variationId, businessId, branchId));
    } catch (error) {
      if (uniqueConflict(error)) return res.status(409).json({ message: 'SKU, barcode, or option value is already assigned.' });
      return sendError(res, error);
    }
  });

  app.delete('/api/products/:productId/variations/:variationId', authRequired, requirePermission('products.manage'), async (req, res) => {
    try {
      const businessId = businessIdFor(req);
      const result = await database.transaction(async (tx) => {
        const found = await parentAndVariation(tx, req.params.productId, req.params.variationId, businessId, true);
        if (!found) return false;
        await tx.query(
          "UPDATE products SET status='inactive',updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND business_id=$2",
          [found.id, businessId],
        );
        await audit(tx, req, 'product.variation_deactivated', {
          productId: req.params.productId, variationId: found.id,
        });
        return true;
      });
      if (!result) return res.status(404).json({ message: 'Variation not found' });
      return res.status(204).end();
    } catch (error) { return sendError(res, error); }
  });

  app.get('/api/barcodes', authRequired, requirePermission('products.view'), async (req, res) => {
    try {
      const result = await database.query(
        'SELECT id AS product_id,name,sku,barcode FROM products WHERE business_id=$1 ORDER BY name,id',
        [businessIdFor(req)],
      );
      return res.json(result.rows);
    } catch (error) { return sendError(res, error); }
  });

  app.patch('/api/products/:productId/barcode', authRequired, requirePermission('products.manage'), async (req, res) => {
    const parsed = z.object({ barcode: z.string().trim().min(1).max(100) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Invalid barcode payload' });
    try {
      const businessId = businessIdFor(req);
      const product = await database.query(
        'SELECT id FROM products WHERE id=$1 AND business_id=$2',
        [req.params.productId, businessId],
      );
      if (!product.rows[0]) return res.status(404).json({ message: 'Product not found' });
      const updated = await database.transaction(async (tx) => {
        const changed = await tx.query(
          'UPDATE products SET barcode=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND business_id=$3 RETURNING id AS product_id,name,sku,barcode',
          [parsed.data.barcode, req.params.productId, businessId],
        );
        if (!changed.rows[0]) throw fail(404, 'Product not found');
        await audit(tx, req, 'product.barcode_updated', { productId: req.params.productId });
        return changed.rows[0];
      });
      return res.json(updated);
    } catch (error) {
      if (uniqueConflict(error)) return res.status(409).json({ message: 'Barcode is already assigned to another product.' });
      return sendError(res, error);
    }
  });
}

module.exports = { mountPostgresCatalogRoutes, normalizeOptions };
