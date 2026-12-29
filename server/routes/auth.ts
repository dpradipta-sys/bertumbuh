import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { config } from '../config.js';
import { hashPassword, hashToken, newId, randomToken, verifyPassword } from '../lib/crypto.js';
import { nowIso } from '../lib/time.js';
import { logAudit } from '../lib/audit.js';
import { requireAuth, SESSION_COOKIE_NAME } from '../middleware/auth.js';

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan masuk. Silakan tunggu sebentar.' },
});

const loginSchema = z.object({
  email: z.string().trim().email('Format email tidak valid.'),
  password: z.string().min(1, 'Kata sandi wajib diisi.'),
});

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter.').max(120),
  email: z.string().trim().email('Format email tidak valid.').max(160),
  phone: z.string().trim().min(6, 'Nomor kontak wajib diisi.').max(32),
  familyName: z.string().trim().min(2, 'Nama keluarga minimal 2 karakter.').max(120).optional(),
  password: z.string().min(8, 'Kata sandi minimal 8 karakter.').max(128),
});

function createSession(userId: string, reqIp: string, userAgent: string) {
  const db = getDb();
  const rawToken = randomToken(32);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600 * 1000).toISOString();
  const id = newId('ses');
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, ip_address, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, tokenHash, expiresAt, reqIp || '', (userAgent || '').slice(0, 200), nowIso());
  return { rawToken, expiresAt, id };
}

function setSessionCookie(res: import('express').Response, rawToken: string, expiresAt: string) {
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.nodeEnv === 'production' && process.env.ALLOW_INSECURE_COOKIE !== 'true',
    expires: new Date(expiresAt),
    path: '/',
  });
}

authRouter.post('/login', authLimiter, (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data masuk tidak valid.' });
    return;
  }

  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  const user = db
    .prepare(`SELECT id, church_id, full_name, email, phone, password_hash, status FROM users WHERE lower(email) = ?`)
    .get(email) as
    | {
        id: string;
        church_id: string;
        full_name: string;
        email: string;
        phone: string;
        password_hash: string;
        status: string;
      }
    | undefined;

  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Email atau kata sandi belum sesuai.' });
    return;
  }

  if (user.status !== 'ACTIVE') {
    res.status(403).json({ error: 'Akun Anda sedang dinonaktifkan. Silakan hubungi admin gereja.' });
    return;
  }

  const session = createSession(user.id, req.ip || '', req.get('user-agent') || '');
  setSessionCookie(res, session.rawToken, session.expiresAt);

  const roles = db
    .prepare(
      `SELECT role FROM user_role_assignments
       WHERE user_id = ? AND active = 1 AND revoked_at IS NULL`,
    )
    .all(user.id) as { role: string }[];

  logAudit(db, {
    churchId: user.church_id,
    actorUserId: user.id,
    actorRole: roles[0]?.role || '',
    action: 'AUTH_LOGIN',
    targetType: 'user',
    targetId: user.id,
    ipAddress: req.ip || '',
  });

  res.json({
    user: {
      id: user.id,
      churchId: user.church_id,
      fullName: user.full_name,
      email: user.email,
      phone: user.phone,
      roleNames: [...new Set(roles.map((r) => r.role))],
    },
  });
});

authRouter.post('/register', authLimiter, (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data pendaftaran tidak valid.' });
    return;
  }

  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  const existing = db.prepare(`SELECT id FROM users WHERE lower(email) = ?`).get(email);
  if (existing) {
    res.status(409).json({ error: 'Email sudah terdaftar. Silakan masuk atau gunakan email lain.' });
    return;
  }

  const church = db.prepare(`SELECT id FROM churches LIMIT 1`).get() as { id: string } | undefined;
  if (!church) {
    res.status(500).json({ error: 'Konfigurasi gereja belum siap.' });
    return;
  }

  const now = nowIso();
  const userId = newId('usr');
  const familyId = newId('fam');
  const familyName = parsed.data.familyName || `Keluarga ${parsed.data.fullName}`;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO users (id, church_id, full_name, email, phone, password_hash, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
    ).run(userId, church.id, parsed.data.fullName, email, parsed.data.phone, hashPassword(parsed.data.password), now, now);

    db.prepare(
      `INSERT INTO user_role_assignments (id, church_id, user_id, role, active, created_at)
       VALUES (?, ?, ?, 'PARENT', 1, ?)`,
    ).run(newId('rol'), church.id, userId, now);

    db.prepare(
      `INSERT INTO families (id, church_id, family_name, primary_phone, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(familyId, church.id, familyName, parsed.data.phone, now, now);

    // Attach user_id to any pending guardian invites with matching email,
    // strictly KEEPING status = 'PENDING_VERIFICATION' until admin verifies!
    db.prepare(
      `UPDATE child_guardians
       SET user_id = ?
       WHERE lower(invited_email) = ? AND user_id IS NULL AND status = 'PENDING_VERIFICATION'`,
    ).run(userId, email);
  });

  tx();

  const session = createSession(userId, req.ip || '', req.get('user-agent') || '');
  setSessionCookie(res, session.rawToken, session.expiresAt);

  logAudit(db, {
    churchId: church.id,
    actorUserId: userId,
    actorRole: 'PARENT',
    action: 'AUTH_REGISTER_PARENT',
    targetType: 'user',
    targetId: userId,
    ipAddress: req.ip || '',
  });

  res.status(201).json({
    user: {
      id: userId,
      churchId: church.id,
      fullName: parsed.data.fullName,
      email,
      phone: parsed.data.phone,
      roleNames: ['PARENT'],
    },
  });
});

authRouter.post('/logout', requireAuth, (req, res) => {
  const db = getDb();
  if (req.user) {
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ?`).run(nowIso(), req.user.sessionId);
    logAudit(db, {
      churchId: req.user.churchId,
      actorUserId: req.user.id,
      actorRole: req.user.roleNames[0] || '',
      action: 'AUTH_LOGOUT',
      targetType: 'session',
      targetId: req.user.sessionId,
      ipAddress: req.ip || '',
    });
  }
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const church = db
    .prepare(
      `SELECT id, app_name, church_name, logo_monogram, logo_attachment_id, primary_color, accent_color,
              timezone, service_hours, response_estimate, urgent_contact_name, urgent_contact_phone,
              absence_followup_threshold, retention_days, data_policy_summary
       FROM churches WHERE id = ?`,
    )
    .get(user.churchId);

  const unreadNotifications = (
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0`)
      .get(user.id) as { cnt: number }
  ).cnt;

  res.json({
    user: {
      id: user.id,
      churchId: user.churchId,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      roleNames: user.roleNames,
      roles: user.roles,
      assignedLocationIds: user.assignedLocationIds,
      assignedClassIds: user.assignedClassIds,
    },
    church,
    unreadNotifications,
  });
});

authRouter.post('/change-password', requireAuth, (req, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8, 'Kata sandi baru minimal 8 karakter.'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data tidak valid.' });
    return;
  }
  const db = getDb();
  const row = db
    .prepare(`SELECT password_hash FROM users WHERE id = ?`)
    .get(req.user!.id) as { password_hash: string };
  if (!verifyPassword(parsed.data.currentPassword, row.password_hash)) {
    res.status(400).json({ error: 'Kata sandi saat ini tidak sesuai.' });
    return;
  }
  db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(
    hashPassword(parsed.data.newPassword),
    nowIso(),
    req.user!.id,
  );
  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: req.user!.roleNames[0] || '',
    action: 'AUTH_CHANGE_PASSWORD',
    targetType: 'user',
    targetId: req.user!.id,
    ipAddress: req.ip || '',
  });
  res.json({ ok: true });
});
