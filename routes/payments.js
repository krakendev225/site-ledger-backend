import express from 'express';
import { db } from '../db/index.js';
import { payments, sites, suppliers, expenses, paymentAllocations, employees, employeeSalaryPeriods, banks, properties, supplyProjects, supplyItems } from '../db/schema.js';
import { eq, desc, inArray, and } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

// GET /api/payments (Read-only for both Admin & Manager)
router.get('/', async (req, res) => {
  try {
    const { accountId, siteId, supplyProjectId, paymentMethod, month, from, to } = req.query;

    const allPayments = await db.select().from(payments).orderBy(desc(payments.date));
    const allSuppliers = await db.select().from(suppliers);
    const allSites = await db.select().from(sites);
    const allAllocations = await db.select().from(paymentAllocations);
    const allExpenses = await db.select().from(expenses);
    const allSupplyProjects = await db.select().from(supplyProjects);

    let filtered = allPayments;

    if (accountId) {
      filtered = filtered.filter(p => p.supplierId === accountId);
    }
    if (siteId) {
      filtered = filtered.filter(p => p.siteId === siteId);
    }
    if (supplyProjectId) {
      filtered = filtered.filter(p => p.supplyProjectId === supplyProjectId);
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
      const acc = p.supplierId ? allSuppliers.find(a => a.id === p.supplierId) : null;
      const site = allSites.find(s => s.id === p.siteId);
      const sp = p.supplyProjectId ? allSupplyProjects.find(s => s.id === p.supplyProjectId) : null;
      const exp = p.expenseId ? allExpenses.find(e => e.id === p.expenseId) : null;
      const pAllocations = allAllocations.filter(a => a.paymentId === p.id);

      const clearedBills = pAllocations.map(a => {
        const allocExp = allExpenses.find(e => e.id === a.expenseId);
        return {
          expenseId: a.expenseId,
          billNo: allocExp ? (allocExp.billNo || `EXP-${allocExp.id.slice(-4)}`) : a.expenseId,
          category: allocExp ? allocExp.category : '',
          amount: Number(a.amount)
        };
      });

      let partyName = 'Direct Clearance';
      if (sp) {
        partyName = sp.name;
      } else if (acc) {
        partyName = acc.name;
      } else if (exp) {
        partyName = exp.party || 'Site Vendor';
      }

      return {
        ...p,
        accountId: p.supplierId || null,
        date: String(p.date).split('T')[0],
        amount: Number(p.amount),
        partyName,
        partyCategory: acc ? acc.category : (exp ? exp.category : (sp ? 'Services & Supply' : '')),
        siteName: site ? site.name : (sp ? sp.name : '—'),
        clearedBills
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
      employeeId,
      bankAccountId,
      propertyId,
      salaryPeriodId,
      supplyProjectId,
      paymentContext,
      date,
      amount,
      paymentMethod,
      referenceNo,
      expenseId,
      isAdvance,
      remarks,
      category,
      allocations = []
    } = req.body;

    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      return res.status(400).json({ error: 'Validation Error: Payment amount must be greater than zero.' });
    }

    // 1. Property Payment Rejection
    if (propertyId) {
      return res.status(400).json({ error: 'Validation Error: Property payments are not enabled in this version.' });
    }

    // 2. Bank Account Rules
    const method = (paymentMethod || 'cash').toLowerCase().trim();
    if (method !== 'cash' && method !== 'bank' && method !== 'cheque') {
      return res.status(400).json({ error: 'Validation Error: paymentMethod must be cash, bank, or cheque.' });
    }

    let finalBankAccountId = bankAccountId || null;
    if (method === 'bank') {
      if (!finalBankAccountId) {
        return res.status(400).json({ error: 'Validation Error: Bank payments must specify a valid bankAccountId.' });
      }
      const [b] = await db.select().from(banks).where(and(eq(banks.id, finalBankAccountId), eq(banks.status, 'active')));
      if (!b) {
        return res.status(400).json({ error: `Validation Error: Active bank account '${finalBankAccountId}' does not exist.` });
      }
    } else if (method === 'cash') {
      if (bankAccountId) {
        return res.status(400).json({ error: 'Validation Error: Cash payments cannot specify a bankAccountId.' });
      }
    }

    const finalSupplierId = accountId || supplierId || null;
    const finalEmployeeId = employeeId || null;
    const finalSupplyProjectId = supplyProjectId || null;
    const reqContext = (paymentContext || '').trim().toLowerCase();
    const targetExpenseId = expenseId || (allocations.length === 1 && !finalSupplierId ? allocations[0].expenseId : null);

    // ================= CONTEXT CLASSIFICATION & STATE MACHINE =================
    // Context S: Services & Supply Receipt Payment
    if (reqContext === 'supply_receipt' || finalSupplyProjectId) {
      if (!finalSupplyProjectId) {
        return res.status(400).json({ error: 'Validation Error: Services & Supply receipt requires a supplyProjectId.' });
      }
      if (finalSupplierId || targetExpenseId || siteId || finalEmployeeId) {
        return res.status(400).json({ error: 'Validation Error: Supply receipt payment cannot be combined with supplierId, siteId, expenseId, or employeeId.' });
      }

      const result = await db.transaction(async (tx) => {
        const [sp] = await tx.select().from(supplyProjects).where(eq(supplyProjects.id, finalSupplyProjectId));
        if (!sp) {
          throw new Error(`Validation Error: Supply project '${finalSupplyProjectId}' does not exist.`);
        }

        const items = await tx.select().from(supplyItems).where(eq(supplyItems.projectId, finalSupplyProjectId));
        const existingReceipts = await tx.select().from(payments).where(
          and(eq(payments.supplyProjectId, finalSupplyProjectId), eq(payments.paymentContext, 'supply_receipt'))
        );

        const totalBilled = items.reduce((sum, i) => sum + Number(i.amount || 0), 0);
        const totalReceived = existingReceipts.reduce((sum, r) => sum + Number(r.amount || 0), 0);
        const pendingReceipt = Math.max(0, totalBilled - totalReceived);

        if (pendingReceipt <= 0.01) {
          throw new Error(`Validation Error: Supply project '${sp.name}' is already fully received.`);
        }
        if (numAmount > pendingReceipt + 0.01) {
          throw new Error(`Validation Error: Receipt amount (Rs. ${numAmount}) exceeds remaining pending receipt (Rs. ${pendingReceipt.toFixed(2)}).`);
        }

        const paymentId = req.body.id || `pay-${Date.now()}`;
        const [insertedPayment] = await tx.insert(payments).values({
          id: paymentId,
          paymentContext: 'supply_receipt',
          supplyProjectId: finalSupplyProjectId,
          bankAccountId: (method === 'bank' || (method === 'cheque' && finalBankAccountId)) ? finalBankAccountId : null,
          date: date || new Date().toISOString().split('T')[0],
          amount: String(numAmount),
          paymentMethod: method,
          referenceNo: referenceNo || '',
          category: 'Supply Receipt',
          remarks: remarks || `Receipt against supply project ${sp.name}`
        }).returning();

        return insertedPayment;
      });

      await logAudit({
        req,
        action: 'RECORD_SUPPLY_RECEIPT',
        entity: 'payment',
        entityId: result.id,
        details: { supplyProjectId: finalSupplyProjectId, amount: numAmount, method }
      });

      return res.status(201).json({
        ...result,
        accountId: null,
        date: String(result.date).split('T')[0],
        amount: Number(result.amount)
      });
    }

    // ================= CONTEXT CLASSIFICATION & STATE MACHINE =================
    // Context A: Employee Salary Payment
    if (finalEmployeeId) {
      if (finalSupplierId || targetExpenseId || siteId) {
        return res.status(400).json({ error: 'Validation Error: Employee salary payments cannot be combined with supplierId, siteId, or expenseId.' });
      }

      const result = await db.transaction(async (tx) => {
        let targetPeriodId = salaryPeriodId;

        if (!targetPeriodId) {
          const payDate = date ? new Date(date) : new Date();
          const pYear = payDate.getFullYear();
          const pMonth = payDate.getMonth() + 1;

          let [existingPeriod] = await tx.select().from(employeeSalaryPeriods).where(
            and(
              eq(employeeSalaryPeriods.employeeId, finalEmployeeId),
              eq(employeeSalaryPeriods.periodYear, pYear),
              eq(employeeSalaryPeriods.periodMonth, pMonth)
            )
          );

          if (!existingPeriod) {
            const [emp] = await tx.select().from(employees).where(eq(employees.id, finalEmployeeId));
            if (!emp) throw new Error(`Validation Error: Employee '${finalEmployeeId}' does not exist.`);

            const lastDay = new Date(pYear, pMonth, 0).getDate();
            const dueDay = Math.min(emp.salaryDueDay || 15, lastDay);
            const mStr = String(pMonth).padStart(2, '0');
            const dStr = String(dueDay).padStart(2, '0');
            const dueDate = `${pYear}-${mStr}-${dStr}`;

            const generatedId = `period-${finalEmployeeId}-${pYear}-${mStr}`;
            [existingPeriod] = await tx.insert(employeeSalaryPeriods).values({
              id: generatedId,
              employeeId: finalEmployeeId,
              periodYear: pYear,
              periodMonth: pMonth,
              salaryAmount: String(emp.monthlySalary),
              dueDate,
              status: 'unpaid'
            }).returning();
          }
          targetPeriodId = existingPeriod.id;
        }

        // Find salary period
        const [period] = await tx.select().from(employeeSalaryPeriods).where(eq(employeeSalaryPeriods.id, targetPeriodId));
        if (!period) {
          throw new Error(`Validation Error: Salary period '${targetPeriodId}' does not exist.`);
        }
        if (period.employeeId !== finalEmployeeId) {
          throw new Error(`Validation Error: Salary period '${targetPeriodId}' does not belong to employee '${finalEmployeeId}'.`);
        }

        // Calculate paid amount against period
        const periodPayments = await tx.select().from(payments).where(eq(payments.salaryPeriodId, salaryPeriodId));
        const paidSoFar = periodPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
        const periodAmount = Number(period.salaryAmount) || 0;
        const remainingDue = Math.max(0, periodAmount - paidSoFar);

        if (remainingDue <= 0.01) {
          throw new Error(`Validation Error: Salary period is already fully paid.`);
        }
        if (numAmount > remainingDue + 0.01) {
          throw new Error(`Validation Error: Payment amount (Rs. ${numAmount}) exceeds remaining salary due (Rs. ${remainingDue}).`);
        }

        const paymentId = req.body.id || `pay-${Date.now()}`;
        const [insertedPayment] = await tx.insert(payments).values({
          id: paymentId,
          paymentContext: 'employee_salary',
          employeeId: finalEmployeeId,
          salaryPeriodId: targetPeriodId,
          bankAccountId: method === 'bank' ? finalBankAccountId : null,
          date: date || new Date().toISOString().split('T')[0],
          amount: String(numAmount),
          paymentMethod: method,
          referenceNo: referenceNo || '',
          category: 'Salary',
          remarks: remarks || `Salary payment for period ${period.periodYear}-${period.periodMonth}`
        }).returning();

        // Update period status
        const newTotalPaid = paidSoFar + numAmount;
        const newStatus = newTotalPaid >= periodAmount - 0.01 ? 'paid' : 'partial';
        await tx.update(employeeSalaryPeriods).set({ status: newStatus }).where(eq(employeeSalaryPeriods.id, targetPeriodId));

        return insertedPayment;
      });

      await logAudit({
        req,
        action: 'PAY_EMPLOYEE_SALARY',
        entity: 'payment',
        entityId: result.id,
        details: { employeeId: finalEmployeeId, salaryPeriodId, amount: numAmount, method }
      });

      return res.status(201).json({
        ...result,
        accountId: null,
        date: String(result.date).split('T')[0],
        amount: Number(result.amount)
      });
    }

    // Context B: Direct Site Expense Clearance (site_clearance)
    if (reqContext === 'site_clearance' || (!finalSupplierId && targetExpenseId)) {
      if (finalSupplierId) {
        return res.status(400).json({ error: 'Validation Error: Site direct expense clearance cannot have a supplierId.' });
      }
      if (!targetExpenseId) {
        return res.status(400).json({ error: 'Validation Error: Site direct expense clearance requires an expenseId.' });
      }

      const result = await db.transaction(async (tx) => {
        const [targetExpense] = await tx.select().from(expenses).where(eq(expenses.id, targetExpenseId));
        if (!targetExpense) {
          throw new Error(`Validation Error: Target expense '${targetExpenseId}' does not exist.`);
        }

        const finalSiteId = siteId || targetExpense.siteId;
        if (!finalSiteId) {
          throw new Error(`Validation Error: Site direct expense clearance requires a siteId.`);
        }
        if (siteId && siteId !== targetExpense.siteId) {
          throw new Error(`Validation Error: Payment siteId '${siteId}' does not match expense siteId '${targetExpense.siteId}'.`);
        }

        const existingPayments = await tx.select().from(payments).where(eq(payments.expenseId, targetExpenseId));
        const allAllocations = await tx.select().from(paymentAllocations).where(eq(paymentAllocations.expenseId, targetExpenseId));

        const directPaid = existingPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
        const allocPaid = allAllocations.reduce((sum, a) => sum + Number(a.amount || 0), 0);
        const currentPaid = directPaid + allocPaid;

        const billAmount = Number(targetExpense.amount) || 0;
        const currentPending = Math.max(0, billAmount - currentPaid);

        if (currentPending <= 0.01) {
          throw new Error(`Validation Error: Expense '${targetExpense.billNo || targetExpense.id}' is already fully paid.`);
        }
        if (numAmount > currentPending + 0.01) {
          throw new Error(`Validation Error: Payment amount (Rs. ${numAmount}) cannot exceed remaining pending amount (Rs. ${currentPending}).`);
        }

        const paymentId = req.body.id || `pay-${Date.now()}`;

        const [insertedPayment] = await tx.insert(payments).values({
          id: paymentId,
          paymentContext: 'site_clearance',
          supplierId: null,
          siteId: finalSiteId,
          expenseId: targetExpense.id,
          bankAccountId: method === 'bank' ? finalBankAccountId : null,
          date: date || new Date().toISOString().split('T')[0],
          amount: String(numAmount),
          paymentMethod: method,
          referenceNo: referenceNo || '',
          category: targetExpense.category,
          isAdvance: false,
          remarks: remarks || `Clearance payment against expense ${targetExpense.id}`
        }).returning();

        return insertedPayment;
      });

      await logAudit({
        req,
        action: 'CLEAR_SITE_EXPENSE_PAYMENT',
        entity: 'payment',
        entityId: result.id,
        details: { expenseId: targetExpenseId, siteId: result.siteId, amount: numAmount, method }
      });

      return res.status(201).json({
        ...result,
        accountId: null,
        date: String(result.date).split('T')[0],
        amount: Number(result.amount),
        allocations: []
      });
    }

    // Context C: Supplier Payment
    if (finalSupplierId) {
      const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, finalSupplierId));
      if (!supplier) {
        return res.status(400).json({ error: `Validation Error: Supplier '${finalSupplierId}' does not exist.` });
      }

      let finalAllocations = allocations;
      if ((!finalAllocations || finalAllocations.length === 0) && expenseId) {
        finalAllocations = [{ expenseId, amount: numAmount }];
      }

      if (!finalAllocations || finalAllocations.length === 0) {
        return res.status(400).json({ error: 'Validation Error: Every Supplier payment must be associated with at least one bill allocation.' });
      }

      const totalAllocated = finalAllocations.reduce((sum, a) => sum + Number(a.amount || 0), 0);
      if (Math.abs(totalAllocated - numAmount) > 0.01) {
        return res.status(400).json({ error: `Validation Error: Total allocated amount (Rs. ${totalAllocated}) must equal payment amount (Rs. ${numAmount}).` });
      }

      const expIdSet = new Set();
      for (const alloc of finalAllocations) {
        if (!alloc.expenseId) {
          return res.status(400).json({ error: 'Validation Error: Invalid expense allocation without expenseId.' });
        }
        if (Number(alloc.amount) <= 0) {
          return res.status(400).json({ error: 'Validation Error: Allocation amount must be greater than zero.' });
        }
        if (expIdSet.has(alloc.expenseId)) {
          return res.status(400).json({ error: 'Validation Error: Duplicate expense allocations are not allowed in a single payment.' });
        }
        expIdSet.add(alloc.expenseId);
      }

      const result = await db.transaction(async (tx) => {
        const targetExpenseIds = Array.from(expIdSet);
        const targetExpenses = await tx.select().from(expenses).where(inArray(expenses.id, targetExpenseIds));

        if (targetExpenses.length !== targetExpenseIds.length) {
          throw new Error('Validation Error: One or more referenced bills/expenses do not exist.');
        }

        for (const exp of targetExpenses) {
          if (exp.supplierId !== finalSupplierId) {
            throw new Error(`Validation Error: Cannot allocate payment to bill '${exp.billNo || exp.id}' belonging to a different supplier.`);
          }
        }

        const existingAllocations = await tx.select().from(paymentAllocations).where(inArray(paymentAllocations.expenseId, targetExpenseIds));
        const existingPayments = await tx.select().from(payments).where(eq(payments.supplierId, finalSupplierId));
        const allocatedPaymentIds = new Set((await tx.select().from(paymentAllocations)).map(a => a.paymentId));

        let partialCount = 0;

        for (const alloc of finalAllocations) {
          const exp = targetExpenses.find(e => e.id === alloc.expenseId);
          const billAmount = Number(exp.amount) || 0;

          const alreadyAllocated = existingAllocations
            .filter(a => a.expenseId === exp.id)
            .reduce((sum, a) => sum + Number(a.amount || 0), 0);

          const legacyPaid = existingPayments
            .filter(p => p.expenseId === exp.id && !allocatedPaymentIds.has(p.id))
            .reduce((sum, p) => sum + Number(p.amount || 0), 0);

          const alreadyPaid = alreadyAllocated + legacyPaid;
          const remainingAmount = Math.max(0, billAmount - alreadyPaid);
          const allocAmount = Number(alloc.amount);

          if (remainingAmount <= 0.01) {
            throw new Error(`Validation Error: Bill '${exp.billNo || exp.id}' is already fully paid.`);
          }
          if (allocAmount > remainingAmount + 0.01) {
            throw new Error(`Validation Error: Allocation amount (Rs. ${allocAmount}) exceeds remaining bill balance (Rs. ${remainingAmount}) for bill '${exp.billNo || exp.id}'.`);
          }

          if (allocAmount < remainingAmount - 0.01) {
            partialCount++;
          }
        }

        if (finalAllocations.length > 1 && partialCount > 0) {
          throw new Error('Validation Error: Partial payment allocation across multiple bills is not supported. A payment may fully clear multiple bills or partially clear ONE selected bill.');
        }

        const paymentId = req.body.id || `pay-${Date.now()}`;
        let finalCategory = category || null;
        let finalSiteId = siteId || null;

        if (targetExpenses.length > 0) {
          if (!finalCategory) finalCategory = targetExpenses[0].category;
          if (!finalSiteId) finalSiteId = targetExpenses[0].siteId;
        }

        const [insertedPayment] = await tx.insert(payments).values({
          id: paymentId,
          paymentContext: 'supplier_payment',
          supplierId: finalSupplierId,
          siteId: finalSiteId,
          expenseId: targetExpenses.length === 1 ? targetExpenses[0].id : null,
          bankAccountId: method === 'bank' ? finalBankAccountId : null,
          date: date || new Date().toISOString().split('T')[0],
          amount: String(numAmount),
          paymentMethod: method,
          referenceNo: referenceNo || '',
          category: finalCategory,
          isAdvance: Boolean(isAdvance),
          remarks: remarks || ''
        }).returning();

        const createdAllocations = [];
        for (let i = 0; i < finalAllocations.length; i++) {
          const alloc = finalAllocations[i];
          const [insertedAlloc] = await tx.insert(paymentAllocations).values({
            id: `alloc-${Date.now()}-${i}`,
            paymentId: insertedPayment.id,
            expenseId: alloc.expenseId,
            amount: String(alloc.amount)
          }).returning();
          createdAllocations.push(insertedAlloc);
        }

        return {
          payment: insertedPayment,
          allocations: createdAllocations
        };
      });

      await logAudit({
        req,
        action: 'RECORD_PAYMENT',
        entity: 'payment',
        entityId: result.payment.id,
        details: {
          supplierId: finalSupplierId,
          amount: numAmount,
          method,
          allocations: result.allocations.map(a => ({ expenseId: a.expenseId, amount: Number(a.amount) }))
        }
      });

      return res.status(201).json({
        ...result.payment,
        accountId: result.payment.supplierId,
        date: String(result.payment.date).split('T')[0],
        amount: Number(result.payment.amount),
        allocations: result.allocations.map(a => ({ expenseId: a.expenseId, amount: Number(a.amount) }))
      });
    }

    return res.status(400).json({ error: 'Validation Error: Payment must specify a valid context (site clearance, supplier payment, or employee salary).' });

  } catch (err) {
    if (err.message && err.message.startsWith('Validation Error:')) {
      return res.status(400).json({ error: err.message });
    }
    console.error('Error in POST /api/payments:', err);
    res.status(500).json({ error: err.message });
  }
});


export default router;
