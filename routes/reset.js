import express from 'express';
import { db } from '../db/index.js';
import { sites, suppliers, expenses, payments, siteDocuments, paymentAllocations, auditLogs } from '../db/schema.js';
import { SEED_SITES, SEED_ACCOUNTS, SEED_EXPENSES, SEED_PAYMENTS, SEED_SITE_DOCUMENTS } from '../db/seedData.js';

const router = express.Router();

// Helper to purge all tables except users
export async function purgeAllTables() {
  await db.transaction(async (tx) => {
    await tx.delete(paymentAllocations);
    await tx.delete(siteDocuments);
    await tx.delete(payments);
    await tx.delete(expenses);
    await tx.delete(suppliers);
    await tx.delete(sites);
    await tx.delete(auditLogs);
  });
}

// POST /api/reset-demo-data
router.post('/reset-demo-data', async (req, res) => {
  try {
    await purgeAllTables();

    await db.transaction(async (tx) => {
      // Insert Seed Sites
      for (const s of SEED_SITES) {
        await tx.insert(sites).values({
          id: s.id,
          name: s.name,
          nameUrdu: s.nameUrdu,
          code: s.code,
          location: s.location,
          area: s.area,
          startDate: s.startDate,
          status: s.status,
          description: s.description
        });
      }

      // Insert Seed Suppliers (Accounts)
      for (const a of SEED_ACCOUNTS) {
        await tx.insert(suppliers).values({
          id: a.id,
          name: a.name,
          nameUrdu: a.nameUrdu,
          category: a.category,
          phone: a.phone,
          person: a.person,
          city: a.city,
          openingBalance: String(a.openingBalance || 0)
        });
      }

      // Insert Seed Expenses
      for (const e of SEED_EXPENSES) {
        await tx.insert(expenses).values({
          id: e.id,
          siteId: e.siteId,
          supplierId: e.accountId,
          date: e.date,
          category: e.category,
          particulars: e.particulars,
          amount: String(e.amount),
          paymentMode: e.paymentMode,
          billNo: e.billNo || '',
          vehicleNo: e.vehicleNo || '',
          quantity: e.quantity ? String(e.quantity) : '',
          unit: e.unit || '',
          documentJson: e.document || e.attachment ? JSON.stringify(e.document || e.attachment) : null,
          remarks: e.remarks || ''
        });
      }

      // Insert Seed Payments
      for (const p of SEED_PAYMENTS) {
        await tx.insert(payments).values({
          id: p.id,
          supplierId: p.accountId,
          siteId: p.siteId || null,
          expenseId: p.expenseId || null,
          date: p.date,
          amount: String(p.amount),
          paymentMethod: p.paymentMethod,
          referenceNo: p.referenceNo || '',
          category: p.category || null,
          isAdvance: Boolean(p.isAdvance),
          remarks: p.remarks || ''
        });
      }

      // Insert Seed Site Documents
      for (const d of SEED_SITE_DOCUMENTS) {
        await tx.insert(siteDocuments).values({
          id: d.id,
          siteId: d.siteId,
          title: d.title,
          category: d.category,
          fileName: d.fileName,
          docType: d.docType,
          fileSize: d.fileSize,
          referenceNo: d.referenceNo || '',
          dateAdded: d.dateAdded,
          notes: d.notes || ''
        });
      }
    });

    res.json({ success: true, message: 'Database reset to seed data' });
  } catch (err) {
    console.error('Error resetting seed data:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/clean-db - Purges all mock records cleanly
router.post('/clean-db', async (req, res) => {
  try {
    await purgeAllTables();
    res.json({ success: true, message: 'All tables purged cleanly. Ready for real production entries.' });
  } catch (err) {
    console.error('Error purging tables:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
