import assert from 'assert';
import { db } from './db/index.js';
import { sites, suppliers, expenses, payments, banks, supplyProjects, supplyItems, bankLedgerEntries, users } from './db/schema.js';
import { eq } from 'drizzle-orm';
import express from 'express';
import jsonwebtoken from 'jsonwebtoken';
import { extractUserMiddleware } from './middleware/auth.js';
import banksRouter from './routes/banks.js';
import supplyProjectsRouter from './routes/supply-projects.js';
import paymentsRouter from './routes/payments.js';

const JWT_SECRET = process.env.JWT_SECRET || 'construction_ledger_jwt_secret_key_2026';
const adminToken = jsonwebtoken.sign({ id: 'usr-admin-fin', username: 'admin_fin', role: 'admin' }, JWT_SECRET, { expiresIn: '1h' });

const app = express();
app.use(express.json());
app.use(extractUserMiddleware);
app.use('/api/banks', banksRouter);
app.use('/api/supply-projects', supplyProjectsRouter);
app.use('/api/payments', paymentsRouter);

let server;
const PORT = 5022;
const baseUrl = `http://localhost:${PORT}`;

async function runFinancialModuleTests() {
  try {
    await db.insert(users).values({ id: 'usr-admin-fin', username: 'admin_fin', passwordHash: 'hash', name: 'Admin Fin', role: 'admin', active: true }).onConflictDoNothing();
  } catch (e) {}

  server = app.listen(PORT, async () => {
    console.log(`Financial modules test server running on port ${PORT}...`);
    try {
      const adminHeaders = { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
      };

      // TEST 1: Bank Opening Balance & Immutable Lock
      const testBankId = `bank-test-${Date.now()}`;
      const bankRes = await fetch(`${baseUrl}/api/banks`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          id: testBankId,
          bankName: 'HBL Test Account',
          accountTitle: 'Al-Rehman Developers',
          accountNumber: 'PK99HBL0001234567'
        })
      });
      assert(bankRes.status === 201, `Failed to create test bank account`);

      // Verify uninitialized status (opening balance is null)
      const ledger1Res = await fetch(`${baseUrl}/api/banks/${testBankId}/ledger`, { headers: adminHeaders });
      const ledger1 = await ledger1Res.json();
      assert(ledger1.bank.openingBalance === null, `Uninitialized bank opening balance must be null`);
      assert(ledger1.bank.currentBalance === null, `Uninitialized bank running balance must be null`);

      // Establish Opening Balance = Rs. 2,000,000 on 2026-09-01
      const openRes = await fetch(`${baseUrl}/api/banks/${testBankId}/opening-balance`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ amount: 2000000, date: '2026-09-01' })
      });
      assert(openRes.status === 200, `Setting opening balance failed`);

      // Attempt second opening balance edit -> Must return HTTP 400
      const open2Res = await fetch(`${baseUrl}/api/banks/${testBankId}/opening-balance`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ amount: 3000000, date: '2026-09-01' })
      });
      assert(open2Res.status === 400, `Second opening balance edit must be rejected with HTTP 400`);

      // TEST 2: Manual Bank Entries
      const manualRes = await fetch(`${baseUrl}/api/banks/${testBankId}/manual-entry`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          entryType: 'incoming',
          partyName: 'External Investor XYZ',
          particulars: 'Capital Deposit',
          amount: 500000,
          date: '2026-09-05',
          referenceNo: 'DEP-991'
        })
      });
      assert(manualRes.status === 201, `Adding manual bank entry failed`);

      // Verify Bank Ledger Balance = 2,000,000 + 500,000 = 2,500,000
      const ledger2Res = await fetch(`${baseUrl}/api/banks/${testBankId}/ledger`, { headers: adminHeaders });
      const ledger2 = await ledger2Res.json();
      assert(ledger2.bank.currentBalance === 2500000, `Calculated bank balance should be 2,500,000 (actual: ${ledger2.bank.currentBalance})`);

      // TEST 3: Services & Supply Module
      const testProjId = `sp-test-${Date.now()}`;
      const projRes = await fetch(`${baseUrl}/api/supply-projects`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          id: testProjId,
          name: 'Al-Madina Commercial Supply Project',
          code: 'SP-ADM-01',
          location: 'F-8 Islamabad'
        })
      });
      assert(projRes.status === 201, `Creating supply project failed`);

      // Add Rate-Based Billing Item: 100 Bags Cement @ Rs. 1,500 = Rs. 150,000
      const item1Res = await fetch(`${baseUrl}/api/supply-projects/${testProjId}/items`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          description: 'Cement Supply',
          quantity: 100,
          unit: 'Bags',
          unitRate: 1500,
          date: '2026-09-04'
        })
      });
      assert(item1Res.status === 201, `Adding rate-based item failed`);
      const item1 = await item1Res.json();
      assert(item1.amount === 150000, `Rate item amount should be 150,000`);

      // Add Lump-Sum Billing Item: Transport & Machinery = Rs. 50,000
      const item2Res = await fetch(`${baseUrl}/api/supply-projects/${testProjId}/items`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          description: 'Machinery Service',
          amount: 50000,
          date: '2026-09-04'
        })
      });
      assert(item2Res.status === 201, `Adding lump-sum item failed`);

      // Verify Supply Project Aggregations: Total Billed = 200,000, Received = 0, Pending = 200,000
      const projGet1 = await (await fetch(`${baseUrl}/api/supply-projects/${testProjId}`, { headers: adminHeaders })).json();
      assert(projGet1.totalBilled === 200000, `Total billed should be 200,000`);
      assert(projGet1.pendingReceipt === 200000, `Pending receipt should be 200,000`);

      // Record Receipt #1: Partial payment of Rs. 100,000 into Bank Account
      const rec1Res = await fetch(`${baseUrl}/api/payments`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          paymentContext: 'supply_receipt',
          supplyProjectId: testProjId,
          amount: 100000,
          paymentMethod: 'bank',
          bankAccountId: testBankId,
          date: '2026-09-06',
          referenceNo: 'REC-001'
        })
      });
      assert(rec1Res.status === 201, `Recording supply receipt failed`);

      // Verify Supply Project Pending = 100,000
      const projGet2 = await (await fetch(`${baseUrl}/api/supply-projects/${testProjId}`, { headers: adminHeaders })).json();
      assert(projGet2.totalReceived === 100000, `Total received should be 100,000`);
      assert(projGet2.pendingReceipt === 100000, `Pending receipt should be 100,000`);

      // Over-receipt Attempt (Rs. 150,000 when pending = 100,000) -> Must return HTTP 400
      const overRecRes = await fetch(`${baseUrl}/api/payments`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          paymentContext: 'supply_receipt',
          supplyProjectId: testProjId,
          amount: 150000,
          paymentMethod: 'cash',
          date: '2026-09-06'
        })
      });
      assert(overRecRes.status === 400, `Over-receipt attempt must be rejected with HTTP 400`);

      // Verify Bank Ledger updated dynamically with incoming receipt:
      // Opening (2,000,000) + Manual (500,000) + Supply Receipt (100,000) = 2,600,000
      const ledger3Res = await fetch(`${baseUrl}/api/banks/${testBankId}/ledger`, { headers: adminHeaders });
      const ledger3 = await ledger3Res.json();
      assert(ledger3.bank.currentBalance === 2600000, `Bank ledger balance after receipt should be 2,600,000 (actual: ${ledger3.bank.currentBalance})`);

      // Verify project deletion protection
      const delProjRes = await fetch(`${baseUrl}/api/supply-projects/${testProjId}`, {
        method: 'DELETE',
        headers: adminHeaders
      });
      assert(delProjRes.status === 400, `Project with financial records must reject hard deletion`);

      console.log('✓ FINANCIAL MODULES & BANK LEDGER INTEGRATION TESTS PASSED 100%!');

      // Cleanup
      await db.delete(payments).where(eq(payments.supplyProjectId, testProjId));
      await db.delete(supplyItems).where(eq(supplyItems.projectId, testProjId));
      await db.delete(supplyProjects).where(eq(supplyProjects.id, testProjId));
      await db.delete(bankLedgerEntries).where(eq(bankLedgerEntries.bankAccountId, testBankId));
      await db.delete(banks).where(eq(banks.id, testBankId));

      server.close();
      process.exit(0);
    } catch (err) {
      console.error('TEST ERROR:', err);
      if (server) server.close();
      process.exit(1);
    }
  });
}

runFinancialModuleTests();
