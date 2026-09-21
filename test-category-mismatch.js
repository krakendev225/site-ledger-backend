import assert from 'assert';

const BASE_URL = 'http://localhost:3001/api';

async function runCategoryMismatchTest() {
  console.log('==================================================');
  console.log('   STARTING CATEGORY OVERVIEW VS LEDGER TEST');
  console.log('==================================================\n');

  // 1. Login
  const loginRes = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' })
  }).then(r => r.json());
  const token = loginRes.token;
  const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` };

  // 2. Create Test Site
  const siteId = `site-catbug-${Date.now()}`;
  await fetch(`${BASE_URL}/sites`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: siteId, name: 'Category Bug Test Site', location: 'Islamabad' })
  });

  // 3. Create expense with category = "other" (lowercase)
  const expRes = await fetch(`${BASE_URL}/expenses`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      siteId,
      category: 'other',
      party: 'Misc Vendor',
      particulars: 'Miscellaneous site materials',
      amount: 50000,
      paymentMode: 'credit',
      date: '2026-09-18'
    })
  });
  assert(expRes.status === 201, 'Failed to create expense with category "other"');
  console.log('✓ Expense created with category="other" (Amount: Rs. 50,000)');

  // 4. Create expense with category = "Cement"
  const cementExpRes = await fetch(`${BASE_URL}/expenses`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      siteId,
      category: 'Cement',
      party: 'Bestway Cement',
      particulars: '50 bags cement',
      amount: 30000,
      paymentMode: 'credit',
      date: '2026-09-19'
    })
  });
  assert(cementExpRes.status === 201, 'Failed to create expense with category "Cement"');
  console.log('✓ Expense created with category="Cement" (Amount: Rs. 30,000)');

  // 5. Fetch Site Category Overview
  const catsRes = await fetch(`${BASE_URL}/sites/${siteId}/categories`, { headers });
  const catsData = await catsRes.json();
  const otherCatOverview = catsData.categories.find(c => c.name === 'Other');
  const cementCatOverview = catsData.categories.find(c => c.name === 'Cement');

  assert(otherCatOverview !== undefined, 'Other category missing in Overview');
  assert(otherCatOverview.totalCost === 50000, `Expected Other Overview Total Cost 50000, got ${otherCatOverview.totalCost}`);
  assert(otherCatOverview.pendingPayment === 50000, `Expected Other Overview Pending 50000, got ${otherCatOverview.pendingPayment}`);
  console.log(`✓ Category Overview for Other: Total Cost = Rs. ${otherCatOverview.totalCost}, Pending = Rs. ${otherCatOverview.pendingPayment}`);

  assert(cementCatOverview !== undefined, 'Cement category missing in Overview');
  assert(cementCatOverview.totalCost === 30000, `Expected Cement Overview Total Cost 30000, got ${cementCatOverview.totalCost}`);
  console.log(`✓ Category Overview for Cement: Total Cost = Rs. ${cementCatOverview.totalCost}`);

  // 6. Fetch Category Ledger for "Other"
  const otherLedgerRes = await fetch(`${BASE_URL}/sites/${siteId}/categories/Other/ledger`, { headers });
  const otherLedgerData = await otherLedgerRes.json();

  assert(otherLedgerData.totalCategoryCost === 50000, `Expected Other Ledger Total Cost 50000, got ${otherLedgerData.totalCategoryCost}`);
  assert(otherLedgerData.categoryPendingPayment === 50000, `Expected Other Ledger Pending 50000, got ${otherLedgerData.categoryPendingPayment}`);
  assert(otherLedgerData.expenses.length === 1, `Expected 1 expense in Other Ledger, got ${otherLedgerData.expenses.length}`);
  console.log(`✓ Category Ledger for Other: Total Cost = Rs. ${otherLedgerData.totalCategoryCost}, Expenses Visible = ${otherLedgerData.expenses.length}`);

  // 7. Fetch Category Ledger for "Cement"
  const cementLedgerRes = await fetch(`${BASE_URL}/sites/${siteId}/categories/Cement/ledger`, { headers });
  const cementLedgerData = await cementLedgerRes.json();

  assert(cementLedgerData.totalCategoryCost === 30000, `Expected Cement Ledger Total Cost 30000, got ${cementLedgerData.totalCategoryCost}`);
  assert(cementLedgerData.expenses.length === 1, `Expected 1 expense in Cement Ledger, got ${cementLedgerData.expenses.length}`);
  console.log(`✓ Category Ledger for Cement: Total Cost = Rs. ${cementLedgerData.totalCategoryCost}, Expenses Visible = ${cementLedgerData.expenses.length}`);

  console.log('\n==================================================');
  console.log('   CATEGORY OVERVIEW VS LEDGER BUG FIX VERIFIED!');
  console.log('==================================================\n');
}

runCategoryMismatchTest().catch(err => {
  console.error('\n❌ VERIFICATION FAILED:', err);
  process.exit(1);
});
