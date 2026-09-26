import { pgTable, text, numeric, date, timestamp, boolean, integer, unique } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  role: text('role').notNull(), // 'admin' | 'manager'
  active: boolean('active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow()
});

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  userId: text('user_id'),
  username: text('username'),
  userRole: text('user_role'),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: text('entity_id'),
  detailsJson: text('details_json'),
  createdAt: timestamp('created_at').defaultNow()
});

export const sites = pgTable('sites', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  nameUrdu: text('name_urdu'),
  code: text('code'),
  location: text('location'),
  area: text('area'),
  startDate: date('start_date'),
  status: text('status').default('active'),
  description: text('description'),
  createdAt: timestamp('created_at').defaultNow()
});

export const suppliers = pgTable('suppliers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  nameUrdu: text('name_urdu'),
  category: text('category'),
  phone: text('phone'),
  person: text('person'),
  city: text('city'),
  status: text('status').default('active'),
  openingBalance: numeric('opening_balance', { precision: 14, scale: 2 }).default('0.00'),
  createdAt: timestamp('created_at').defaultNow()
});

export const employees = pgTable('employees', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone'),
  role: text('role'),
  monthlySalary: numeric('monthly_salary', { precision: 14, scale: 2 }).notNull(),
  salaryDueDay: integer('salary_due_day').default(15).notNull(),
  joiningDate: date('joining_date'),
  status: text('status').default('active'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow()
});

export const employeeSalaryPeriods = pgTable('employee_salary_periods', {
  id: text('id').primaryKey(),
  employeeId: text('employee_id').notNull().references(() => employees.id, { onDelete: 'cascade' }),
  periodYear: integer('period_year').notNull(),
  periodMonth: integer('period_month').notNull(),
  salaryAmount: numeric('salary_amount', { precision: 14, scale: 2 }).notNull(),
  dueDate: date('due_date').notNull(),
  status: text('status').default('unpaid'), // 'unpaid' | 'partial' | 'paid'
  createdAt: timestamp('created_at').defaultNow()
}, (t) => ({
  unqPeriod: unique().on(t.employeeId, t.periodYear, t.periodMonth)
}));

export const properties = pgTable('properties', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code'),
  siteId: text('site_id').references(() => sites.id, { onDelete: 'set null' }),
  location: text('location'),
  propertyType: text('property_type'),
  totalValue: numeric('total_value', { precision: 14, scale: 2 }).default('0.00'),
  status: text('status').default('active'), // 'active' | 'inactive' | 'sold' | 'development'
  description: text('description'),
  createdAt: timestamp('created_at').defaultNow()
});


export const supplyProjects = pgTable('supply_projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  nameUrdu: text('name_urdu'),
  code: text('code'),
  location: text('location'),
  startDate: date('start_date'),
  status: text('status').default('active').notNull(),
  description: text('description'),
  createdAt: timestamp('created_at').defaultNow()
});

export const supplyItems = pgTable('supply_items', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull().references(() => supplyProjects.id, { onDelete: 'restrict' }),
  date: date('date').notNull(),
  description: text('description').notNull(),
  quantity: numeric('quantity', { precision: 14, scale: 2 }),
  unit: text('unit'),
  unitRate: numeric('unit_rate', { precision: 14, scale: 2 }),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  remarks: text('remarks'),
  createdAt: timestamp('created_at').defaultNow()
});

export const banks = pgTable('banks', {
  id: text('id').primaryKey(),
  bankName: text('bank_name').notNull(),
  accountTitle: text('account_title').notNull(),
  accountNumber: text('account_number').notNull(),
  branch: text('branch'),
  branchCode: text('branch_code'),
  iban: text('iban'),
  status: text('status').default('active'),
  notes: text('notes'),
  openingBalance: numeric('opening_balance', { precision: 14, scale: 2 }),
  openingBalanceDate: date('opening_balance_date'),
  isOpeningLocked: boolean('is_opening_locked').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow()
});


export const expenses = pgTable('expenses', {
  id: text('id').primaryKey(),
  siteId: text('site_id').references(() => sites.id, { onDelete: 'restrict' }),
  supplierId: text('supplier_id').references(() => suppliers.id, { onDelete: 'restrict' }),
  party: text('party'),
  date: date('date').notNull(),
  category: text('category').notNull(),
  particulars: text('particulars'),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  paymentMode: text('payment_mode').notNull(), // 'cash' | 'credit'
  billNo: text('bill_no'),
  vehicleNo: text('vehicle_no'),
  quantity: text('quantity'),
  unit: text('unit'),
  unitRate: numeric('unit_rate', { precision: 14, scale: 2 }),
  documentJson: text('document_json'),
  remarks: text('remarks'),
  createdAt: timestamp('created_at').defaultNow()
});

export const payments = pgTable('payments', {
  id: text('id').primaryKey(),
  paymentContext: text('payment_context').default('site_clearance').notNull(), // 'site_clearance' | 'supplier_payment' | 'supplier_cash_expense' | 'employee_salary' | 'supply_receipt'
  supplierId: text('supplier_id').references(() => suppliers.id, { onDelete: 'restrict' }),
  siteId: text('site_id').references(() => sites.id, { onDelete: 'set null' }),
  expenseId: text('expense_id').references(() => expenses.id, { onDelete: 'set null' }),
  employeeId: text('employee_id').references(() => employees.id, { onDelete: 'set null' }),
  bankAccountId: text('bank_account_id').references(() => banks.id, { onDelete: 'set null' }),
  propertyId: text('property_id').references(() => properties.id, { onDelete: 'set null' }),
  salaryPeriodId: text('salary_period_id').references(() => employeeSalaryPeriods.id, { onDelete: 'set null' }),
  supplyProjectId: text('supply_project_id').references(() => supplyProjects.id, { onDelete: 'set null' }),
  date: date('date').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  paymentMethod: text('payment_method').notNull(), // 'cash' | 'bank' | 'cheque'
  referenceNo: text('reference_no'),
  category: text('category'),
  isAdvance: boolean('is_advance').default(false),
  remarks: text('remarks'),
  createdAt: timestamp('created_at').defaultNow()
});

export const bankLedgerEntries = pgTable('bank_ledger_entries', {
  id: text('id').primaryKey(),
  bankAccountId: text('bank_account_id').notNull().references(() => banks.id, { onDelete: 'restrict' }),
  entryType: text('entry_type').notNull(), // 'incoming' | 'outgoing'
  partyName: text('party_name').notNull(),
  particulars: text('particulars').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  date: date('date').notNull(),
  referenceNo: text('reference_no'),
  remarks: text('remarks'),
  createdAt: timestamp('created_at').defaultNow()
});

export const documents = pgTable('documents', {
  id: text('id').primaryKey(),
  entityType: text('entity_type').notNull(), // 'site' | 'property' | 'employee' | 'bank' | 'supplier' | 'payment' | 'supply_project'
  entityId: text('entity_id').notNull(),
  expenseId: text('expense_id').references(() => expenses.id, { onDelete: 'set null' }),
  paymentId: text('payment_id').references(() => payments.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  category: text('category'),
  fileName: text('file_name'),
  storedName: text('stored_name'),
  docType: text('doc_type'),
  mimeType: text('mime_type'),
  fileSize: text('file_size'),
  storagePath: text('storage_path'),
  fileData: text('file_data'),
  fileAvailable: boolean('file_available').default(true),
  referenceNo: text('reference_no'),
  dateAdded: date('date_added'),
  notes: text('notes'),
  uploadedBy: text('uploaded_by'),
  createdAt: timestamp('created_at').defaultNow()
});

export const siteDocuments = pgTable('site_documents', {
  id: text('id').primaryKey(),
  siteId: text('site_id').references(() => sites.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  category: text('category'),
  fileName: text('file_name'),
  docType: text('doc_type'),
  fileSize: text('file_size'),
  referenceNo: text('reference_no'),
  dateAdded: date('date_added'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow()
});

export const paymentAllocations = pgTable('payment_allocations', {
  id: text('id').primaryKey(),
  paymentId: text('payment_id').notNull().references(() => payments.id, { onDelete: 'cascade' }),
  expenseId: text('expense_id').notNull().references(() => expenses.id, { onDelete: 'restrict' }),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  createdAt: timestamp('created_at').defaultNow()
});

export const ledgerAccounts = pgTable('ledger_accounts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  accountType: text('account_type').default('general').notNull(), // 'receivable' | 'payable' | 'general'
  openingBalance: numeric('opening_balance', { precision: 14, scale: 2 }).default('0.00'),
  openingBalanceDirection: text('opening_balance_direction').default('payable').notNull(), // 'payable' | 'receivable'
  isActive: boolean('is_active').default(true).notNull(),
  description: text('description'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow()
});

export const ledgerTransactions = pgTable('ledger_transactions', {
  id: text('id').primaryKey(),
  ledgerAccountId: text('ledger_account_id').notNull().references(() => ledgerAccounts.id, { onDelete: 'restrict' }),
  date: date('date').notNull(),
  particulars: text('particulars').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  direction: text('direction').notNull(), // 'in' (Money Received / Repayment Received) | 'out' (Money Given / Loan Paid)
  referenceNo: text('reference_no'),
  remarks: text('remarks'),
  createdAt: timestamp('created_at').defaultNow()
});


