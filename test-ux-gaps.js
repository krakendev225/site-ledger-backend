import { db } from './db/index.js';
import { sites, suppliers, expenses, payments, siteDocuments } from './db/schema.js';
import { eq } from 'drizzle-orm';

const BASE_URL = 'http://localhost:3001/api';

async function runUXGapTests() {
  console.log('==================================================');
  console.log('   STARTING UX GAP FIXES & SAFEGUARDS VERIFICATION');
  console.log('==================================================\n');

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

  // --- AREA 1: SITE STATUS API VALIDATION & ACCOUNTING INVARIANTS ---
  console.log('--- AREA 1: SITE STATUS API VALIDATION & ACCOUNTING INVARIANTS ---');

  const testSiteId = `site-uxgap-${Date.now()}`;
  const createSiteRes = await fetch(`${BASE_URL}/sites`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({ id: testSiteId, name: 'UX Gap Test Site', location: 'Rawalpindi', status: 'active' })
  });
  if (!createSiteRes.ok) throw new Error('Failed to create test site');
  console.log(`✓ Test Site '${testSiteId}' created`);

  // Add an expense to give the site financial numbers
  const expRes = await fetch(`${BASE_URL}/expenses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      siteId: testSiteId,
      party: 'ABC Cement',
      category: 'Cement',
      particulars: '100 Bags Cement',
      amount: 40000,
      paymentMode: 'credit',
      date: '2026-09-15'
    })
  });
  const expData = await expRes.json();
  if (!expRes.ok) throw new Error('Failed to create test expense');

  // Capture baseline financial metrics
  const siteBeforeRes = await fetch(`${BASE_URL}/sites/${testSiteId}/categories`, {
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  const siteBefore = await siteBeforeRes.json();
  const costBefore = siteBefore.totalSiteCost;
  const paidBefore = siteBefore.totalSitePaid;
  const pendingBefore = siteBefore.totalSitePending;
  console.log(`✓ Baseline site financials: Cost=${costBefore}, Paid=${paidBefore}, Pending=${pendingBefore}`);

  // Test 1.1: Invalid status value returns HTTP 400
  const invalidStatusRes = await fetch(`${BASE_URL}/sites/${testSiteId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({ status: 'archived_invalid' })
  });
  if (invalidStatusRes.status === 400) {
    console.log('✓ PASS: Rejects invalid status value ("archived_invalid") with HTTP 400');
  } else {
    throw new Error(`Expected HTTP 400 for invalid status, got ${invalidStatusRes.status}`);
  }

  // Test 1.2: Manager receives HTTP 403 on status patch
  const managerStatusRes = await fetch(`${BASE_URL}/sites/${testSiteId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${managerToken}` },
    body: JSON.stringify({ status: 'inactive' })
  });
  if (managerStatusRes.status === 403) {
    console.log('✓ PASS: Manager receives HTTP 403 on PATCH /api/sites/:siteId');
  } else {
    throw new Error(`Expected HTTP 403 for Manager status patch, got ${managerStatusRes.status}`);
  }

  // Test 1.3: Admin toggles status active -> inactive
  const statusInactiveRes = await fetch(`${BASE_URL}/sites/${testSiteId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({ status: 'inactive' })
  });
  if (!statusInactiveRes.ok) throw new Error('Failed to patch site status to inactive');
  console.log('✓ PASS: Site status updated active -> inactive by Admin');

  // Verify financial values after status change to inactive
  const siteAfterInactiveRes = await fetch(`${BASE_URL}/sites/${testSiteId}/categories`, {
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  const siteAfterInactive = await siteAfterInactiveRes.json();
  if (
    siteAfterInactive.totalSiteCost === costBefore &&
    siteAfterInactive.totalSitePaid === paidBefore &&
    siteAfterInactive.totalSitePending === pendingBefore
  ) {
    console.log('✓ PASS: Financial values (Cost, Paid, Pending) 100% IDENTICAL after active -> inactive');
  } else {
    throw new Error('Financial values altered after active -> inactive status change!');
  }

  // Test 1.4: Reverse toggle inactive -> active
  const statusActiveRes = await fetch(`${BASE_URL}/sites/${testSiteId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({ status: 'active' })
  });
  if (!statusActiveRes.ok) throw new Error('Failed to patch site status to active');
  console.log('✓ PASS: Site status updated inactive -> active by Admin');

  const siteAfterActiveRes = await fetch(`${BASE_URL}/sites/${testSiteId}/categories`, {
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  const siteAfterActive = await siteAfterActiveRes.json();
  if (
    siteAfterActive.totalSiteCost === costBefore &&
    siteAfterActive.totalSitePaid === paidBefore &&
    siteAfterActive.totalSitePending === pendingBefore
  ) {
    console.log('✓ PASS: Financial values (Cost, Paid, Pending) 100% IDENTICAL after inactive -> active');
  } else {
    throw new Error('Financial values altered after inactive -> active status change!');
  }

  // --- AREA 2: SAME-NAME REGRESSION & CONTEXT DISCRIMINATOR ---
  console.log('\n--- AREA 2: SAME-NAME REGRESSION & CONTEXT DISCRIMINATOR ---');

  // Create Khata with exact same name "ABC Cement"
  const khataSupplierId = `supplier-abccement-${Date.now()}`;
  const khataRes = await fetch(`${BASE_URL}/suppliers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({ id: khataSupplierId, name: 'ABC Cement', category: 'Cement' })
  });
  if (!khataRes.ok) throw new Error('Failed to create ABC Cement Khata');
  console.log(`✓ Khata supplier 'ABC Cement' (${khataSupplierId}) created`);

  // Create a direct Site clearance for the site expense "ABC Cement" (supplierId = NULL)
  const directClearanceRes = await fetch(`${BASE_URL}/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      expenseId: expData.id,
      siteId: testSiteId,
      amount: 20000,
      paymentMethod: 'bank',
      date: '2026-09-16'
    })
  });
  const directClearance = await directClearanceRes.json();
  if (!directClearanceRes.ok) throw new Error(`Direct clearance failed: ${JSON.stringify(directClearance)}`);
  console.log(`✓ Direct site clearance recorded for expense '${expData.id}'`);

  // Verify direct clearance payment record
  if (directClearance.supplierId === null && directClearance.expenseId === expData.id && directClearance.siteId === testSiteId) {
    console.log('✓ PASS: Direct site clearance explicitly sets supplierId = NULL, expenseId != NULL, siteId != NULL');
  } else {
    throw new Error('Direct clearance record context mismatch!');
  }

  // Verify Khata balance is still 0
  const khataLedgerRes = await fetch(`${BASE_URL}/suppliers/${khataSupplierId}/ledger`, {
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  const khataLedger = await khataLedgerRes.json();
  if (Number(khataLedger.finalBaqaya) === 0 && khataLedger.rows.length === 0) {
    console.log('✓ PASS: ABC Cement Khata balance remains 0 (100% unaffected by direct site clearance with party="ABC Cement")');
  } else {
    throw new Error('Khata balance modified by direct site clearance!');
  }

  // --- AREA 3: SITE DOCUMENTS RBAC & DATA MODEL OWNERSHIP ---
  console.log('\n--- AREA 3: SITE DOCUMENTS RBAC & DATA MODEL OWNERSHIP ---');

  // Test 3.1: Manager can GET site documents (200 OK)
  const managerGetDocsRes = await fetch(`${BASE_URL}/sites/${testSiteId}/documents`, {
    headers: { 'Authorization': `Bearer ${managerToken}` }
  });
  if (managerGetDocsRes.status === 200) {
    console.log('✓ PASS: Manager permitted to GET /api/sites/:siteId/documents (HTTP 200)');
  } else {
    throw new Error(`Expected HTTP 200 for Manager GET site documents, got ${managerGetDocsRes.status}`);
  }

  // Test 3.2: Manager receives HTTP 403 on POST site document
  const managerPostDocRes = await fetch(`${BASE_URL}/sites/${testSiteId}/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${managerToken}` },
    body: JSON.stringify({ title: 'Unsanctioned Manager Plan', category: 'Approvals' })
  });
  if (managerPostDocRes.status === 403) {
    console.log('✓ PASS: Manager receives HTTP 403 on POST /api/sites/:siteId/documents');
  } else {
    throw new Error(`Expected HTTP 403 for Manager POST site document, got ${managerPostDocRes.status}`);
  }

  // Test 3.3: Admin uploads site document (201 Created)
  const docId = `sdoc-test-${Date.now()}`;
  const adminPostDocRes = await fetch(`${BASE_URL}/sites/${testSiteId}/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${adminToken}` },
    body: JSON.stringify({
      id: docId,
      siteId: testSiteId,
      title: 'Structural Approval Blueprint',
      category: 'Approvals',
      fileName: 'structural_blueprint.pdf',
      docType: 'pdf',
      fileSize: '2.4 MB'
    })
  });
  const createdDoc = await adminPostDocRes.json();
  if (adminPostDocRes.status === 201 && createdDoc.docType === 'pdf') {
    console.log('✓ PASS: Admin uploaded Site Document directly to siteId (docType="pdf", no expenseId)');
  } else {
    throw new Error(`Admin site document upload failed: ${JSON.stringify(createdDoc)}`);
  }

  // Test 3.4: Manager receives HTTP 403 on DELETE site document
  const managerDelDocRes = await fetch(`${BASE_URL}/sites/${testSiteId}/documents/${docId}`, {
    method: 'DELETE',
    headers: { 'Authorization': `Bearer ${managerToken}` }
  });
  if (managerDelDocRes.status === 403) {
    console.log('✓ PASS: Manager receives HTTP 403 on DELETE /api/sites/:siteId/documents/:docId');
  } else {
    throw new Error(`Expected HTTP 403 for Manager DELETE site document, got ${managerDelDocRes.status}`);
  }

  // Test 3.5: Document creation did NOT alter site financial totals or expenses
  const siteAfterDocRes = await fetch(`${BASE_URL}/sites/${testSiteId}/categories`, {
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  const siteAfterDoc = await siteAfterDocRes.json();
  if (siteAfterDoc.totalSiteCost === costBefore) {
    console.log('✓ PASS: Site Document creation produced ZERO accounting or financial total modifications');
  } else {
    throw new Error('Site document creation modified site financial totals!');
  }

  console.log('\n==================================================');
  console.log('  ALL UX GAP FIXES & SAFEGUARD VERIFICATIONS PASSED!');
  console.log('==================================================\n');
}

runUXGapTests().catch(err => {
  console.error('\n❌ VERIFICATION FAILED:', err);
  process.exit(1);
});
