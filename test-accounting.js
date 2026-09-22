import { db, pool } from './db/index.js';
import { sites, suppliers, expenses, payments, paymentAllocations } from './db/schema.js';
import { eq, inArray } from 'drizzle-orm';

const BASE_URL = 'http://localhost:3001/api';

async function runTests() {
  console.log('=== STARTING SITE LEDGER / KHATA DECOUPLING VERIFICATION TESTS ===\n');

  // 1. Get Admin & Manager Tokens
  const adminLogin = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' })
  }).then(r => r.json());

  const adminToken = adminLogin.token;

  const managerLogin = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'boss', password: 'boss123' })
  }).then(r => r.json());

  const managerToken = managerLogin.token;

  if (!adminToken || !managerToken) {
    throw new Error('Failed to obtain auth tokens for testing.');
  }

  // Fixture: Test Site
  const testSiteId = `site-decouple-${Date.now()}`;
  await fetch(`${BASE_URL}/sites`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({ id: testSiteId, name: 'Decoupling Test Site', location: 'Islamabad' })
  });
  console.log(`✓ Fixture created: Site '${testSiteId}'`);

  // -------------------------------------------------------------
  // TEST 1: Granular Site Expense Creation (Quantity = 100, Unit Rate = 500 -> Total = 50,000)
  // Free-text Party: "ABC Cement Supplier" (No Khata created)
  // -------------------------------------------------------------
  const exp1Res = await fetch(`${BASE_URL}/expenses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      siteId: testSiteId,
      party: 'ABC Cement Supplier',
      category: 'Cement',
      particulars: '500 bags OPC Cement',
      quantity: '100',
      unit: 'Bags',
      unitRate: 500,
      paymentMode: 'credit',
      date: '2026-09-10'
    })
  });
  const exp1 = await exp1Res.json();
  if (!exp1Res.ok) throw new Error(`TEST 1 Failed: ${JSON.stringify(exp1)}`);
  if (exp1.amount !== 50000) throw new Error(`TEST 1 Failed: Amount is ${exp1.amount}, expected 50000`);
  if (exp1.party !== 'ABC Cement Supplier') throw new Error(`TEST 1 Failed: Party is ${exp1.party}`);
  console.log('✓ TEST 1 PASSED: Granular expense created (Qty 100 × 500 = 50,000; Party = "ABC Cement Supplier")');

  // -------------------------------------------------------------
  // TEST 2: Lump-Sum Site Expense Creation (No Qty/Rate, Amount = 30,000)
  // -------------------------------------------------------------
  const exp2Res = await fetch(`${BASE_URL}/expenses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      siteId: testSiteId,
      party: 'XYZ Sand Supplier',
      category: 'Cement',
      particulars: 'Sand delivery lump sum',
      amount: 30000,
      paymentMode: 'credit',
      date: '2026-09-12'
    })
  });
  const exp2 = await exp2Res.json();
  if (!exp2Res.ok) throw new Error(`TEST 2 Failed: ${JSON.stringify(exp2)}`);
  if (exp2.amount !== 30000) throw new Error(`TEST 2 Failed: Lump-sum amount is ${exp2.amount}`);
  console.log('✓ TEST 2 PASSED: Lump-sum expense created (Amount = 30,000)');

  // -------------------------------------------------------------
  // TEST 3: Invalid Granular Expense Rejection (Quantity provided without Unit Rate)
  // -------------------------------------------------------------
  const expInvalidRes = await fetch(`${BASE_URL}/expenses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      siteId: testSiteId,
      party: 'Invalid Supplier',
      category: 'Cement',
      quantity: '100',
      paymentMode: 'credit'
    })
  });
  if (expInvalidRes.status !== 400) throw new Error(`TEST 3 Failed: Invalid granular entry gave status ${expInvalidRes.status}`);
  console.log('✓ TEST 3 PASSED: Quantity without Unit Rate correctly rejected with HTTP 400');

  // -------------------------------------------------------------
  // TEST 4: First Direct Partial Clearance (Clear 25,000 against 50,000 Expense #1)
  // -------------------------------------------------------------
  const clear1Res = await fetch(`${BASE_URL}/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      expenseId: exp1.id,
      siteId: testSiteId,
      amount: 25000,
      paymentMethod: 'cash',
      date: '2026-09-15',
      remarks: 'First partial clearance'
    })
  });
  const clear1 = await clear1Res.json();
  if (!clear1Res.ok) throw new Error(`TEST 4 Failed: ${JSON.stringify(clear1)}`);
  if (clear1.supplierId !== null && clear1.supplierId !== undefined) throw new Error(`TEST 4 Failed: supplierId should be null for direct Site clearance`);

  // Verify Category Ledger row status
  let ledger1 = await fetch(`${BASE_URL}/sites/${testSiteId}/categories/Cement/ledger`).then(r => r.json());
  let row1 = ledger1.expenses.find(e => e.id === exp1.id);
  if (row1.rowPaid !== 25000 || row1.rowPending !== 25000 || row1.rowStatus !== 'partial') {
    throw new Error(`TEST 4 Failed: rowPaid=${row1.rowPaid}, rowPending=${row1.rowPending}, status=${row1.rowStatus}`);
  }
  console.log('✓ TEST 4 PASSED: First clearance of 25,000 (Paid = 25,000, Pending = 25,000, Status = Partial)');

  // -------------------------------------------------------------
  // TEST 5: Second Direct Complete Clearance (Clear remaining 25,000 against Expense #1)
  // -------------------------------------------------------------
  const clear2Res = await fetch(`${BASE_URL}/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      expenseId: exp1.id,
      siteId: testSiteId,
      amount: 25000,
      paymentMethod: 'cash',
      date: '2026-09-18',
      remarks: 'Final clearance'
    })
  });
  if (!clear2Res.ok) throw new Error(`TEST 5 Failed: ${await clear2Res.text()}`);

  ledger1 = await fetch(`${BASE_URL}/sites/${testSiteId}/categories/Cement/ledger`).then(r => r.json());
  row1 = ledger1.expenses.find(e => e.id === exp1.id);
  if (row1.rowPaid !== 50000 || row1.rowPending !== 0 || row1.rowStatus !== 'paid') {
    throw new Error(`TEST 5 Failed: rowPaid=${row1.rowPaid}, rowPending=${row1.rowPending}, status=${row1.rowStatus}`);
  }
  // Verify fully paid expense STILL VISIBLE in Category Ledger!
  if (!row1) throw new Error('TEST 5 Failed: Fully paid expense disappeared from Category Ledger!');
  console.log('✓ TEST 5 PASSED: Second clearance of 25,000 (Paid = 50,000, Pending = 0, Status = Paid, Expense STILL Visible)');

  // -------------------------------------------------------------
  // TEST 6: Overpayment Protection (Attempt to pay 1,000 when Pending = 0)
  // -------------------------------------------------------------
  const overpayRes = await fetch(`${BASE_URL}/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      expenseId: exp1.id,
      siteId: testSiteId,
      amount: 1000,
      paymentMethod: 'cash'
    })
  });
  if (overpayRes.status !== 400) throw new Error(`TEST 6 Failed: Overpayment gave status ${overpayRes.status}`);
  const overpayErr = await overpayRes.json();
  console.log(`✓ TEST 6 PASSED: Overpayment correctly rejected with HTTP 400: "${overpayErr.error}"`);

  // -------------------------------------------------------------
  // TEST 7: Khata Independence (Create Khata party with same name "ABC Cement Supplier")
  // Verify Site expense & payments DO NOT alter Khata balance
  // -------------------------------------------------------------
  const khataRes = await fetch(`${BASE_URL}/suppliers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      name: 'ABC Cement Supplier',
      category: 'Cement',
      openingBalance: 0
    })
  }).then(r => r.json());

  const khataLedger = await fetch(`${BASE_URL}/suppliers/${khataRes.id}/ledger`).then(r => r.json());
  if (khataLedger.finalBaqaya !== 0 || khataLedger.rows.length !== 0) {
    throw new Error(`TEST 7 Failed: Khata balance was contaminated! Baqaya: ${khataLedger.finalBaqaya}, Rows: ${khataLedger.rows.length}`);
  }
  console.log('✓ TEST 7 PASSED: Khata remains 100% independent (Khata balance = 0, 0 rows)');

  // -------------------------------------------------------------
  // TEST 8: Centralized Payments Register Inspection
  // Verify clearances appear in central payments register with supplierId = null
  // -------------------------------------------------------------
  const allPays = await fetch(`${BASE_URL}/payments?siteId=${testSiteId}`).then(r => r.json());
  if (allPays.length !== 2) throw new Error(`TEST 8 Failed: Expected 2 payments for test site, found ${allPays.length}`);
  if (allPays[0].supplierId !== null && allPays[0].supplierId !== undefined) {
    throw new Error(`TEST 8 Failed: Payment in central register has supplierId = ${allPays[0].supplierId}`);
  }
  console.log('✓ TEST 8 PASSED: Centralized Payments shows site clearances exactly twice with supplierId = NULL');

  // -------------------------------------------------------------
  // TEST 9: Manager RBAC Verification
  // Manager attempts to clear payment or create expense -> 403 Forbidden
  // -------------------------------------------------------------
  const mgrExpRes = await fetch(`${BASE_URL}/expenses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${managerToken}` },
    body: JSON.stringify({ siteId: testSiteId, amount: 1000, category: 'Cement' })
  });
  if (mgrExpRes.status !== 403) throw new Error(`TEST 9 Failed: Manager expense creation gave status ${mgrExpRes.status}`);

  const mgrPayRes = await fetch(`${BASE_URL}/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${managerToken}` },
    body: JSON.stringify({ expenseId: exp2.id, amount: 1000 })
  });
  if (mgrPayRes.status !== 403) throw new Error(`TEST 9 Failed: Manager payment clearance gave status ${mgrPayRes.status}`);
  console.log('✓ TEST 9 PASSED: Manager role strictly received 403 Forbidden on write endpoints');

  // Cleanup test fixtures
  await db.delete(payments).where(eq(payments.siteId, testSiteId));
  await db.delete(expenses).where(eq(expenses.siteId, testSiteId));
  await db.delete(suppliers).where(eq(suppliers.id, khataRes.id));
  await db.delete(sites).where(eq(sites.id, testSiteId));

  console.log('\n==================================================');
  console.log('ALL SITE LEDGER / KHATA DECOUPLING TESTS PASSED CLEANLY!');
  console.log('==================================================\n');
}

runTests().catch(err => {
  console.error('\n❌ TEST FAILED:', err);
  process.exit(1);
}).finally(() => {
  pool.end();
});
