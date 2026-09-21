import { pgTable, text, numeric, date, timestamp, boolean } from 'drizzle-orm/pg-core';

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
  openingBalance: numeric('opening_balance', { precision: 14, scale: 2 }).default('0.00'),
  createdAt: timestamp('created_at').defaultNow()
});

export const expenses = pgTable('expenses', {
  id: text('id').primaryKey(),
  siteId: text('site_id').notNull().references(() => sites.id, { onDelete: 'restrict' }),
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
  supplierId: text('supplier_id').references(() => suppliers.id, { onDelete: 'restrict' }),
  siteId: text('site_id').references(() => sites.id, { onDelete: 'set null' }),
  expenseId: text('expense_id').references(() => expenses.id, { onDelete: 'set null' }),
  date: date('date').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  paymentMethod: text('payment_method').notNull(), // 'cash' | 'bank' | 'cheque'
  referenceNo: text('reference_no'),
  category: text('category'),
  isAdvance: boolean('is_advance').default(false),
  remarks: text('remarks'),
  createdAt: timestamp('created_at').defaultNow()
});

export const siteDocuments = pgTable('site_documents', {
  id: text('id').primaryKey(),
  siteId: text('site_id').notNull().references(() => sites.id, { onDelete: 'cascade' }),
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
