import express from 'express';
import { db } from '../db/index.js';
import { employees, employeeSalaryPeriods, payments } from '../db/schema.js';
import { eq, and, desc, asc } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

function getClampedDueDate(year, month, dueDay) {
  // Last day of month
  const lastDay = new Date(year, month, 0).getDate();
  const day = Math.min(dueDay || 15, lastDay);
  const monthStr = String(month).padStart(2, '0');
  const dayStr = String(day).padStart(2, '0');
  return `${year}-${monthStr}-${dayStr}`;
}

// GET /api/employees (Read-only for Admin & Manager)
router.get('/', async (req, res) => {
  try {
    const allEmployees = await db.select().from(employees).orderBy(asc(employees.name));
    const allPeriods = await db.select().from(employeeSalaryPeriods);
    const allPayments = await db.select().from(payments);

    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;

    const result = allEmployees.map(emp => {
      const empPeriods = allPeriods.filter(p => p.employeeId === emp.id);
      const empPayments = allPayments.filter(p => p.employeeId === emp.id && p.paymentContext === 'employee_salary');
      
      const currentPeriod = empPeriods.find(p => p.periodYear === currentYear && p.periodMonth === currentMonth);
      const currentPaid = currentPeriod ? empPayments.filter(p => p.salaryPeriodId === currentPeriod.id).reduce((sum, p) => sum + Number(p.amount || 0), 0) : 0;
      const currentSalary = Number(emp.monthlySalary) || 0;
      const currentPending = currentPeriod ? Math.max(0, Number(currentPeriod.salaryAmount) - currentPaid) : currentSalary;

      return {
        ...emp,
        monthlySalary: Number(emp.monthlySalary),
        salaryDueDay: Number(emp.salaryDueDay),
        joiningDate: emp.joiningDate ? String(emp.joiningDate).split('T')[0] : null,
        currentMonthStatus: currentPeriod ? currentPeriod.status : 'not_generated',
        currentMonthPaid: currentPaid,
        currentMonthPending: currentPending,
        totalPaymentsCount: empPayments.length
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error in GET /api/employees:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/employees/:id
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [emp] = await db.select().from(employees).where(eq(employees.id, id));
    if (!emp) return res.status(404).json({ error: 'Employee not found' });

    const periods = await db.select().from(employeeSalaryPeriods).where(eq(employeeSalaryPeriods.employeeId, id)).orderBy(desc(employeeSalaryPeriods.periodYear), desc(employeeSalaryPeriods.periodMonth));
    const salaryPayments = await db.select().from(payments).where(and(eq(payments.employeeId, id), eq(payments.paymentContext, 'employee_salary'))).orderBy(desc(payments.date));

    const todayStr = new Date().toISOString().split('T')[0];
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;

    const enrichedPeriods = periods.map(p => {
      const periodPays = salaryPayments.filter(pay => pay.salaryPeriodId === p.id);
      const paidAmount = periodPays.reduce((sum, pay) => sum + Number(pay.amount || 0), 0);
      const salaryAmount = Number(p.salaryAmount) || 0;
      const remainingDue = Math.max(0, salaryAmount - paidAmount);

      return {
        ...p,
        salaryAmount,
        paidAmount,
        remainingDue,
        dueDate: String(p.dueDate).split('T')[0],
        payments: periodPays.map(pay => ({
          ...pay,
          date: String(pay.date).split('T')[0],
          amount: Number(pay.amount)
        }))
      };
    });

    // Current month payroll object
    const currentDueDate = getClampedDueDate(currentYear, currentMonth, emp.salaryDueDay);
    const existingCurrentPeriod = enrichedPeriods.find(p => p.periodYear === currentYear && p.periodMonth === currentMonth);

    let currentPayroll;
    if (existingCurrentPeriod) {
      currentPayroll = existingCurrentPeriod;
    } else {
      const isDueYet = todayStr >= currentDueDate;
      const currentSalaryAmt = Number(emp.monthlySalary) || 0;
      currentPayroll = {
        id: `period-${id}-${currentYear}-${String(currentMonth).padStart(2, '0')}`,
        employeeId: id,
        periodYear: currentYear,
        periodMonth: currentMonth,
        salaryAmount: currentSalaryAmt,
        paidAmount: 0,
        remainingDue: currentSalaryAmt,
        dueDate: currentDueDate,
        status: isDueYet ? 'pending' : 'upcoming',
        payments: []
      };
    }

    // Historical periods (past months before current month)
    const payrollHistory = enrichedPeriods.filter(p => p.periodYear < currentYear || (p.periodYear === currentYear && p.periodMonth < currentMonth));

    // Future expected payroll obligations (next 6 months - read-only calculation, no DB records)
    const futurePayroll = [];
    for (let i = 1; i <= 6; i++) {
      let fMonth = currentMonth + i;
      let fYear = currentYear;
      if (fMonth > 12) {
        fMonth -= 12;
        fYear += 1;
      }
      const fDueDate = getClampedDueDate(fYear, fMonth, emp.salaryDueDay);
      futurePayroll.push({
        periodYear: fYear,
        periodMonth: fMonth,
        salaryAmount: Number(emp.monthlySalary) || 0,
        dueDate: fDueDate,
        status: 'upcoming'
      });
    }

    // Overall metrics calculation
    const totalPaid = salaryPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const historyPending = payrollHistory.reduce((sum, p) => sum + Number(p.remainingDue || 0), 0);
    const currentPending = Number(currentPayroll.remainingDue || 0);
    const totalSalaryDue = historyPending + currentPending;

    res.json({
      ...emp,
      monthlySalary: Number(emp.monthlySalary),
      salaryDueDay: Number(emp.salaryDueDay),
      joiningDate: emp.joiningDate ? String(emp.joiningDate).split('T')[0] : null,
      currentPayroll,
      payrollHistory,
      futurePayroll,
      totalPaid,
      totalSalaryDue,
      periods: enrichedPeriods,
      paymentHistory: salaryPayments.map(p => ({
        ...p,
        date: String(p.date).split('T')[0],
        amount: Number(p.amount)
      }))
    });
  } catch (err) {
    console.error('Error in GET /api/employees/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/employees (Admin only)
router.post('/', requireAdmin, async (req, res) => {
  try {
    const { name, phone, role, monthlySalary, salaryDueDay, joiningDate, status, notes } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Employee name is required' });
    }

    const numSalary = Number(monthlySalary);
    if (!numSalary || numSalary <= 0) {
      return res.status(400).json({ error: 'Validation Error: Monthly salary must be greater than zero.' });
    }

    const dueDay = Math.min(31, Math.max(1, Number(salaryDueDay) || 15));

    const [newEmp] = await db.insert(employees).values({
      id: req.body.id || `emp-${Date.now()}`,
      name: name.trim(),
      phone: phone ? phone.trim() : '',
      role: role ? role.trim() : 'Staff',
      monthlySalary: String(numSalary),
      salaryDueDay: dueDay,
      joiningDate: joiningDate || new Date().toISOString().split('T')[0],
      status: status || 'active',
      notes: notes ? notes.trim() : ''
    }).returning();

    await logAudit({
      req,
      action: 'CREATE_EMPLOYEE',
      entity: 'employee',
      entityId: newEmp.id,
      details: { name: newEmp.name, monthlySalary: numSalary }
    });

    res.status(201).json({
      ...newEmp,
      monthlySalary: Number(newEmp.monthlySalary),
      salaryDueDay: Number(newEmp.salaryDueDay),
      joiningDate: newEmp.joiningDate ? String(newEmp.joiningDate).split('T')[0] : null
    });
  } catch (err) {
    console.error('Error in POST /api/employees:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/employees/:id (Admin only)
router.patch('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, phone, role, monthlySalary, salaryDueDay, status, notes } = req.body;

    const [emp] = await db.select().from(employees).where(eq(employees.id, id));
    if (!emp) return res.status(404).json({ error: 'Employee not found' });

    const updates = {};
    if (name !== undefined) updates.name = name.trim();
    if (phone !== undefined) updates.phone = phone.trim();
    if (role !== undefined) updates.role = role.trim();
    if (monthlySalary !== undefined) {
      const numSalary = Number(monthlySalary);
      if (isNaN(numSalary) || numSalary <= 0) {
        return res.status(400).json({ error: 'Validation Error: Monthly salary must be greater than zero.' });
      }
      updates.monthlySalary = String(numSalary);
    }
    if (salaryDueDay !== undefined) {
      updates.salaryDueDay = Math.min(31, Math.max(1, Number(salaryDueDay) || 15));
    }
    if (status !== undefined) {
      const validStatus = String(status).toLowerCase().trim();
      if (validStatus !== 'active' && validStatus !== 'inactive') {
        return res.status(400).json({ error: 'Validation Error: Status must be "active" or "inactive".' });
      }
      updates.status = validStatus;
    }
    if (notes !== undefined) updates.notes = notes.trim();

    const [updated] = await db.update(employees).set(updates).where(eq(employees.id, id)).returning();

    await logAudit({
      req,
      action: 'UPDATE_EMPLOYEE',
      entity: 'employee',
      entityId: id,
      details: updates
    });

    res.json({
      ...updated,
      monthlySalary: Number(updated.monthlySalary),
      salaryDueDay: Number(updated.salaryDueDay),
      joiningDate: updated.joiningDate ? String(updated.joiningDate).split('T')[0] : null
    });
  } catch (err) {
    console.error('Error in PATCH /api/employees/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/employees/:id/salary-periods (Idempotent Salary Period Generation)
router.post('/:id/salary-periods', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { year, month } = req.body;

    const reqYear = Number(year) || new Date().getFullYear();
    const reqMonth = Number(month) || (new Date().getMonth() + 1);

    if (reqMonth < 1 || reqMonth > 12) {
      return res.status(400).json({ error: 'Validation Error: month must be between 1 and 12.' });
    }

    const [emp] = await db.select().from(employees).where(eq(employees.id, id));
    if (!emp) return res.status(404).json({ error: 'Employee not found' });

    // Check if period already exists
    const [existing] = await db
      .select()
      .from(employeeSalaryPeriods)
      .where(and(
        eq(employeeSalaryPeriods.employeeId, id),
        eq(employeeSalaryPeriods.periodYear, reqYear),
        eq(employeeSalaryPeriods.periodMonth, reqMonth)
      ));

    if (existing) {
      return res.json({
        ...existing,
        salaryAmount: Number(existing.salaryAmount),
        dueDate: String(existing.dueDate).split('T')[0]
      });
    }

    const dueDate = getClampedDueDate(reqYear, reqMonth, emp.salaryDueDay);
    const periodId = `period-${id}-${reqYear}-${String(reqMonth).padStart(2, '0')}`;

    const [created] = await db.insert(employeeSalaryPeriods).values({
      id: periodId,
      employeeId: id,
      periodYear: reqYear,
      periodMonth: reqMonth,
      salaryAmount: String(emp.monthlySalary),
      dueDate,
      status: 'unpaid'
    }).returning();

    await logAudit({
      req,
      action: 'GENERATE_SALARY_PERIOD',
      entity: 'employee_salary_period',
      entityId: created.id,
      details: { employeeId: id, year: reqYear, month: reqMonth, salaryAmount: Number(created.salaryAmount) }
    });

    res.status(201).json({
      ...created,
      salaryAmount: Number(created.salaryAmount),
      dueDate: String(created.dueDate).split('T')[0]
    });
  } catch (err) {
    console.error('Error in POST /api/employees/:id/salary-periods:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/employees/:id/salary-periods
router.get('/:id/salary-periods', async (req, res) => {
  try {
    const { id } = req.params;
    const { year } = req.query;

    const [emp] = await db.select().from(employees).where(eq(employees.id, id));
    if (!emp) return res.status(404).json({ error: 'Employee not found' });

    let conditions = [eq(employeeSalaryPeriods.employeeId, id)];
    if (year) {
      conditions.push(eq(employeeSalaryPeriods.periodYear, Number(year)));
    }

    const periods = await db
      .select()
      .from(employeeSalaryPeriods)
      .where(and(...conditions))
      .orderBy(asc(employeeSalaryPeriods.periodMonth));

    const salaryPayments = await db
      .select()
      .from(payments)
      .where(and(eq(payments.employeeId, id), eq(payments.paymentContext, 'employee_salary')));

    const result = periods.map(p => {
      const pPays = salaryPayments.filter(pay => pay.salaryPeriodId === p.id);
      const paidAmount = pPays.reduce((sum, pay) => sum + Number(pay.amount || 0), 0);
      const salaryAmount = Number(p.salaryAmount) || 0;
      const remainingDue = Math.max(0, salaryAmount - paidAmount);

      return {
        ...p,
        salaryAmount,
        paidAmount,
        remainingDue,
        dueDate: String(p.dueDate).split('T')[0],
        payments: pPays.map(pay => ({
          ...pay,
          date: String(pay.date).split('T')[0],
          amount: Number(pay.amount)
        }))
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error in GET /api/employees/:id/salary-periods:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/employees/:id/salary-periods/generate (Generate 12 months for year)
router.post('/:id/salary-periods/generate', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { year } = req.body;
    const reqYear = Number(year) || new Date().getFullYear();

    const [emp] = await db.select().from(employees).where(eq(employees.id, id));
    if (!emp) return res.status(404).json({ error: 'Employee not found' });

    const existingPeriods = await db
      .select()
      .from(employeeSalaryPeriods)
      .where(and(
        eq(employeeSalaryPeriods.employeeId, id),
        eq(employeeSalaryPeriods.periodYear, reqYear)
      ));

    const existingMonths = new Set(existingPeriods.map(p => p.periodMonth));
    const createdPeriods = [];

    for (let m = 1; m <= 12; m++) {
      if (!existingMonths.has(m)) {
        const dueDate = getClampedDueDate(reqYear, m, emp.salaryDueDay);
        const periodId = `period-${id}-${reqYear}-${String(m).padStart(2, '0')}`;

        const [created] = await db.insert(employeeSalaryPeriods).values({
          id: periodId,
          employeeId: id,
          periodYear: reqYear,
          periodMonth: m,
          salaryAmount: String(emp.monthlySalary),
          dueDate,
          status: 'unpaid'
        }).returning();

        createdPeriods.push(created);
      }
    }

    await logAudit({
      req,
      action: 'GENERATE_FULL_YEAR_SALARY_PERIODS',
      entity: 'employee_salary_period',
      entityId: id,
      details: { employeeId: id, year: reqYear, generatedCount: createdPeriods.length }
    });

    const allPeriods = await db
      .select()
      .from(employeeSalaryPeriods)
      .where(and(
        eq(employeeSalaryPeriods.employeeId, id),
        eq(employeeSalaryPeriods.periodYear, reqYear)
      ))
      .orderBy(asc(employeeSalaryPeriods.periodMonth));

    const salaryPayments = await db
      .select()
      .from(payments)
      .where(and(eq(payments.employeeId, id), eq(payments.paymentContext, 'employee_salary')));

    res.status(201).json(allPeriods.map(p => {
      const pPays = salaryPayments.filter(pay => pay.salaryPeriodId === p.id);
      const paidAmount = pPays.reduce((sum, pay) => sum + Number(pay.amount || 0), 0);
      const salaryAmount = Number(p.salaryAmount) || 0;
      const remainingDue = Math.max(0, salaryAmount - paidAmount);

      return {
        ...p,
        salaryAmount,
        paidAmount,
        remainingDue,
        dueDate: String(p.dueDate).split('T')[0]
      };
    }));
  } catch (err) {
    console.error('Error in POST /api/employees/:id/salary-periods/generate:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/employees/:id (Deactivate Employee - Admin only)
router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const [emp] = await db.select().from(employees).where(eq(employees.id, id));
    if (!emp) return res.status(404).json({ error: 'Employee not found' });

    const [updated] = await db.update(employees).set({ status: 'inactive' }).where(eq(employees.id, id)).returning();

    await logAudit({
      req,
      action: 'DEACTIVATE_EMPLOYEE',
      entity: 'employee',
      entityId: id,
      details: { name: emp.name }
    });

    res.json({
      ...updated,
      monthlySalary: Number(updated.monthlySalary),
      salaryDueDay: Number(updated.salaryDueDay)
    });
  } catch (err) {
    console.error('Error in DELETE /api/employees/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
