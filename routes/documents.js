import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { db } from '../db/index.js';
import { documents, sites, properties, employees, banks, suppliers } from '../db/schema.js';
import { eq, and, desc } from 'drizzle-orm';
import { requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(process.cwd(), 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function getPhysicalFilePath(doc) {
  if (!doc) return null;
  if (doc.storedName) {
    const p1 = path.join(UPLOADS_DIR, doc.storedName);
    if (fs.existsSync(p1)) return p1;
  }
  if (doc.storagePath && fs.existsSync(doc.storagePath)) {
    return doc.storagePath;
  }
  if (doc.fileName) {
    const p3 = path.join(UPLOADS_DIR, doc.fileName);
    if (fs.existsSync(p3)) return p3;
  }
  if (doc.fileData) {
    try {
      const fileNameToUse = doc.storedName || doc.fileName || `doc-${doc.id}.bin`;
      const restorePath = path.join(UPLOADS_DIR, fileNameToUse);
      const buffer = Buffer.from(doc.fileData, 'base64');
      fs.writeFileSync(restorePath, buffer);
      return restorePath;
    } catch (e) {
      console.error('Failed to auto-restore file from DB fileData:', e);
    }
  }
  return null;
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const sanitizedBase = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
    const storedName = `doc-${Date.now()}-${Math.random().toString(36).substring(2, 8)}${ext}`;
    cb(null, storedName);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 } // 25 MB limit
});

// GET /api/documents (Read-only for Admin & Manager)
router.get('/', async (req, res) => {
  try {
    const { entityType, entityId, category, search, siteId, propertyId, supplierId, employeeId, expenseId, paymentId } = req.query;

    const allDocs = await db.select().from(documents).orderBy(desc(documents.dateAdded), desc(documents.createdAt));
    const allSites = await db.select().from(sites);
    const allProps = await db.select().from(properties);
    const allEmps = await db.select().from(employees);
    const allBanks = await db.select().from(banks);
    const allSupps = await db.select().from(suppliers);

    let filtered = allDocs;
    if (siteId) {
      filtered = filtered.filter(d => (d.entityType === 'site' && d.entityId === siteId) || d.siteId === siteId);
    } else if (propertyId) {
      filtered = filtered.filter(d => (d.entityType === 'property' && d.entityId === propertyId) || d.propertyId === propertyId);
    } else if (supplierId) {
      filtered = filtered.filter(d => (d.entityType === 'supplier' && d.entityId === supplierId) || d.supplierId === supplierId);
    } else if (employeeId) {
      filtered = filtered.filter(d => (d.entityType === 'employee' && d.entityId === employeeId) || d.employeeId === employeeId);
    } else if (expenseId) {
      filtered = filtered.filter(d => d.expenseId === expenseId);
    } else if (paymentId) {
      filtered = filtered.filter(d => d.paymentId === paymentId);
    } else {
      if (entityType && entityType !== 'All') {
        const normType = String(entityType).toLowerCase().trim();
        if (normType === 'site' || normType === 'project sites') {
          filtered = filtered.filter(d => d.entityType === 'site');
        } else if (normType === 'supplier' || normType === 'suppliers') {
          filtered = filtered.filter(d => d.entityType === 'supplier');
        } else if (normType === 'employee' || normType === 'employees') {
          filtered = filtered.filter(d => d.entityType === 'employee');
        } else if (normType === 'property' || normType === 'properties') {
          filtered = filtered.filter(d => d.entityType === 'property');
        } else if (normType === 'bank' || normType === 'banks') {
          filtered = filtered.filter(d => d.entityType === 'bank');
        } else if (normType === 'payment' || normType === 'payments') {
          filtered = filtered.filter(d => d.entityType === 'payment' || (d.paymentId && d.entityType !== 'employee'));
        } else {
          filtered = filtered.filter(d => d.entityType === normType);
        }
      }
      if (entityId) {
        filtered = filtered.filter(d => d.entityId === entityId);
      }
    }

    if (category && category !== 'All') {
      filtered = filtered.filter(d => d.category === category);
    }
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter(d => 
        (d.title && d.title.toLowerCase().includes(q)) ||
        (d.fileName && d.fileName.toLowerCase().includes(q)) ||
        (d.referenceNo && d.referenceNo.toLowerCase().includes(q))
      );
    }

    const result = filtered.map(d => {
      let entityName = 'General Record';
      if (d.entityType === 'site') {
        const s = allSites.find(x => x.id === d.entityId);
        if (s) entityName = s.name;
      } else if (d.entityType === 'property') {
        const p = allProps.find(x => x.id === d.entityId);
        if (p) entityName = p.name;
      } else if (d.entityType === 'employee') {
        const e = allEmps.find(x => x.id === d.entityId);
        if (e) entityName = e.name;
      } else if (d.entityType === 'bank') {
        const b = allBanks.find(x => x.id === d.entityId);
        if (b) entityName = `${b.bankName} - ${b.accountTitle}`;
      } else if (d.entityType === 'supplier') {
        const sp = allSupps.find(x => x.id === d.entityId);
        if (sp) entityName = sp.name;
      } else if (d.entityType === 'payment') {
        entityName = d.referenceNo ? `Payment #${d.referenceNo}` : `Payment ${d.entityId}`;
      }

      // Check physical file availability
      const physicalPath = getPhysicalFilePath(d);
      const available = Boolean(physicalPath || d.fileData);

      const { fileData, ...cleanDoc } = d;

      return {
        ...cleanDoc,
        entityName,
        fileAvailable: available,
        dateAdded: d.dateAdded ? String(d.dateAdded).split('T')[0] : null
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error in GET /api/documents:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/documents/:id/view (View file inline)
router.get('/:id/view', async (req, res) => {
  try {
    const { id } = req.params;
    const [doc] = await db.select().from(documents).where(eq(documents.id, id));
    if (!doc) return res.status(404).json({ error: 'Document record not found' });

    const physicalPath = getPhysicalFilePath(doc);
    if (!physicalPath) {
      return res.status(404).json({
        error: 'File unavailable — legacy document record',
        fileAvailable: false
      });
    }

    res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.fileName || 'document')}"`);
    fs.createReadStream(physicalPath).pipe(res);
  } catch (err) {
    console.error('Error in GET /api/documents/:id/view:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/documents/:id/download (Download file attachment)
router.get('/:id/download', async (req, res) => {
  try {
    const { id } = req.params;
    const [doc] = await db.select().from(documents).where(eq(documents.id, id));
    if (!doc) return res.status(404).json({ error: 'Document record not found' });

    const physicalPath = getPhysicalFilePath(doc);
    if (!physicalPath) {
      return res.status(404).json({
        error: 'File unavailable — legacy document record',
        fileAvailable: false
      });
    }

    res.download(physicalPath, doc.fileName || 'document');
  } catch (err) {
    console.error('Error in GET /api/documents/:id/download:', err);
    res.status(500).json({ error: err.message });
  }
});

const handleUpload = async (req, res) => {
  try {
    const { title, category, docType: reqDocType, referenceNo, dateAdded, notes, description, expenseId, paymentId } = req.body;

    let eType = req.body.entityType || 'general';
    let eId = req.body.entityId || 'erp';

    if (req.body.siteId) {
      eType = 'site';
      eId = req.body.siteId;
    } else if (req.body.propertyId) {
      eType = 'property';
      eId = req.body.propertyId;
    } else if (req.body.supplierId) {
      eType = 'supplier';
      eId = req.body.supplierId;
    } else if (req.body.employeeId) {
      eType = 'employee';
      eId = req.body.employeeId;
    } else if (paymentId && eType === 'general') {
      eType = 'payment';
      eId = paymentId;
    }

    const docTitle = title || (req.file ? req.file.originalname : 'Document');
    if (!docTitle || !docTitle.trim()) {
      return res.status(400).json({ error: 'Validation Error: Document title is required.' });
    }

    let filePath = null;
    let originalName = '';
    let storedName = '';
    let mimeType = 'application/pdf';
    let fileSize = '1.0 MB';
    let docType = reqDocType || 'pdf';

    if (req.file) {
      filePath = req.file.path;
      originalName = req.file.originalname;
      storedName = req.file.filename;
      mimeType = req.file.mimetype;
      const sizeMb = (req.file.size / (1024 * 1024)).toFixed(1);
      fileSize = `${sizeMb} MB`;
      if (!reqDocType) {
        docType = mimeType.startsWith('image/') ? 'image' : 'pdf';
      }
    } else {
      originalName = `${docTitle.trim().replace(/\s+/g, '_')}.pdf`;
      storedName = originalName;
    }

    const [newDoc] = await db.insert(documents).values({
      id: req.body.id || `doc-${Date.now()}`,
      entityType: String(eType).toLowerCase().trim(),
      entityId: String(eId).trim(),
      expenseId: expenseId || null,
      paymentId: paymentId || null,
      title: docTitle.trim(),
      category: category || reqDocType || 'General',
      fileName: originalName,
      storedName,
      docType,
      mimeType,
      fileSize,
      storagePath: filePath,
      fileData: null, // Files saved to disk storage volume
      fileAvailable: Boolean(filePath),
      referenceNo: referenceNo ? referenceNo.trim() : '',
      dateAdded: dateAdded || new Date().toISOString().split('T')[0],
      notes: (notes || description || '').trim(),
      uploadedBy: req.user ? req.user.username : 'admin'
    }).returning();

    await logAudit({
      req,
      action: 'UPLOAD_DOCUMENT',
      entity: 'document',
      entityId: newDoc.id,
      details: { title: newDoc.title, entityType: eType, entityId: eId, fileAvailable: Boolean(filePath) }
    });

    res.status(201).json({
      ...newDoc,
      dateAdded: newDoc.dateAdded ? String(newDoc.dateAdded).split('T')[0] : null
    });
  } catch (err) {
    console.error('Error in document upload handler:', err);
    res.status(500).json({ error: err.message });
  }
};

// Mount upload handler on BOTH '/' and '/upload'
router.post('/', requireAdmin, upload.single('file'), handleUpload);
router.post('/upload', requireAdmin, upload.single('file'), handleUpload);


// DELETE /api/documents/:id (Admin only)
router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const [doc] = await db.select().from(documents).where(eq(documents.id, id));
    if (!doc) return res.status(404).json({ error: 'Document not found' });

    if (doc.storagePath && fs.existsSync(doc.storagePath)) {
      try { fs.unlinkSync(doc.storagePath); } catch (e) {}
    }

    await db.delete(documents).where(eq(documents.id, id));

    await logAudit({
      req,
      action: 'DELETE_DOCUMENT',
      entity: 'document',
      entityId: id,
      details: { title: doc.title, entityType: doc.entityType, entityId: doc.entityId }
    });

    res.json({ success: true, id });
  } catch (err) {
    console.error('Error in DELETE /api/documents/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
