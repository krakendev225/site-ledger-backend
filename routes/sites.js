import express from 'express';
import { db } from '../db/index.js';
import { sites, expenses, payments, siteDocuments, suppliers, paymentAllocations } from '../db/schema.js';
import { eq, and, sql, desc, asc } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

export const STANDARD_CATEGORIES = [
  "Cement",
  "Steel",
  "Sand & Aggregate",
  "Labour",
  "Machinery",
  "Transport",
  "Electrical",
  "Plumbing",
  "Site Expenses",
  "Legal / Land",
  "Other"
];

// GET /api/sites (Read-only for both Admin & Manager)
router.get('/', async (req, res) => {
  try {
    const allSites = await db.select().from(sites).orderBy(desc(sites.createdAt));
    const allExpenses = await db.select().from(expenses);
    const allPayments = await db.select().from(payments);
    const allAllocations = await db.select().from(paymentAllocations);
    const allDocs = await db.select().from(siteDocuments);

    const result = allSites.map(site => {
      const siteExps = allExpenses.filter(e => e.siteId === site.id);
      const siteExpIdSet = new Set(siteExps.map(e => e.id));

      const sitePays = allPayments.filter(p => {
        if (p.siteId === site.id && p.expenseId) return true;
        if (p.expenseId && siteExpIdSet.has(p.expenseId)) return true;
        return allAllocations.some(a => a.paymentId === p.id && siteExpIdSet.has(a.expenseId));
      });
      const siteDocs = allDocs.filter(d => d.siteId === site.id);

      const totalCost = siteExps.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
      const totalPaid = sitePays.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      const pendingPayment = Math.max(0, totalCost - totalPaid);

      const cashSpent = siteExps.filter(e => e.paymentMode === 'cash').reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
      const creditAmount = siteExps.filter(e => e.paymentMode === 'credit').reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

      const categoryTotals = {};
      siteExps.forEach(e => {
        categoryTotals[e.category] = (categoryTotals[e.category] || 0) + (Number(e.amount) || 0);
      });

      return {
        ...site,
        startDate: site.startDate ? String(site.startDate).split('T')[0] : null,
        totalCost,
        totalSpent: totalCost,
        totalPaid,
        paidAmount: totalPaid,
        payable: pendingPayment,
        pendingPayment,
        totalBaqaya: pendingPayment,
        cashSpent,
        creditAmount,
        expenseCount: siteExps.length,
        categoryTotals,
        documentsCount: siteDocs.length
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error in GET /api/sites:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/sites (Admin only)
router.post('/', requireAdmin, async (req, res) => {
  try {
    const { name, nameUrdu, code, location, area, startDate, status, description } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Site name is required' });
    }

    const [newSite] = await db.insert(sites).values({
      id: req.body.id || `site-${Date.now()}`,
      name: name.trim(),
      nameUrdu: nameUrdu ? nameUrdu.trim() : name.trim(),
      code: code ? code.toUpperCase() : `S_${Date.now().toString().slice(-4)}`,
      location: location || '',
      area: area || '',
      startDate: startDate || new Date().toISOString().split('T')[0],
      status: status || 'active',
      description: description || ''
    }).returning();

    await logAudit({
      req,
      action: 'CREATE_SITE',
      entity: 'site',
      entityId: newSite.id,
      details: { name: newSite.name }
    });

    res.status(201).json({
      ...newSite,
      startDate: newSite.startDate ? String(newSite.startDate).split('T')[0] : null
    });
  } catch (err) {
    console.error('Error in POST /api/sites:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/sites/:siteId (Admin only)
router.patch('/:siteId', requireAdmin, async (req, res) => {
  try {
    const { siteId } = req.params;
    const { status, name, location, area, description } = req.body;
    const [existing] = await db.select().from(sites).where(eq(sites.id, siteId));
    if (!existing) return res.status(404).json({ error: 'Site not found' });

    const updates = {};
    if (status !== undefined) {
      const validStatus = String(status).toLowerCase().trim();
      if (validStatus !== 'active' && validStatus !== 'inactive') {
        return res.status(400).json({ error: 'Validation Error: Site status must be either "active" or "inactive".' });
      }
      updates.status = validStatus;
    }
    if (name !== undefined) updates.name = name.trim();
    if (location !== undefined) updates.location = location.trim();
    if (area !== undefined) updates.area = area.trim();
    if (description !== undefined) updates.description = description.trim();

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'Validation Error: No valid update fields provided.' });
    }

    const [updated] = await db.update(sites).set(updates).where(eq(sites.id, siteId)).returning();

    await logAudit({
      req,
      action: 'UPDATE_SITE_STATUS',
      entity: 'site',
      entityId: siteId,
      details: updates
    });

    res.json({
      ...updated,
      startDate: updated.startDate ? String(updated.startDate).split('T')[0] : null
    });
  } catch (err) {
    console.error('Error in PATCH /api/sites/:siteId:', err);
    res.status(500).json({ error: err.message });
  }
});

export function getCategoryBucket(catName) {
  if (!catName) return "Other";
  const trimmed = String(catName).trim();
  const match = STANDARD_CATEGORIES.find(c => c.toLowerCase() === trimmed.toLowerCase());
  return match || "Other";
}

export function isCategoryMatch(expCat, reqCat) {
  if (!expCat && !reqCat) return true;
  if (!expCat || !reqCat) return false;

  const expTrim = String(expCat).trim();
  const reqTrim = String(reqCat).trim();

  // Case 1: Direct case-insensitive match
  if (expTrim.toLowerCase() === reqTrim.toLowerCase()) {
    return true;
  }

  // Case 2: Requested category is "Other" (or "other")
  // Matches any expense that is explicitly "Other" / "other" OR is NOT in STANDARD_CATEGORIES
  if (reqTrim.toLowerCase() === 'other') {
    const isStandard = STANDARD_CATEGORIES.some(c => c.toLowerCase() === expTrim.toLowerCase());
    return !isStandard;
  }

  return false;
}

// GET /api/sites/:siteId/categories
router.get('/:siteId/categories', async (req, res) => {
  try {
    const { siteId } = req.params;
    const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
    if (!site) return res.status(404).json({ error: 'Site not found' });

    const siteExps = await db.select().from(expenses).where(eq(expenses.siteId, siteId));
    const siteExpIdSet = new Set(siteExps.map(e => e.id));
    const allPayments = await db.select().from(payments);
    const allAllocations = await db.select().from(paymentAllocations);

    const sitePays = allPayments.filter(p => {
      if (p.siteId === siteId && p.expenseId) return true;
      if (p.expenseId && siteExpIdSet.has(p.expenseId)) return true;
      return allAllocations.some(a => a.paymentId === p.id && siteExpIdSet.has(a.expenseId));
    });
    const siteDocs = await db.select().from(siteDocuments).where(eq(siteDocuments.siteId, siteId));

    const totalSiteCost = siteExps.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const totalSitePaid = sitePays.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const totalSitePending = Math.max(0, totalSiteCost - totalSitePaid);

    const categoriesMap = {};
    STANDARD_CATEGORIES.forEach(cat => {
      categoriesMap[cat] = {
        name: cat,
        totalCost: 0,
        totalSpent: 0,
        paidAmount: 0,
        pendingPayment: 0,
        entriesCount: 0,
        suppliersSet: new Set()
      };
    });

    siteExps.forEach(e => {
      const cat = getCategoryBucket(e.category);
      categoriesMap[cat].totalCost += Number(e.amount) || 0;
      categoriesMap[cat].totalSpent += Number(e.amount) || 0;
      categoriesMap[cat].entriesCount += 1;
      if (e.party || e.supplierId) {
        categoriesMap[cat].suppliersSet.add(e.party || e.supplierId);
      }
    });

    sitePays.forEach(p => {
      const linkedExp = siteExps.find(e => e.id === p.expenseId);
      const rawCat = linkedExp ? linkedExp.category : p.category;
      const cat = getCategoryBucket(rawCat);
      if (cat && categoriesMap[cat]) {
        categoriesMap[cat].paidAmount += Number(p.amount) || 0;
      }
    });

    STANDARD_CATEGORIES.forEach(cat => {
      categoriesMap[cat].pendingPayment = Math.max(0, categoriesMap[cat].totalCost - categoriesMap[cat].paidAmount);
    });

    const categoryList = Object.values(categoriesMap).map(c => ({
      name: c.name,
      totalCost: c.totalCost,
      totalSpent: c.totalCost,
      paidAmount: c.paidAmount,
      pendingPayment: c.pendingPayment,
      entriesCount: c.entriesCount,
      suppliersCount: c.suppliersSet.size
    }));

    res.json({
      site: {
        ...site,
        startDate: site.startDate ? String(site.startDate).split('T')[0] : null
      },
      totalSiteCost,
      totalCost: totalSiteCost,
      totalSpent: totalSiteCost,
      totalSitePaid,
      totalPaid: totalSitePaid,
      paidAmount: totalSitePaid,
      totalSitePending,
      totalSiteBaqaya: totalSitePending,
      totalBaqaya: totalSitePending,
      pendingPayment: totalSitePending,
      categories: categoryList,
      documentsCount: siteDocs.length
    });
  } catch (err) {
    console.error('Error in GET /api/sites/:siteId/categories:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/sites/:siteId/categories/:category/ledger
router.get('/:siteId/categories/:category/ledger', async (req, res) => {
  try {
    const { siteId, category } = req.params;
    const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
    if (!site) return res.status(404).json({ error: 'Site not found' });

    const allSiteExps = await db
      .select()
      .from(expenses)
      .where(eq(expenses.siteId, siteId))
      .orderBy(asc(expenses.date));

    const categoryExps = allSiteExps.filter(e => isCategoryMatch(e.category, category));
    const catExpIdSet = new Set(categoryExps.map(e => e.id));

    const allSuppliers = await db.select().from(suppliers);
    const allPayments = await db.select().from(payments);
    const allAllocations = await db.select().from(paymentAllocations);

    const expensePaidMap = {};
    let categoryPaidAmount = 0;

    categoryExps.forEach(e => {
      // Direct payments
      const directPays = allPayments.filter(p => p.expenseId === e.id);
      const directPaid = directPays.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

      // Allocations
      const allocs = allAllocations.filter(a => a.expenseId === e.id);
      const allocPaid = allocs.reduce((sum, a) => sum + (Number(a.amount) || 0), 0);

      const totalPaidForExp = directPaid + allocPaid;
      expensePaidMap[e.id] = totalPaidForExp;
      categoryPaidAmount += totalPaidForExp;
    });

    const totalCategoryCost = categoryExps.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const categoryPendingPayment = Math.max(0, totalCategoryCost - categoryPaidAmount);

    const enrichedExpenses = categoryExps.map(e => {
      const acc = e.supplierId ? allSuppliers.find(a => a.id === e.supplierId) : null;
      const partyName = e.party || (acc ? acc.name : 'Vendor');
      const billAmount = Number(e.amount) || 0;
      const rawRowPaid = expensePaidMap[e.id] || 0;
      const rowPaid = Math.min(rawRowPaid, billAmount);
      const rowPending = Math.max(0, billAmount - rawRowPaid);
      const isOverpaid = rawRowPaid > billAmount;

      let rowStatus;
      if (rowPending <= 0.01) rowStatus = 'paid';
      else if (rowPaid > 0) rowStatus = 'partial';
      else rowStatus = 'unpaid';

      let parsedDoc = null;
      if (e.documentJson) {
        try { parsedDoc = JSON.parse(e.documentJson); } catch (err) {}
      }

      return {
        ...e,
        party: partyName,
        accountId: e.supplierId || null,
        accountName: partyName,
        accountPhone: acc ? acc.phone : '',
        amount: Number(e.amount),
        unitRate: e.unitRate ? Number(e.unitRate) : null,
        date: String(e.date).split('T')[0],
        document: parsedDoc,
        attachment: parsedDoc,
        notes: e.remarks || '',
        rowPaid,
        rowPending,
        rowStatus,
        isOverpaid
      };
    });

      const unallocatedAmount = 0;

      res.json({
        site: {
          ...site,
          startDate: site.startDate ? String(site.startDate).split('T')[0] : null
        },
        category,
        totalCategoryCost,
        categoryPaidAmount,
        categoryPendingPayment,
        unallocatedAmount,
        expenses: enrichedExpenses
      });
  } catch (err) {
    console.error('Error in GET /api/sites/:siteId/categories/:category/ledger:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/sites/:siteId/documents
router.get('/:siteId/documents', async (req, res) => {
  try {
    const { siteId } = req.params;
    const docs = await db
      .select()
      .from(siteDocuments)
      .where(eq(siteDocuments.siteId, siteId))
      .orderBy(desc(siteDocuments.dateAdded));

    const formatted = docs.map(d => ({
      ...d,
      dateAdded: d.dateAdded ? String(d.dateAdded).split('T')[0] : null
    }));

    res.json(formatted);
  } catch (err) {
    console.error('Error in GET /api/sites/:siteId/documents:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/sites/:siteId/documents (Admin only)
router.post('/:siteId/documents', requireAdmin, async (req, res) => {
  try {
    const { siteId } = req.params;
    const { title, category, fileName, docType, fileSize, referenceNo, dateAdded, notes } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ error: 'Document title is required' });
    }

    const [newDoc] = await db.insert(siteDocuments).values({
      id: req.body.id || `sdoc-${Date.now()}`,
      siteId,
      title: title.trim(),
      category: category || 'Other',
      fileName: fileName ? fileName.trim() : `${title.trim().replace(/\s+/g, '_')}.pdf`,
      docType: docType || 'pdf',
      fileSize: fileSize || '1.5 MB',
      referenceNo: referenceNo ? referenceNo.trim() : '',
      dateAdded: dateAdded || new Date().toISOString().split('T')[0],
      notes: notes ? notes.trim() : ''
    }).returning();

    await logAudit({
      req,
      action: 'UPLOAD_SITE_DOCUMENT',
      entity: 'site_document',
      entityId: newDoc.id,
      details: { title: newDoc.title, siteId }
    });

    res.status(201).json({
      ...newDoc,
      dateAdded: newDoc.dateAdded ? String(newDoc.dateAdded).split('T')[0] : null
    });
  } catch (err) {
    console.error('Error in POST /api/sites/:siteId/documents:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/sites/:siteId/documents/:docId (Admin only)
router.delete('/:siteId/documents/:docId', requireAdmin, async (req, res) => {
  try {
    const { docId } = req.params;
    const deleted = await db.delete(siteDocuments).where(eq(siteDocuments.id, docId)).returning();
    if (deleted.length === 0) {
      return res.status(404).json({ error: 'Document not found' });
    }

    await logAudit({
      req,
      action: 'DELETE_SITE_DOCUMENT',
      entity: 'site_document',
      entityId: docId
    });

    res.json({ success: true, id: docId });
  } catch (err) {
    console.error('Error in DELETE /api/sites/:siteId/documents/:docId:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
