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

    DO $$ 
    BEGIN
      ALTER TABLE expenses ALTER COLUMN supplier_id DROP NOT NULL;
      ALTER TABLE payments ALTER COLUMN supplier_id DROP NOT NULL;
      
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
    END $$;

    -- Aggregation views for Site Summary and Supplier Balance
    CREATE OR REPLACE VIEW v_site_summary AS
    WITH site_exp AS (
      SELECT site_id, COALESCE(SUM(amount), 0) AS total_cost
      FROM expenses
      GROUP BY site_id
    ),
    site_pay AS (
      SELECT site_id, COALESCE(SUM(amount), 0) AS paid_amount
      FROM payments
      WHERE site_id IS NOT NULL AND expense_id IS NOT NULL AND supplier_id IS NULL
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
      WHERE supplier_id IS NOT NULL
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
