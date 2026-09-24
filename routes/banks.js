import express from 'express';
import { db } from '../db/index.js';
import { banks, payments, bankLedgerEntries, sites, suppliers, employees, supplyProjects } from '../db/schema.js';
import { eq, desc, and, or, gte } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

/**
 * Helper to compute unified bank ledger transactions and current balance for a bank account
 */
async function buildBankLedger(bankId) {
  const [bank] = await db.select().from(banks).where(eq(banks.id, bankId));
  if (!bank) return null;

  // 1. Fetch all system payments for this bank account
  const systemPayments = await db.select().from(payments).where(
    and(
      eq(payments.bankAccountId, bankId),
      or(eq(payments.paymentMethod, 'bank'), eq(payments.paymentMethod, 'cheque'))
    )
  );

  // 2. Fetch all manual bank ledger entries for this bank account
  const manualEntries = await db.select().from(bankLedgerEntries).where(eq(bankLedgerEntries.bankAccountId, bankId));

  // Fetch entity lookups for party names
  const allSites = await db.select().from(sites);
  const allSuppliers = await db.select().from(suppliers);
  const allEmployees = await db.select().from(employees);
  const allSupplyProjects = await db.select().from(supplyProjects);

  const rawTxList = [];

  // Transform system payments into normalized ledger items
  for (const p of systemPayments) {
    const isIncoming = p.paymentContext === 'supply_receipt';
    let partyName = 'System Transaction';
    let sourceLabel = 'Payment';

    if (p.paymentContext === 'supply_receipt') {
      sourceLabel = 'Services & Supply';
      const sp = p.supplyProjectId ? allSupplyProjects.find(s => s.id === p.supplyProjectId) : null;
      partyName = sp ? sp.name : (p.remarks || 'Supply Receipt');
    } else if (p.paymentContext === 'site_clearance') {
      sourceLabel = 'Project Site';
      const st = p.siteId ? allSites.find(s => s.id === p.siteId) : null;
      partyName = st ? st.name : 'Site Expense Clearance';
    } else if (p.paymentContext === 'supplier_payment' || p.paymentContext === 'supplier_cash_expense') {
      sourceLabel = 'Supplier Khata';
      const sup = p.supplierId ? allSuppliers.find(s => s.id === p.supplierId) : null;
      partyName = sup ? sup.name : 'Supplier Payment';
    } else if (p.paymentContext === 'employee_salary') {
      sourceLabel = 'Employee Payroll';
      const emp = p.employeeId ? allEmployees.find(e => e.id === p.employeeId) : null;
      partyName = emp ? emp.name : 'Employee Salary';
    }

    rawTxList.push({
      transactionId: `payment:${p.id}`,
      transactionSource: 'system_payment',
      date: String(p.date).split('T')[0],
      createdAt: p.createdAt ? new Date(p.createdAt).getTime() : 0,
      entryType: isIncoming ? 'incoming' : 'outgoing',
      sourceLabel,
      partyName,
      particulars: p.remarks || p.category || sourceLabel,
      referenceNo: p.referenceNo || `PAY-${p.id.slice(-4)}`,
      incoming: isIncoming ? Number(p.amount) : null,
      outgoing: !isIncoming ? Number(p.amount) : null
    });
  }

  // Transform manual entries into normalized ledger items
  for (const m of manualEntries) {
    const isIncoming = m.entryType === 'incoming';
    rawTxList.push({
      transactionId: `manual:${m.id}`,
      transactionSource: 'manual_entry',
      date: String(m.date).split('T')[0],
      createdAt: m.createdAt ? new Date(m.createdAt).getTime() : 0,
      entryType: m.entryType,
      sourceLabel: isIncoming ? 'Manual Addition' : 'Manual Deduction',
      partyName: m.partyName,
      particulars: m.particulars,
      referenceNo: m.referenceNo || `MAN-${m.id.slice(-4)}`,
      incoming: isIncoming ? Number(m.amount) : null,
      outgoing: !isIncoming ? Number(m.amount) : null
    });
  }

  // Sort chronologically by date ascending, then createdAt ascending
  rawTxList.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.createdAt - b.createdAt;
  });

  const openingBal = bank.openingBalance !== null && bank.openingBalance !== undefined ? Number(bank.openingBalance) : null;
  const openingDate = bank.openingBalanceDate ? String(bank.openingBalanceDate).split('T')[0] : null;

  // Insert Opening Balance row at openingDate if established
  if (openingBal !== null && openingDate) {
    const openingItem = {
      transactionId: `opening:${bank.id}`,
      transactionSource: 'opening',
      date: openingDate,
      createdAt: 0, // Sort first on that date
      entryType: 'incoming',
      sourceLabel: 'Opening Balance',
      partyName: '—',
      particulars: 'Immutable Opening Balance',
      referenceNo: '—',
      incoming: openingBal,
      outgoing: null,
      runningBalance: openingBal
    };

    // Find position to insert opening balance item
    let inserted = false;
    for (let i = 0; i < rawTxList.length; i++) {
      if (rawTxList[i].date >= openingDate) {
        rawTxList.splice(i, 0, openingItem);
        inserted = true;
        break;
      }
    }
    if (!inserted) {
      rawTxList.push(openingItem);
    }
  }

  // Calculate Running Balances and Summaries
  let runningBal = openingBal;
  let totalIncoming = 0;
  let totalOutgoing = 0;

  const finalTransactions = rawTxList.map(tx => {
    if (tx.transactionSource === 'opening') {
      return tx;
    }

    // Include in incoming/outgoing totals
    if (openingDate === null || tx.date >= openingDate) {
      if (tx.incoming) totalIncoming += tx.incoming;
      if (tx.outgoing) totalOutgoing += tx.outgoing;
    }

    // Running Balance calculation
    if (openingBal === null || openingDate === null || tx.date < openingDate) {
      return { ...tx, runningBalance: null };
    } else {
      runningBal = (runningBal || 0) + (tx.incoming || 0) - (tx.outgoing || 0);
      return { ...tx, runningBalance: Number(runningBal.toFixed(2)) };
    }
  });

  const calculatedCurrentBalance = openingBal !== null ? Number((openingBal + totalIncoming - totalOutgoing).toFixed(2)) : null;

  return {
    bank: {
      ...bank,
      openingBalance: openingBal,
      openingBalanceDate: openingDate,
      isOpeningLocked: Boolean(bank.isOpeningLocked),
      totalIncoming: Number(totalIncoming.toFixed(2)),
      totalOutgoing: Number(totalOutgoing.toFixed(2)),
      currentBalance: calculatedCurrentBalance
    },
    transactions: finalTransactions
  };
}

// GET /api/banks (Read-only for Admin & Manager)
router.get('/', async (req, res) => {
  try {
    const allBanks = await db.select().from(banks).orderBy(desc(banks.createdAt));
    const result = [];

    for (const b of allBanks) {
      const ledger = await buildBankLedger(b.id);
      result.push(ledger.bank);
    }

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
    const summary = [];

    for (const b of allBanks) {
      const ledger = await buildBankLedger(b.id);
      summary.push({
        bankAccountId: b.id,
        totalOutflow: ledger.bank.totalOutgoing,
        totalIncoming: ledger.bank.totalIncoming,
        currentBalance: ledger.bank.currentBalance
      });
    }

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
    const ledger = await buildBankLedger(id);
    if (!ledger) return res.status(404).json({ error: 'Bank account not found' });

    res.json({
      ...ledger.bank,
      transactionsCount: ledger.transactions.length,
      transactions: ledger.transactions
    });
  } catch (err) {
    console.error('Error in GET /api/banks/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/banks/:id/ledger
router.get('/:id/ledger', async (req, res) => {
  try {
    const { id } = req.params;
    const ledger = await buildBankLedger(id);
    if (!ledger) return res.status(404).json({ error: 'Bank account not found' });

    res.json(ledger);
  } catch (err) {
    console.error('Error in GET /api/banks/:id/ledger:', err);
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

// POST /api/banks/:id/opening-balance (Admin only - Immutable once set)
router.post('/:id/opening-balance', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { amount, date } = req.body;

    const [b] = await db.select().from(banks).where(eq(banks.id, id));
    if (!b) return res.status(404).json({ error: 'Bank account not found' });

    if (b.isOpeningLocked) {
      return res.status(400).json({ error: 'Validation Error: Bank opening balance is immutable once established.' });
    }

    const numAmt = Number(amount);
    if (isNaN(numAmt) || numAmt < 0) {
      return res.status(400).json({ error: 'Validation Error: Opening balance amount must be zero or a positive number.' });
    }

    const openingDate = date || new Date().toISOString().split('T')[0];

    const [updated] = await db.update(banks).set({
      openingBalance: String(numAmt),
      openingBalanceDate: openingDate,
      isOpeningLocked: true
    }).where(eq(banks.id, id)).returning();

    await logAudit({
      req,
      action: 'SET_BANK_OPENING_BALANCE',
      entity: 'bank',
      entityId: id,
      details: { openingBalance: numAmt, openingBalanceDate: openingDate }
    });

    const ledger = await buildBankLedger(id);
    res.json(ledger);
  } catch (err) {
    console.error('Error in POST /api/banks/:id/opening-balance:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/banks/:id/manual-entry (Admin only)
router.post('/:id/manual-entry', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { entryType, partyName, particulars, amount, date, referenceNo, remarks } = req.body;

    const [b] = await db.select().from(banks).where(eq(banks.id, id));
    if (!b) return res.status(404).json({ error: 'Bank account not found' });

    const type = (entryType || '').toLowerCase().trim();
    if (type !== 'incoming' && type !== 'outgoing') {
      return res.status(400).json({ error: 'Validation Error: entryType must be incoming or outgoing.' });
    }

    if (!partyName || !partyName.trim()) {
      return res.status(400).json({ error: 'Validation Error: partyName is required.' });
    }
    if (!particulars || !particulars.trim()) {
      return res.status(400).json({ error: 'Validation Error: particulars are required.' });
    }

    const numAmt = Number(amount);
    if (!numAmt || numAmt <= 0) {
      return res.status(400).json({ error: 'Validation Error: Amount must be greater than zero.' });
    }

    const entryId = req.body.id || `mble-${Date.now()}`;
    const [inserted] = await db.insert(bankLedgerEntries).values({
      id: entryId,
      bankAccountId: id,
      entryType: type,
      partyName: partyName.trim(),
      particulars: particulars.trim(),
      amount: String(numAmt),
      date: date || new Date().toISOString().split('T')[0],
      referenceNo: referenceNo ? referenceNo.trim() : '',
      remarks: remarks ? remarks.trim() : ''
    }).returning();

    await logAudit({
      req,
      action: 'ADD_BANK_MANUAL_ENTRY',
      entity: 'bank_ledger_entry',
      entityId: inserted.id,
      details: { bankAccountId: id, entryType: type, amount: numAmt, partyName: partyName.trim() }
    });

    const ledger = await buildBankLedger(id);
    res.status(201).json({
      entry: inserted,
      ledger
    });
  } catch (err) {
    console.error('Error in POST /api/banks/:id/manual-entry:', err);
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

