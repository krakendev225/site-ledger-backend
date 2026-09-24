import express from 'express';
import { db } from '../db/index.js';
import { supplyProjects, supplyItems, payments, banks } from '../db/schema.js';
import { eq, desc, and } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

// GET /api/supply-projects (Read-only for Admin & Manager)
router.get('/', async (req, res) => {
  try {
    const allProjects = await db.select().from(supplyProjects).orderBy(desc(supplyProjects.createdAt));
    const allItems = await db.select().from(supplyItems);
    const allReceipts = await db.select().from(payments).where(eq(payments.paymentContext, 'supply_receipt'));

    const result = allProjects.map(sp => {
      const projItems = allItems.filter(i => i.projectId === sp.id);
      const projReceipts = allReceipts.filter(p => p.supplyProjectId === sp.id);

      const totalBilled = projItems.reduce((sum, i) => sum + Number(i.amount || 0), 0);
      const totalReceived = projReceipts.reduce((sum, p) => sum + Number(p.amount || 0), 0);
      const pendingReceipt = Math.max(0, totalBilled - totalReceived);

      return {
        ...sp,
        startDate: sp.startDate ? String(sp.startDate).split('T')[0] : null,
        itemsCount: projItems.length,
        receiptsCount: projReceipts.length,
        totalBilled: Number(totalBilled.toFixed(2)),
        totalReceived: Number(totalReceived.toFixed(2)),
        pendingReceipt: Number(pendingReceipt.toFixed(2))
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error in GET /api/supply-projects:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/supply-projects/:id
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [sp] = await db.select().from(supplyProjects).where(eq(supplyProjects.id, id));
    if (!sp) return res.status(404).json({ error: 'Supply project not found' });

    const items = await db.select().from(supplyItems).where(eq(supplyItems.projectId, id)).orderBy(desc(supplyItems.date));
    const receipts = await db.select().from(payments).where(
      and(eq(payments.supplyProjectId, id), eq(payments.paymentContext, 'supply_receipt'))
    ).orderBy(desc(payments.date));
    const allBanks = await db.select().from(banks);

    const totalBilled = items.reduce((sum, i) => sum + Number(i.amount || 0), 0);
    const totalReceived = receipts.reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const pendingReceipt = Math.max(0, totalBilled - totalReceived);

    const formattedReceipts = receipts.map(r => {
      const bank = r.bankAccountId ? allBanks.find(b => b.id === r.bankAccountId) : null;
      return {
        ...r,
        date: String(r.date).split('T')[0],
        amount: Number(r.amount),
        bankName: bank ? bank.bankName : (r.paymentMethod === 'cash' ? 'Cash' : '—')
      };
    });

    res.json({
      ...sp,
      startDate: sp.startDate ? String(sp.startDate).split('T')[0] : null,
      totalBilled: Number(totalBilled.toFixed(2)),
      totalReceived: Number(totalReceived.toFixed(2)),
      pendingReceipt: Number(pendingReceipt.toFixed(2)),
      items: items.map(i => ({
        ...i,
        date: String(i.date).split('T')[0],
        quantity: i.quantity ? Number(i.quantity) : null,
        unitRate: i.unitRate ? Number(i.unitRate) : null,
        amount: Number(i.amount)
      })),
      receipts: formattedReceipts
    });
  } catch (err) {
    console.error('Error in GET /api/supply-projects/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/supply-projects (Admin only)
router.post('/', requireAdmin, async (req, res) => {
  try {
    const { name, nameUrdu, code, location, startDate, description, status } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Validation Error: Project name is required.' });
    }

    const projectId = req.body.id || `sp-${Date.now()}`;
    const [newProject] = await db.insert(supplyProjects).values({
      id: projectId,
      name: name.trim(),
      nameUrdu: nameUrdu ? nameUrdu.trim() : null,
      code: code ? code.trim() : `SP-${Date.now().toString().slice(-4)}`,
      location: location ? location.trim() : '',
      startDate: startDate || new Date().toISOString().split('T')[0],
      status: status || 'active',
      description: description ? description.trim() : ''
    }).returning();

    await logAudit({
      req,
      action: 'CREATE_SUPPLY_PROJECT',
      entity: 'supply_project',
      entityId: newProject.id,
      details: { name: newProject.name, code: newProject.code }
    });

    res.status(201).json({
      ...newProject,
      totalBilled: 0,
      totalReceived: 0,
      pendingReceipt: 0
    });
  } catch (err) {
    console.error('Error in POST /api/supply-projects:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/supply-projects/:id (Admin only)
router.patch('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, nameUrdu, code, location, startDate, status, description } = req.body;

    const [sp] = await db.select().from(supplyProjects).where(eq(supplyProjects.id, id));
    if (!sp) return res.status(404).json({ error: 'Supply project not found' });

    const updates = {};
    if (name !== undefined) updates.name = name.trim();
    if (nameUrdu !== undefined) updates.nameUrdu = nameUrdu.trim();
    if (code !== undefined) updates.code = code.trim();
    if (location !== undefined) updates.location = location.trim();
    if (startDate !== undefined) updates.startDate = startDate;
    if (status !== undefined) updates.status = String(status).toLowerCase().trim();
    if (description !== undefined) updates.description = description.trim();

    const [updated] = await db.update(supplyProjects).set(updates).where(eq(supplyProjects.id, id)).returning();

    await logAudit({
      req,
      action: 'UPDATE_SUPPLY_PROJECT',
      entity: 'supply_project',
      entityId: id,
      details: updates
    });

    res.json(updated);
  } catch (err) {
    console.error('Error in PATCH /api/supply-projects/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/supply-projects/:id (Admin only - soft status check)
router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const [sp] = await db.select().from(supplyProjects).where(eq(supplyProjects.id, id));
    if (!sp) return res.status(404).json({ error: 'Supply project not found' });

    const items = await db.select().from(supplyItems).where(eq(supplyItems.projectId, id));
    const receipts = await db.select().from(payments).where(and(eq(payments.supplyProjectId, id), eq(payments.paymentContext, 'supply_receipt')));

    if (items.length > 0 || receipts.length > 0) {
      return res.status(400).json({
        error: 'Validation Error: Projects with existing financial records cannot be deleted. Change status to inactive instead.'
      });
    }

    const [updated] = await db.update(supplyProjects).set({ status: 'inactive' }).where(eq(supplyProjects.id, id)).returning();

    await logAudit({
      req,
      action: 'DEACTIVATE_SUPPLY_PROJECT',
      entity: 'supply_project',
      entityId: id,
      details: { status: 'inactive' }
    });

    res.json({ success: true, project: updated });
  } catch (err) {
    console.error('Error in DELETE /api/supply-projects/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/supply-projects/:id/items (Admin only - Add Billing Item)
router.post('/:id/items', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { date, description, quantity, unit, unitRate, amount, remarks } = req.body;

    const [sp] = await db.select().from(supplyProjects).where(eq(supplyProjects.id, id));
    if (!sp) return res.status(404).json({ error: 'Supply project not found' });

    if (!description || !description.trim()) {
      return res.status(400).json({ error: 'Validation Error: Item description is required.' });
    }

    const hasQty = quantity !== undefined && quantity !== null && String(quantity).trim() !== '';
    const hasRate = unitRate !== undefined && unitRate !== null && String(unitRate).trim() !== '';

    let finalAmount = 0;
    let finalQty = null;
    let finalRate = null;

    if (hasQty || hasRate) {
      if (!hasQty || !hasRate) {
        return res.status(400).json({ error: 'Validation Error: Both Quantity and Unit Rate are required for rate-based billing.' });
      }
      const numQty = Number(quantity);
      const numRate = Number(unitRate);
      if (isNaN(numQty) || numQty <= 0) {
        return res.status(400).json({ error: 'Validation Error: Quantity must be greater than zero.' });
      }
      if (isNaN(numRate) || numRate <= 0) {
        return res.status(400).json({ error: 'Validation Error: Unit Rate must be greater than zero.' });
      }
      finalAmount = numQty * numRate;
      finalQty = String(numQty);
      finalRate = String(numRate);
    } else {
      const numAmt = Number(amount);
      if (!numAmt || numAmt <= 0) {
        return res.status(400).json({ error: 'Validation Error: Amount must be greater than zero for lump-sum billing.' });
      }
      finalAmount = numAmt;
    }

    const itemId = req.body.id || `spi-${Date.now()}`;
    const [newItem] = await db.insert(supplyItems).values({
      id: itemId,
      projectId: id,
      date: date || new Date().toISOString().split('T')[0],
      description: description.trim(),
      quantity: finalQty,
      unit: unit ? unit.trim() : '',
      unitRate: finalRate,
      amount: String(finalAmount),
      remarks: remarks ? remarks.trim() : ''
    }).returning();

    await logAudit({
      req,
      action: 'ADD_SUPPLY_ITEM',
      entity: 'supply_item',
      entityId: newItem.id,
      details: { projectId: id, description: newItem.description, amount: finalAmount }
    });

    res.status(201).json({
      ...newItem,
      date: String(newItem.date).split('T')[0],
      quantity: newItem.quantity ? Number(newItem.quantity) : null,
      unitRate: newItem.unitRate ? Number(newItem.unitRate) : null,
      amount: Number(newItem.amount)
    });
  } catch (err) {
    console.error('Error in POST /api/supply-projects/:id/items:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/supply-projects/:id/items/:itemId (Admin only)
router.delete('/:id/items/:itemId', requireAdmin, async (req, res) => {
  try {
    const { id, itemId } = req.params;
    const [item] = await db.select().from(supplyItems).where(and(eq(supplyItems.id, itemId), eq(supplyItems.projectId, id)));
    if (!item) return res.status(404).json({ error: 'Supply item not found' });

    await db.delete(supplyItems).where(eq(supplyItems.id, itemId));

    await logAudit({
      req,
      action: 'DELETE_SUPPLY_ITEM',
      entity: 'supply_item',
      entityId: itemId,
      details: { projectId: id, amount: item.amount }
    });

    res.json({ success: true, itemId });
  } catch (err) {
    console.error('Error in DELETE /api/supply-projects/:id/items/:itemId:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
