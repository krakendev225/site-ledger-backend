import express from 'express';
import { db } from '../db/index.js';
import { banks, payments } from '../db/schema.js';
import { eq, desc } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

// GET /api/banks (Read-only for Admin & Manager)
router.get('/', async (req, res) => {
  try {
    const allBanks = await db.select().from(banks).orderBy(desc(banks.createdAt));
    const allPayments = await db.select().from(payments).where(eq(payments.paymentMethod, 'bank'));

    const result = allBanks.map(b => {
      const bPayments = allPayments.filter(p => p.bankAccountId === b.id);
      const totalOutflow = bPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

      return {
        ...b,
        paymentsCount: bPayments.length,
        totalOutflow
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error in GET /api/banks:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/banks/outflow-summary
router.get('/outflow-summary', async (req, res) => {
  try {
    const allBanks = await db.select().from(banks);
    const allPayments = await db.select().from(payments).where(eq(payments.paymentMethod, 'bank'));

    const summary = allBanks.map(b => {
      const bPayments = allPayments.filter(p => p.bankAccountId === b.id);
      const totalOutflow = bPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
      return {
        bankAccountId: b.id,
        totalOutflow
      };
    });

    res.json(summary);
  } catch (err) {
    console.error('Error in GET /api/banks/outflow-summary:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/banks/:id
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [b] = await db.select().from(banks).where(eq(banks.id, id));
    if (!b) return res.status(404).json({ error: 'Bank account not found' });

    const bPayments = await db.select().from(payments).where(eq(payments.bankAccountId, id)).orderBy(desc(payments.date));
    const totalOutflow = bPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

    res.json({
      ...b,
      paymentsCount: bPayments.length,
      totalOutflow,
      payments: bPayments.map(p => ({
        ...p,
        date: String(p.date).split('T')[0],
        amount: Number(p.amount)
      }))
    });
  } catch (err) {
    console.error('Error in GET /api/banks/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/banks (Admin only)
router.post('/', requireAdmin, async (req, res) => {
  try {
    const { bankName, accountTitle, accountNumber, branch, status, notes } = req.body;
    if (!bankName || !bankName.trim()) {
      return res.status(400).json({ error: 'Bank name is required' });
    }
    if (!accountTitle || !accountTitle.trim()) {
      return res.status(400).json({ error: 'Account title is required' });
    }
    if (!accountNumber || !accountNumber.trim()) {
      return res.status(400).json({ error: 'Account number is required' });
    }

    const [newBank] = await db.insert(banks).values({
      id: req.body.id || `bank-${Date.now()}`,
      bankName: bankName.trim(),
      accountTitle: accountTitle.trim(),
      accountNumber: accountNumber.trim(),
      branch: branch ? branch.trim() : '',
      status: status || 'active',
      notes: notes ? notes.trim() : ''
    }).returning();

    await logAudit({
      req,
      action: 'CREATE_BANK',
      entity: 'bank',
      entityId: newBank.id,
      details: { bankName: newBank.bankName, accountTitle: newBank.accountTitle }
    });

    res.status(201).json(newBank);
  } catch (err) {
    console.error('Error in POST /api/banks:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/banks/:id (Admin only)
router.patch('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { bankName, accountTitle, accountNumber, branch, status, notes } = req.body;

    const [b] = await db.select().from(banks).where(eq(banks.id, id));
    if (!b) return res.status(404).json({ error: 'Bank account not found' });

    const updates = {};
    if (bankName !== undefined) updates.bankName = bankName.trim();
    if (accountTitle !== undefined) updates.accountTitle = accountTitle.trim();
    if (accountNumber !== undefined) updates.accountNumber = accountNumber.trim();
    if (branch !== undefined) updates.branch = branch.trim();
    if (status !== undefined) updates.status = String(status).toLowerCase().trim();
    if (notes !== undefined) updates.notes = notes.trim();

    const [updated] = await db.update(banks).set(updates).where(eq(banks.id, id)).returning();

    await logAudit({
      req,
      action: 'UPDATE_BANK',
      entity: 'bank',
      entityId: id,
      details: updates
    });

    res.json(updated);
  } catch (err) {
    console.error('Error in PATCH /api/banks/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/banks/:id (Admin only - soft deactivates)
router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const [b] = await db.select().from(banks).where(eq(banks.id, id));
    if (!b) return res.status(404).json({ error: 'Bank account not found' });

    const [updated] = await db.update(banks).set({ status: 'inactive' }).where(eq(banks.id, id)).returning();

    await logAudit({
      req,
      action: 'DEACTIVATE_BANK',
      entity: 'bank',
      entityId: id,
      details: { status: 'inactive' }
    });

    res.json({ success: true, bank: updated });
  } catch (err) {
    console.error('Error in DELETE /api/banks/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
