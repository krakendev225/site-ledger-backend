import express from 'express';
import http from 'http';
import { db, pool } from './db/index.js';
import { sites, suppliers, expenses, payments, paymentAllocations, users } from './db/schema.js';
import { eq, inArray } from 'drizzle-orm';
import expensesRouter from './routes/expenses.js';
import paymentsRouter from './routes/payments.js';
import sitesRouter from './routes/sites.js';
import suppliersRouter from './routes/suppliers.js';
import reportsRouter from './routes/reports.js';
import { extractUserMiddleware } from './middleware/auth.js';
import jsonwebtoken from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'construction_ledger_jwt_secret_key_2026';

// Helper to generate JWT tokens
function makeToken(payload) {
  return jsonwebtoken.sign(payload, JWT_SECRET, { expiresIn: '1h' });
}

const adminToken = makeToken({ id: 'usr-admin-test', username: 'admin_test', role: 'admin' });
const managerToken = makeToken({ id: 'usr-manager-test', username: 'manager_test', role: 'manager' });

async function runHardeningAudit() {
  console.log('\n==================================================');
  console.log('  STARTING PHASE B HARDENING AUDIT VERIFICATION  ');
  console.log('==================================================\n');

  // Setup test user records in DB if not existing
  try {
    await db.insert(users).values([
      { id: 'usr-admin-test', username: 'admin_test', passwordHash: 'hash', name: 'Admin Test', role: 'admin', active: true },
      { id: 'usr-manager-test', username: 'manager_test', passwordHash: 'hash', name: 'Manager Test', role: 'manager', active: true }
    ]).onConflictDoNothing();
  } catch (err) {
    // Ignore if exists
  }

  // Setup Express server on random free port
  const app = express();
  app.use(express.json());
  app.use(extractUserMiddleware);
  app.use('/api/expenses', expensesRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/sites', sitesRouter);
  app.use('/api/suppliers', suppliersRouter);
  app.use('/api/reports', reportsRouter);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;

  const adminHeaders = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${adminToken}`
  };
  const managerHeaders = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${managerToken}`
  };

  let testFailures = 0;

  function assert(condition, message) {
    if (!condition) {
      console.error(`❌ FAIL: ${message}`);
      testFailures++;
      throw new Error(message);
    } else {
      console.log(`✓ PASS: ${message}`);
    }
  }

  try {
    // -------------------------------------------------------------
    // 1. LEGACY DATA PRESERVATION
    // -------------------------------------------------------------
    console.log('\n--- AREA 1: LEGACY DATA PRESERVATION ---');
    const legacySupplierId = `supp-legacy-${Date.now()}`;
    const legacySiteId = `site-legacy-${Date.now()}`;

    await db.insert(suppliers).values({ id: legacySupplierId, name: 'Legacy Supplier Co', category: 'Cement' });
    await db.insert(sites).values({ id: legacySiteId, name: 'Legacy Site A', location: 'City' });

    // Existing supplier expense (legacy)
    const legacyExpId = `exp-legacy-${Date.now()}`;
    await db.insert(expenses).values({
      id: legacyExpId,
      siteId: legacySiteId,
      supplierId: legacySupplierId,
      party: 'Legacy Supplier Co',
      date: new Date().toISOString().split('T')[0],
      amount: '100000',
      category: 'Cement',
      paymentMode: 'credit'
    });

    // Existing supplier payment (legacy)
    const legacyPayId = `pay-legacy-${Date.now()}`;
    await db.insert(payments).values({
      id: legacyPayId,
      supplierId: legacySupplierId,
      siteId: legacySiteId,
      expenseId: legacyExpId,
      date: new Date().toISOString().split('T')[0],
      amount: '40000',
      paymentMethod: 'cash'
    });

    // Check supplier balance before new Site operations
    const suppRes1 = await fetch(`${baseUrl}/api/suppliers`, { headers: adminHeaders });
    const suppList1 = await suppRes1.json();
    const suppData1 = suppList1.find(s => s.id === legacySupplierId);
    const initialBalance = suppData1.currentBaqaya; // Balance should reflect 100k credit - 40k paid = 60k net balance

    // Now create a NEW Site expense (supplier_id = NULL) & direct clearance (supplier_id = NULL)
    const newSiteExpRes = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        siteId: legacySiteId,
        party: 'Direct Site Vendor',
        category: 'Labor',
        amount: 50000
      })
    });
    const newSiteExp = await newSiteExpRes.json();
    assert(newSiteExpRes.status === 201 && newSiteExp.supplierId === null, 'New Site expense created with supplier_id = NULL');

    const newClearanceRes = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        expenseId: newSiteExp.id,
        amount: 20000
      })
    });
    const newClearance = await newClearanceRes.json();
    assert(newClearanceRes.status === 201 && newClearance.supplierId === null, 'New direct clearance created with supplier_id = NULL');

    // Check legacy supplier balance again
    const suppRes2 = await fetch(`${baseUrl}/api/suppliers`, { headers: adminHeaders });
    const suppList2 = await suppRes2.json();
    const suppData2 = suppList2.find(s => s.id === legacySupplierId);
    assert(suppData2.currentBaqaya === initialBalance, `Legacy supplier balance unchanged after direct Site operations (${suppData2.currentBaqaya} === ${initialBalance})`);

    // -------------------------------------------------------------
    // 2. PAYMENT CONTEXT INTEGRITY
    // -------------------------------------------------------------
    console.log('\n--- AREA 2: PAYMENT CONTEXT INTEGRITY ---');
    const siteBId = `site-b-${Date.now()}`;
    await db.insert(sites).values({ id: siteBId, name: 'Site B', location: 'Location B' });

    // 2A: expenseId belonging to Site A + siteId Site B -> HTTP 400
    const res2A = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        expenseId: newSiteExp.id, // belongs to legacySiteId
        siteId: siteBId, // wrong site
        amount: 5000
      })
    });
    assert(res2A.status === 400, 'Rejects expenseId site mismatch (Site A vs Site B) with HTTP 400');

    // 2B: Direct clearance with supplierId != NULL (for a direct site expense) -> HTTP 400
    const res2B = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        expenseId: newSiteExp.id,
        supplierId: legacySupplierId, // Trying to attach supplierId to direct site clearance
        amount: 5000
      })
    });
    assert(res2B.status === 400, 'Rejects direct site expense clearance with supplierId != NULL with HTTP 400');

    // 2C: expenseId NULL + supplierId NULL + siteId NULL -> HTTP 400
    const res2C = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        amount: 5000
      })
    });
    assert(res2C.status === 400, 'Rejects payment without expenseId or supplierId with HTTP 400');

    // 2D: Non-existent expenseId -> HTTP 400
    const res2D = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        expenseId: 'non-existent-exp-9999',
        amount: 5000
      })
    });
    assert(res2D.status === 400, 'Rejects non-existent expenseId with HTTP 400');

    // 2E: Correct siteId matching expense.siteId -> HTTP 201
    const res2E = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        expenseId: newSiteExp.id,
        siteId: legacySiteId,
        amount: 5000
      })
    });
    assert(res2E.status === 201, 'Accepts payment when siteId matches expense siteId');

    // -------------------------------------------------------------
    // 3. CATEGORY TOTALS
    // -------------------------------------------------------------
    console.log('\n--- AREA 3: CATEGORY TOTALS ---');
    const catSiteId = `site-cat-${Date.now()}`;
    await db.insert(sites).values({ id: catSiteId, name: 'Category Test Site', location: 'Location C' });

    const catA = `CatA-${Date.now()}`;
    const catB = `CatB-${Date.now()}`;

    // Add 2 expenses in Cat A: 40k and 60k (Total = 100k)
    const expCatA1Res = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ siteId: catSiteId, category: catA, party: 'Party A1', amount: 40000 })
    });
    const expCatA1 = await expCatA1Res.json();

    const expCatA2Res = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ siteId: catSiteId, category: catA, party: 'Party A2', amount: 60000 })
    });
    const expCatA2 = await expCatA2Res.json();

    // Add 1 direct payment in Cat A against expCatA1: 25k
    await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ expenseId: expCatA1.id, amount: 25000 })
    });

    // Add 1 expense in Cat B: 30k
    await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ siteId: catSiteId, category: catB, party: 'Party B1', amount: 30000 })
    });

    // Check Category Ledger for Cat A
    const catARes = await fetch(`${baseUrl}/api/sites/${catSiteId}/categories/${encodeURIComponent(catA)}/ledger`, { headers: adminHeaders });
    const catAData = await catARes.json();
    assert(catAData.totalCategoryCost === 100000, `Category A total is 100,000 (actual: ${catAData.totalCategoryCost})`);
    assert(catAData.categoryPaidAmount === 25000, `Category A paid is 25,000 (actual: ${catAData.categoryPaidAmount})`);
    assert(catAData.categoryPendingPayment === 75000, `Category A pending is 75,000 (actual: ${catAData.categoryPendingPayment})`);

    // Check Category Ledger for Cat B
    const catBRes = await fetch(`${baseUrl}/api/sites/${catSiteId}/categories/${encodeURIComponent(catB)}/ledger`, { headers: adminHeaders });
    const catBData = await catBRes.json();
    assert(catBData.totalCategoryCost === 30000, `Category B total is 30,000 (actual: ${catBData.totalCategoryCost})`);
    assert(catBData.categoryPaidAmount === 0, `Category B paid is 0 (actual: ${catBData.categoryPaidAmount})`);
    assert(catBData.categoryPendingPayment === 30000, `Category B pending is 30,000 (actual: ${catBData.categoryPendingPayment})`);

    // -------------------------------------------------------------
    // 4. CONCURRENCY
    // -------------------------------------------------------------
    console.log('\n--- AREA 4: CONCURRENCY ---');
    const concExpRes = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ siteId: catSiteId, category: catA, party: 'Concurrency Vendor', amount: 50000 })
    });
    const concExp = await concExpRes.json();

    // Fire 2 concurrent clearance requests of 30,000 each against the 50,000 expense
    const p1 = fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ expenseId: concExp.id, amount: 30000 })
    });
    const p2 = fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ expenseId: concExp.id, amount: 30000 })
    });

    const [resConc1, resConc2] = await Promise.all([p1, p2]);
    const status1 = resConc1.status;
    const status2 = resConc2.status;

    // One should succeed (201) and one should fail with 400 (exceeds remaining 20,000 pending balance)
    assert((status1 === 201 && status2 === 400) || (status1 === 400 && status2 === 201), `Concurrency protection: exactly one request succeeded (${status1}, ${status2})`);

    // Check total paid in DB for concExp.id
    const concPayments = await db.select().from(payments).where(eq(payments.expenseId, concExp.id));
    const totalConcPaid = concPayments.reduce((sum, p) => sum + Number(p.amount), 0);
    assert(totalConcPaid <= 50000, `Total paid (${totalConcPaid}) is <= expense amount 50,000`);

    // -------------------------------------------------------------
    // 5. REPORTS
    // -------------------------------------------------------------
    console.log('\n--- AREA 5: REPORTS ---');
    const repExpRes = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ siteId: catSiteId, category: 'Hardware', party: 'Report Vendor', amount: 50000 })
    });
    const repExp = await repExpRes.json();

    const repPayRes = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ expenseId: repExp.id, amount: 25000, paymentMethod: 'cash' })
    });
    const repPay = await repPayRes.json();

    const rokarRes = await fetch(`${baseUrl}/api/reports/rokar`, { headers: adminHeaders });
    assert(rokarRes.status === 200, 'Rokar cash/bank report endpoint returns 200 OK');
    const rokarData = await rokarRes.json();
    assert(Array.isArray(rokarData.items), 'Rokar report returns items array');

    const rokarItem = rokarData.items.find(i => i.id === repPay.id);
    assert(rokarItem && rokarItem.amount === 25000 && rokarItem.party === 'Report Vendor', 'Direct Site clearance appears accurately in Rokar outflow report with correct party');

    const summaryRes = await fetch(`${baseUrl}/api/reports/summary`, { headers: adminHeaders });
    assert(summaryRes.status === 200, 'Summary report endpoint returns 200 OK');
    const summaryData = await summaryRes.json();
    assert(summaryData.totalDevelopmentCost > 0 && summaryData.totalOutflow > 0, 'Summary report correctly incorporates direct site expenses and outflows');

    // -------------------------------------------------------------
    // 6. CENTRAL PAYMENTS
    // -------------------------------------------------------------
    console.log('\n--- AREA 6: CENTRAL PAYMENTS ---');
    const allPayRes = await fetch(`${baseUrl}/api/payments`, { headers: adminHeaders });
    const allPayData = await allPayRes.json();
    assert(Array.isArray(allPayData), 'GET /api/payments returns array');

    // Find direct clearance payment for repExp
    const repPayRecords = allPayData.filter(p => p.expenseId === repExp.id);
    assert(repPayRecords.length === 1, `Direct site payment appears EXACTLY ONCE (found ${repPayRecords.length})`);
    const pRec = repPayRecords[0];
    assert(pRec.id && pRec.siteName && pRec.expenseId && pRec.partyCategory && pRec.partyName && pRec.amount === 25000 && pRec.paymentMethod && pRec.date, 'Payment record retains all required metadata fields');

    // Verify ZERO payment_allocations rows for this direct clearance payment
    const allocs = await db.select().from(paymentAllocations).where(eq(paymentAllocations.paymentId, pRec.id));
    assert(allocs.length === 0, `Zero payment_allocations rows generated for direct site clearance (found ${allocs.length})`);

    // -------------------------------------------------------------
    // 7. DATABASE MIGRATION & POSTGRESQL INSPECTION
    // -------------------------------------------------------------
    console.log('\n--- AREA 7: DATABASE MIGRATION & POSTGRESQL INSPECTION ---');

    // Inspect columns of expenses & payments from PostgreSQL information_schema
    const expColsRes = await pool.query(`
      SELECT column_name, is_nullable, data_type 
      FROM information_schema.columns 
      WHERE table_name = 'expenses'
    `);
    const expCols = expColsRes.rows;

    const suppIdCol = expCols.find(c => c.column_name === 'supplier_id');
    const partyCol = expCols.find(c => c.column_name === 'party');
    const unitRateCol = expCols.find(c => c.column_name === 'unit_rate');

    assert(suppIdCol && suppIdCol.is_nullable === 'YES', 'expenses.supplier_id IS NULLABLE in PostgreSQL schema');
    assert(partyCol !== undefined, 'expenses.party column exists in PostgreSQL schema');
    assert(unitRateCol !== undefined, 'expenses.unit_rate column exists in PostgreSQL schema');

    const payColsRes = await pool.query(`
      SELECT column_name, is_nullable 
      FROM information_schema.columns 
      WHERE table_name = 'payments'
    `);
    const paySuppIdCol = payColsRes.rows.find(c => c.column_name === 'supplier_id');
    assert(paySuppIdCol && paySuppIdCol.is_nullable === 'YES', 'payments.supplier_id IS NULLABLE in PostgreSQL schema');

    // Inspect SQL definitions of v_site_summary and v_supplier_balance
    const viewRes = await pool.query(`
      SELECT table_name, view_definition 
      FROM information_schema.views 
      WHERE table_name IN ('v_site_summary', 'v_supplier_balance')
    `);
    const siteSummaryView = viewRes.rows.find(v => v.table_name === 'v_site_summary');
    const suppBalView = viewRes.rows.find(v => v.table_name === 'v_supplier_balance');

    assert(siteSummaryView && siteSummaryView.view_definition.includes('supplier_id IS NULL'), 'v_site_summary view definition filters direct site clearances (supplier_id IS NULL)');
    assert(suppBalView && suppBalView.view_definition.includes('supplier_id IS NOT NULL'), 'v_supplier_balance view definition filters Khata transactions (supplier_id IS NOT NULL)');

    // -------------------------------------------------------------
    // 8. GRANULAR VALIDATION
    // -------------------------------------------------------------
    console.log('\n--- AREA 8: GRANULAR VALIDATION ---');
    const gSiteId = catSiteId;

    // Quantity only -> 400
    const gRes1 = await fetch(`${baseUrl}/api/expenses`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ siteId: gSiteId, quantity: 100 }) });
    assert(gRes1.status === 400, 'Rejects Quantity only with HTTP 400');

    // Unit Rate only -> 400
    const gRes2 = await fetch(`${baseUrl}/api/expenses`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ siteId: gSiteId, unitRate: 500 }) });
    assert(gRes2.status === 400, 'Rejects Unit Rate only with HTTP 400');

    // Quantity = 0 -> 400
    const gRes3 = await fetch(`${baseUrl}/api/expenses`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ siteId: gSiteId, quantity: 0, unitRate: 500 }) });
    assert(gRes3.status === 400, 'Rejects Quantity = 0 with HTTP 400');

    // Unit Rate = 0 -> 400
    const gRes4 = await fetch(`${baseUrl}/api/expenses`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ siteId: gSiteId, quantity: 100, unitRate: 0 }) });
    assert(gRes4.status === 400, 'Rejects Unit Rate = 0 with HTTP 400');

    // Negative Quantity -> 400
    const gRes5 = await fetch(`${baseUrl}/api/expenses`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ siteId: gSiteId, quantity: -10, unitRate: 500 }) });
    assert(gRes5.status === 400, 'Rejects Negative Quantity with HTTP 400');

    // Negative Unit Rate -> 400
    const gRes6 = await fetch(`${baseUrl}/api/expenses`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ siteId: gSiteId, quantity: 100, unitRate: -50 }) });
    assert(gRes6.status === 400, 'Rejects Negative Unit Rate with HTTP 400');

    // Qty = 100, Unit Rate = 500, Client-provided Amount = 999999 -> Total Amount created must be 50,000
    const gRes7 = await fetch(`${baseUrl}/api/expenses`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ siteId: gSiteId, category: 'Granular', quantity: 100, unitRate: 500, amount: 999999 }) });
    const gData7 = await gRes7.json();
    assert(gRes7.status === 201 && gData7.amount === 50000, `Authoritative calculation overrides client amount (50,000 === ${gData7.amount})`);

    // -------------------------------------------------------------
    // 9. FULLY PAID VISIBILITY
    // -------------------------------------------------------------
    console.log('\n--- AREA 9: FULLY PAID VISIBILITY ---');
    const visCategory = `VisCat-${Date.now()}`;
    const visExpRes = await fetch(`${baseUrl}/api/expenses`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ siteId: catSiteId, category: visCategory, party: 'Vis Vendor', amount: 50000 }) });
    const visExp = await visExpRes.json();

    // 1st clearance: 25,000 (Partial)
    await fetch(`${baseUrl}/api/payments`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ expenseId: visExp.id, amount: 25000 }) });
    let visLedgerRes = await fetch(`${baseUrl}/api/sites/${catSiteId}/categories/${encodeURIComponent(visCategory)}/ledger`, { headers: adminHeaders });
    let visLedgerData = await visLedgerRes.json();
    let ledgerItem = visLedgerData.expenses.find(e => e.id === visExp.id);
    assert(ledgerItem && ledgerItem.rowStatus === 'partial', 'Expense visible with status partial after 1st clearance');

    // 2nd clearance: 25,000 (Paid)
    await fetch(`${baseUrl}/api/payments`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ expenseId: visExp.id, amount: 25000 }) });
    visLedgerRes = await fetch(`${baseUrl}/api/sites/${catSiteId}/categories/${encodeURIComponent(visCategory)}/ledger`, { headers: adminHeaders });
    visLedgerData = await visLedgerRes.json();
    ledgerItem = visLedgerData.expenses.find(e => e.id === visExp.id);
    assert(ledgerItem && ledgerItem.rowStatus === 'paid' && ledgerItem.rowPending === 0, 'Expense STILL VISIBLE with status paid and pending = 0 after final clearance');

    // Simulate page reloads / re-querying
    for (let i = 1; i <= 3; i++) {
      const reloadRes = await fetch(`${baseUrl}/api/sites/${catSiteId}/categories/${encodeURIComponent(visCategory)}/ledger`, { headers: adminHeaders });
      const reloadData = await reloadRes.json();
      const item = reloadData.expenses.find(e => e.id === visExp.id);
      assert(item && item.rowStatus === 'paid', `Expense remains visible on reload #${i}`);
    }

    // -------------------------------------------------------------
    // 10. MANAGER RBAC
    // -------------------------------------------------------------
    console.log('\n--- AREA 10: MANAGER RBAC ---');
    const mgrExpRes = await fetch(`${baseUrl}/api/expenses`, { method: 'POST', headers: managerHeaders, body: JSON.stringify({ siteId: catSiteId, amount: 1000 }) });
    assert(mgrExpRes.status === 403, 'Manager rejected on POST /api/expenses with HTTP 403');

    const mgrPayRes = await fetch(`${baseUrl}/api/payments`, { method: 'POST', headers: managerHeaders, body: JSON.stringify({ expenseId: visExp.id, amount: 1000 }) });
    assert(mgrPayRes.status === 403, 'Manager rejected on POST /api/payments with HTTP 403');

    const mgrGetExp = await fetch(`${baseUrl}/api/expenses`, { headers: managerHeaders });
    assert(mgrGetExp.status === 200, 'Manager permitted on GET /api/expenses with HTTP 200');

    const mgrGetPay = await fetch(`${baseUrl}/api/payments`, { headers: managerHeaders });
    assert(mgrGetPay.status === 200, 'Manager permitted on GET /api/payments with HTTP 200');

    const mgrGetSites = await fetch(`${baseUrl}/api/sites`, { headers: managerHeaders });
    assert(mgrGetSites.status === 200, 'Manager permitted on GET /api/sites with HTTP 200');

    const mgrGetSupps = await fetch(`${baseUrl}/api/suppliers`, { headers: managerHeaders });
    assert(mgrGetSupps.status === 200, 'Manager permitted on GET /api/suppliers with HTTP 200');

    console.log('\n==================================================');
    console.log('  PHASE B HARDENING AUDIT: ALL 10 AREAS PASSED!   ');
    console.log('==================================================\n');

  } catch (err) {
    console.error('\n❌ AUDIT FAILED:', err);
    process.exitCode = 1;
  } finally {
    server.close();
    await pool.end();
  }
}

runHardeningAudit();
