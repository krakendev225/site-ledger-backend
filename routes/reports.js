import express from 'express';
import { db } from '../db/index.js';
import {
  expenses,
  payments,
  sites,
  suppliers,
  supplyProjects,
  supplyItems,
  bankLedgerEntries,
  employees,
  employeeSalaryPeriods,
  properties,
  banks,
  documents,
  paymentAllocations,
  ledgerAccounts,
  ledgerTransactions
} from '../db/schema.js';
import { eq, and, gte, lte, desc, asc } from 'drizzle-orm';

const router = express.Router();

// Helper to format date
const fmtDate = (d) => {
  if (!d) return '';
  return String(d).split('T')[0];
};

// 1. GET /api/reports/project-sites
router.get('/project-sites', async (req, res) => {
  try {
    const { siteId, from, to } = req.query;

    const allSites = await db.select().from(sites);
    const selectedSite = siteId ? allSites.find(s => s.id === siteId) : allSites[0];

    if (!selectedSite) {
      return res.json({
        site: null,
        kpis: { totalCost: 0, paidAmount: 0, pendingPayment: 0 },
        entryLedger: [],
        paymentHistory: []
      });
    }

    const allExps = await db.select().from(expenses).where(eq(expenses.siteId, selectedSite.id));
    const allPays = await db.select().from(payments).where(eq(payments.siteId, selectedSite.id));
    const allAllocations = await db.select().from(paymentAllocations);
    const allSuppliers = await db.select().from(suppliers);
    const allBanks = await db.select().from(banks);

    let filteredExps = allExps;
    let filteredPays = allPays;

    if (from) {
      filteredExps = filteredExps.filter(e => fmtDate(e.date) >= from);
      filteredPays = filteredPays.filter(p => fmtDate(p.date) >= from);
    }
    if (to) {
      filteredExps = filteredExps.filter(e => fmtDate(e.date) <= to);
      filteredPays = filteredPays.filter(p => fmtDate(p.date) <= to);
    }

    // Map expense allocations
    const entryLedger = filteredExps.map(exp => {
      const sup = exp.supplierId ? allSuppliers.find(s => s.id === exp.supplierId) : null;
      const total = Number(exp.amount || 0);

      // Paid for this specific expense
      let paid = 0;
      if (exp.paymentMode === 'cash') {
        paid = total;
      } else {
        const expAllocs = allAllocations.filter(a => a.expenseId === exp.id);
        paid = expAllocs.reduce((s, a) => s + Number(a.amount || 0), 0);
        // also check direct clearance payments
        const directClearance = allPays
          .filter(p => p.expenseId === exp.id)
          .reduce((s, p) => s + Number(p.amount || 0), 0);
        paid = Math.max(paid, directClearance);
      }

      const pending = Math.max(0, total - paid);

      return {
        id: exp.id,
        date: fmtDate(exp.date),
        description: exp.particulars || exp.category,
        party: exp.party || (sup ? sup.name : 'Direct Cash'),
        total,
        paid,
        pending
      };
    });

    const paymentHistory = filteredPays.map(p => {
      const bank = p.bankAccountId ? allBanks.find(b => b.id === p.bankAccountId) : null;
      return {
        id: p.id,
        date: fmtDate(p.date),
        paymentRef: p.referenceNo || `PAY-${p.id.slice(-4)}`,
        method: p.paymentMethod ? p.paymentMethod.toUpperCase() : 'CASH',
        bankAccount: bank ? `${bank.bankName} — ${bank.accountTitle}` : 'Cash Ledger',
        amount: Number(p.amount || 0)
      };
    });

    const totalCost = entryLedger.reduce((sum, e) => sum + e.total, 0);
    const paidAmount = paymentHistory.reduce((sum, p) => sum + p.amount, 0);
    const pendingPayment = Math.max(0, totalCost - paidAmount);

    res.json({
      site: {
        id: selectedSite.id,
        name: selectedSite.name,
        code: selectedSite.code || selectedSite.id,
        location: selectedSite.location || 'N/A',
        status: selectedSite.status || 'Active',
        startDate: fmtDate(selectedSite.startDate)
      },
      kpis: { totalCost, paidAmount, pendingPayment },
      entryLedger,
      paymentHistory
    });
  } catch (err) {
    console.error('Error in GET /api/reports/project-sites:', err);
    res.status(500).json({ error: err.message });
  }
});

// 2. GET /api/reports/supply-services
router.get('/supply-services', async (req, res) => {
  try {
    const { supplyProjectId, from, to } = req.query;

    const allProjects = await db.select().from(supplyProjects);
    const selectedProject = supplyProjectId ? allProjects.find(p => p.id === supplyProjectId) : allProjects[0];

    if (!selectedProject) {
      return res.json({
        project: null,
        kpis: { totalBilled: 0, totalReceived: 0, pendingReceipt: 0 },
        entries: [],
        receiptHistory: []
      });
    }

    const allItems = await db.select().from(supplyItems).where(eq(supplyItems.projectId, selectedProject.id));
    const allPays = await db.select().from(payments).where(and(
      eq(payments.supplyProjectId, selectedProject.id),
      eq(payments.paymentContext, 'supply_receipt')
    ));
    const allBanks = await db.select().from(banks);

    let filteredItems = allItems;
    let filteredPays = allPays;

    if (from) {
      filteredItems = filteredItems.filter(i => fmtDate(i.date) >= from);
      filteredPays = filteredPays.filter(p => fmtDate(p.date) >= from);
    }
    if (to) {
      filteredItems = filteredItems.filter(i => fmtDate(i.date) <= to);
      filteredPays = filteredPays.filter(p => fmtDate(p.date) <= to);
    }

    const entries = filteredItems.map(item => ({
      id: item.id,
      date: fmtDate(item.date),
      description: item.description,
      quantity: item.quantity ? Number(item.quantity) : 1,
      unit: item.unit || 'Lump Sum',
      unitRate: item.unitRate ? Number(item.unitRate) : Number(item.amount),
      billed: Number(item.amount || 0)
    }));

    const receiptHistory = filteredPays.map(p => {
      const bank = p.bankAccountId ? allBanks.find(b => b.id === p.bankAccountId) : null;
      return {
        id: p.id,
        date: fmtDate(p.date),
        receiptRef: p.referenceNo || `REC-${p.id.slice(-4)}`,
        method: p.paymentMethod ? p.paymentMethod.toUpperCase() : 'CASH',
        bankAccount: bank ? `${bank.bankName} — ${bank.accountTitle}` : 'Cash Ledger',
        received: Number(p.amount || 0)
      };
    });

    const totalBilled = entries.reduce((s, e) => s + e.billed, 0);
    const totalReceived = receiptHistory.reduce((s, r) => s + r.received, 0);
    const pendingReceipt = Math.max(0, totalBilled - totalReceived);

    res.json({
      project: {
        id: selectedProject.id,
        name: selectedProject.name,
        code: selectedProject.code || selectedProject.id,
        status: selectedProject.status || 'Active',
        location: selectedProject.location || 'N/A'
      },
      kpis: { totalBilled, totalReceived, pendingReceipt },
      entries,
      receiptHistory
    });
  } catch (err) {
    console.error('Error in GET /api/reports/supply-services:', err);
    res.status(500).json({ error: err.message });
  }
});

// 3. GET /api/reports/properties
router.get('/properties', async (req, res) => {
  try {
    const { propertyId, from, to } = req.query;

    const allProps = await db.select().from(properties);
    const selectedProperty = propertyId ? allProps.find(p => p.id === propertyId) : allProps[0];

    if (!selectedProperty) {
      return res.json({
        property: null,
        kpis: { propertyStatus: 'N/A', reference: 'N/A', documentsCount: 0 },
        activity: [],
        supportingDocuments: []
      });
    }

    const allPays = await db.select().from(payments).where(eq(payments.propertyId, selectedProperty.id));
    const allDocs = await db.select().from(documents).where(and(
      eq(documents.entityType, 'property'),
      eq(documents.entityId, selectedProperty.id)
    ));

    let filteredPays = allPays;
    if (from) filteredPays = filteredPays.filter(p => fmtDate(p.date) >= from);
    if (to) filteredPays = filteredPays.filter(p => fmtDate(p.date) <= to);

    const activity = filteredPays.map(p => ({
      id: p.id,
      date: fmtDate(p.date),
      type: 'Payment',
      description: p.remarks || 'Property Related Transaction',
      reference: p.referenceNo || `PAY-${p.id.slice(-4)}`,
      amount: Number(p.amount || 0)
    }));

    const supportingDocuments = allDocs.map(d => ({
      id: d.id,
      documentName: d.title || d.fileName || 'Document',
      type: (d.docType || d.mimeType || 'PDF').toUpperCase(),
      dateAdded: fmtDate(d.dateAdded || d.createdAt),
      reference: d.referenceNo || selectedProperty.code || `PROP-${selectedProperty.id.slice(-4)}`
    }));

    res.json({
      property: {
        id: selectedProperty.id,
        name: selectedProperty.name,
        code: selectedProperty.code || `PROP-${selectedProperty.id.slice(-4)}`,
        location: selectedProperty.location || 'N/A',
        propertyType: selectedProperty.propertyType || 'Residential',
        totalValue: Number(selectedProperty.totalValue || 0),
        status: selectedProperty.status || 'Active',
        createdAt: fmtDate(selectedProperty.createdAt),
        description: selectedProperty.description || 'Property record statement'
      },
      kpis: {
        propertyStatus: selectedProperty.status || 'Active',
        reference: selectedProperty.code || `PROP-${selectedProperty.id.slice(-4)}`,
        documentsCount: supportingDocuments.length
      },
      activity,
      supportingDocuments
    });
  } catch (err) {
    console.error('Error in GET /api/reports/properties:', err);
    res.status(500).json({ error: err.message });
  }
});

// 4. GET /api/reports/employees
router.get('/employees', async (req, res) => {
  try {
    const { employeeId, from, to } = req.query;

    const allEmps = await db.select().from(employees);
    const selectedEmployee = employeeId ? allEmps.find(e => e.id === employeeId) : allEmps[0];

    if (!selectedEmployee) {
      return res.json({
        employee: null,
        kpis: { monthlySalary: 0, paidAmount: 0, remainingDue: 0 },
        payrollHistory: [],
        upcomingPayroll: []
      });
    }

    const periods = await db.select().from(employeeSalaryPeriods).where(eq(employeeSalaryPeriods.employeeId, selectedEmployee.id));
    const allPays = await db.select().from(payments).where(and(
      eq(payments.employeeId, selectedEmployee.id),
      eq(payments.paymentContext, 'employee_salary')
    ));

    const monthlySalary = Number(selectedEmployee.monthlySalary || 0);

    // Format historical periods
    const payrollHistory = periods.map(p => {
      const paid = allPays
        .filter(pay => pay.salaryPeriodId === p.id)
        .reduce((sum, pay) => sum + Number(pay.amount || 0), 0);
      const salAmt = Number(p.salaryAmount || monthlySalary);
      const remaining = Math.max(0, salAmt - paid);

      const mNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const periodLabel = `${mNames[p.periodMonth - 1]} ${p.periodYear}`;

      const matchedPay = allPays.find(pay => pay.salaryPeriodId === p.id);

      return {
        id: p.id,
        period: periodLabel,
        dueDate: fmtDate(p.dueDate),
        status: p.status === 'paid' ? 'Paid' : (p.status === 'partial' ? 'Partial' : 'Pending'),
        paymentRef: matchedPay ? (matchedPay.referenceNo || `PAY-SAL-${matchedPay.id.slice(-4)}`) : '—',
        paid,
        remaining
      };
    });

    const totalPaid = payrollHistory.reduce((s, h) => s + h.paid, 0);
    const totalRemaining = payrollHistory.reduce((s, h) => s + h.remaining, 0);

    // Calculate dynamic 6-month upcoming payroll obligations
    const upcomingPayroll = [];
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1; // 1-12
    const dueDay = selectedEmployee.salaryDueDay || 15;

    for (let i = 1; i <= 6; i++) {
      let targetMonth = currentMonth + i;
      let targetYear = currentYear;
      if (targetMonth > 12) {
        targetMonth -= 12;
        targetYear += 1;
      }

      // Check if period already exists in history
      const exists = periods.some(p => p.periodYear === targetYear && p.periodMonth === targetMonth);
      if (!exists) {
        const mNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const periodLabel = `${mNames[targetMonth - 1]} ${targetYear}`;
        const dueDateStr = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(dueDay).padStart(2, '0')}`;

        upcomingPayroll.push({
          id: `up-${targetYear}-${targetMonth}`,
          period: periodLabel,
          expectedDueDate: dueDateStr,
          expectedSalary: monthlySalary,
          status: 'Upcoming'
        });
      }
    }

    res.json({
      employee: {
        id: selectedEmployee.id,
        name: selectedEmployee.name,
        role: selectedEmployee.role || 'Staff',
        monthlySalary,
        salaryDueDay: selectedEmployee.salaryDueDay || 15,
        joiningDate: fmtDate(selectedEmployee.joiningDate),
        status: selectedEmployee.status || 'active'
      },
      kpis: {
        monthlySalary,
        paidAmount: totalPaid,
        remainingDue: totalRemaining
      },
      payrollHistory,
      upcomingPayroll
    });
  } catch (err) {
    console.error('Error in GET /api/reports/employees:', err);
    res.status(500).json({ error: err.message });
  }
});

// 5. GET /api/reports/suppliers
router.get('/suppliers', async (req, res) => {
  try {
    const { supplierId, from, to } = req.query;

    const allSups = await db.select().from(suppliers);
    const selectedSupplier = supplierId ? allSups.find(s => s.id === supplierId) : allSups[0];

    if (!selectedSupplier) {
      return res.json({
        supplier: null,
        kpis: { totalPurchases: 0, totalPaid: 0, outstanding: 0 },
        ledger: []
      });
    }

    const allExps = await db.select().from(expenses).where(and(
      eq(expenses.supplierId, selectedSupplier.id),
      eq(expenses.paymentMode, 'credit')
    ));

    const allPays = await db.select().from(payments).where(and(
      eq(payments.supplierId, selectedSupplier.id),
      eq(payments.paymentContext, 'supplier_payment')
    ));

    const openingBal = Number(selectedSupplier.openingBalance || 0);

    const entries = [];
    if (openingBal > 0) {
      entries.push({
        id: 'op-bal',
        date: fmtDate(selectedSupplier.createdAt || '2026-01-01'),
        entry: 'Opening Balance',
        reference: 'OPEN-BAL',
        debit: openingBal,
        credit: 0
      });
    }

    allExps.forEach(e => {
      entries.push({
        id: e.id,
        date: fmtDate(e.date),
        entry: e.particulars || e.category || 'Material Purchase',
        reference: e.billNo || `EXP-${e.id.slice(-4)}`,
        debit: Number(e.amount || 0),
        credit: 0
      });
    });

    allPays.forEach(p => {
      entries.push({
        id: p.id,
        date: fmtDate(p.date),
        entry: p.remarks || 'Supplier Payment Clearance',
        reference: p.referenceNo || `PAY-${p.id.slice(-4)}`,
        debit: 0,
        credit: Number(p.amount || 0)
      });
    });

    entries.sort((a, b) => new Date(a.date) - new Date(b.date));

    let running = 0;
    const ledger = entries.map(item => {
      running = running + item.debit - item.credit;
      return {
        ...item,
        balance: running
      };
    });

    let filteredLedger = ledger;
    if (from) filteredLedger = filteredLedger.filter(i => i.date >= from);
    if (to) filteredLedger = filteredLedger.filter(i => i.date <= to);

    const totalPurchases = ledger.reduce((s, i) => s + i.debit, 0);
    const totalPaid = ledger.reduce((s, i) => s + i.credit, 0);
    const outstanding = Math.max(0, running);

    res.json({
      supplier: {
        id: selectedSupplier.id,
        name: selectedSupplier.name,
        category: selectedSupplier.category || 'Supplier',
        phone: selectedSupplier.phone || 'N/A',
        status: selectedSupplier.status || 'Active'
      },
      kpis: { totalPurchases, totalPaid, outstanding },
      ledger: filteredLedger
    });
  } catch (err) {
    console.error('Error in GET /api/reports/suppliers:', err);
    res.status(500).json({ error: err.message });
  }
});

// 6. GET /api/reports/payments
router.get('/payments', async (req, res) => {
  try {
    const { paymentContext, paymentMethod, from, to } = req.query;

    const allPays = await db.select().from(payments);
    const allSites = await db.select().from(sites);
    const allSuppliers = await db.select().from(suppliers);
    const allEmployees = await db.select().from(employees);
    const allSupplyProjects = await db.select().from(supplyProjects);

    let filtered = allPays;
    if (paymentContext && paymentContext !== 'All') {
      filtered = filtered.filter(p => p.paymentContext === paymentContext);
    }
    if (paymentMethod && paymentMethod !== 'All') {
      filtered = filtered.filter(p => (p.paymentMethod || '').toLowerCase() === paymentMethod.toLowerCase());
    }
    if (from) filtered = filtered.filter(p => fmtDate(p.date) >= from);
    if (to) filtered = filtered.filter(p => fmtDate(p.date) <= to);

    filtered.sort((a, b) => new Date(b.date) - new Date(a.date));

    const paymentRegister = filtered.map(p => {
      const isIncoming = p.paymentContext === 'supply_receipt';
      const site = p.siteId ? allSites.find(s => s.id === p.siteId) : null;
      const sup = p.supplierId ? allSuppliers.find(s => s.id === p.supplierId) : null;
      const emp = p.employeeId ? allEmployees.find(e => e.id === p.employeeId) : null;
      const sp = p.supplyProjectId ? allSupplyProjects.find(s => s.id === p.supplyProjectId) : null;

      let partyName = 'General';
      if (sp) partyName = sp.name;
      else if (sup) partyName = sup.name;
      else if (emp) partyName = emp.name;
      else if (site) partyName = site.name;

      let contextLabel = 'Project Site';
      if (p.paymentContext === 'supplier_payment' || p.paymentContext === 'supplier_cash_expense') contextLabel = 'Supplier';
      else if (p.paymentContext === 'employee_salary') contextLabel = 'Employee Salary';
      else if (p.paymentContext === 'supply_receipt') contextLabel = 'Supply and Services';

      return {
        id: p.id,
        date: fmtDate(p.date),
        ref: p.referenceNo || `PAY-${p.id.slice(-4)}`,
        context: contextLabel,
        method: (p.paymentMethod || 'cash').toUpperCase(),
        party: partyName,
        isIncoming,
        amount: Number(p.amount || 0)
      };
    });

    const totalOutgoing = paymentRegister.filter(p => !p.isIncoming).reduce((s, p) => s + p.amount, 0);
    const totalIncoming = paymentRegister.filter(p => p.isIncoming).reduce((s, p) => s + p.amount, 0);
    const netMovement = totalIncoming - totalOutgoing;

    res.json({
      kpis: {
        totalOutgoing,
        totalIncoming,
        netMovement,
        count: paymentRegister.length
      },
      paymentRegister
    });
  } catch (err) {
    console.error('Error in GET /api/reports/payments:', err);
    res.status(500).json({ error: err.message });
  }
});

// 7. GET /api/reports/banks
router.get('/banks', async (req, res) => {
  try {
    const { bankAccountId, from, to } = req.query;

    const allBanks = await db.select().from(banks);
    const selectedBank = bankAccountId ? allBanks.find(b => b.id === bankAccountId) : allBanks[0];

    if (!selectedBank) {
      return res.json({
        bank: null,
        kpis: { openingBalance: 0, totalInflow: 0, totalOutflow: 0, currentBalance: 0 },
        ledger: []
      });
    }

    const bankPays = await db.select().from(payments).where(and(
      eq(payments.bankAccountId, selectedBank.id),
      eq(payments.paymentMethod, 'bank')
    ));
    const manualEntries = await db.select().from(bankLedgerEntries).where(eq(bankLedgerEntries.bankAccountId, selectedBank.id));

    const openingBalance = Number(selectedBank.openingBalance || 0);
    const openingDate = fmtDate(selectedBank.openingBalanceDate || selectedBank.createdAt || '2026-01-01');

    const allMovements = [];

    // Opening Balance Entry
    allMovements.push({
      id: 'op-bal',
      date: openingDate,
      source: 'Opening Balance',
      partyRecipient: '—',
      particulars: 'Immutable Opening Balance',
      ref: '—',
      incoming: openingBalance,
      outgoing: 0
    });

    bankPays.forEach(p => {
      const isIncoming = p.paymentContext === 'supply_receipt';
      let srcLabel = 'Project Site';
      if (p.paymentContext === 'supply_receipt') srcLabel = 'Supply and Services';
      else if (p.paymentContext === 'supplier_payment') srcLabel = 'Supplier';
      else if (p.paymentContext === 'employee_salary') srcLabel = 'Employee Salary';

      allMovements.push({
        id: p.id,
        date: fmtDate(p.date),
        source: srcLabel,
        partyRecipient: p.category || 'Bank Transaction',
        particulars: p.remarks || (isIncoming ? 'Supply Receipt' : 'Bank Payment Disbursement'),
        ref: p.referenceNo || `PAY-${p.id.slice(-4)}`,
        incoming: isIncoming ? Number(p.amount || 0) : 0,
        outgoing: !isIncoming ? Number(p.amount || 0) : 0
      });
    });

    manualEntries.forEach(m => {
      allMovements.push({
        id: m.id,
        date: fmtDate(m.date),
        source: m.entryType === 'incoming' ? 'Manual Addition' : 'Manual Deduction',
        partyRecipient: m.partyName || 'Manual Entry',
        particulars: m.particulars || 'Bank Adjustment',
        ref: m.referenceNo || `MAN-${m.id.slice(-4)}`,
        incoming: m.entryType === 'incoming' ? Number(m.amount || 0) : 0,
        outgoing: m.entryType === 'outgoing' ? Number(m.amount || 0) : 0
      });
    });

    allMovements.sort((a, b) => new Date(a.date) - new Date(b.date));

    let running = 0;
    const ledger = allMovements.map(item => {
      running = running + item.incoming - item.outgoing;
      return {
        ...item,
        running
      };
    });

    let filteredLedger = ledger;
    if (from) filteredLedger = filteredLedger.filter(i => i.date >= from);
    if (to) filteredLedger = filteredLedger.filter(i => i.date <= to);

    const totalInflow = ledger.filter(i => i.id !== 'op-bal').reduce((s, i) => s + i.incoming, 0);
    const totalOutflow = ledger.filter(i => i.id !== 'op-bal').reduce((s, i) => s + i.outgoing, 0);
    const currentBalance = running;

    res.json({
      bank: {
        id: selectedBank.id,
        bankName: selectedBank.bankName,
        accountTitle: selectedBank.accountTitle,
        accountNumber: selectedBank.accountNumber,
        openingDate,
        openingBalance
      },
      kpis: {
        openingBalance,
        totalInflow,
        totalOutflow,
        currentBalance
      },
      ledger: filteredLedger
    });
  } catch (err) {
    console.error('Error in GET /api/reports/banks:', err);
    res.status(500).json({ error: err.message });
  }
});

// 8. GET /api/reports/financial-summary
router.get('/financial-summary', async (req, res) => {
  try {
    const { from, to } = req.query;

    const allExps = await db.select().from(expenses);
    const allPays = await db.select().from(payments);
    const allSupplyItems = await db.select().from(supplyItems);
    const allSuppliers = await db.select().from(suppliers);
    const allBanks = await db.select().from(banks);
    const allBankLedger = await db.select().from(bankLedgerEntries);

    let filteredExps = allExps;
    let filteredPays = allPays;
    let filteredSupplyItems = allSupplyItems;

    if (from) {
      filteredExps = filteredExps.filter(e => fmtDate(e.date) >= from);
      filteredPays = filteredPays.filter(p => fmtDate(p.date) >= from);
      filteredSupplyItems = filteredSupplyItems.filter(i => fmtDate(i.date) >= from);
    }
    if (to) {
      filteredExps = filteredExps.filter(e => fmtDate(e.date) <= to);
      filteredPays = filteredPays.filter(p => fmtDate(p.date) <= to);
      filteredSupplyItems = filteredSupplyItems.filter(i => fmtDate(i.date) <= to);
    }

    // 1. Outgoing / Costs
    const projectCost = filteredExps.reduce((s, e) => s + Number(e.amount || 0), 0);
    const sitePayments = filteredPays.filter(p => p.paymentContext === 'site_clearance');
    const projectPaid = sitePayments.reduce((s, p) => s + Number(p.amount || 0), 0);
    const pendingSiteClearance = Math.max(0, projectCost - projectPaid);

    // Supplier credit outstanding
    const totalCreditPurchases = filteredExps
      .filter(e => e.paymentMode === 'credit')
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const supplierPayments = filteredPays.filter(p => p.paymentContext === 'supplier_payment');
    const totalSupplierPaid = supplierPayments.reduce((s, p) => s + Number(p.amount || 0), 0);
    const supplierOpeningBals = allSuppliers.reduce((s, sup) => s + Number(sup.openingBalance || 0), 0);
    const supplierOutstanding = Math.max(0, supplierOpeningBals + totalCreditPurchases - totalSupplierPaid);

    // 2. Incoming / Earnings
    const totalBilled = filteredSupplyItems.reduce((s, i) => s + Number(i.amount || 0), 0);
    const supplyReceipts = filteredPays.filter(p => p.paymentContext === 'supply_receipt');
    const totalReceived = supplyReceipts.reduce((s, p) => s + Number(p.amount || 0), 0);
    const pendingReceipt = Math.max(0, totalBilled - totalReceived);

    // 3. Cash & Bank
    // Bank balances
    let totalBankBalance = 0;
    allBanks.forEach(b => {
      const op = Number(b.openingBalance || 0);
      const bPays = allPays.filter(p => p.bankAccountId === b.id && p.paymentMethod === 'bank');
      const bManuals = allBankLedger.filter(m => m.bankAccountId === b.id);
      
      const paysIn = bPays.filter(p => p.paymentContext === 'supply_receipt').reduce((s, p) => s + Number(p.amount || 0), 0);
      const paysOut = bPays.filter(p => p.paymentContext !== 'supply_receipt').reduce((s, p) => s + Number(p.amount || 0), 0);
      const manIn = bManuals.filter(m => m.entryType === 'incoming').reduce((s, m) => s + Number(m.amount || 0), 0);
      const manOut = bManuals.filter(m => m.entryType === 'outgoing').reduce((s, m) => s + Number(m.amount || 0), 0);

      totalBankBalance += (op + paysIn + manIn - paysOut - manOut);
    });

    // Cash balance derived from incoming cash receipts minus outgoing cash disbursements
    const cashReceipts = allPays
      .filter(p => p.paymentContext === 'supply_receipt' && p.paymentMethod === 'cash')
      .reduce((s, p) => s + Number(p.amount || 0), 0);
    const cashDisbursements = allPays
      .filter(p => p.paymentContext !== 'supply_receipt' && p.paymentMethod === 'cash')
      .reduce((s, p) => s + Number(p.amount || 0), 0);
    const cashBalance = Math.max(0, cashReceipts - cashDisbursements);

    const liquidBalance = cashBalance + totalBankBalance;

    res.json({
      outgoing: {
        projectCost,
        projectPaid,
        pendingSiteClearance,
        supplierOutstanding
      },
      incoming: {
        totalBilled,
        totalReceived,
        pendingReceipt
      },
      cashAndBank: {
        cashBalance,
        bankBalance: totalBankBalance,
        liquidBalance
      },
      managementNotes: 'Notes / observations / explanations for unusual movements, outstanding amounts, or management review items.'
    });
  } catch (err) {
    console.error('Error in GET /api/reports/financial-summary:', err);
    res.status(500).json({ error: err.message });
  }
});

// Original legacy endpoints preserved for backward compatibility
router.get('/summary', async (req, res) => {
  try {
    const allExps = await db.select().from(expenses);
    const allPays = await db.select().from(payments);
    const allSites = await db.select().from(sites);
    const allSuppliers = await db.select().from(suppliers);
    const allSupplyProjects = await db.select().from(supplyProjects);
    const allSupplyItems = await db.select().from(supplyItems);

    const totalCost = allExps.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const totalCashExpenses = allExps.filter(e => e.paymentMode === 'cash').reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const totalCreditIncurred = allExps.filter(e => e.paymentMode === 'credit').reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const outgoingPayments = allPays.filter(p => p.paymentContext !== 'supply_receipt');
    const totalPaymentsMade = outgoingPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    const totalSupplyBilled = allSupplyItems.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
    const supplyReceiptPayments = allPays.filter(p => p.paymentContext === 'supply_receipt');
    const totalSupplyReceived = supplyReceiptPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const totalPendingReceipt = Math.max(0, totalSupplyBilled - totalSupplyReceived);

    res.json({
      totalDevelopmentCost: totalCost,
      totalCashExpenses,
      totalCreditIncurred,
      totalPaymentsMade,
      totalBaqaya: Math.max(0, totalCreditIncurred - totalPaymentsMade),
      totalOutflow: totalPaymentsMade,
      totalSupplyBilled,
      totalSupplyReceived,
      totalPendingReceipt,
      siteCount: allSites.length,
      supplyProjectCount: allSupplyProjects.length,
      accountCount: allSuppliers.length,
      expenseCount: allExps.length,
      paymentCount: allPays.length,
      meta: { businessName: "Real Estate ERP", currency: "PKR" }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 9. GET /api/reports/ledger-account
router.get('/ledger-account', async (req, res) => {
  try {
    const { accountId, from, to } = req.query;

    const allAccounts = await db.select().from(ledgerAccounts).orderBy(asc(ledgerAccounts.name));
    const selectedAccount = accountId ? allAccounts.find(a => a.id === accountId) : allAccounts[0];

    if (!selectedAccount) {
      return res.json({
        account: null,
        periodOpeningBalance: 0,
        periodOpeningBalanceDirection: 'payable',
        periodTransactions: [],
        kpis: { totalIn: 0, totalOut: 0, endingBalance: 0, endingBalanceDirection: 'payable' },
        allAccounts: []
      });
    }

    const allTxs = await db.select().from(ledgerTransactions)
      .where(eq(ledgerTransactions.ledgerAccountId, selectedAccount.id))
      .orderBy(asc(ledgerTransactions.date), asc(ledgerTransactions.createdAt));

    // Calculate pre-period opening balance
    const opBal = Number(selectedAccount.openingBalance || 0);
    const opDir = selectedAccount.openingBalanceDirection || 'payable';

    let preIn = 0;
    let preOut = 0;

    allTxs.forEach(t => {
      const tDate = fmtDate(t.date);
      if (from && tDate < from) {
        if (t.direction === 'in') preIn += Number(t.amount || 0);
        if (t.direction === 'out') preOut += Number(t.amount || 0);
      }
    });

    // Net pre-period balance starting at date `from`
    let periodOpBal = 0;
    let periodOpDir = opDir;

    if (selectedAccount.accountType === 'payable') {
      const netPayable = (opDir === 'payable' ? opBal : -opBal) + preIn - preOut;
      if (netPayable >= 0) {
        periodOpBal = netPayable;
        periodOpDir = 'payable';
      } else {
        periodOpBal = Math.abs(netPayable);
        periodOpDir = 'receivable';
      }
    } else if (selectedAccount.accountType === 'receivable') {
      const netReceivable = (opDir === 'receivable' ? opBal : -opBal) + preOut - preIn;
      if (netReceivable >= 0) {
        periodOpBal = netReceivable;
        periodOpDir = 'receivable';
      } else {
        periodOpBal = Math.abs(netReceivable);
        periodOpDir = 'payable';
      }
    } else {
      const net = (opDir === 'receivable' ? opBal : -opBal) + preOut - preIn;
      if (net >= 0) {
        periodOpBal = net;
        periodOpDir = 'receivable';
      } else {
        periodOpBal = Math.abs(net);
        periodOpDir = 'payable';
      }
    }

    // Filter period transactions
    let periodTxs = allTxs.filter(t => {
      const tDate = fmtDate(t.date);
      if (from && tDate < from) return false;
      if (to && tDate > to) return false;
      return true;
    });

    // Build period transactions with running balance
    let runningNet = periodOpDir === 'payable' ? periodOpBal : -periodOpBal;
    let totalIn = 0;
    let totalOut = 0;

    const txRows = periodTxs.map(t => {
      const amt = Number(t.amount || 0);
      if (t.direction === 'in') {
        totalIn += amt;
        runningNet += amt;
      } else {
        totalOut += amt;
        runningNet -= amt;
      }

      const absRunning = Math.abs(runningNet);
      const isPayable = runningNet >= 0;

      return {
        id: t.id,
        date: fmtDate(t.date),
        particulars: t.particulars,
        referenceNo: t.referenceNo,
        remarks: t.remarks,
        direction: t.direction,
        amount: amt,
        paymentIn: t.direction === 'in' ? amt : 0,
        paymentOut: t.direction === 'out' ? amt : 0,
        runningBalance: absRunning,
        receivable: !isPayable ? absRunning : 0,
        payable: isPayable ? absRunning : 0
      };
    });

    const endingBal = Math.abs(runningNet);
    const endingDir = runningNet >= 0 ? 'payable' : 'receivable';

    res.json({
      account: {
        id: selectedAccount.id,
        name: selectedAccount.name,
        accountType: selectedAccount.accountType,
        description: selectedAccount.description,
        openingBalance: opBal,
        openingBalanceDirection: opDir
      },
      periodOpeningBalance: periodOpBal,
      periodOpeningBalanceDirection: periodOpDir,
      periodTransactions: txRows,
      kpis: {
        totalIn,
        totalOut,
        endingBalance: endingBal,
        endingBalanceDirection: endingDir
      },
      allAccounts: allAccounts.map(a => ({ id: a.id, name: a.name, accountType: a.accountType }))
    });
  } catch (err) {
    console.error('Error in GET /api/reports/ledger-account:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
