import express from 'express';
import { db } from '../db/index.js';
import { expenses, sites, suppliers } from '../db/schema.js';
import { eq, desc } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

// GET /api/expenses (Read-only for both Admin & Manager)
router.get('/', async (req, res) => {
  try {
    const { siteId, accountId, category, paymentMode, from, to } = req.query;

    const allExps = await db.select().from(expenses).orderBy(desc(expenses.date));
    const allSites = await db.select().from(sites);
    const allSuppliers = await db.select().from(suppliers);

    let filtered = allExps;

    if (siteId) {
      filtered = filtered.filter(e => e.siteId === siteId);
    }
    if (accountId) {
      filtered = filtered.filter(e => e.supplierId === accountId);
    }
    if (category && category !== 'All') {
      filtered = filtered.filter(e => e.category === category);
    }
    if (paymentMode && paymentMode !== 'All') {
      filtered = filtered.filter(e => e.paymentMode === paymentMode);
    }
    if (from) {
      filtered = filtered.filter(e => String(e.date) >= from);
    }
    if (to) {
      filtered = filtered.filter(e => String(e.date) <= to);
    }

    const result = filtered.map(e => {
      const site = allSites.find(s => s.id === e.siteId);
      const acc = allSuppliers.find(a => a.id === e.supplierId);
      let parsedDoc = null;
      if (e.documentJson) {
        try { parsedDoc = JSON.parse(e.documentJson); } catch (err) {}
      }

      return {
        ...e,
        accountId: e.supplierId,
        date: String(e.date).split('T')[0],
        amount: Number(e.amount),
        siteName: site ? site.name : 'Unknown Site',
        accountName: acc ? acc.name : 'Unknown Khata',
        accountCategory: acc ? acc.category : '',
        document: parsedDoc,
        attachment: parsedDoc,
        remarks: e.remarks || '',
        notes: e.remarks || ''
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error in GET /api/expenses:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/expenses/:id
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [expense] = await db.select().from(expenses).where(eq(expenses.id, id));
    if (!expense) return res.status(404).json({ error: 'Expense not found' });

    const [site] = await db.select().from(sites).where(eq(sites.id, expense.siteId));
    const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, expense.supplierId));

    let parsedDoc = null;
    if (expense.documentJson) {
      try { parsedDoc = JSON.parse(expense.documentJson); } catch (err) {}
    }

    res.json({
      ...expense,
      accountId: expense.supplierId,
      date: String(expense.date).split('T')[0],
      amount: Number(expense.amount),
      siteName: site ? site.name : 'Unknown Site',
      siteLocation: site ? site.location : '',
      accountName: supplier ? supplier.name : 'Unknown Khata',
      accountPhone: supplier ? supplier.phone : '',
      accountCity: supplier ? supplier.city : '',
      document: parsedDoc,
      attachment: parsedDoc,
      notes: expense.remarks || '',
      meta: {
        businessName: "Al-Rehman Real Estate & Developers",
        businessNameUrdu: "الرحمٰن ریئل اسٹیٹ اینڈ بلڈرز",
        currency: "PKR"
      }
    });
  } catch (err) {
    console.error('Error in GET /api/expenses/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/expenses (Admin only, ACID transaction)
router.post('/', requireAdmin, async (req, res) => {
  try {
    const {
      siteId,
      accountId,
      party,
      partyVendor,
      date,
      category,
      particulars,
      amount,
      paymentMode,
      paymentType,
      billNo,
      vehicleNo,
      quantity,
      unit,
      unitRate,
      attachment,
      document,
      notes,
      remarks
    } = req.body;

    if (!siteId) {
      return res.status(400).json({ error: 'Validation Error: siteId is required for every expense.' });
    }

    const hasQty = quantity !== undefined && quantity !== null && String(quantity).trim() !== '';
    const hasRate = unitRate !== undefined && unitRate !== null && String(unitRate).trim() !== '';

    let finalAmount = 0;
    let finalQtyStr = '';
    let finalUnitRateStr = null;

    if (hasQty || hasRate) {
      // Case A or Case C
      if (!hasQty || !hasRate) {
        return res.status(400).json({ error: 'Validation Error: Both Quantity and Unit Rate are required for granular expense entry.' });
      }
      const numQty = Number(quantity);
      const numRate = Number(unitRate);
      if (isNaN(numQty) || numQty <= 0) {
        return res.status(400).json({ error: 'Validation Error: Quantity must be greater than zero.' });
      }
      if (isNaN(numRate) || numRate <= 0) {
        return res.status(400).json({ error: 'Validation Error: Unit Rate must be greater than zero.' });
      }
      finalAmount = numQty * numRate;
      finalQtyStr = String(quantity).trim();
      finalUnitRateStr = String(numRate);
    } else {
      // Case B — Lump-sum expense
      const numAmt = Number(amount);
      if (!numAmt || numAmt <= 0) {
        return res.status(400).json({ error: 'Validation Error: Amount must be greater than zero for lump-sum expense.' });
      }
      finalAmount = numAmt;
    }

    const mode = paymentMode || (paymentType === 'cash' ? 'cash' : 'credit');
    const docMeta = attachment || document ? JSON.stringify(attachment || document) : null;
    const finalSupplierId = accountId || req.body.supplierId || null;
    const finalParty = (party || partyVendor || req.body.accountName || '').trim();

    const newExpense = await db.transaction(async (tx) => {
      const [inserted] = await tx.insert(expenses).values({
        id: req.body.id || `exp-${Date.now()}`,
        siteId,
        supplierId: finalSupplierId,
        party: finalParty || null,
        date: date || new Date().toISOString().split('T')[0],
        category: category || 'Materials',
        particulars: particulars || `${category || 'Site'} Expense`,
        amount: String(finalAmount),
        paymentMode: mode,
        billNo: billNo || '',
        vehicleNo: vehicleNo || '',
        quantity: finalQtyStr,
        unit: unit || '',
        unitRate: finalUnitRateStr,
        documentJson: docMeta,
        remarks: notes || remarks || ''
      }).returning();

      return inserted;
    });

    await logAudit({
      req,
      action: 'CREATE_EXPENSE',
      entity: 'expense',
      entityId: newExpense.id,
      details: { siteId, category, amount: finalAmount, party: finalParty, paymentMode: mode }
    });

    let parsedDoc = null;
    if (newExpense.documentJson) {
      try { parsedDoc = JSON.parse(newExpense.documentJson); } catch (err) {}
    }

    let accountName = newExpense.party || 'Vendor';
    if (!newExpense.party && newExpense.supplierId) {
      const [supp] = await db.select().from(suppliers).where(eq(suppliers.id, newExpense.supplierId));
      if (supp) accountName = supp.name;
    }

    res.status(201).json({
      ...newExpense,
      accountId: newExpense.supplierId,
      party: newExpense.party || accountName,
      date: String(newExpense.date).split('T')[0],
      amount: Number(newExpense.amount),
      unitRate: newExpense.unitRate ? Number(newExpense.unitRate) : null,
      accountName,
      document: parsedDoc,
      attachment: parsedDoc,
      notes: newExpense.remarks || ''
    });
  } catch (err) {
    console.error('Error in POST /api/expenses:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
