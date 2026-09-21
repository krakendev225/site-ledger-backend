import express from 'express';
import { db } from '../db/index.js';
import { expenses, payments, sites, suppliers } from '../db/schema.js';
import { desc } from 'drizzle-orm';

const router = express.Router();

// GET /api/reports/summary
router.get('/summary', async (req, res) => {
  try {
    const allExps = await db.select().from(expenses);
    const allPays = await db.select().from(payments);
    const allSites = await db.select().from(sites);
    const allSuppliers = await db.select().from(suppliers);

    const totalCost = allExps.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const totalCashExpenses = allExps
      .filter(e => e.paymentMode === 'cash')
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const totalCreditIncurred = allExps
      .filter(e => e.paymentMode === 'credit')
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    const totalPaymentsMade = allPays.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const totalBaqaya = Math.max(0, totalCreditIncurred - totalPaymentsMade);
    const totalOutflow = totalCashExpenses + totalPaymentsMade;

    const categoryTotals = {
      "Materials": 0,
      "Labour": 0,
      "Machinery": 0,
      "Transport": 0,
      "Site Expenses": 0,
      "Professional / Legal": 0,
      "Land Acquisition": 0
    };

    allExps.forEach(e => {
      if (categoryTotals.hasOwnProperty(e.category)) {
        categoryTotals[e.category] += (Number(e.amount) || 0);
      }
    });

    res.json({
      totalDevelopmentCost: totalCost,
      totalCashExpenses,
      totalCreditIncurred,
      totalPaymentsMade,
      totalBaqaya,
      totalOutflow,
      siteCount: allSites.length,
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

    const cashExpenses = allExps
      .filter(e => e.paymentMode === 'cash')
      .map(e => {
        const site = allSites.find(s => s.id === e.siteId);
        const acc = e.supplierId ? allSuppliers.find(a => a.id === e.supplierId) : null;
        return {
          id: e.id,
          date: String(e.date).split('T')[0],
          type: 'expense',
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
      const exp = p.expenseId ? allExps.find(e => e.id === p.expenseId) : null;
      
      let partyName = "Party Payment";
      if (acc) partyName = acc.name;
      else if (exp) partyName = exp.party || "Site Clearance";

      return {
        ...p,
        id: p.id,
        date: String(p.date).split('T')[0],
        type: 'payment',
        method: p.paymentMethod,
        amount: Number(p.amount),
        particulars: p.isAdvance ? "Advance Payment" : (p.remarks || "Clearance Payment"),
        party: partyName,
        site: site ? site.name : "",
        refNo: p.referenceNo || `PAY-${p.id.slice(-4)}`,
        category: p.category || "Site Expense Clearance"
      };
    });

    let unified = [...cashExpenses, ...paymentItems];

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
    const totalOutflow = unified.reduce((s, i) => s + i.amount, 0);

    res.json({
      items: unified,
      totalOutflow
    });
  } catch (err) {
    console.error('Error in GET /api/reports/rokar:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
