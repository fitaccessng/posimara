const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const testDatabasePath = path.join(os.tmpdir(), `posimara-api-${process.pid}-${randomUUID()}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = testDatabasePath;
process.env.JWT_SECRET = 'test-api-coverage-secret';
process.env.INTEGRATION_ENCRYPTION_KEY = 'a'.repeat(64);
const { app, db } = require('../server');
test.after(() => {
  db.close();
  for (const suffix of ['', '-shm', '-wal']) {
    try { fs.unlinkSync(`${testDatabasePath}${suffix}`); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
});

async function request(server, path, options = {}) {
  const { headers = {}, ...rest } = options;
  const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
  const body = await response.json().catch(() => null);
  return { response, body };
}

test('business APIs scope records and support inventory, customer, receipt, settings, and idempotent offline flows', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const businessName = `Coverage ${Date.now()}`;
    const registration = await request(server, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName,
        name: 'Coverage Owner',
        email: `coverage-${Date.now()}@posimara.test`,
        password: 'Coverage123!',
      }),
    });
    assert.equal(registration.response.status, 201);
    db.prepare("UPDATE business_subscriptions SET plan_id='business',status='active',assignment_source='paid' WHERE business_id=?")
      .run(registration.body.user.business_id);
    const businessAuth = { Authorization: 'Bearer ' + registration.body.token };
    const initialBusiness = await request(server, '/api/business', { headers: businessAuth });
    assert.equal(initialBusiness.response.status, 200);
    assert.equal(initialBusiness.body.name, businessName);
    const businessDashboard = await request(server, '/api/dashboard', { headers: businessAuth });
    assert.equal(businessDashboard.response.status, 200);
    assert.equal(businessDashboard.body.businessName, businessName);
    const businessProfile = await request(server, '/api/business', {
      method: 'PATCH',
      headers: businessAuth,
      body: JSON.stringify({
        name: 'Updated Coverage Retail',
        email: 'business@example.test',
        phone: '+2348000000000',
        address: '12 Market Road',
        currency: 'NGN',
        timezone: 'Africa/Lagos',
      }),
    });
    assert.equal(businessProfile.response.status, 200);
    assert.equal(businessProfile.body.address, '12 Market Road');
    assert.equal((await request(server, '/api/business', { headers: businessAuth })).body.name, 'Updated Coverage Retail');
    assert.equal((await request(server, '/api/business', {
      method: 'PATCH',
      headers: businessAuth,
      body: JSON.stringify({ timezone: 'Not/A_Timezone' }),
    })).response.status, 400, 'invalid timezones must not be persisted');
    const workspaceDefaults = await request(server, '/api/settings/workspace', { headers: businessAuth });
    assert.deepEqual(workspaceDefaults.body, { defaultMinStock: 5 });
    const workspaceSettings = await request(server, '/api/settings/workspace', {
      method: 'PUT', headers: businessAuth, body: JSON.stringify({ defaultMinStock: 9 }),
    });
    assert.equal(workspaceSettings.response.status, 200);
    assert.equal(workspaceSettings.body.defaultMinStock, 9);
    assert.equal((await request(server, '/api/settings/workspace', {
      method: 'PUT', headers: businessAuth, body: JSON.stringify({ defaultMinStock: -1 }),
    })).response.status, 400);
    const discountSettings = await request(server, '/api/settings/discounts', { headers: businessAuth });
    assert.deepEqual(discountSettings.body, { maxPercent: 100, maxAmount: 1000000000 });
    const savedDiscountSettings = await request(server, '/api/settings/discounts', {
      method: 'PUT', headers: businessAuth, body: JSON.stringify({ maxPercent: 15, maxAmount: 500 }),
    });
    assert.equal(savedDiscountSettings.response.status, 200);
    const notificationSettings = await request(server, '/api/settings/notifications', { headers: businessAuth });
    assert.equal(notificationSettings.body.lowStock, true);
    const savedNotificationSettings = await request(server, '/api/settings/notifications', {
      method: 'PUT', headers: businessAuth,
      body: JSON.stringify({ sales: true, lowStock: true, refunds: true, pendingPayments: true, system: false }),
    });
    assert.equal(savedNotificationSettings.response.status, 200);
    const logoDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pt0AAAAASUVORK5CYII=';
    const savedLogo = await request(server, '/api/business/logo', {
      method: 'PUT', headers: businessAuth, body: JSON.stringify({ dataUrl: logoDataUrl }),
    });
    assert.equal(savedLogo.response.status, 200);
    assert.equal((await request(server, '/api/business', { headers: businessAuth })).body.logoDataUrl, logoDataUrl);
    assert.equal((await request(server, '/api/business/logo', {
      method: 'PUT', headers: businessAuth, body: JSON.stringify({ dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+' }),
    })).response.status, 400);
    const forgot = await request(server, '/api/auth/forgot-password', {
      method: 'POST', body: JSON.stringify({ email: registration.body.user.email }),
    });
    assert.equal(forgot.response.status, 202);
    let resetToken;
    let testAuthToken = registration.body.token;
    if (process.env.NODE_ENV === 'production') {
      assert.equal(Object.hasOwn(forgot.body, 'developmentResetToken'), false);
    } else {
      resetToken = forgot.body.developmentResetToken;
      assert.ok(resetToken);
      assert.equal(forgot.body.expiresInSeconds, 900);
    }
    const unknownForgot = await request(server, '/api/auth/forgot-password', {
      method: 'POST', body: JSON.stringify({ email: `missing-${Date.now()}@posimara.test` }),
    });
    assert.equal(unknownForgot.response.status, 202);
    assert.equal(unknownForgot.body.message, forgot.body.message);
    if (resetToken) {
      const reset = await request(server, '/api/auth/reset-password', {
        method: 'POST', body: JSON.stringify({ token: resetToken, password: 'CoverageReset123!' }),
      });
      assert.equal(reset.response.status, 200);
      assert.equal((await request(server, '/api/profile', {
        headers: { Authorization: `Bearer ${registration.body.token}` },
      })).response.status, 401);
      assert.equal((await request(server, '/api/auth/reset-password', {
        method: 'POST', body: JSON.stringify({ token: resetToken, password: 'CoverageAgain123!' }),
      })).response.status, 400);
      const resetLogin = await request(server, '/api/auth/login', {
        method: 'POST', body: JSON.stringify({ email: registration.body.user.email, password: 'CoverageReset123!' }),
      });
      assert.equal(resetLogin.response.status, 200);
      testAuthToken = resetLogin.body.token;
      const passwordChange = await request(server, '/api/profile', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer ' + testAuthToken },
        body: JSON.stringify({ currentPassword: 'CoverageReset123!', newPassword: 'CoverageChanged123!' }),
      });
      assert.equal(passwordChange.response.status, 200);
      assert.equal((await request(server, '/api/profile', {
        headers: { Authorization: 'Bearer ' + testAuthToken },
      })).response.status, 401, 'changing a password should revoke existing sessions');
      const passwordChangeLogin = await request(server, '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: registration.body.user.email, password: 'CoverageChanged123!' }),
      });
      assert.equal(passwordChangeLogin.response.status, 200);
      testAuthToken = passwordChangeLogin.body.token;
      const expiringRequest = await request(server, '/api/auth/forgot-password', {
        method: 'POST', body: JSON.stringify({ email: registration.body.user.email }),
      });
      db.prepare('UPDATE password_reset_tokens SET expires_at = ? WHERE token_hash = ?')
        .run(Math.floor(Date.now() / 1000) - 1, require('node:crypto').createHash('sha256').update(expiringRequest.body.developmentResetToken).digest('hex'));
      assert.equal((await request(server, '/api/auth/reset-password', {
        method: 'POST', body: JSON.stringify({ token: expiringRequest.body.developmentResetToken, password: 'CoverageExpired123!' }),
      })).response.status, 400);
    }
    const updatedUserProfile = await request(server, '/api/profile', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${testAuthToken}` },
      body: JSON.stringify({ name: 'Updated Coverage Owner', email: ' updated-owner@posimara.test ' }),
    });
    assert.equal(updatedUserProfile.response.status, 200);
    assert.equal(updatedUserProfile.body.name, 'Updated Coverage Owner');
    assert.equal(updatedUserProfile.body.email, 'updated-owner@posimara.test');
    assert.equal(updatedUserProfile.body.role, 'Owner');
    assert.equal((await request(server, '/api/profile', {
      headers: { Authorization: `Bearer ${testAuthToken}` },
    })).body.email, 'updated-owner@posimara.test');
    assert.equal((await request(server, '/api/profile', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${testAuthToken}` },
      body: JSON.stringify({ name: 'Changed Owner', role: 'Admin' }),
    })).response.status, 400, 'self-service profile updates must not change account permissions');
    assert.equal((await request(server, '/api/profile', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${testAuthToken}` },
      body: JSON.stringify({ email: 'not-an-email' }),
    })).response.status, 400);

    const contact = await request(server, '/api/contact', {
      method: 'POST',
      body: JSON.stringify({ name: 'Contact Coverage', email: 'contact@example.test', topic: 'Support', message: 'Please help with setup.' }),
    });
    assert.equal(contact.response.status, 201);
    assert.equal(db.prepare('SELECT email FROM contact_submissions WHERE id = ?').get(contact.body.id).email, 'contact@example.test');
    const auth = { Authorization: `Bearer ${testAuthToken}` };

    const bankAccount = await request(server, '/api/settings/bank-accounts', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        bankName: 'Example Bank', accountName: 'Coverage Retail', accountNumber: '1234567890', currency: 'NGN',
      }),
    });
    assert.equal(bankAccount.response.status, 201);
    assert.equal(bankAccount.body.accountNumber, '1234567890');
    const storedBankAccount = db.prepare('SELECT account_number_encrypted FROM business_bank_accounts WHERE id = ?')
      .get(bankAccount.body.id);
    assert.equal(storedBankAccount.account_number_encrypted.includes('1234567890'), false);
    const savedBankAccounts = await request(server, '/api/settings/bank-accounts', { headers: auth });
    assert.equal(savedBankAccounts.body[0].accountNumberLast4, '7890');
    const transferDestinations = await request(server, '/api/payments/transfer-destinations', { headers: auth });
    assert.equal(transferDestinations.response.status, 200);
    assert.equal(transferDestinations.body[0].accountNumber, '1234567890');
    const removedBankAccount = await request(server, `/api/settings/bank-accounts/${bankAccount.body.id}`, {
      method: 'DELETE', headers: auth,
    });
    assert.equal(removedBankAccount.response.status, 204);
    assert.equal((await request(server, '/api/payments/transfer-destinations', { headers: auth })).body.length, 0);

    const ticket = await request(server, '/api/support/tickets', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ subject: 'Checkout help', message: 'Please help us understand the checkout setup.' }),
    });
    assert.equal(ticket.response.status, 201);
    assert.equal(ticket.body.status, 'open');
    assert.equal((await request(server, '/api/support/tickets', { headers: auth })).body[0].id, ticket.body.id);
    const ticketUpdate = await request(server, `/api/support/tickets/${ticket.body.id}`, {
      method: 'PATCH', headers: auth,
      body: JSON.stringify({ status: 'in_progress', staffResponse: 'We are reviewing the request.' }),
    });
    assert.equal(ticketUpdate.body.status, 'in_progress');
    assert.equal(ticketUpdate.body.staff_response, 'We are reviewing the request.');
    const announcement = await request(server, '/api/announcements', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ title: 'Scheduled maintenance', message: 'Checkout may be unavailable briefly.', severity: 'warning' }),
    });
    assert.equal(announcement.response.status, 201);
    assert.ok((await request(server, '/api/announcements', { headers: auth })).body.some((item) => item.id === announcement.body.id));

    assert.equal((await request(server, '/api/categories')).response.status, 401);
    const category = await request(server, '/api/categories', {
      method: 'POST', headers: auth, body: JSON.stringify({ name: 'Test category' }),
    });
    assert.equal(category.response.status, 201);
    assert.equal((await request(server, '/api/categories', { headers: auth })).body[0].name, 'Test category');

    const product = await request(server, '/api/products', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        name: 'Inventory coverage item', sellingPrice: 25, costPrice: 10, quantity: 10,
        minStock: 2, category: 'Test category',
      }),
    });
    assert.equal(product.response.status, 201);
    const branches = await request(server, '/api/branches', { headers: auth });
    const sourceBranch = branches.body[0];
    const branch = await request(server, '/api/branches', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        name: 'Coverage Branch', address: 'Test address', contactName: 'Branch Contact',
        phone: '+2348000000000', email: 'branch@example.test',
      }),
    });
    assert.equal(branch.response.status, 201);
    assert.equal(branch.body.contactName, 'Branch Contact');
    const branchUpdate = await request(server, `/api/branches/${branch.body.id}`, {
      method: 'PATCH', headers: auth,
      body: JSON.stringify({ contactName: 'Updated Contact', phone: '+2348111111111' }),
    });
    assert.equal(branchUpdate.response.status, 200);
    assert.equal(branchUpdate.body.contact_name, 'Updated Contact');
    assert.equal(branchUpdate.body.phone, '+2348111111111');

    const scopedManager = await request(server, '/api/staff', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        name: 'Scoped Manager', email: `scoped-manager-${Date.now()}@posimara.test`,
        password: 'ScopedManager123!', role: 'Manager', branchIds: [branch.body.id],
      }),
    });
    assert.equal(scopedManager.response.status, 201);
    const scopedManagerLogin = await request(server, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: scopedManager.body.user.email, password: 'ScopedManager123!' }),
    });
    assert.equal(scopedManagerLogin.response.status, 200);
    const scopedManagerAuth = { Authorization: `Bearer ${scopedManagerLogin.body.token}` };
    const scopedManagerProfile = await request(server, '/api/profile', { headers: scopedManagerAuth });
    assert.equal(scopedManagerProfile.body.branch_scope_enabled, true);
    const unassignedStaff = await request(server, '/api/staff', {
      method: 'POST', headers: scopedManagerAuth,
      body: JSON.stringify({
        name: 'Unassigned staff', email: `unassigned-${Date.now()}@posimara.test`,
        password: 'Unassigned123!', role: 'Cashier',
      }),
    });
    assert.equal(unassignedStaff.response.status, 403);
    const unrestrictedSelf = await request(server, `/api/staff/${scopedManager.body.user.id}`, {
      method: 'PATCH', headers: scopedManagerAuth,
      body: JSON.stringify({ branchIds: [] }),
    });
    assert.equal(unrestrictedSelf.response.status, 403);
    const sourceBranchStaff = await request(server, '/api/staff', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        name: 'Source Branch Cashier', email: `source-cashier-${Date.now()}@posimara.test`,
        password: 'SourceCashier123!', role: 'Cashier', branchIds: [sourceBranch.id],
      }),
    });
    assert.equal(sourceBranchStaff.response.status, 201);
    const scopedStaffList = await request(server, '/api/staff', { headers: scopedManagerAuth });
    assert.equal(scopedStaffList.response.status, 200);
    assert.equal(scopedStaffList.body.some((item) => item.id === sourceBranchStaff.body.user.id), false);
    assert.equal((await request(server, `/api/staff/${sourceBranchStaff.body.user.id}`, { headers: scopedManagerAuth })).response.status, 404);
    const mixedBranchStaff = await request(server, '/api/staff', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        name: 'Mixed Branch Cashier', email: `mixed-cashier-${Date.now()}@posimara.test`,
        password: 'MixedCashier123!', role: 'Cashier', branchIds: [sourceBranch.id, branch.body.id],
      }),
    });
    assert.equal(mixedBranchStaff.response.status, 201);
    const mixedBranchProfile = await request(server, `/api/staff/${mixedBranchStaff.body.user.id}`, { headers: scopedManagerAuth });
    assert.deepEqual(mixedBranchProfile.body.branches.map((item) => item.id), [branch.body.id]);
    const mixedBranchUpdate = await request(server, `/api/staff/${mixedBranchStaff.body.user.id}`, {
      method: 'PATCH', headers: scopedManagerAuth,
      body: JSON.stringify({ branchIds: [branch.body.id] }),
    });
    assert.equal(mixedBranchUpdate.response.status, 200);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM staff_branch_assignments WHERE user_id = ?')
      .get(mixedBranchStaff.body.user.id).count, 2);
    const checkoutBranches = await request(server, '/api/checkout/branches', { headers: scopedManagerAuth });
    assert.equal(checkoutBranches.response.status, 200);
    assert.deepEqual(checkoutBranches.body.branches.map((item) => item.id), [branch.body.id]);
    const forbiddenAssignment = await request(server, '/api/staff', {
      method: 'POST', headers: scopedManagerAuth,
      body: JSON.stringify({
        name: 'Out of scope staff', email: `out-of-scope-${Date.now()}@posimara.test`,
        password: 'OutOfScope123!', role: 'Cashier', branchIds: [sourceBranch.id],
      }),
    });
    assert.equal(forbiddenAssignment.response.status, 403);
    const forbiddenBranchInventory = await request(server, `/api/inventory?branchId=${sourceBranch.id}`, { headers: scopedManagerAuth });
    assert.equal(forbiddenBranchInventory.response.status, 403);
    const forbiddenBranchOrder = await request(server, '/api/orders', {
      method: 'POST', headers: scopedManagerAuth,
      body: JSON.stringify({
        branchId: sourceBranch.id,
        items: [{ productId: product.body.id, quantity: 1 }],
        paymentMethod: 'cash',
      }),
    });
    assert.equal(forbiddenBranchOrder.response.status, 403);

    const transfer = await request(server, '/api/inventory/transfers', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        productId: product.body.id, fromBranchId: sourceBranch.id,
        toBranchId: branch.body.id, quantity: 3,
      }),
    });
    assert.equal(transfer.response.status, 201);
    const adjustment = await request(server, '/api/inventory/adjustments', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ productId: product.body.id, branchId: branch.body.id, quantity: 2, reason: 'delivery' }),
    });
    assert.equal(adjustment.response.status, 200);
    const staffSale = await request(server, '/api/orders', {
      method: 'POST', headers: scopedManagerAuth,
      body: JSON.stringify({
        branchId: branch.body.id,
        items: [{ productId: product.body.id, quantity: 1 }],
        paymentMethod: 'cash',
      }),
    });
    assert.equal(staffSale.response.status, 201);
    const staffSales = await request(server, `/api/staff/${scopedManager.body.user.id}/sales`, { headers: auth });
    assert.ok(staffSales.body.some((item) => item.id === staffSale.body.order.id));
    const staffDetails = await request(server, `/api/staff/${scopedManager.body.user.id}`, { headers: auth });
    assert.equal(staffDetails.body.completed_sales, 1);
    assert.equal(Number(staffDetails.body.net_sales), Number(staffSale.body.order.total));
    const history = await request(server, `/api/inventory/history?productId=${product.body.id}`, { headers: auth });
    assert.equal(history.response.status, 200);
    assert.ok(history.body.some((movement) => movement.reason.includes('transfer:')));

    const beforeFailedAdjustment = {
      product: db.prepare('SELECT quantity FROM products WHERE id = ?').get(product.body.id).quantity,
      inventory: db.prepare('SELECT quantity FROM inventory WHERE product_id = ? AND branch_id = ?').get(product.body.id, branch.body.id).quantity,
      movements: db.prepare('SELECT COUNT(*) AS count FROM inventory_movements WHERE product_id = ?').get(product.body.id).count,
    };
    db.exec(`
      CREATE TRIGGER reject_test_adjustment
      BEFORE INSERT ON inventory_movements
      WHEN NEW.reason = 'reject-test-adjustment'
      BEGIN
        SELECT RAISE(ABORT, 'forced ledger failure');
      END;
    `);
    const failedAdjustment = await request(server, '/api/inventory/adjustments', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ productId: product.body.id, branchId: branch.body.id, quantity: 1, reason: 'reject-test-adjustment' }),
    });
    assert.equal(failedAdjustment.response.status, 400);
    assert.equal(db.prepare('SELECT quantity FROM products WHERE id = ?').get(product.body.id).quantity, beforeFailedAdjustment.product);
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE product_id = ? AND branch_id = ?').get(product.body.id, branch.body.id).quantity, beforeFailedAdjustment.inventory);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM inventory_movements WHERE product_id = ?').get(product.body.id).count, beforeFailedAdjustment.movements);

    const customer = await request(server, '/api/customers', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ name: 'Coverage Customer', email: 'customer@example.test' }),
    });
    assert.equal(customer.response.status, 201);
    const order = await request(server, '/api/orders', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        customerId: customer.body.id, branchId: branch.body.id,
        items: [{ productId: product.body.id, quantity: 1 }], paymentMethod: 'cash',
      }),
    });
    assert.equal(order.response.status, 201);
    const saleNotifications = await request(server, '/api/notifications', { headers: auth });
    const saleAlert = saleNotifications.body.notifications.find((item) => item.resource_id === order.body.order.id && item.type === 'sale_completed');
    assert.ok(saleAlert, 'completed sales create a persistent user alert');
    assert.equal(saleNotifications.body.unreadCount > 0, true);
    const purchases = await request(server, `/api/customers/${customer.body.id}/purchases`, { headers: auth });
    assert.equal(purchases.response.status, 200);
    assert.equal(purchases.body.length, 1);
    const customerDirectory = await request(server, `/api/customers?q=${encodeURIComponent('Coverage Customer')}`, { headers: auth });
    assert.equal(customerDirectory.response.status, 200);
    assert.equal(customerDirectory.body[0].order_count, 1);
    assert.equal(Number(customerDirectory.body[0].total_spend), Number(order.body.order.total));
    assert.equal(customerDirectory.body[0].frequent_customer, false);
    db.prepare('UPDATE products SET cost_price = ? WHERE id = ?').run(2000, product.body.id);
    const reportPeriod = new Date().toISOString().slice(0, 10);
    const analytics = await request(server, `/api/reports/analytics?from=${reportPeriod}&to=${reportPeriod}&branchId=${branch.body.id}`, { headers: auth });
    assert.equal(analytics.response.status, 200);
    assert.equal(analytics.body.summary.transaction_count, 2);
    assert.equal(analytics.body.products.find((item) => item.product_id === product.body.id).sold_count, 2);
    assert.equal(analytics.body.summary.cost_of_goods, 20, 'sales use captured unit costs, not later product cost edits');
    assert.equal(analytics.body.filters.branches.some((item) => item.id === branch.body.id), true);
    assert.equal(analytics.body.payments.some((item) => item.method === 'cash' && item.status === 'paid'), true);
    assert.equal((await request(server, '/api/reports/analytics?from=2026-02-31&to=2026-03-01', { headers: auth })).response.status, 400);
    assert.equal((await request(server, `/api/reports/analytics?from=${reportPeriod}&to=${reportPeriod}&branchId=${sourceBranch.id}`, { headers: scopedManagerAuth })).response.status, 403);
    const scopedBranchReport = await request(server, '/api/reports/branches', { headers: scopedManagerAuth });
    assert.equal(scopedBranchReport.response.status, 200);
    assert.deepEqual(scopedBranchReport.body.map((row) => row.branch_id), [branch.body.id]);
    const scopedInventoryReport = await request(server, '/api/reports/inventory', { headers: scopedManagerAuth });
    assert.ok(scopedInventoryReport.body.every((row) => row.branch_id === branch.body.id));
    const scopedPaymentReport = await request(server, '/api/reports/payments', { headers: scopedManagerAuth });
    assert.ok(scopedPaymentReport.body.every((row) => row.method === 'cash'), 'payments are limited to assigned-branch sales');
    const overLimitDiscount = await request(server, '/api/orders', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        branchId: branch.body.id, items: [{ productId: product.body.id, quantity: 1 }],
        paymentMethod: 'cash', discount: { type: 'fixed', value: 501 },
      }),
    });
    assert.equal(overLimitDiscount.response.status, 403);
    const pendingOrder = await request(server, '/api/orders', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        branchId: branch.body.id, items: [{ productId: product.body.id, quantity: 1 }], paymentMethod: 'card',
      }),
    });
    assert.equal(pendingOrder.response.status, 201);
    const pendingNotifications = await request(server, '/api/notifications', { headers: auth });
    assert.ok(pendingNotifications.body.notifications.some((item) => item.resource_id === pendingOrder.body.order.id && item.type === 'payment_pending'));
    const readAll = await request(server, '/api/notifications/read-all', { method: 'POST', headers: auth });
    assert.equal(readAll.response.status, 200);
    assert.equal((await request(server, '/api/notifications', { headers: auth })).body.unreadCount, 0);
    const dismissed = await request(server, `/api/notifications/${saleAlert.id}`, {
      method: 'PATCH', headers: auth, body: JSON.stringify({ action: 'dismiss' }),
    });
    assert.equal(dismissed.response.status, 200);
    assert.equal((await request(server, '/api/notifications', { headers: auth })).body.notifications.some((item) => item.id === saleAlert.id), false);
    const receipts = await request(server, '/api/receipts', { headers: auth });
    assert.ok(receipts.body.some((receipt) => receipt.order_id === order.body.order.id));
    const receipt = receipts.body.find((item) => item.order_id === order.body.order.id);
    const receiptDetails = await request(server, `/api/receipts/${receipt.id}`, { headers: auth });
    assert.equal(receiptDetails.body.items.length, 1);
    assert.equal(receiptDetails.body.payment_method, 'cash');
    assert.equal(receiptDetails.body.payment_status, 'paid');
    assert.equal(receiptDetails.body.total, order.body.order.total);
    assert.equal(receiptDetails.body.business_logo_data_url, logoDataUrl);

    const receiptSettings = await request(server, '/api/settings/receipt', {
      method: 'PUT', headers: auth,
      body: JSON.stringify({ businessName: 'Coverage Shop', footer: 'Thank you' }),
    });
    assert.equal(receiptSettings.response.status, 200);
    assert.equal(receiptSettings.body.footer, 'Thank you');
    const updatedReceiptDetails = await request(server, `/api/receipts/${receipt.id}`, { headers: auth });
    assert.equal(updatedReceiptDetails.body.business_name, 'Coverage Shop');
    assert.equal(updatedReceiptDetails.body.footer, 'Thank you');
    assert.equal((await request(server, '/api/business', { headers: auth })).response.status, 200);
    assert.equal((await request(server, '/api/staff/activity', { headers: auth })).response.status, 200);

    const expense = await request(server, '/api/expenses', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ description: 'Shop supplies', category: 'Operations', amount: 10.25, branchId: branch.body.id }),
    });
    assert.equal(expense.response.status, 201);
    assert.equal((await request(server, '/api/expenses', { headers: auth })).body[0].amount, 10.25);
    assert.ok((await request(server, '/api/reports/profit-and-loss', { headers: auth })).body.expenses >= 10.25);

    const paymentProviders = await request(server, '/api/payments/providers', { headers: auth });
    assert.equal(paymentProviders.response.status, 200);
    const integration = await request(server, '/api/integrations/paystack/connect', {
      method: 'POST', headers: auth, body: JSON.stringify({}),
    });
    assert.equal(integration.response.status, process.env.PAYSTACK_SECRET_KEY ? 501 : 503);

    const manager = await request(server, '/api/staff', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        name: 'Coverage Manager', email: `manager-${Date.now()}@posimara.test`,
        password: 'CoverageManager123!', role: 'Manager',
      }),
    });
    assert.equal(manager.response.status, 201);
    const managerLogin = await request(server, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: manager.body.user.email, password: 'CoverageManager123!' }),
    });
    assert.equal(managerLogin.response.status, 200);
    const elevatedRole = await request(server, '/api/staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerLogin.body.token}` },
      body: JSON.stringify({
        name: 'Unauthorized Admin', email: `admin-${Date.now()}@posimara.test`,
        password: 'CoverageAdmin123!', role: 'Administrator',
      }),
    });
    assert.equal(elevatedRole.response.status, 403);

    const offlineProduct = await request(server, '/api/products', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ name: 'Offline item', sellingPrice: 5, costPrice: 2, quantity: 5 }),
    });
    const syncPayload = {
      clientId: `coverage-sync-${Date.now()}`,
      orders: [{ items: [{ productId: offlineProduct.body.id, quantity: 1 }] }],
    };
    const offlineCardPayment = await request(server, '/api/offline/sync', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        clientId: `coverage-offline-card-${Date.now()}`,
        orders: [{ paymentMethod: 'card', items: [{ productId: offlineProduct.body.id, quantity: 1 }] }],
      }),
    });
    assert.equal(offlineCardPayment.response.status, 400, 'offline sync must reject payment methods other than cash');
    const duplicateLineOversell = await request(server, '/api/offline/sync', {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        clientId: `coverage-oversell-${Date.now()}`,
        orders: [{ items: [
          { productId: offlineProduct.body.id, quantity: 3 },
          { productId: offlineProduct.body.id, quantity: 3 },
        ] }],
      }),
    });
    assert.equal(duplicateLineOversell.response.status, 409);

    const synced = await request(server, '/api/offline/sync', {
      method: 'POST', headers: auth, body: JSON.stringify(syncPayload),
    });
    assert.equal(synced.response.status, 201);
    assert.equal(synced.body.synced, 1);
    assert.ok(synced.body.orders[0].receiptId, 'offline cash sales should return the receipt created at sync');
    assert.equal(db.prepare('SELECT payment_status FROM orders WHERE id = ?').get(synced.body.orders[0].orderId).payment_status, 'paid');
    const replay = await request(server, '/api/offline/sync', {
      method: 'POST', headers: auth, body: JSON.stringify(syncPayload),
    });
    assert.equal(replay.response.status, 200);
    assert.equal(replay.body.replayed, true);
    const collision = await request(server, '/api/offline/sync', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ ...syncPayload, orders: [{ items: [{ productId: offlineProduct.body.id, quantity: 2 }] }] }),
    });
    assert.equal(collision.response.status, 409);

    const otherBusiness = await request(server, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        businessName: `Other ${Date.now()}`, name: 'Other Owner',
        email: `other-${Date.now()}@posimara.test`, password: 'OtherOwner123!',
      }),
    });
    db.prepare(
      "UPDATE business_subscriptions SET status='active',assignment_source='paid' WHERE business_id=?"
    ).run(otherBusiness.body.user.business_id);
    const otherAuth = { Authorization: `Bearer ${otherBusiness.body.token}` };
    assert.deepEqual((await request(server, '/api/announcements', { headers: otherAuth })).body, []);
    assert.deepEqual((await request(server, '/api/support/tickets', { headers: otherAuth })).body, []);
    const hiddenCustomer = await request(server, `/api/customers/${customer.body.id}`, { headers: otherAuth });
    assert.equal(hiddenCustomer.response.status, 404);
    const hiddenProduct = await request(server, `/api/products/${product.body.id}`, { headers: otherAuth });
    assert.equal(hiddenProduct.response.status, 404);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
