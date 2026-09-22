import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { db, pool } from './db/index.js';
import { sites, suppliers, employees, employeeSalaryPeriods, properties, banks, documents, expenses, payments, paymentAllocations, users } from './db/schema.js';
import { eq, inArray } from 'drizzle-orm';

import authRouter from './routes/auth.js';
import sitesRouter from './routes/sites.js';
import suppliersRouter from './routes/suppliers.js';
import expensesRouter from './routes/expenses.js';
import paymentsRouter from './routes/payments.js';
import reportsRouter from './routes/reports.js';
import employeesRouter from './routes/employees.js';
import propertiesRouter from './routes/properties.js';
import banksRouter from './routes/banks.js';
import documentsRouter from './routes/documents.js';
import { extractUserMiddleware } from './middleware/auth.js';
import jsonwebtoken from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'construction_ledger_jwt_secret_key_2026';

function makeToken(payload) {
  return jsonwebtoken.sign(payload, JWT_SECRET, { expiresIn: '1h' });
}

const adminToken = makeToken({ id: 'usr-admin-biz', username: 'admin_biz', role: 'admin' });
const managerToken = makeToken({ id: 'usr-manager-biz', username: 'manager_biz', role: 'manager' });

async function runBusinessModuleTests() {
  console.log('\n==================================================');
  console.log('  STARTING BUSINESS MODULES & INVARIANTS TEST SUITE ');
  console.log('==================================================\n');

  try {
    await db.insert(users).values([
      { id: 'usr-admin-biz', username: 'admin_biz', passwordHash: 'hash', name: 'Admin Biz', role: 'admin', active: true },
      { id: 'usr-manager-biz', username: 'manager_biz', passwordHash: 'hash', name: 'Manager Biz', role: 'manager', active: true }
    ]).onConflictDoNothing();
  } catch (err) {}

  const app = express();
  app.use(express.json());
  app.use(extractUserMiddleware);
  app.use('/api/auth', authRouter);
  app.use('/api/sites', sitesRouter);
  app.use('/api/suppliers', suppliersRouter);
  app.use('/api/expenses', expensesRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/employees', employeesRouter);
  app.use('/api/properties', propertiesRouter);
  app.use('/api/banks', banksRouter);
  app.use('/api/documents', documentsRouter);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;

  const adminHeaders = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` };
  const managerHeaders = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${managerToken}` };

  function assert(condition, message) {
    if (!condition) {
      console.error(`❌ FAIL: ${message}`);
      throw new Error(message);
    } else {
      console.log(`✓ PASS: ${message}`);
    }
  }

  try {
    // -------------------------------------------------------------
    // 1. EXPENSES.SITE_ID NULLABLE & OWNER CHECK CONSTRAINT
    // -------------------------------------------------------------
    console.log('\n--- AREA 1: EXPENSES.SITE_ID NULLABLE & OWNER CHECK CONSTRAINT ---');
    const testSuppId = `supp-test-${Date.now()}`;
    await db.insert(suppliers).values({ id: testSuppId, name: 'Test Supplier Alpha', category: 'Cement', openingBalance: '0.00' });

    const testSiteId = `site-test-${Date.now()}`;
    await db.insert(sites).values({ id: testSiteId, name: 'Test Site Alpha', location: 'Islamabad' });

    // A: Supplier expense (site_id = NULL, supplier_id = testSuppId)
    const suppExpRes = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        accountId: testSuppId,
        category: 'Cement',
        particulars: '100 bags credit cement',
        amount: 50000,
        paymentMode: 'credit'
      })
    });
    const suppExpData = await suppExpRes.json();
    assert(suppExpRes.status === 201 && suppExpData.siteId === null && suppExpData.supplierId === testSuppId, 'Supplier expense created with siteId = NULL');

    // B: Site expense (site_id = testSiteId, supplier_id = NULL)
    const siteExpRes = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        siteId: testSiteId,
        category: 'Labor',
        particulars: 'Site labor cost',
        amount: 20000,
        paymentMode: 'credit'
      })
    });
    const siteExpData = await siteExpRes.json();
    assert(siteExpRes.status === 201 && siteExpData.siteId === testSiteId && siteExpData.supplierId === null, 'Site expense created with supplierId = NULL');

    // C: Expense without siteId and without supplierId -> HTTP 400
    const invalidOwnerRes = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ category: 'Misc', amount: 5000 })
    });
    assert(invalidOwnerRes.status === 400, 'Expense missing both siteId and supplierId rejected with HTTP 400');

    // -------------------------------------------------------------
    // 2. SUPPLIER CASH EXPENSE & BALANCE INVARIANT
    // -------------------------------------------------------------
    console.log('\n--- AREA 2: SUPPLIER CASH EXPENSE & BALANCE INVARIANT ---');
    // Check initial supplier balance
    const suppBal1Res = await fetch(`${baseUrl}/api/suppliers/${testSuppId}/ledger`, { headers: adminHeaders });
    const suppBal1 = await suppBal1Res.json();
    const initialOutstanding = suppBal1.finalBaqaya;
    assert(initialOutstanding === 50000, `Supplier initial credit balance is 50,000 (actual: ${initialOutstanding})`);

    // Record CASH Supplier Expense of 30,000
    const cashSuppExpRes = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        accountId: testSuppId,
        category: 'Hardware',
        particulars: 'Cash tools purchase',
        amount: 30000,
        paymentMode: 'cash'
      })
    });
    const cashSuppExpData = await cashSuppExpRes.json();
    assert(cashSuppExpRes.status === 201 && cashSuppExpData.cashPayment !== null, 'Supplier cash expense returned created cash payment entry');
    assert(cashSuppExpData.cashPayment.paymentContext === 'supplier_cash_expense', 'Cash payment context is "supplier_cash_expense"');
    assert(cashSuppExpData.cashPayment.expenseId === cashSuppExpData.id, 'Cash payment linked directly to cash expense_id');

    // Verify Supplier balance remains EXACTLY 50,000 (cash expense did not alter credit outstanding balance)
    const suppBal2Res = await fetch(`${baseUrl}/api/suppliers/${testSuppId}/ledger`, { headers: adminHeaders });
    const suppBal2 = await suppBal2Res.json();
    assert(suppBal2.finalBaqaya === initialOutstanding, `Supplier balance unchanged after CASH expense (${suppBal2.finalBaqaya} === ${initialOutstanding})`);

    // -------------------------------------------------------------
    // 3. SITE CASH EXPENSE & OUTFLOW REPORTING INVARIANT
    // -------------------------------------------------------------
    console.log('\n--- AREA 3: SITE CASH EXPENSE & OUTFLOW REPORTING INVARIANT ---');
    const cashSiteExpRes = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        siteId: testSiteId,
        category: 'Transport',
        party: 'Local Truck Driver',
        amount: 15000,
        paymentMode: 'cash'
      })
    });
    const cashSiteExpData = await cashSiteExpRes.json();
    assert(cashSiteExpRes.status === 201 && cashSiteExpData.cashPayment !== null, 'Site cash expense created atomic clearance payment');
    assert(cashSiteExpData.cashPayment.paymentContext === 'site_clearance', 'Site cash payment context is "site_clearance"');

    // Verify site totals: totalCost = 35000 (20k credit + 15k cash), paidAmount = 15k, pending = 20k
    const siteCatRes = await fetch(`${baseUrl}/api/sites/${testSiteId}/categories`, { headers: adminHeaders });
    const siteCatData = await siteCatRes.json();
    assert(siteCatData.totalCost === 35000, `Site total cost includes cash expense (35,000 === ${siteCatData.totalCost})`);
    assert(siteCatData.paidAmount === 15000, `Site paid amount reflects cash clearance (15,000 === ${siteCatData.paidAmount})`);
    assert(siteCatData.pendingPayment === 20000, `Site pending payment equals 20,000 (actual: ${siteCatData.pendingPayment})`);

    // Check Rokar report: cash clearance payment appears, cash expense is NOT double counted
    const rokarRes = await fetch(`${baseUrl}/api/reports/rokar`, { headers: adminHeaders });
    const rokarData = await rokarRes.json();
    const matches = rokarData.items.filter(i => i.id === cashSiteExpData.id || i.id === cashSiteExpData.cashPayment.id);
    assert(matches.length === 1, `Cash outflow reported EXACTLY ONCE for cash site expense (found ${matches.length})`);

    // -------------------------------------------------------------
    // 4. EMPLOYEE SALARY PERIODS & UNIQUE CONSTRAINT
    // -------------------------------------------------------------
    console.log('\n--- AREA 4: EMPLOYEE SALARY PERIODS & UNIQUE CONSTRAINT ---');
    const empRes = await fetch(`${baseUrl}/api/employees`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Ahmed Khan',
        phone: '0300-1234567',
        role: 'Site Engineer',
        monthlySalary: 60000,
        salaryDueDay: 31 // Clamped due day test
      })
    });
    const empData = await empRes.json();
    assert(empRes.status === 201 && empData.name === 'Ahmed Khan', 'Employee created successfully');

    // GET /api/employees MUST NOT silently create salary periods
    const getEmpsRes = await fetch(`${baseUrl}/api/employees`, { headers: adminHeaders });
    const getEmpsData = await getEmpsRes.json();
    const fetchedEmp = getEmpsData.find(e => e.id === empData.id);
    assert(fetchedEmp.currentMonthStatus === 'not_generated', 'GET /api/employees is strictly read-only and did not create salary periods silently');

    // POST /api/employees/:id/salary-periods for Feb 2026 (month 2, dueDay 31 -> clamped to Feb 28)
    const p1Res = await fetch(`${baseUrl}/api/employees/${empData.id}/salary-periods`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ year: 2026, month: 2 })
    });
    const p1Data = await p1Res.json();
    assert(p1Res.status === 201 && p1Data.dueDate === '2026-02-28', `Feb 2026 salary period due date clamped to Feb 28 (${p1Data.dueDate})`);

    // Idempotent call: POST same period again -> returns HTTP 200 with existing period
    const p2Res = await fetch(`${baseUrl}/api/employees/${empData.id}/salary-periods`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ year: 2026, month: 2 })
    });
    const p2Data = await p2Res.json();
    assert(p2Res.status === 200 && p2Data.id === p1Data.id, 'Idempotent period creation returns existing period with HTTP 200');

    // Record partial salary payment of 25,000 against period p1Data.id
    const salPay1Res = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        employeeId: empData.id,
        salaryPeriodId: p1Data.id,
        amount: 25000,
        paymentMethod: 'cash'
      })
    });
    const salPay1Data = await salPay1Res.json();
    assert(salPay1Res.status === 201 && salPay1Data.paymentContext === 'employee_salary', 'Salary payment created with context "employee_salary"');

    // Check employee details: status = 'partial'
    const empDetail1Res = await fetch(`${baseUrl}/api/employees/${empData.id}`, { headers: adminHeaders });
    const empDetail1 = await empDetail1Res.json();
    const periodStatus1 = empDetail1.periods.find(p => p.id === p1Data.id);
    assert(periodStatus1.status === 'partial' && periodStatus1.remainingDue === 35000, `Salary period status is partial (paid: 25k, remaining: 35k)`);

    // Overpayment protection: paying 40,000 when remaining is 35,000 -> HTTP 400
    const overSalRes = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        employeeId: empData.id,
        salaryPeriodId: p1Data.id,
        amount: 40000
      })
    });
    assert(overSalRes.status === 400, 'Salary overpayment rejected with HTTP 400');

    // Complete salary payment: pay remaining 35,000
    const salPay2Res = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        employeeId: empData.id,
        salaryPeriodId: p1Data.id,
        amount: 35000,
        paymentMethod: 'cash'
      })
    });
    assert(salPay2Res.status === 201, 'Final salary payment cleared successfully');

    const empDetail2Res = await fetch(`${baseUrl}/api/employees/${empData.id}`, { headers: adminHeaders });
    const empDetail2 = await empDetail2Res.json();
    const periodStatus2 = empDetail2.periods.find(p => p.id === p1Data.id);
    assert(periodStatus2.status === 'paid' && periodStatus2.remainingDue === 0, 'Salary period status updated to "paid"');

    // -------------------------------------------------------------
    // 5. PROPERTY MASTER DATA & PAYMENT REJECTION
    // -------------------------------------------------------------
    console.log('\n--- AREA 5: PROPERTY MASTER DATA & PAYMENT REJECTION ---');
    const propRes = await fetch(`${baseUrl}/api/properties`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Gulberg Commercial Plaza',
        location: 'Block A Gulberg Greens',
        propertyType: 'Commercial',
        description: 'Plaza project under development'
      })
    });
    const propData = await propRes.json();
    assert(propRes.status === 201 && propData.name === 'Gulberg Commercial Plaza', 'Property master created successfully');

    // Property payment attempt -> MUST BE REJECTED WITH HTTP 400
    const propPayRes = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        propertyId: propData.id,
        amount: 100000,
        paymentMethod: 'cash'
      })
    });
    assert(propPayRes.status === 400, 'Property payment attempt correctly rejected with HTTP 400');

    // Soft Deactivation: PATCH status = 'inactive'
    const propDeactRes = await fetch(`${baseUrl}/api/properties/${propData.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ status: 'inactive' })
    });
    const propDeactData = await propDeactRes.json();
    assert(propDeactRes.status === 200 && propDeactData.status === 'inactive', 'Property soft deactivated to status="inactive"');

    // -------------------------------------------------------------
    // 6. BANK ACCOUNT RULES & PAYMENT VALIDATION
    // -------------------------------------------------------------
    console.log('\n--- AREA 6: BANK ACCOUNT RULES & PAYMENT VALIDATION ---');
    const bankRes = await fetch(`${baseUrl}/api/banks`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bankName: 'Meezan Bank',
        accountTitle: 'Al-Rehman Developers',
        accountNumber: '010101010101',
        branch: 'F-10 Markaz Islamabad'
      })
    });
    const bankData = await bankRes.json();
    assert(bankRes.status === 201 && bankData.bankName === 'Meezan Bank', 'Bank account created successfully');

    // Rule A: paymentMethod = 'bank' without bankAccountId -> HTTP 400
    const bankPayNoAccRes = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        siteId: testSiteId,
        expenseId: siteExpData.id,
        amount: 5000,
        paymentMethod: 'bank'
      })
    });
    assert(bankPayNoAccRes.status === 400, 'Bank payment without bankAccountId rejected with HTTP 400');

    // Rule B: paymentMethod = 'cash' with bankAccountId -> HTTP 400
    const cashPayWithBankAccRes = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        siteId: testSiteId,
        expenseId: siteExpData.id,
        amount: 5000,
        paymentMethod: 'cash',
        bankAccountId: bankData.id
      })
    });
    assert(cashPayWithBankAccRes.status === 400, 'Cash payment with bankAccountId rejected with HTTP 400');

    // Rule C: paymentMethod = 'bank' with valid bankAccountId -> HTTP 201
    const validBankPayRes = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        siteId: testSiteId,
        expenseId: siteExpData.id,
        amount: 5000,
        paymentMethod: 'bank',
        bankAccountId: bankData.id
      })
    });
    assert(validBankPayRes.status === 201, 'Bank payment with valid bankAccountId accepted with HTTP 201');

    // -------------------------------------------------------------
    // 7. UNIFIED DOCUMENT STORAGE & FILE PERSISTENCE
    // -------------------------------------------------------------
    console.log('\n--- AREA 7: UNIFIED DOCUMENT STORAGE & FILE PERSISTENCE ---');
    // Upload a real text file via multipart/form-data simulate
    const dummyFileContent = 'REAL ESTATE AGREEMENT DUMMY FILE BINARY CONTENT 2026';
    const boundary = '----WebKitFormBoundary7MA4YWxkTrZu0gW';
    let body = '';
    body += `--${boundary}\r\n`;
    body += `Content-Disposition: form-data; name="entityType"\r\n\r\nsite\r\n`;
    body += `--${boundary}\r\n`;
    body += `Content-Disposition: form-data; name="entityId"\r\n\r\n${testSiteId}\r\n`;
    body += `--${boundary}\r\n`;
    body += `Content-Disposition: form-data; name="title"\r\n\r\nIslamabad Site Approval Deed\r\n`;
    body += `--${boundary}\r\n`;
    body += `Content-Disposition: form-data; name="category"\r\n\r\nApprovals\r\n`;
    body += `--${boundary}\r\n`;
    body += `Content-Disposition: form-data; name="file"; filename="approval_deed.txt"\r\n`;
    body += `Content-Type: text/plain\r\n\r\n${dummyFileContent}\r\n`;
    body += `--${boundary}--\r\n`;

    const docUploadRes = await fetch(`${baseUrl}/api/documents/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Authorization': `Bearer ${adminToken}`
      },
      body
    });
    const docUploadData = await docUploadRes.json();
    assert(docUploadRes.status === 201 && docUploadData.fileAvailable === true, 'Document uploaded successfully with fileAvailable = true');

    // Test HTTP Download endpoint
    const docDownRes = await fetch(`${baseUrl}/api/documents/${docUploadData.id}/download`, { headers: adminHeaders });
    const downloadedText = await docDownRes.text();
    assert(docDownRes.status === 200 && downloadedText === dummyFileContent, 'Downloaded document binary matches uploaded file content');

    // Test legacy document record with missing binary file -> returns fileAvailable = false
    const legacyDoc = await db.insert(documents).values({
      id: `doc-legacy-${Date.now()}`,
      entityType: 'site',
      entityId: testSiteId,
      title: 'Legacy Paper Deed',
      category: 'Land documents',
      fileAvailable: false
    }).returning();

    const legacyDownRes = await fetch(`${baseUrl}/api/documents/${legacyDoc[0].id}/download`, { headers: adminHeaders });
    assert(legacyDownRes.status === 404, 'Legacy document without binary file returns HTTP 404 on download');

    // -------------------------------------------------------------
    // 8. MANAGER RBAC VERIFICATION ACROSS ALL NEW WRITE ENDPOINTS
    // -------------------------------------------------------------
    console.log('\n--- AREA 8: MANAGER RBAC VERIFICATION ACROSS WRITE ENDPOINTS ---');
    const mgrEmp = await fetch(`${baseUrl}/api/employees`, { method: 'POST', headers: managerHeaders, body: JSON.stringify({ name: 'Fail Emp' }) });
    assert(mgrEmp.status === 403, 'Manager rejected on POST /api/employees with HTTP 403');

    const mgrProp = await fetch(`${baseUrl}/api/properties`, { method: 'POST', headers: managerHeaders, body: JSON.stringify({ name: 'Fail Prop' }) });
    assert(mgrProp.status === 403, 'Manager rejected on POST /api/properties with HTTP 403');

    const mgrBank = await fetch(`${baseUrl}/api/banks`, { method: 'POST', headers: managerHeaders, body: JSON.stringify({ bankName: 'Fail Bank' }) });
    assert(mgrBank.status === 403, 'Manager rejected on POST /api/banks with HTTP 403');

    const mgrDocUpload = await fetch(`${baseUrl}/api/documents/upload`, { method: 'POST', headers: managerHeaders, body: JSON.stringify({ title: 'Fail Doc' }) });
    assert(mgrDocUpload.status === 403, 'Manager rejected on POST /api/documents/upload with HTTP 403');

    console.log('\n==================================================');
    console.log(' ALL BUSINESS MODULES & INVARIANTS TESTS PASSED! ');
    console.log('==================================================\n');

  } catch (err) {
    console.error('\n❌ BUSINESS MODULES TEST FAILED:', err);
    process.exitCode = 1;
  } finally {
    server.close();
    await pool.end();
  }
}

runBusinessModuleTests();
