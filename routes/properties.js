import express from 'express';
import { db } from '../db/index.js';
import { properties, documents } from '../db/schema.js';
import { eq, and, desc } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

// GET /api/properties (Read-only for Admin & Manager)
router.get('/', async (req, res) => {
  try {
    const allProps = await db.select().from(properties).orderBy(desc(properties.createdAt));
    const allDocs = await db.select().from(documents).where(eq(documents.entityType, 'property'));

    const result = allProps.map(prop => {
      const propDocs = allDocs.filter(d => d.entityId === prop.id);
      return {
        ...prop,
        documentsCount: propDocs.length
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error in GET /api/properties:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/properties/:id
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [prop] = await db.select().from(properties).where(eq(properties.id, id));
    if (!prop) return res.status(404).json({ error: 'Property not found' });

    const propDocs = await db.select().from(documents).where(and(eq(documents.entityType, 'property'), eq(documents.entityId, id))).orderBy(desc(documents.dateAdded));

    res.json({
      ...prop,
      documents: propDocs.map(d => ({
        ...d,
        dateAdded: d.dateAdded ? String(d.dateAdded).split('T')[0] : null
      }))
    });
  } catch (err) {
    console.error('Error in GET /api/properties/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/properties (Admin only)
router.post('/', requireAdmin, async (req, res) => {
  try {
    const { name, location, propertyType, status, description } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Property name is required' });
    }

    const [newProp] = await db.insert(properties).values({
      id: req.body.id || `prop-${Date.now()}`,
      name: name.trim(),
      location: location ? location.trim() : '',
      propertyType: propertyType ? propertyType.trim() : 'Residential',
      status: status || 'active',
      description: description ? description.trim() : ''
    }).returning();

    await logAudit({
      req,
      action: 'CREATE_PROPERTY',
      entity: 'property',
      entityId: newProp.id,
      details: { name: newProp.name, propertyType: newProp.propertyType }
    });

    res.status(201).json(newProp);
  } catch (err) {
    console.error('Error in POST /api/properties:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/properties/:id (Admin only)
router.patch('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, location, propertyType, status, description } = req.body;

    const [prop] = await db.select().from(properties).where(eq(properties.id, id));
    if (!prop) return res.status(404).json({ error: 'Property not found' });

    const updates = {};
    if (name !== undefined) updates.name = name.trim();
    if (location !== undefined) updates.location = location.trim();
    if (propertyType !== undefined) updates.propertyType = propertyType.trim();
    if (status !== undefined) updates.status = String(status).toLowerCase().trim();
    if (description !== undefined) updates.description = description.trim();

    const [updated] = await db.update(properties).set(updates).where(eq(properties.id, id)).returning();

    await logAudit({
      req,
      action: 'UPDATE_PROPERTY',
      entity: 'property',
      entityId: id,
      details: updates
    });

    res.json(updated);
  } catch (err) {
    console.error('Error in PATCH /api/properties/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
