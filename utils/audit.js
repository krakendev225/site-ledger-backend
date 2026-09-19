import { db } from '../db/index.js';
import { auditLogs } from '../db/schema.js';

export async function logAudit({ req, action, entity, entityId, details }) {
  try {
    const user = req.user || { id: 'system', username: 'system', role: 'system' };
    await db.insert(auditLogs).values({
      id: `audit-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      userId: user.id || null,
      username: user.username || 'anonymous',
      userRole: user.role || 'none',
      action,
      entity,
      entityId: entityId ? String(entityId) : null,
      detailsJson: details ? JSON.stringify(details) : null
    });
  } catch (err) {
    console.error('Failed to record audit log:', err);
  }
}
