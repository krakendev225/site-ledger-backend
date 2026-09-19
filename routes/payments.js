import express from 'express';
import { db } from '../db/index.js';
import { payments, sites, suppliers, expenses } from '../db/schema.js';
import { eq, desc } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

// GET /api/payments (Read-only for both Admin & Manager)
router.get('/', async (req, res) => {
  try {
    const { accountId, siteId, paymentMethod, month, from, to } = req.query;

    const allPayments = await db.select().from(payments).orderBy(desc(payments.date));
    const allSuppliers = await db.select().from(suppliers);
    const allSites = await db.select().from(sites);

    let filtered = allPayments;

    if (accountId) {
      filtered = filtered.filter(p => p.supplierId === accountId);
    }
    if (siteId) {
      filtered = filtered.filter(p => p.siteId === siteId);
    }
    if (paymentMethod && paymentMethod !== 'All') {
      filtered = filtered.filter(p => p.paymentMethod === paymentMethod);
    }
    if (month) {
      filtered = filtered.filter(p => p.date && String(p.date).startsWith(month));
    }
    if (from) {
      filtered = filtered.filter(p => String(p.date) >= from);
    }
    if (to) {
      filtered = filtered.filter(p => String(p.date) <= to);
    }

    const result = filtered.map(p => {
      const acc = allSuppliers.find(a => a.id === p.supplierId);
      const site = allSites.find(s => s.id === p.siteId);
      return {
        ...p,
        accountId: p.supplierId,
        date: String(p.date).split('T')[0],
        amount: Number(p.amount),
        partyName: acc ? acc.name : 'Unknown Party',
        partyCategory: acc ? acc.category : '',
        siteName: site ? site.name : '—'
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error in GET /api/payments:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/payments (Admin only, ACID transaction)
router.post('/', requireAdmin, async (req, res) => {
  try {
    const {
      accountId,
      supplierId,
      siteId,
      date,
      amount,
      paymentMethod,
      referenceNo,
      expenseId,
      isAdvance,
      remarks,
      category
    } = req.body;

    const finalSupplierId = accountId || supplierId;
    if (!finalSupplierId) {
      return res.status(400).json({ error: 'Validation Error: accountId / supplierId is required for recording payment.' });
    }
    if (!amount || Number(amount) <= 0) {
      return res.status(400).json({ error: 'Validation Error: Payment amount must be greater than zero.' });
    }

    const newPayment = await db.transaction(async (tx) => {
      let finalCategory = category || null;
      if (!finalCategory && expenseId) {
        const [exp] = await tx.select().from(expenses).where(eq(expenses.id, expenseId));
        if (exp) finalCategory = exp.category;
      }

      const [inserted] = await tx.insert(payments).values({
        id: req.body.id || `pay-${Date.now()}`,
        supplierId: finalSupplierId,
        siteId: siteId || null,
        expenseId: expenseId || null,
        date: date || new Date().toISOString().split('T')[0],
        amount: String(amount),
        paymentMethod: paymentMethod || 'cash',
        referenceNo: referenceNo || '',
        category: finalCategory,
        isAdvance: Boolean(isAdvance),
        remarks: remarks || ''
      }).returning();

      return inserted;
    });

    await logAudit({
      req,
      action: 'RECORD_PAYMENT',
      entity: 'payment',
      entityId: newPayment.id,
      details: { supplierId: finalSupplierId, siteId: siteId || null, amount, paymentMethod }
    });

    res.status(201).json({
      ...newPayment,
      accountId: newPayment.supplierId,
      date: String(newPayment.date).split('T')[0],
      amount: Number(newPayment.amount)
    });
  } catch (err) {
    console.error('Error in POST /api/payments:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
