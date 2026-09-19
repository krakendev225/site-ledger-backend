import express from 'express';
import { db } from '../db/index.js';
import { suppliers, expenses, payments, sites } from '../db/schema.js';
import { eq, desc, asc } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

// GET /api/suppliers (Read-only for both Admin & Manager)
router.get('/', async (req, res) => {
  try {
    const allSuppliers = await db.select().from(suppliers);
    const allExpenses = await db.select().from(expenses);
    const allPayments = await db.select().from(payments);

    const result = allSuppliers.map(account => {
      const creditExps = allExpenses.filter(e => e.supplierId === account.id && e.paymentMode === 'credit');
      const cashExps = allExpenses.filter(e => e.supplierId === account.id && e.paymentMode === 'cash');
      const accPayments = allPayments.filter(p => p.supplierId === account.id);

      const totalCreditBilled = creditExps.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
      const totalCashBilled = cashExps.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
      const totalPaid = accPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

      const opening = Number(account.openingBalance) || 0;
      const currentBaqaya = (totalCreditBilled + opening) - totalPaid;

      let status = "settled";
      if (currentBaqaya > 0) status = "due";
      else if (currentBaqaya < 0) status = "advance";

      return {
        ...account,
        openingBalance: Number(account.openingBalance) || 0,
        totalCreditBilled,
        totalCashBilled,
        totalBilled: totalCreditBilled + totalCashBilled,
        totalPaid,
        currentBaqaya,
        status,
        billsCount: creditExps.length + cashExps.length,
        paymentsCount: accPayments.length
      };
    });

    result.sort((a, b) => b.currentBaqaya - a.currentBaqaya);
    res.json(result);
  } catch (err) {
    console.error('Error in GET /api/suppliers:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/suppliers (Admin only)
router.post('/', requireAdmin, async (req, res) => {
  try {
    const { name, nameUrdu, category, phone, person, city, openingBalance } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Supplier name is required' });
    }

    const [newSupplier] = await db.insert(suppliers).values({
      id: req.body.id || `acc-${Date.now()}`,
      name: name.trim(),
      nameUrdu: nameUrdu ? nameUrdu.trim() : name.trim(),
      category: category || 'Materials',
      phone: phone || '',
      person: person || '',
      city: city || '',
      openingBalance: String(openingBalance || 0)
    }).returning();

    await logAudit({
      req,
      action: 'CREATE_SUPPLIER',
      entity: 'supplier',
      entityId: newSupplier.id,
      details: { name: newSupplier.name, category: newSupplier.category }
    });

    res.status(201).json({
      ...newSupplier,
      openingBalance: Number(newSupplier.openingBalance) || 0
    });
  } catch (err) {
    console.error('Error in POST /api/suppliers:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/suppliers/:id/ledger (Read-only for both Admin & Manager)
router.get('/:id/ledger', async (req, res) => {
  try {
    const { id } = req.params;
    const [account] = await db.select().from(suppliers).where(eq(suppliers.id, id));
    if (!account) return res.status(404).json({ error: 'Supplier account not found' });

    const allSites = await db.select().from(sites);
    const creditExps = await db
      .select()
      .from(expenses)
      .where(eq(expenses.supplierId, id));

    const accPayments = await db
      .select()
      .from(payments)
      .where(eq(payments.supplierId, id));

    const formattedCreditExps = creditExps
      .filter(e => e.paymentMode === 'credit')
      .map(e => {
        const site = allSites.find(s => s.id === e.siteId);
        return {
          id: e.id,
          date: String(e.date).split('T')[0],
          type: 'bill',
          particulars: e.particulars,
          siteName: site ? site.name : '',
          siteId: e.siteId,
          category: e.category || '',
          refNo: e.billNo || `EXP-${e.id.slice(-4)}`,
          quantityInfo: e.quantity ? `${e.quantity} ${e.unit || ''}`.trim() : '',
          debit: Number(e.amount),
          credit: 0,
          remarks: e.remarks
        };
      });

    const formattedPayments = accPayments.map(p => {
      let linkedExpenseInfo = '';
      if (p.expenseId) {
        const exp = creditExps.find(e => e.id === p.expenseId);
        if (exp) linkedExpenseInfo = `Settled bill ${exp.billNo || exp.id}`;
      }
      const paySite = p.siteId ? allSites.find(s => s.id === p.siteId) : null;
      return {
        id: p.id,
        date: String(p.date).split('T')[0],
        type: 'payment',
        particulars: p.isAdvance
          ? `Advance Payment (${(p.paymentMethod || '').toUpperCase()})`
          : (linkedExpenseInfo || `Payment via ${(p.paymentMethod || '').toUpperCase()}`),
        siteName: paySite ? paySite.name : '',
        siteId: p.siteId || '',
        category: '',
        refNo: p.referenceNo || `PAY-${p.id.slice(-4)}`,
        quantityInfo: p.isAdvance ? 'Advance / Peshgi' : '',
        debit: 0,
        credit: Number(p.amount),
        isAdvance: Boolean(p.isAdvance),
        remarks: p.remarks
      };
    });

    const unified = [...formattedCreditExps, ...formattedPayments].sort((a, b) => {
      const diff = new Date(a.date) - new Date(b.date);
      if (diff !== 0) return diff;
      return a.type === 'bill' ? -1 : 1;
    });

    let running = Number(account.openingBalance) || 0;
    const ledgerRows = unified.map(tx => {
      running += (tx.debit - tx.credit);
      return {
        ...tx,
        runningBalance: running
      };
    });

    const totalDebit = formattedCreditExps.reduce((s, e) => s + e.debit, 0);
    const totalCredit = formattedPayments.reduce((s, p) => s + p.credit, 0);
    const finalBaqaya = running;

    res.json({
      account: {
        ...account,
        openingBalance: Number(account.openingBalance) || 0
      },
      totalDebit,
      totalCredit,
      finalBaqaya,
      status: finalBaqaya > 0 ? 'due' : (finalBaqaya < 0 ? 'advance' : 'settled'),
      rows: ledgerRows
    });
  } catch (err) {
    console.error('Error in GET /api/suppliers/:id/ledger:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
