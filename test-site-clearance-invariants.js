import assert from 'assert';
import { db } from './db/index.js';
import { sites, suppliers, expenses, payments, paymentAllocations, users } from './db/schema.js';
import { eq } from 'drizzle-orm';
import express from 'express';
import jsonwebtoken from 'jsonwebtoken';
import { extractUserMiddleware } from './middleware/auth.js';
import sitesRouter from './routes/sites.js';
import suppliersRouter from './routes/suppliers.js';
import expensesRouter from './routes/expenses.js';
import paymentsRouter from './routes/payments.js';

const JWT_SECRET = process.env.JWT_SECRET || 'construction_ledger_jwt_secret_key_2026';
const adminToken = jsonwebtoken.sign({ id: 'usr-admin-sc', username: 'admin_sc', role: 'admin' }, JWT_SECRET, { expiresIn: '1h' });

const app = express();
app.use(express.json());
app.use(extractUserMiddleware);
app.use('/api/sites', sitesRouter);
app.use('/api/suppliers', suppliersRouter);
app.use('/api/expenses', expensesRouter);
app.use('/api/payments', paymentsRouter);

let server;
const PORT = 5011;
const baseUrl = `http://localhost:${PORT}`;

async function runSiteClearanceTests() {
  try {
    await db.insert(users).values({ id: 'usr-admin-sc', username: 'admin_sc', passwordHash: 'hash', name: 'Admin SC', role: 'admin', active: true }).onConflictDoNothing();
  } catch (e) {}

  server = app.listen(PORT, async () => {
    console.log(`Site clearance invariant test server running on port ${PORT}...`);
    try {
      const adminHeaders = { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
      };

      const testSiteId = `site-sc-${Date.now()}`;
      const testSuppId = `supp-sc-${Date.now()}`;

      await db.insert(sites).values({ id: testSiteId, name: 'Site Clearance Invariant Test Site', code: 'SCITS' });
      await db.insert(suppliers).values({ id: testSuppId, name: 'ABC Cement Vendor', category: 'Cement', openingBalance: '0.00' });

      // 1. Create a site expense of Rs. 50,000
      const expRes = await fetch(`${baseUrl}/api/expenses`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          siteId: testSiteId,
          supplierId: testSuppId,
          category: 'Cement',
          amount: 50000,
          paymentMode: 'credit'
        })
      });
      const expData = await expRes.json();
      assert(expRes.status === 201, `Failed to create site expense: ${JSON.stringify(expData)}`);

      // 2. First Partial Payment of Rs. 20,000 via site_clearance (supplierId = NULL)
      const pay1Res = await fetch(`${baseUrl}/api/payments`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          paymentContext: 'site_clearance',
          siteId: testSiteId,
          expenseId: expData.id,
          supplierId: null,
          amount: 20000,
          paymentMethod: 'cash'
        })
      });
      const pay1Data = await pay1Res.json();
      assert(pay1Res.status === 201, `First partial payment failed: ${JSON.stringify(pay1Data)}`);
      assert(pay1Data.supplierId === null, `site_clearance payment.supplierId must be NULL`);
      assert(pay1Data.paymentContext === 'site_clearance', `paymentContext must be 'site_clearance'`);

      // Verify Site Ledger: Paid = 20,000, Pending = 30,000
      const siteLedger1Res = await fetch(`${baseUrl}/api/sites/${testSiteId}/categories/Cement/ledger`, { headers: adminHeaders });
      const siteLedger1 = await siteLedger1Res.json();
      assert(siteLedger1.expenses[0].rowPaid === 20000, `Site rowPaid should be 20,000 (actual: ${siteLedger1.expenses[0].rowPaid})`);
      assert(siteLedger1.expenses[0].rowPending === 30000, `Site rowPending should be 30,000 (actual: ${siteLedger1.expenses[0].rowPending})`);

      // 3. Second Payment of Rs. 30,000 via site_clearance
      const pay2Res = await fetch(`${baseUrl}/api/payments`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          paymentContext: 'site_clearance',
          siteId: testSiteId,
          expenseId: expData.id,
          supplierId: null,
          amount: 30000,
          paymentMethod: 'cash'
        })
      });
      const pay2Data = await pay2Res.json();
      assert(pay2Res.status === 201, `Second payment failed: ${JSON.stringify(pay2Data)}`);

      // Verify Site Ledger: Paid = 50,000, Pending = 0, Status = 'paid'
      const siteLedger2Res = await fetch(`${baseUrl}/api/sites/${testSiteId}/categories/Cement/ledger`, { headers: adminHeaders });
      const siteLedger2 = await siteLedger2Res.json();
      assert(siteLedger2.expenses[0].rowPaid === 50000, `Site rowPaid should be 50,000`);
      assert(siteLedger2.expenses[0].rowPending === 0, `Site rowPending should be 0`);
      assert(siteLedger2.expenses[0].rowStatus === 'paid', `Site rowStatus should be 'paid'`);

      // 4. Overpayment Attempt (Rs. 10,000 when pending = 0) -> Must return HTTP 400
      const overpayRes = await fetch(`${baseUrl}/api/payments`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          paymentContext: 'site_clearance',
          siteId: testSiteId,
          expenseId: expData.id,
          supplierId: null,
          amount: 10000,
          paymentMethod: 'cash'
        })
      });
      assert(overpayRes.status === 400, `Overpayment attempt must be rejected with HTTP 400 (actual: ${overpayRes.status})`);

      // 5. Verify Payments History contains both payments
      const paysRes = await fetch(`${baseUrl}/api/payments?siteId=${testSiteId}`, { headers: adminHeaders });
      const paysList = await paysRes.json();
      assert(paysList.length === 2, `Payments history for site should contain 2 payments (actual: ${paysList.length})`);

      // 6. Verify Supplier Khata remains untouched (since payments were site_clearance with supplierId = null)
      const suppLedgerRes = await fetch(`${baseUrl}/api/suppliers/${testSuppId}/ledger`, { headers: adminHeaders });
      const suppLedger = await suppLedgerRes.json();
      assert(suppLedger.totalCredit === 0, `Supplier Khata totalCredit must be 0 (actual: ${suppLedger.totalCredit})`);

      console.log('✓ SITE CLEARANCE INVARIANT & PARTIAL PAYMENT TESTS PASSED 100%!');

      // Cleanup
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

runSiteClearanceTests();
