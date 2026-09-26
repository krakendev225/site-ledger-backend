import express from 'express';
import { db } from '../db/index.js';
import { ledgerAccounts, ledgerTransactions } from '../db/schema.js';
import { eq, and, desc, asc, ilike } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

const fmtDate = (d) => {
  if (!d) return '';
  return String(d).split('T')[0];
};

// Helper: Calculate deterministic balance for a ledger account
export function calculateAccountBalance(account, transactions = []) {
  const opBal = Number(account.openingBalance || 0);
  const opDir = account.openingBalanceDirection || 'payable'; // 'payable' | 'receivable'

  let totalIn = 0; // Money Received / Loan Received
  let totalOut = 0; // Money Given / Loan Repaid

  transactions.forEach(tx => {
    const amt = Number(tx.amount || 0);
    if (tx.direction === 'in') {
      totalIn += amt;
    } else if (tx.direction === 'out') {
      totalOut += amt;
    }
  });

  let balance = 0;
  let balanceDirection = account.accountType || 'general';

  if (account.accountType === 'payable') {
    // Payable = Business owes money.
    // Opening Payable + Money Received (in) - Money Given (out)
    const opPayable = opDir === 'payable' ? opBal : -opBal;
    const netPayable = opPayable + totalIn - totalOut;

    if (netPayable >= 0) {
      balance = netPayable;
      balanceDirection = 'payable';
    } else {
      balance = Math.abs(netPayable);
      balanceDirection = 'receivable';
    }
  } else if (account.accountType === 'receivable') {
    // Receivable = Person owes money to business.
    // Opening Receivable + Money Given (out) - Money Received (in)
    const opReceivable = opDir === 'receivable' ? opBal : -opBal;
    const netReceivable = opReceivable + totalOut - totalIn;

    if (netReceivable >= 0) {
      balance = netReceivable;
      balanceDirection = 'receivable';
    } else {
      balance = Math.abs(netReceivable);
      balanceDirection = 'payable';
    }
  } else {
    // General
    const net = (opDir === 'receivable' ? opBal : -opBal) + totalOut - totalIn;
    if (net >= 0) {
      balance = net;
      balanceDirection = 'receivable';
    } else {
      balance = Math.abs(net);
      balanceDirection = 'payable';
    }
  }

  return {
    openingBalance: opBal,
    openingBalanceDirection: opDir,
    totalIn,
    totalOut,
    currentBalance: balance,
    currentBalanceDirection: balanceDirection
  };
}

// 1. GET /api/ledgers - List all ledger accounts with calculated balances & search
router.get('/', async (req, res) => {
  try {
    const { q, active } = req.query;

    const allAccounts = await db.select().from(ledgerAccounts).orderBy(asc(ledgerAccounts.name));
    const allTxs = await db.select().from(ledgerTransactions);

    let filtered = allAccounts;

    if (q) {
      const searchTerm = q.toLowerCase();
      filtered = filtered.filter(a => a.name.toLowerCase().includes(searchTerm) || (a.description && a.description.toLowerCase().includes(searchTerm)));
    }

    if (active === 'true') {
      filtered = filtered.filter(a => a.isActive);
    }

    const result = filtered.map(acc => {
      const accTxs = allTxs.filter(tx => tx.ledgerAccountId === acc.id);
      const calc = calculateAccountBalance(acc, accTxs);

      return {
        ...acc,
        openingBalance: Number(acc.openingBalance || 0),
        transactionCount: accTxs.length,
        ...calc
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error in GET /api/ledgers:', err);
    res.status(500).json({ error: err.message });
  }
});

// 2. POST /api/ledgers - Create new ledger account (Admin Only)
router.post('/', requireAdmin, async (req, res) => {
  try {
    const { name, accountType, openingBalance, openingBalanceDirection, description } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Ledger account name is required.' });
    }

    const type = accountType && ['receivable', 'payable', 'general'].includes(accountType) ? accountType : 'general';
    const opBal = Number(openingBalance) || 0;
    const opDir = openingBalanceDirection && ['payable', 'receivable'].includes(openingBalanceDirection) ? openingBalanceDirection : (type === 'receivable' ? 'receivable' : 'payable');

    const newId = `ledg-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;

    const newAccount = {
      id: newId,
      name: name.trim(),
      accountType: type,
      openingBalance: String(opBal),
      openingBalanceDirection: opDir,
      isActive: true,
      description: description ? description.trim() : null,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    await db.insert(ledgerAccounts).values(newAccount);

    logAudit(req, {
      action: 'CREATE',
      entity: 'ledger_accounts',
      entityId: newId,
      details: { name: newAccount.name, accountType: type, openingBalance: opBal }
    });

    const calc = calculateAccountBalance(newAccount, []);

    res.status(201).json({
      ...newAccount,
      openingBalance: opBal,
      transactionCount: 0,
      ...calc
    });
  } catch (err) {
    console.error('Error in POST /api/ledgers:', err);
    res.status(500).json({ error: err.message });
  }
});

// 3. GET /api/ledgers/:id - Get single account details and transaction history
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [acc] = await db.select().from(ledgerAccounts).where(eq(ledgerAccounts.id, id));

    if (!acc) {
      return res.status(404).json({ error: 'Ledger account not found.' });
    }

    const txs = await db.select().from(ledgerTransactions).where(eq(ledgerTransactions.ledgerAccountId, id)).orderBy(desc(ledgerTransactions.date), desc(ledgerTransactions.createdAt));
    const calc = calculateAccountBalance(acc, txs);

    res.json({
      ...acc,
      openingBalance: Number(acc.openingBalance || 0),
      transactions: txs.map(t => ({
        ...t,
        amount: Number(t.amount || 0),
        date: fmtDate(t.date)
      })),
      transactionCount: txs.length,
      ...calc
    });
  } catch (err) {
    console.error('Error in GET /api/ledgers/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// 4. PATCH /api/ledgers/:id - Update account / deactivate (Admin Only)
router.patch('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, accountType, description, isActive } = req.body;

    const [existing] = await db.select().from(ledgerAccounts).where(eq(ledgerAccounts.id, id));
    if (!existing) {
      return res.status(404).json({ error: 'Ledger account not found.' });
    }

    const updates = {
      updatedAt: new Date()
    };

    if (name !== undefined && name.trim()) updates.name = name.trim();
    if (accountType !== undefined && ['receivable', 'payable', 'general'].includes(accountType)) updates.accountType = accountType;
    if (description !== undefined) updates.description = description ? description.trim() : null;
    if (isActive !== undefined) updates.isActive = Boolean(isActive);

    await db.update(ledgerAccounts).set(updates).where(eq(ledgerAccounts.id, id));

    const [updated] = await db.select().from(ledgerAccounts).where(eq(ledgerAccounts.id, id));
    const txs = await db.select().from(ledgerTransactions).where(eq(ledgerTransactions.ledgerAccountId, id));
    const calc = calculateAccountBalance(updated, txs);

    logAudit(req, {
      action: 'UPDATE',
      entity: 'ledger_accounts',
      entityId: id,
      details: updates
    });

    res.json({
      ...updated,
      openingBalance: Number(updated.openingBalance || 0),
      transactionCount: txs.length,
      ...calc
    });
  } catch (err) {
    console.error('Error in PATCH /api/ledgers/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// 5. GET /api/ledgers/:id/transactions - List transactions for specific account
router.get('/:id/transactions', async (req, res) => {
  try {
    const { id } = req.params;
    const { from, to } = req.query;

    let txs = await db.select().from(ledgerTransactions).where(eq(ledgerTransactions.ledgerAccountId, id)).orderBy(desc(ledgerTransactions.date), desc(ledgerTransactions.createdAt));

    if (from) txs = txs.filter(t => fmtDate(t.date) >= from);
    if (to) txs = txs.filter(t => fmtDate(t.date) <= to);

    res.json(txs.map(t => ({
      ...t,
      amount: Number(t.amount || 0),
      date: fmtDate(t.date)
    })));
  } catch (err) {
    console.error('Error in GET /api/ledgers/:id/transactions:', err);
    res.status(500).json({ error: err.message });
  }
});

// 6. POST /api/ledgers/:id/transactions - Add transaction to account (Admin Only)
router.post('/:id/transactions', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { date, particulars, amount, direction, referenceNo, remarks } = req.body;

    const [acc] = await db.select().from(ledgerAccounts).where(eq(ledgerAccounts.id, id));
    if (!acc) {
      return res.status(404).json({ error: 'Ledger account not found.' });
    }

    if (!date) {
      return res.status(400).json({ error: 'Transaction date is required.' });
    }
    if (!particulars || !particulars.trim()) {
      return res.status(400).json({ error: 'Transaction particulars/description is required.' });
    }
    const numAmount = Number(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      return res.status(400).json({ error: 'Transaction amount must be greater than zero.' });
    }
    if (!direction || !['in', 'out'].includes(direction)) {
      return res.status(400).json({ error: 'Direction must be "in" (Received) or "out" (Given).' });
    }

    const txId = `tx-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;

    const newTx = {
      id: txId,
      ledgerAccountId: id,
      date: fmtDate(date),
      particulars: particulars.trim(),
      amount: String(numAmount),
      direction,
      referenceNo: referenceNo ? referenceNo.trim() : null,
      remarks: remarks ? remarks.trim() : null,
      createdAt: new Date()
    };

    await db.insert(ledgerTransactions).values(newTx);

    logAudit(req, {
      action: 'CREATE',
      entity: 'ledger_transactions',
      entityId: txId,
      details: { accountId: id, amount: numAmount, direction, particulars }
    });

    const allTxs = await db.select().from(ledgerTransactions).where(eq(ledgerTransactions.ledgerAccountId, id));
    const calc = calculateAccountBalance(acc, allTxs);

    res.status(201).json({
      transaction: {
        ...newTx,
        amount: numAmount
      },
      accountSummary: {
        ...acc,
        openingBalance: Number(acc.openingBalance || 0),
        transactionCount: allTxs.length,
        ...calc
      }
    });
  } catch (err) {
    console.error('Error in POST /api/ledgers/:id/transactions:', err);
    res.status(500).json({ error: err.message });
  }
});

// 7. GET /api/ledger-transactions - List transactions across ALL accounts
router.get('/all/transactions', async (req, res) => {
  try {
    const { q, accountId, from, to } = req.query;

    const allTxs = await db.select().from(ledgerTransactions).orderBy(desc(ledgerTransactions.date), desc(ledgerTransactions.createdAt));
    const allAccs = await db.select().from(ledgerAccounts);

    const accMap = new Map(allAccs.map(a => [a.id, a]));

    let filtered = allTxs.map(t => {
      const acc = accMap.get(t.ledgerAccountId);
      return {
        ...t,
        amount: Number(t.amount || 0),
        date: fmtDate(t.date),
        accountName: acc ? acc.name : 'Unknown Account',
        accountType: acc ? acc.accountType : 'general'
      };
    });

    if (accountId) {
      filtered = filtered.filter(t => t.ledgerAccountId === accountId);
    }

    if (from) filtered = filtered.filter(t => t.date >= from);
    if (to) filtered = filtered.filter(t => t.date <= to);

    if (q) {
      const searchTerm = q.toLowerCase();
      filtered = filtered.filter(t =>
        t.particulars.toLowerCase().includes(searchTerm) ||
        t.accountName.toLowerCase().includes(searchTerm) ||
        (t.referenceNo && t.referenceNo.toLowerCase().includes(searchTerm)) ||
        (t.remarks && t.remarks.toLowerCase().includes(searchTerm))
      );
    }

    res.json(filtered);
  } catch (err) {
    console.error('Error in GET /api/ledger-transactions:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
