import express from 'express';
import { db } from '../db/index.js';
import { properties, documents, sites } from '../db/schema.js';
import { eq, and, desc } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

function mapPropertyPayload(prop, sitesMap = {}) {
  if (!prop) return null;
  return {
    ...prop,
    title: prop.name || prop.title || '',
    siteName: prop.siteId && sitesMap[prop.siteId] ? sitesMap[prop.siteId] : null
  };
}

// GET /api/properties (Read-only for Admin & Manager)
router.get('/', async (req, res) => {
  try {
    const allProps = await db.select().from(properties).orderBy(desc(properties.createdAt));
    const allDocs = await db.select().from(documents).where(eq(documents.entityType, 'property'));
    const allSites = await db.select().from(sites);

    const sitesMap = {};
    allSites.forEach(s => { sitesMap[s.id] = s.name; });

    const result = allProps.map(prop => {
      const propDocs = allDocs.filter(d => d.entityId === prop.id);
      return {
        ...mapPropertyPayload(prop, sitesMap),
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

    let siteName = null;
    if (prop.siteId) {
      const [s] = await db.select().from(sites).where(eq(sites.id, prop.siteId));
      if (s) siteName = s.name;
    }

    const propDocs = await db.select().from(documents).where(and(eq(documents.entityType, 'property'), eq(documents.entityId, id))).orderBy(desc(documents.dateAdded));

    res.json({
      ...mapPropertyPayload(prop, { [prop.siteId]: siteName }),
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
    const { name, title, code, siteId, location, propertyType, totalValue, status, description } = req.body;
    const propName = (name || title || '').trim();
    if (!propName) {
      return res.status(400).json({ error: 'Property name is required' });
    }

    const val = totalValue !== undefined && totalValue !== null ? String(totalValue) : '0.00';

    const [newProp] = await db.insert(properties).values({
      id: req.body.id || `prop-${Date.now()}`,
      name: propName,
      code: code ? code.trim() : `PROP-${Date.now().toString().slice(-4)}`,
      siteId: siteId || null,
      location: location ? location.trim() : '',
      propertyType: propertyType ? propertyType.trim() : 'Plot',
      totalValue: val,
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

    res.status(201).json(mapPropertyPayload(newProp));
  } catch (err) {
    console.error('Error in POST /api/properties:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/properties/:id (Admin only)
router.patch('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, title, code, siteId, location, propertyType, totalValue, status, description } = req.body;

    const [prop] = await db.select().from(properties).where(eq(properties.id, id));
    if (!prop) return res.status(404).json({ error: 'Property not found' });

    const updates = {};
    const propName = name || title;
    if (propName !== undefined) updates.name = propName.trim();
    if (code !== undefined) updates.code = code.trim();
    if (siteId !== undefined) updates.siteId = siteId || null;
    if (location !== undefined) updates.location = location.trim();
    if (propertyType !== undefined) updates.propertyType = propertyType.trim();
    if (totalValue !== undefined) updates.totalValue = String(totalValue);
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

    res.json(mapPropertyPayload(updated));
  } catch (err) {
    console.error('Error in PATCH /api/properties/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/properties/:id (Soft Deactivation - Admin only)
router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const [prop] = await db.select().from(properties).where(eq(properties.id, id));
    if (!prop) return res.status(404).json({ error: 'Property not found' });

    const [updated] = await db.update(properties).set({ status: 'inactive' }).where(eq(properties.id, id)).returning();

    await logAudit({
      req,
      action: 'DEACTIVATE_PROPERTY',
      entity: 'property',
      entityId: id,
      details: { status: 'inactive' }
    });

    res.json(mapPropertyPayload(updated));
  } catch (err) {
    console.error('Error in DELETE /api/properties/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;

