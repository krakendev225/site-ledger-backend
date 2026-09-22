import assert from 'assert';
import { db } from './db/index.js';
import { sites, suppliers, expenses, payments, paymentAllocations } from './db/schema.js';
import { eq } from 'drizzle-orm';
import express from 'express';
import sitesRouter from './routes/sites.js';
import suppliersRouter from './routes/suppliers.js';
import expensesRouter from './routes/expenses.js';
import paymentsRouter from './routes/payments.js';

import jsonwebtoken from 'jsonwebtoken';
import { extractUserMiddleware } from './middleware/auth.js';

const JWT_SECRET = process.env.JWT_SECRET || 'construction_ledger_jwt_secret_key_2026';
const adminToken = jsonwebtoken.sign({ id: 'usr-admin-sync', username: 'admin_sync', role: 'admin' }, JWT_SECRET, { expiresIn: '1h' });

const app = express();
app.use(express.json());
app.use(extractUserMiddleware);
app.use('/api/sites', sitesRouter);
app.use('/api/suppliers', suppliersRouter);
app.use('/api/expenses', expensesRouter);
app.use('/api/payments', paymentsRouter);

let server;
const PORT = 5009;
const baseUrl = `http://localhost:${PORT}`;

async function runTests() {
  try {
    const { users } = await import('./db/schema.js');
    await db.insert(users).values({ id: 'usr-admin-sync', username: 'admin_sync', passwordHash: 'hash', name: 'Admin Sync', role: 'admin', active: true }).onConflictDoNothing();
  } catch (e) {}

  server = app.listen(PORT, async () => {
    console.log(`Test server running on port ${PORT}...`);
    try {
      const adminHeaders = { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
      };

      // Setup clean test site and supplier
      const testSiteId = `site-sync-${Date.now()}`;
      const testSuppId = `supp-sync-${Date.now()}`;
      const testSuppName = `Qasim Sync ${Date.now().toString().slice(-4)}`;

      await db.insert(sites).values({ id: testSiteId, name: 'Sync Test Site', code: 'STS' });
      await db.insert(suppliers).values({ id: testSuppId, name: testSuppName, category: 'Materials', openingBalance: '0.00' });

      // 1. Record site expense with party = testSuppName (Auto-resolves supplierId)
      const expRes = await fetch(`${baseUrl}/api/expenses`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          siteId: testSiteId,
          party: testSuppName,
          category: 'Cement',
          amount: 500000,
          paymentMode: 'credit'
        })
      });
      const expData = await expRes.json();
      assert(expRes.status === 201, `Failed to create expense: ${JSON.stringify(expData)}`);
      assert(expData.supplierId === testSuppId, `Expense supplierId should be auto-resolved to ${testSuppId}`);

      // Verify Supplier Ledger shows the 500k credit bill and Baqaya = 500,000
      const suppLedgerRes = await fetch(`${baseUrl}/api/suppliers/${testSuppId}/ledger`, { headers: adminHeaders });
      const suppLedger = await suppLedgerRes.json();
      assert(suppLedger.finalBaqaya === 500000, `Supplier Baqaya should be 500,000 (actual: ${suppLedger.finalBaqaya})`);
      assert(suppLedger.rows.length === 1, `Supplier ledger should have 1 row (actual: ${suppLedger.rows.length})`);
      assert(suppLedger.rows[0].remainingAmount === 500000, `Supplier row remaining should be 500,000`);

      // Verify Site Category Ledger shows 500k total cost and pending = 500,000
      const siteLedgerRes = await fetch(`${baseUrl}/api/sites/${testSiteId}/categories/Cement/ledger`, { headers: adminHeaders });
      const siteLedger = await siteLedgerRes.json();
      assert(siteLedger.totalCategoryCost === 500000, `Site category cost should be 500,000 (actual: ${siteLedger.totalCategoryCost})`);
      assert(siteLedger.categoryPendingPayment === 500000, `Site category pending should be 500,000 (actual: ${siteLedger.categoryPendingPayment})`);

      // 2. Clear payment directly from Site View
      const clearRes = await fetch(`${baseUrl}/api/payments`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          expenseId: expData.id,
          amount: 500000,
          paymentMethod: 'cash'
        })
      });
      const clearData = await clearRes.json();
      assert(clearRes.status === 201, `Failed to clear site expense payment: ${JSON.stringify(clearData)}`);
      assert(clearData.supplierId === testSuppId, `Clearance payment must have supplierId = ${testSuppId}`);

      // Verify BOTH Site and Supplier reflect 0 pending!
      const suppLedger2Res = await fetch(`${baseUrl}/api/suppliers/${testSuppId}/ledger`, { headers: adminHeaders });
      const suppLedger2 = await suppLedger2Res.json();
      assert(suppLedger2.finalBaqaya === 0, `Supplier Baqaya must be 0 after site clearance (actual: ${suppLedger2.finalBaqaya})`);
      assert(suppLedger2.rows[0].status === 'paid', `Supplier bill status must be 'paid'`);

      const siteLedger2Res = await fetch(`${baseUrl}/api/sites/${testSiteId}/categories/Cement/ledger`, { headers: adminHeaders });
      const siteLedger2 = await siteLedger2Res.json();
      assert(siteLedger2.categoryPendingPayment === 0, `Site category pending must be 0 after clearance (actual: ${siteLedger2.categoryPendingPayment})`);
      assert(siteLedger2.expenses[0].rowStatus === 'paid', `Site expense status must be 'paid'`);

      console.log('✓ DUAL-LEDGER SYNC TESTS PASSED 100%!');

      // Cleanup
      await db.delete(paymentAllocations).where(eq(paymentAllocations.expenseId, expData.id));
      await db.delete(payments).where(eq(payments.expenseId, expData.id));
      await db.delete(expenses).where(eq(expenses.id, expData.id));
      await db.delete(suppliers).where(eq(suppliers.id, testSuppId));
      await db.delete(sites).where(eq(sites.id, testSiteId));

      server.close();
      process.exit(0);
    } catch (err) {
      console.error('TEST ERROR:', err);
      if (server) server.close();
      process.exit(1);
    }
  });
}

runTests();
