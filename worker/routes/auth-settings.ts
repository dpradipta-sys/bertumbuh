import { Hono } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import type { AppVars, Env } from '../types.js';
import { hashPassword, hashToken, newId, randomToken, verifyPassword } from '../lib/crypto.js';
import { getExternalChannelStatus, logAudit, qAll, qOne, qRun } from '../lib/db.js';
import { nowIso } from '../lib/time.js';
import { requireAuth, requireRoles, SESSION_COOKIE_NAME } from '../lib/auth.js';

export const authSettingsApp = new Hono<{ Bindings: Env; Variables: AppVars }>();

async function createSession(db: D1Database, userId: string, ip: string, ua: string) {
  const rawToken = randomToken(32);
  const tokenHash = await hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 168 * 3600 * 1000).toISOString();
  await qRun(
    db,
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, ip_address, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    newId('ses'),
    userId,
    tokenHash,
    expiresAt,
    ip,
    ua.slice(0, 200),
    nowIso(),
  );
  return { rawToken, expiresAt };
}

function setSession(c: Parameters<typeof setCookie>[0], rawToken: string, expiresAt: string) {
  const isHttps = c.req.url.startsWith('https://') || c.req.header('x-forwarded-proto') === 'https';
  setCookie(c, SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttps,
    expires: new Date(expiresAt),
    path: '/',
  });
}

authSettingsApp.get('/health', (c) => c.json({ status: 'ok', runtime: 'cloudflare-workers-d1', timezone: 'Asia/Jakarta' }));

authSettingsApp.post('/auth/login', async (c) => {
  const parsed = z.object({ email: z.string().trim().email(), password: z.string().min(1) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Format email atau kata sandi tidak valid.' }, 400);
  const db = c.env.DB;
  const user = await qOne<{ id: string; church_id: string; full_name: string; email: string; phone: string; password_hash: string; status: string }>(
    db,
    `SELECT id, church_id, full_name, email, phone, password_hash, status FROM users WHERE lower(email) = ?`,
    parsed.data.email.toLowerCase(),
  );
  if (!user || !(await verifyPassword(parsed.data.password, user.password_hash))) {
    return c.json({ error: 'Email atau kata sandi belum sesuai.' }, 401);
  }
  if (user.status !== 'ACTIVE') return c.json({ error: 'Akun Anda sedang dinonaktifkan.' }, 403);

  const session = await createSession(db, user.id, c.req.header('cf-connecting-ip') || '', c.req.header('user-agent') || '');
  setSession(c, session.rawToken, session.expiresAt);
  const roles = await qAll<{ role: string }>(db, `SELECT role FROM user_role_assignments WHERE user_id = ? AND active = 1 AND revoked_at IS NULL`, user.id);

  await logAudit(db, {
    churchId: user.church_id,
    actorUserId: user.id,
    actorRole: roles[0]?.role || '',
    action: 'AUTH_LOGIN',
    targetType: 'user',
    targetId: user.id,
  });

  return c.json({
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

authSettingsApp.post('/auth/register', async (c) => {
  const schema = z.object({
    fullName: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(160),
    phone: z.string().trim().min(6).max(32),
    familyName: z.string().trim().min(2).max(120).optional(),
    password: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || 'Data pendaftaran tidak valid.' }, 400);
  const db = c.env.DB;
  const email = parsed.data.email.toLowerCase();
  if (await qOne(db, `SELECT id FROM users WHERE lower(email) = ?`, email)) {
    return c.json({ error: 'Email sudah terdaftar.' }, 409);
  }
  const church = await qOne<{ id: string }>(db, `SELECT id FROM churches LIMIT 1`);
  if (!church) return c.json({ error: 'Konfigurasi gereja belum siap.' }, 500);

  const now = nowIso();
  const userId = newId('usr');
  const pwHash = await hashPassword(parsed.data.password);
  await db.batch([
    db.prepare(`INSERT INTO users (id, church_id, full_name, email, phone, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`).bind(userId, church.id, parsed.data.fullName, email, parsed.data.phone, pwHash, now, now),
    db.prepare(`INSERT INTO user_role_assignments (id, church_id, user_id, role, active, created_at) VALUES (?, ?, ?, 'PARENT', 1, ?)`).bind(newId('rol'), church.id, userId, now),
    db.prepare(`INSERT INTO families (id, church_id, family_name, primary_phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`).bind(newId('fam'), church.id, parsed.data.familyName || `Keluarga ${parsed.data.fullName}`, parsed.data.phone, now, now),
    db.prepare(`UPDATE child_guardians SET user_id = ? WHERE lower(invited_email) = ? AND user_id IS NULL AND status = 'PENDING_VERIFICATION'`).bind(userId, email),
  ]);

  const session = await createSession(db, userId, c.req.header('cf-connecting-ip') || '', c.req.header('user-agent') || '');
  setSession(c, session.rawToken, session.expiresAt);
  await logAudit(db, { churchId: church.id, actorUserId: userId, actorRole: 'PARENT', action: 'AUTH_REGISTER_PARENT', targetType: 'user', targetId: userId });

  return c.json({
    user: { id: userId, churchId: church.id, fullName: parsed.data.fullName, email, phone: parsed.data.phone, roleNames: ['PARENT'] },
  }, 201);
});

authSettingsApp.post('/auth/logout', requireAuth, async (c) => {
  const user = c.get('user');
  await qRun(c.env.DB, `UPDATE sessions SET revoked_at = ? WHERE id = ?`, nowIso(), user.sessionId);
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
  return c.json({ ok: true });
});

authSettingsApp.get('/auth/me', requireAuth, async (c) => {
  const user = c.get('user');
  const church = await qOne(
    c.env.DB,
    `SELECT id, app_name, church_name, logo_monogram, logo_attachment_id, primary_color, accent_color,
            timezone, service_hours, response_estimate, urgent_contact_name, urgent_contact_phone,
            absence_followup_threshold, retention_days, data_policy_summary
     FROM churches WHERE id = ?`,
    user.churchId,
  );
  const unread = (await qOne<{ cnt: number }>(c.env.DB, `SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0`, user.id))?.cnt ?? 0;
  return c.json({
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
    unreadNotifications: unread,
  });
});

authSettingsApp.post('/auth/change-password', requireAuth, async (c) => {
  const parsed = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Kata sandi baru minimal 8 karakter.' }, 400);
  const user = c.get('user');
  const row = await qOne<{ password_hash: string }>(c.env.DB, `SELECT password_hash FROM users WHERE id = ?`, user.id);
  if (!row || !(await verifyPassword(parsed.data.currentPassword, row.password_hash))) {
    return c.json({ error: 'Kata sandi saat ini tidak sesuai.' }, 400);
  }
  await qRun(c.env.DB, `UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`, await hashPassword(parsed.data.newPassword), nowIso(), user.id);
  return c.json({ ok: true });
});

// Public branding (no PII)
authSettingsApp.get('/public/branding', async (c) => {
  const church = await qOne(
    c.env.DB,
    `SELECT app_name, church_name, logo_monogram, logo_attachment_id, primary_color, accent_color,
            timezone, service_hours, response_estimate, urgent_contact_name, urgent_contact_phone
     FROM churches LIMIT 1`,
  );
  return c.json({ branding: church });
});

authSettingsApp.get('/settings', requireAuth, async (c) => {
  const user = c.get('user');
  const church = await qOne(
    c.env.DB,
    `SELECT id, app_name, church_name, logo_monogram, logo_attachment_id, primary_color, accent_color,
            timezone, service_hours, response_estimate, urgent_contact_name, urgent_contact_phone,
            absence_followup_threshold, retention_days, data_policy_summary, updated_at
     FROM churches WHERE id = ?`,
    user.churchId,
  );
  return c.json({ church, externalChannels: getExternalChannelStatus(c.env) });
});

authSettingsApp.patch('/settings', requireAuth, requireRoles('ADMIN'), async (c) => {
  const schema = z.object({
    app_name: z.string().trim().min(2).max(60).optional(),
    church_name: z.string().trim().min(2).max(120).optional(),
    logo_monogram: z.string().trim().min(1).max(3).optional(),
    primary_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    accent_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    timezone: z.string().trim().min(3).max(64).optional(),
    service_hours: z.string().trim().max(200).optional(),
    response_estimate: z.string().trim().max(120).optional(),
    urgent_contact_name: z.string().trim().max(120).optional(),
    urgent_contact_phone: z.string().trim().max(40).optional(),
    absence_followup_threshold: z.number().int().min(2).max(10).optional(),
    retention_days: z.number().int().min(90).max(3650).optional(),
    data_policy_summary: z.string().trim().max(1000).optional(),
  });
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || 'Pengaturan tidak valid.' }, 400);
  const fields: string[] = [];
  const params: unknown[] = [];
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v !== undefined) { fields.push(`${k} = ?`); params.push(v); }
  }
  const user = c.get('user');
  if (fields.length > 0) {
    fields.push('updated_at = ?');
    params.push(nowIso(), user.churchId);
    await qRun(c.env.DB, `UPDATE churches SET ${fields.join(', ')} WHERE id = ?`, ...params);
  }
  const updated = await qOne(c.env.DB, `SELECT * FROM churches WHERE id = ?`, user.churchId);
  return c.json({ church: updated, externalChannels: getExternalChannelStatus(c.env) });
});

authSettingsApp.get('/locations', requireAuth, async (c) => {
  const rows = await qAll<Record<string, unknown> & { service_times_json: string }>(
    c.env.DB,
    `SELECT * FROM locations WHERE church_id = ? ORDER BY name ASC`,
    c.get('user').churchId,
  );
  return c.json({ locations: rows.map((r) => ({ ...r, service_times: JSON.parse(r.service_times_json || '[]') })) });
});

authSettingsApp.post('/locations', requireAuth, requireRoles('ADMIN'), async (c) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(120), address: z.string().trim().max(240).default(''), service_times: z.array(z.string()).default(['08:00']) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data lokasi tidak valid.' }, 400);
  const id = newId('loc');
  await qRun(c.env.DB, `INSERT INTO locations (id, church_id, name, address, service_times_json, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)`, id, c.get('user').churchId, parsed.data.name, parsed.data.address, JSON.stringify(parsed.data.service_times), nowIso());
  return c.json({ id }, 201);
});

authSettingsApp.get('/age-groups', requireAuth, async (c) => {
  const ageGroups = await qAll(c.env.DB, `SELECT * FROM age_groups WHERE church_id = ? ORDER BY sort_order ASC`, c.get('user').churchId);
  return c.json({ ageGroups });
});

authSettingsApp.get('/school-years', requireAuth, async (c) => {
  const schoolYears = await qAll(c.env.DB, `SELECT * FROM school_years WHERE church_id = ? ORDER BY start_date DESC`, c.get('user').churchId);
  return c.json({ schoolYears });
});

authSettingsApp.get('/observation-areas', requireAuth, async (c) => {
  const areas = await qAll(c.env.DB, `SELECT * FROM observation_areas WHERE church_id = ? AND active = 1 ORDER BY sort_order ASC`, c.get('user').churchId);
  return c.json({ areas });
});

authSettingsApp.get('/staff', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  const db = c.env.DB;
  const staff = await qAll<{ id: string; full_name: string; email: string; phone: string; status: string }>(
    db,
    `SELECT u.id, u.full_name, u.email, u.phone, u.status FROM users u
     WHERE u.church_id = ? AND EXISTS (
       SELECT 1 FROM user_role_assignments r WHERE r.user_id = u.id AND r.role IN ('ADMIN','COORDINATOR','TEACHER','CHECKIN_STAFF')
     ) ORDER BY u.full_name ASC`,
    c.get('user').churchId,
  );
  const result = await Promise.all(
    staff.map(async (s) => ({
      ...s,
      roles: await qAll(db, `SELECT r.id, r.role, r.location_id, l.name AS location_name, r.class_id, r.active, r.revoked_at FROM user_role_assignments r LEFT JOIN locations l ON l.id = r.location_id WHERE r.user_id = ? ORDER BY r.active DESC`, s.id),
      assignedClasses: await qAll(db, `SELECT ct.id, ct.class_id, c.name AS class_name, l.name AS location_name, ct.role_label, ct.active FROM class_teachers ct JOIN classes c ON c.id = ct.class_id JOIN locations l ON l.id = c.location_id WHERE ct.user_id = ? AND ct.active = 1`, s.id),
    })),
  );
  return c.json({ staff: result });
});

authSettingsApp.post('/staff', requireAuth, requireRoles('ADMIN'), async (c) => {
  const parsed = z.object({ full_name: z.string().trim().min(2), email: z.string().trim().email(), phone: z.string().default(''), password: z.string().min(8), role: z.enum(['ADMIN', 'COORDINATOR', 'TEACHER', 'CHECKIN_STAFF']), location_id: z.string().nullable().optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data petugas tidak valid.' }, 400);
  const db = c.env.DB;
  const email = parsed.data.email.toLowerCase();
  if (await qOne(db, `SELECT id FROM users WHERE lower(email) = ?`, email)) return c.json({ error: 'Email sudah terdaftar.' }, 409);
  const userId = newId('usr');
  const now = nowIso();
  const pwHash = await hashPassword(parsed.data.password);
  const user = c.get('user');
  await db.batch([
    db.prepare(`INSERT INTO users (id, church_id, full_name, email, phone, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`).bind(userId, user.churchId, parsed.data.full_name, email, parsed.data.phone, pwHash, now, now),
    db.prepare(`INSERT INTO user_role_assignments (id, church_id, user_id, role, location_id, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)`).bind(newId('rol'), user.churchId, userId, parsed.data.role, parsed.data.location_id || null, now),
  ]);
  await logAudit(db, { churchId: user.churchId, actorUserId: user.id, actorRole: 'ADMIN', action: 'STAFF_CREATED', targetType: 'user', targetId: userId, metadata: { role: parsed.data.role } });
  return c.json({ id: userId }, 201);
});

authSettingsApp.post('/staff/:userId/revoke', requireAuth, requireRoles('ADMIN'), async (c) => {
  const targetId = c.req.param('userId');
  const user = c.get('user');
  if (targetId === user.id) return c.json({ error: 'Tidak dapat mencabut akses akun sendiri.' }, 400);
  const now = nowIso();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE user_role_assignments SET active = 0, revoked_at = ?, revoked_by = ? WHERE user_id = ? AND role != 'PARENT'`).bind(now, user.id, targetId),
    c.env.DB.prepare(`UPDATE class_teachers SET active = 0, revoked_at = ? WHERE user_id = ?`).bind(now, targetId),
    c.env.DB.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).bind(now, targetId),
  ]);
  await logAudit(c.env.DB, { churchId: user.churchId, actorUserId: user.id, actorRole: 'ADMIN', action: 'STAFF_ACCESS_REVOKED', targetType: 'user', targetId });
  return c.json({ ok: true });
});

authSettingsApp.get('/audit-logs', requireAuth, requireRoles('ADMIN'), async (c) => {
  const limit = Math.min(200, Math.max(10, Number(c.req.query('limit') || 60)));
  const logs = await qAll<Record<string, unknown> & { metadata_json: string }>(
    c.env.DB,
    `SELECT a.id, a.actor_role, a.action, a.target_type, a.target_id, a.metadata_json, a.created_at, u.full_name AS actor_name
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id WHERE a.church_id = ? ORDER BY a.created_at DESC LIMIT ?`,
    c.get('user').churchId,
    limit,
  );
  return c.json({ logs: logs.map((l) => ({ ...l, metadata: JSON.parse(l.metadata_json || '{}') })) });
});
