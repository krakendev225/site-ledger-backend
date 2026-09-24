import express from 'express';
import { db } from '../db/index.js';
import { expenses, payments, sites, suppliers, supplyProjects, supplyItems, bankLedgerEntries } from '../db/schema.js';
import { desc, eq } from 'drizzle-orm';

const router = express.Router();

// GET /api/reports/summary
router.get('/summary', async (req, res) => {
  try {
    const allExps = await db.select().from(expenses);
    const allPays = await db.select().from(payments);
    const allSites = await db.select().from(sites);
    const allSuppliers = await db.select().from(suppliers);
    const allSupplyProjects = await db.select().from(supplyProjects);
    const allSupplyItems = await db.select().from(supplyItems);
    const allBankLedger = await db.select().from(bankLedgerEntries);

    const totalCost = allExps.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const totalCashExpenses = allExps
      .filter(e => e.paymentMode === 'cash')
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const totalCreditIncurred = allExps
      .filter(e => e.paymentMode === 'credit')
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    const outgoingPayments = allPays.filter(p => p.paymentContext !== 'supply_receipt');
    const totalPaymentsMade = outgoingPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    
    // Unlinked legacy cash expenses (if any exist without a payment record)
    const paymentExpIds = new Set(allPays.map(p => p.expenseId).filter(Boolean));
    const legacyUnlinkedCash = allExps
      .filter(e => e.paymentMode === 'cash' && !paymentExpIds.has(e.id))
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    const totalBaqaya = Math.max(0, totalCreditIncurred - allPays.filter(p => p.paymentContext === 'supplier_payment' || (!p.paymentContext && p.supplierId)).reduce((sum, p) => sum + Number(p.amount || 0), 0));
    
    // Payments are the single source of truth for actual money movement
    const totalOutflow = totalPaymentsMade + legacyUnlinkedCash;

    // Services & Supply Metrics
    const totalSupplyBilled = allSupplyItems.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
    const supplyReceiptPayments = allPays.filter(p => p.paymentContext === 'supply_receipt');
    const totalSupplyReceived = supplyReceiptPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const totalPendingReceipt = Math.max(0, totalSupplyBilled - totalSupplyReceived);

    const categoryTotals = {};
    allExps.forEach(e => {
      categoryTotals[e.category] = (categoryTotals[e.category] || 0) + (Number(e.amount) || 0);
    });

    res.json({
      totalDevelopmentCost: totalCost,
      totalCashExpenses,
      totalCreditIncurred,
      totalPaymentsMade,
      totalBaqaya,
      totalOutflow,
      totalSupplyBilled,
      totalSupplyReceived,
      totalPendingReceipt,
      siteCount: allSites.length,
      supplyProjectCount: allSupplyProjects.length,
      accountCount: allSuppliers.length,
      expenseCount: allExps.length,
      paymentCount: allPays.length,
      categoryTotals,
      meta: {
        businessName: "Al-Rehman Real Estate & Developers",
        businessNameUrdu: "الرحمٰن ریئل اسٹیٹ اینڈ بلڈرز",
        currency: "PKR"
      }
    });
  } catch (err) {
    console.error('Error in GET /api/reports/summary:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/reports/rokar
router.get('/rokar', async (req, res) => {
  try {
    const { from, to, method } = req.query;

    const allExps = await db.select().from(expenses);
    const allPays = await db.select().from(payments);
    const allSites = await db.select().from(sites);
    const allSuppliers = await db.select().from(suppliers);
    const allSupplyProjects = await db.select().from(supplyProjects);
    const allBankLedger = await db.select().from(bankLedgerEntries);

    const paymentExpIds = new Set(allPays.map(p => p.expenseId).filter(Boolean));

    // Legacy unlinked cash expenses (if any exist without a payment record)
    const legacyCashExpenses = allExps
      .filter(e => e.paymentMode === 'cash' && !paymentExpIds.has(e.id))
      .map(e => {
        const site = e.siteId ? allSites.find(s => s.id === e.siteId) : null;
        const acc = e.supplierId ? allSuppliers.find(a => a.id === e.supplierId) : null;
        return {
          id: e.id,
          date: String(e.date).split('T')[0],
          type: 'expense',
          entryType: 'outgoing',
          method: 'cash',
          amount: Number(e.amount),
          particulars: e.particulars,
          party: e.party || (acc ? acc.name : "Direct Cash"),
          site: site ? site.name : "",
          refNo: e.billNo || `EXP-${e.id.slice(-4)}`,
          category: e.category
        };
      });

    const paymentItems = allPays.map(p => {
      const acc = p.supplierId ? allSuppliers.find(a => a.id === p.supplierId) : null;
      const site = p.siteId ? allSites.find(s => s.id === p.siteId) : null;
      const sp = p.supplyProjectId ? allSupplyProjects.find(s => s.id === p.supplyProjectId) : null;
      const exp = p.expenseId ? allExps.find(e => e.id === p.expenseId) : null;
      
      const isIncoming = p.paymentContext === 'supply_receipt';
      let partyName = "Party Payment";
      if (sp) partyName = sp.name;
      else if (acc) partyName = acc.name;
      else if (exp) partyName = exp.party || "Site Clearance";

      return {
        ...p,
        id: p.id,
        date: String(p.date).split('T')[0],
        type: 'payment',
        entryType: isIncoming ? 'incoming' : 'outgoing',
        method: p.paymentMethod,
        amount: Number(p.amount),
        particulars: isIncoming ? "Supply Receipt" : (p.isAdvance ? "Advance Payment" : (p.remarks || "Clearance Payment")),
        party: partyName,
        site: site ? site.name : (sp ? sp.name : ""),
        refNo: p.referenceNo || `PAY-${p.id.slice(-4)}`,
        category: p.category || (isIncoming ? "Supply Receipt" : "Site Expense Clearance")
      };
    });

    const manualBankItems = allBankLedger.map(m => ({
      id: m.id,
      date: String(m.date).split('T')[0],
      type: 'manual_bank',
      entryType: m.entryType,
      method: 'bank',
      amount: Number(m.amount),
      particulars: m.particulars,
      party: m.partyName,
      site: '',
      refNo: m.referenceNo || `MAN-${m.id.slice(-4)}`,
      category: 'Manual Bank Entry'
    }));

    let unified = [...paymentItems, ...legacyCashExpenses, ...manualBankItems];

    if (from) {
      unified = unified.filter(item => item.date >= from);
    }
    if (to) {
      unified = unified.filter(item => item.date <= to);
    }
    if (method && method !== 'All') {
      unified = unified.filter(item => item.method === method);
    }

    unified.sort((a, b) => new Date(b.date) - new Date(a.date));
    const totalOutflow = unified.filter(i => i.entryType === 'outgoing').reduce((s, i) => s + i.amount, 0);
    const totalInflow = unified.filter(i => i.entryType === 'incoming').reduce((s, i) => s + i.amount, 0);

    res.json({
      items: unified,
      totalOutflow,
      totalInflow
    });
  } catch (err) {
    console.error('Error in GET /api/reports/rokar:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;

