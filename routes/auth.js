import express from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db/index.js';
import { users, auditLogs } from '../db/schema.js';
import { eq, desc } from 'drizzle-orm';
import { generateToken, requireAuth, requireAdmin } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';

const router = express.Router();

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    const cleanUsername = username.trim().toLowerCase();
    console.log(`[Auth] Login attempt for username: '${cleanUsername}'`);

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.username, cleanUsername));

    if (!user) {
      console.log(`[Auth] User '${cleanUsername}' not found in database.`);
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    if (!user.active) {
      console.log(`[Auth] User '${cleanUsername}' is inactive.`);
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    const storedHash = user.passwordHash || user.password_hash;
    console.log(`[Auth] User '${cleanUsername}' found. Hash present? ${!!storedHash}. keys: ${Object.keys(user).join(', ')}`);
    
    if (!storedHash) {
      console.log(`[Auth] No password hash present on user object for '${cleanUsername}'.`);
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    const isValid = await bcrypt.compare(password, storedHash);
    if (!isValid) {
      console.log(`[Auth] Password mismatch for user '${cleanUsername}'. Recv len: ${password ? password.length : 0}, stored hash prefix: ${storedHash.substring(0, 10)}`);
      return res.status(401).json({ error: 'Invalid username or password' });
    }
    console.log(`[Auth] User '${cleanUsername}' authenticated successfully as ${user.role}.`);

    const token = generateToken(user);
    const userProfile = {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role
    };

    req.user = userProfile;
    await logAudit({
      req,
      action: 'LOGIN',
      entity: 'user',
      entityId: user.id,
      details: { role: user.role }
    });

    res.json({
      token,
      user: userProfile
    });
  } catch (err) {
    console.error('Error in /api/auth/login:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req, res) => {
  res.json({ user: req.user });
});

// POST /api/auth/change-password
router.post('/change-password', requireAuth, async (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body;
    if (!oldPassword || !newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long' });
    }

    const [user] = await db.select().from(users).where(eq(users.id, req.user.id));
    const isValid = await bcrypt.compare(oldPassword, user.passwordHash);
    if (!isValid) {
      return res.status(401).json({ error: 'Incorrect current password' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await db
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, req.user.id));

    await logAudit({
      req,
      action: 'CHANGE_PASSWORD',
      entity: 'user',
      entityId: req.user.id
    });

    res.json({ success: true, message: 'Password updated successfully' });
  } catch (err) {
    console.error('Error in /api/auth/change-password:', err);
    res.status(500).json({ error: err.message });
  }
});

// ADMIN: GET /api/auth/users
router.get('/users', requireAdmin, async (req, res) => {
  try {
    const allUsers = await db
      .select({
        id: users.id,
        username: users.username,
        name: users.name,
        role: users.role,
        active: users.active,
        createdAt: users.createdAt
      })
      .from(users)
      .orderBy(desc(users.createdAt));

    res.json(allUsers);
  } catch (err) {
    console.error('Error in GET /api/auth/users:', err);
    res.status(500).json({ error: err.message });
  }
});

// ADMIN: POST /api/auth/users
router.post('/users', requireAdmin, async (req, res) => {
  try {
    const { username, password, name, role } = req.body;
    if (!username || !password || !name || !role) {
      return res.status(400).json({ error: 'Username, password, name, and role are required' });
    }

    const normalizedRole = role.toLowerCase();
    if (normalizedRole !== 'admin' && normalizedRole !== 'manager') {
      return res.status(400).json({ error: 'Role must be either "admin" or "manager"' });
    }

    const existing = await db
      .select()
      .from(users)
      .where(eq(users.username, username.trim().toLowerCase()));

    if (existing.length > 0) {
      return res.status(400).json({ error: 'Username already exists' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const userId = `usr-${Date.now()}`;

    const [newUser] = await db
      .insert(users)
      .values({
        id: userId,
        username: username.trim().toLowerCase(),
        passwordHash,
        name: name.trim(),
        role: normalizedRole,
        active: true
      })
      .returning();

    await logAudit({
      req,
      action: 'CREATE_USER',
      entity: 'user',
      entityId: newUser.id,
      details: { username: newUser.username, role: newUser.role }
    });

    res.status(201).json({
      id: newUser.id,
      username: newUser.username,
      name: newUser.name,
      role: newUser.role,
      active: newUser.active
    });
  } catch (err) {
    console.error('Error in POST /api/auth/users:', err);
    res.status(500).json({ error: err.message });
  }
});

// ADMIN: PATCH /api/auth/users/:id
router.patch('/users/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { role, active, name, password } = req.body;

    const updates = { updatedAt: new Date() };

    if (role) {
      const normalizedRole = role.toLowerCase();
      if (normalizedRole !== 'admin' && normalizedRole !== 'manager') {
        return res.status(400).json({ error: 'Role must be either "admin" or "manager"' });
      }
      updates.role = normalizedRole;
    }

    if (typeof active === 'boolean') {
      updates.active = active;
    }

    if (name) {
      updates.name = name.trim();
    }

    if (password) {
      updates.passwordHash = await bcrypt.hash(password, 10);
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, id))
      .returning();

    if (!updated) {
      return res.status(404).json({ error: 'User not found' });
    }

    await logAudit({
      req,
      action: 'UPDATE_USER',
      entity: 'user',
      entityId: id,
      details: updates
    });

    res.json({
      id: updated.id,
      username: updated.username,
      name: updated.name,
      role: updated.role,
      active: updated.active
    });
  } catch (err) {
    console.error('Error in PATCH /api/auth/users/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ADMIN: GET /api/auth/audit-logs
router.get('/audit-logs', requireAdmin, async (req, res) => {
  try {
    const logs = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100);
    res.json(logs);
  } catch (err) {
    console.error('Error in GET /api/auth/audit-logs:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
