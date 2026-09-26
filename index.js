import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

import authRouter from './routes/auth.js';
import sitesRouter from './routes/sites.js';
import suppliersRouter from './routes/suppliers.js';
import expensesRouter from './routes/expenses.js';
import paymentsRouter from './routes/payments.js';
import reportsRouter from './routes/reports.js';
import employeesRouter from './routes/employees.js';
import propertiesRouter from './routes/properties.js';
import banksRouter from './routes/banks.js';
import documentsRouter from './routes/documents.js';
import supplyProjectsRouter from './routes/supply-projects.js';
import ledgersRouter from './routes/ledgers.js';
import resetRouter from './routes/reset.js';
import { extractUserMiddleware } from './middleware/auth.js';
import { runMigration } from './db/migrate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '.env') });

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());
app.use(extractUserMiddleware);

// Routes
app.use('/api/auth', authRouter);
app.use('/api/sites', sitesRouter);
app.use('/api/suppliers', suppliersRouter);
app.use('/api/expenses', expensesRouter);
app.use('/api/payments', paymentsRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/employees', employeesRouter);
app.use('/api/properties', propertiesRouter);
app.use('/api/banks', banksRouter);
app.use('/api/documents', documentsRouter);
app.use('/api/supply-projects', supplyProjectsRouter);
app.use('/api/ledgers', ledgersRouter);
app.use('/api', resetRouter);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

async function startServer() {
  try {
    await runMigration();
  } catch (err) {
    console.error('Migration startup notice:', err.message);
  }

  app.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer();
