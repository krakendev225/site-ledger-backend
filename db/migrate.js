import pkg from 'pg';
const { Client } = pkg;
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '../.env') });

export async function runMigration() {
  console.log('--- Starting PostgreSQL Migration ---');
  const dbUrl = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/site_ledger';
  
  const urlObj = new URL(dbUrl);
  const targetDbName = urlObj.pathname.replace('/', '') || 'site_ledger';

  const adminUrl = new URL(dbUrl);
  adminUrl.pathname = '/postgres';

  const adminClient = new Client({ connectionString: adminUrl.toString() });
  try {
    await adminClient.connect();
    const res = await adminClient.query("SELECT 1 FROM pg_database WHERE datname = $1", [targetDbName]);
    if (res.rowCount === 0) {
      console.log(`Database '${targetDbName}' does not exist. Creating it now...`);
      await adminClient.query(`CREATE DATABASE "${targetDbName}"`);
      console.log(`Database '${targetDbName}' created successfully.`);
    } else {
      console.log(`Database '${targetDbName}' exists.`);
    }
  } catch (err) {
    console.warn("Notice: Admin connection failed or database creation skipped:", err.message);
  } finally {
    await adminClient.end().catch(() => {});
  }

  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  console.log(`Connected to '${targetDbName}' database.`);

  const migrationSql = `
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'manager')),
      active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      username TEXT,
      user_role TEXT,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT,
      details_json TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS sites (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_urdu TEXT,
      code TEXT,
      location TEXT,
      area TEXT,
      start_date DATE,
      status TEXT DEFAULT 'active',
      description TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_urdu TEXT,
      category TEXT,
      phone TEXT,
      person TEXT,
      city TEXT,
      opening_balance NUMERIC(14, 2) DEFAULT 0.00,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
      supplier_id TEXT REFERENCES suppliers(id) ON DELETE RESTRICT,
      party TEXT,
      date DATE NOT NULL,
      category TEXT NOT NULL,
      particulars TEXT,
      amount NUMERIC(14, 2) NOT NULL,
      payment_mode TEXT NOT NULL,
      bill_no TEXT,
      vehicle_no TEXT,
      quantity TEXT,
      unit TEXT,
      unit_rate NUMERIC(14, 2),
      document_json TEXT,
      remarks TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      supplier_id TEXT REFERENCES suppliers(id) ON DELETE RESTRICT,
      site_id TEXT REFERENCES sites(id) ON DELETE SET NULL,
      expense_id TEXT REFERENCES expenses(id) ON DELETE SET NULL,
      date DATE NOT NULL,
      amount NUMERIC(14, 2) NOT NULL,
      payment_method TEXT NOT NULL,
      reference_no TEXT,
      category TEXT,
      is_advance BOOLEAN DEFAULT false,
      remarks TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS site_documents (
      id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      category TEXT,
      file_name TEXT,
      doc_type TEXT,
      file_size TEXT,
      reference_no TEXT,
      date_added DATE,
      notes TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS payment_allocations (
      id TEXT PRIMARY KEY,
      payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
      expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE RESTRICT,
      amount NUMERIC(14, 2) NOT NULL,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      role TEXT,
      monthly_salary NUMERIC(14, 2) NOT NULL,
      salary_due_day INT NOT NULL DEFAULT 15,
      joining_date DATE,
      status TEXT DEFAULT 'active',
      notes TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS employee_salary_periods (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      period_year INT NOT NULL,
      period_month INT NOT NULL,
      salary_amount NUMERIC(14, 2) NOT NULL,
      due_date DATE NOT NULL,
      status TEXT DEFAULT 'unpaid',
      created_at TIMESTAMPTZ DEFAULT now(),
      CONSTRAINT unq_employee_salary_period UNIQUE (employee_id, period_year, period_month)
    );

    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT,
      site_id TEXT REFERENCES sites(id) ON DELETE SET NULL,
      location TEXT,
      property_type TEXT,
      total_value NUMERIC(14, 2) DEFAULT 0.00,
      status TEXT DEFAULT 'active',
      description TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS banks (
      id TEXT PRIMARY KEY,
      bank_name TEXT NOT NULL,
      account_title TEXT NOT NULL,
      account_number TEXT NOT NULL,
      branch TEXT,
      branch_code TEXT,
      iban TEXT,
      status TEXT DEFAULT 'active',
      notes TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      expense_id TEXT REFERENCES expenses(id) ON DELETE SET NULL,
      payment_id TEXT REFERENCES payments(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      category TEXT,
      file_name TEXT,
      stored_name TEXT,
      doc_type TEXT,
      mime_type TEXT,
      file_size TEXT,
      storage_path TEXT,
      file_available BOOLEAN DEFAULT true,
      reference_no TEXT,
      date_added DATE,
      notes TEXT,
      uploaded_by TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    -- Step 1: Services & Supply Projects
    CREATE TABLE IF NOT EXISTS supply_projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_urdu TEXT,
      code TEXT,
      location TEXT,
      start_date DATE,
      status TEXT DEFAULT 'active' NOT NULL CHECK (status IN ('active', 'completed', 'inactive')),
      description TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    -- Step 2: Services & Supply Items
    CREATE TABLE IF NOT EXISTS supply_items (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES supply_projects(id) ON DELETE RESTRICT,
      date DATE NOT NULL,
      description TEXT NOT NULL,
      quantity NUMERIC(14, 2),
      unit TEXT,
      unit_rate NUMERIC(14, 2),
      amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
      remarks TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    -- Step 3: Manual Bank Ledger Entries
    CREATE TABLE IF NOT EXISTS bank_ledger_entries (
      id TEXT PRIMARY KEY,
      bank_account_id TEXT NOT NULL REFERENCES banks(id) ON DELETE RESTRICT,
      entry_type TEXT NOT NULL CHECK (entry_type IN ('incoming', 'outgoing')),
      party_name TEXT NOT NULL,
      particulars TEXT NOT NULL,
      amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
      date DATE NOT NULL,
      reference_no TEXT,
      remarks TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    -- Step 4: Standalone Ledger Accounts
    CREATE TABLE IF NOT EXISTS ledger_accounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL DEFAULT 'general' CHECK (account_type IN ('receivable', 'payable', 'general')),
      opening_balance NUMERIC(14, 2) DEFAULT 0.00,
      opening_balance_direction TEXT NOT NULL DEFAULT 'payable' CHECK (opening_balance_direction IN ('payable', 'receivable')),
      is_active BOOLEAN NOT NULL DEFAULT true,
      description TEXT,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now()
    );

    -- Step 5: Standalone Ledger Transactions
    CREATE TABLE IF NOT EXISTS ledger_transactions (
      id TEXT PRIMARY KEY,
      ledger_account_id TEXT NOT NULL REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
      date DATE NOT NULL,
      particulars TEXT NOT NULL,
      amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
      direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
      reference_no TEXT,
      remarks TEXT,
      created_at TIMESTAMPTZ DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS idx_ledger_accounts_name ON ledger_accounts(name);
    CREATE INDEX IF NOT EXISTS idx_ledger_accounts_active ON ledger_accounts(is_active);
    CREATE INDEX IF NOT EXISTS idx_ledger_transactions_account ON ledger_transactions(ledger_account_id);
    CREATE INDEX IF NOT EXISTS idx_ledger_transactions_date ON ledger_transactions(date);

    DO $$ 
    BEGIN
      ALTER TABLE expenses ALTER COLUMN site_id DROP NOT NULL;
      ALTER TABLE expenses ALTER COLUMN supplier_id DROP NOT NULL;
      ALTER TABLE payments ALTER COLUMN supplier_id DROP NOT NULL;
      ALTER TABLE site_documents ALTER COLUMN site_id DROP NOT NULL;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='properties' AND column_name='code'
      ) THEN
        ALTER TABLE properties ADD COLUMN code TEXT;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='properties' AND column_name='site_id'
      ) THEN
        ALTER TABLE properties ADD COLUMN site_id TEXT REFERENCES sites(id) ON DELETE SET NULL;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='properties' AND column_name='total_value'
      ) THEN
        ALTER TABLE properties ADD COLUMN total_value NUMERIC(14, 2) DEFAULT 0.00;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='banks' AND column_name='branch_code'
      ) THEN
        ALTER TABLE banks ADD COLUMN branch_code TEXT;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='banks' AND column_name='iban'
      ) THEN
        ALTER TABLE banks ADD COLUMN iban TEXT;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='banks' AND column_name='opening_balance'
      ) THEN
        ALTER TABLE banks ADD COLUMN opening_balance NUMERIC(14, 2) DEFAULT NULL;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='banks' AND column_name='opening_balance_date'
      ) THEN
        ALTER TABLE banks ADD COLUMN opening_balance_date DATE DEFAULT NULL;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='banks' AND column_name='is_opening_locked'
      ) THEN
        ALTER TABLE banks ADD COLUMN is_opening_locked BOOLEAN DEFAULT false NOT NULL;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='suppliers' AND column_name='status'
      ) THEN
        ALTER TABLE suppliers ADD COLUMN status TEXT DEFAULT 'active';
      END IF;


      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='payments' AND column_name='payment_context'
      ) THEN
        ALTER TABLE payments ADD COLUMN payment_context TEXT DEFAULT 'site_clearance' NOT NULL;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='payments' AND column_name='employee_id'
      ) THEN
        ALTER TABLE payments ADD COLUMN employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='payments' AND column_name='bank_account_id'
      ) THEN
        ALTER TABLE payments ADD COLUMN bank_account_id TEXT REFERENCES banks(id) ON DELETE SET NULL;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='payments' AND column_name='property_id'
      ) THEN
        ALTER TABLE payments ADD COLUMN property_id TEXT REFERENCES properties(id) ON DELETE SET NULL;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='payments' AND column_name='salary_period_id'
      ) THEN
        ALTER TABLE payments ADD COLUMN salary_period_id TEXT REFERENCES employee_salary_periods(id) ON DELETE SET NULL;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='payments' AND column_name='supply_project_id'
      ) THEN
        ALTER TABLE payments ADD COLUMN supply_project_id TEXT REFERENCES supply_projects(id) ON DELETE SET NULL;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='expenses' AND column_name='party'
      ) THEN
        ALTER TABLE expenses ADD COLUMN party TEXT;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='expenses' AND column_name='unit_rate'
      ) THEN
        ALTER TABLE expenses ADD COLUMN unit_rate NUMERIC(14, 2);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='documents' AND column_name='file_data'
      ) THEN
        ALTER TABLE documents ADD COLUMN file_data TEXT;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='documents' AND column_name='expense_id'
      ) THEN
        ALTER TABLE documents ADD COLUMN expense_id TEXT REFERENCES expenses(id) ON DELETE SET NULL;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='documents' AND column_name='payment_id'
      ) THEN
        ALTER TABLE documents ADD COLUMN payment_id TEXT REFERENCES payments(id) ON DELETE SET NULL;
      END IF;

      IF EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='site_documents' AND column_name='doctype'
      ) THEN
        ALTER TABLE site_documents RENAME COLUMN doctype TO doc_type;
      END IF;
      IF EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name='site_documents' AND column_name='docType'
      ) THEN
        ALTER TABLE site_documents RENAME COLUMN "docType" TO doc_type;
      END IF;

      -- Enforce CHECK constraint on expenses (site_id IS NOT NULL OR supplier_id IS NOT NULL)
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints 
        WHERE constraint_name = 'chk_expense_owner'
      ) THEN
        ALTER TABLE expenses ADD CONSTRAINT chk_expense_owner CHECK (site_id IS NOT NULL OR supplier_id IS NOT NULL);
      END IF;
    END $$;

    -- Migrate legacy metadata from site_documents into unified documents table safely
    INSERT INTO documents (id, entity_type, entity_id, title, category, file_name, doc_type, file_size, file_available, reference_no, date_added, notes, created_at)
    SELECT id, 'site', site_id, title, category, file_name, doc_type, file_size, false, reference_no, date_added, notes, created_at
    FROM site_documents
    ON CONFLICT (id) DO NOTHING;

    -- Aggregation view for Services & Supply Summary
    CREATE OR REPLACE VIEW v_supply_project_summary AS
    WITH proj_items AS (
      SELECT project_id, COALESCE(SUM(amount), 0) AS total_amount
      FROM supply_items
      GROUP BY project_id
    ),
    proj_receipts AS (
      SELECT supply_project_id AS project_id, COALESCE(SUM(amount), 0) AS received_amount
      FROM payments
      WHERE payment_context = 'supply_receipt' AND supply_project_id IS NOT NULL
      GROUP BY supply_project_id
    )
    SELECT
      sp.id,
      COALESCE(i.total_amount, 0) AS total_amount,
      COALESCE(r.received_amount, 0) AS received_amount,
      GREATEST(0, COALESCE(i.total_amount, 0) - COALESCE(r.received_amount, 0)) AS pending_receipt
    FROM supply_projects sp
    LEFT JOIN proj_items i ON i.project_id = sp.id
    LEFT JOIN proj_receipts r ON r.project_id = sp.id;

    -- Performance Indexes
    CREATE INDEX IF NOT EXISTS idx_supply_items_project ON supply_items(project_id);
    CREATE INDEX IF NOT EXISTS idx_payments_supply_project ON payments(supply_project_id);
    CREATE INDEX IF NOT EXISTS idx_payments_bank_account ON payments(bank_account_id);
    CREATE INDEX IF NOT EXISTS idx_bank_ledger_entries_bank ON bank_ledger_entries(bank_account_id);

    -- Aggregation views for Site Summary and Supplier Balance
    CREATE OR REPLACE VIEW v_site_summary AS
    WITH site_exp AS (
      SELECT site_id, COALESCE(SUM(amount), 0) AS total_cost
      FROM expenses
      WHERE site_id IS NOT NULL
      GROUP BY site_id
    ),
    site_pay AS (
      SELECT site_id, COALESCE(SUM(amount), 0) AS paid_amount
      FROM payments
      WHERE site_id IS NOT NULL AND expense_id IS NOT NULL AND supplier_id IS NULL AND (payment_context = 'site_clearance' OR payment_context IS NULL)
      GROUP BY site_id
    )
    SELECT
      s.id,
      COALESCE(e.total_cost, 0) AS total_cost,
      COALESCE(p.paid_amount, 0) AS paid_amount,
      GREATEST(0, COALESCE(e.total_cost, 0) - COALESCE(p.paid_amount, 0)) AS pending_payment
    FROM sites s
    LEFT JOIN site_exp e ON e.site_id = s.id
    LEFT JOIN site_pay p ON p.site_id = s.id;

    CREATE OR REPLACE VIEW v_supplier_balance AS
    WITH sup_exp AS (
      SELECT 
        supplier_id, 
        COALESCE(SUM(amount) FILTER (WHERE payment_mode = 'credit'), 0) AS total_credit_billed
      FROM expenses
      WHERE supplier_id IS NOT NULL
      GROUP BY supplier_id
    ),
    sup_pay AS (
      SELECT 
        supplier_id, 
        COALESCE(SUM(amount), 0) AS total_paid
      FROM payments
      WHERE supplier_id IS NOT NULL AND (payment_context = 'supplier_payment' OR payment_context IS NULL)
      GROUP BY supplier_id
    )
    SELECT
      sup.id,
      COALESCE(e.total_credit_billed, 0) AS total_credit_billed,
      COALESCE(p.total_paid, 0) AS total_paid,
      (sup.opening_balance + COALESCE(e.total_credit_billed, 0) - COALESCE(p.total_paid, 0)) AS current_balance
    FROM suppliers sup
    LEFT JOIN sup_exp e ON e.supplier_id = sup.id
    LEFT JOIN sup_pay p ON p.supplier_id = sup.id;

  `;

  await client.query(migrationSql);

  // Seed default admin and manager users if table is empty
  console.log("Ensuring default bootstrap users exist...");
  const adminUser = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
  const adminPass = (process.env.ADMIN_INITIAL_PASSWORD || 'admin123').trim();
  const managerUser = (process.env.MANAGER_USERNAME || 'boss').trim().toLowerCase();
  const managerPass = (process.env.MANAGER_INITIAL_PASSWORD || 'boss123').trim();

  const adminHash = await bcrypt.hash(adminPass, 10);
  const managerHash = await bcrypt.hash(managerPass, 10);

  // Delete any old/stale records for these usernames or IDs
  await client.query(
    `DELETE FROM users WHERE username IN ($1, $2) OR id IN ('usr-admin-01', 'usr-boss-01')`,
    [adminUser, managerUser]
  );

  await client.query(
    `INSERT INTO users (id, username, password_hash, name, role, active) VALUES 
     ('usr-admin-01', $1, $2, 'System Administrator', 'admin', true),
     ('usr-boss-01', $3, $4, 'Chaudhry Executive (Owner)', 'manager', true)`,
    [adminUser, adminHash, managerUser, managerHash]
  );
  console.log(`Guaranteed default admin user '${adminUser}' (pass len: ${adminPass.length}) and manager user '${managerUser}' (pass len: ${managerPass.length}).`);

  console.log('--- Migration completed successfully! ---');
  await client.end();
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('db/migrate.js')) {
  runMigration().catch(err => {
    console.error('Migration failed:', err);
    process.exit(1);
  });
}
