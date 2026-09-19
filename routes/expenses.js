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
      stage,
      attachment,
      document,
      notes,
      remarks
    } = req.body;

    if (!siteId) {
      return res.status(400).json({ error: 'Validation Error: siteId is required for every expense.' });
    }
    if (!amount || Number(amount) <= 0) {
      return res.status(400).json({ error: 'Validation Error: Amount must be greater than zero.' });
    }

    const mode = paymentMode || (paymentType === 'cash' ? 'cash' : 'credit');
    const docMeta = attachment || document ? JSON.stringify(attachment || document) : null;
    const finalSupplierId = accountId;

    if (!finalSupplierId) {
      return res.status(400).json({ error: 'Validation Error: accountId / supplierId is required.' });
    }

    const newExpense = await db.transaction(async (tx) => {
      const [inserted] = await tx.insert(expenses).values({
        id: req.body.id || `exp-${Date.now()}`,
        siteId,
        supplierId: finalSupplierId,
        date: date || new Date().toISOString().split('T')[0],
        category: category || 'Materials',
        particulars: particulars || 'Site Expense',
        amount: String(amount),
        paymentMode: mode,
        billNo: billNo || '',
        vehicleNo: vehicleNo || '',
        quantity: quantity ? String(quantity) : '',
        unit: unit || '',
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
      details: { siteId, category, amount, paymentMode: mode }
    });

    let parsedDoc = null;
    if (newExpense.documentJson) {
      try { parsedDoc = JSON.parse(newExpense.documentJson); } catch (err) {}
    }

    res.status(201).json({
      ...newExpense,
      accountId: newExpense.supplierId,
      date: String(newExpense.date).split('T')[0],
      amount: Number(newExpense.amount),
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
