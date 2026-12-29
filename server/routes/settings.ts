import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { hashPassword, newId } from '../lib/crypto.js';
import { nowIso } from '../lib/time.js';
import { logAudit } from '../lib/audit.js';
import { getExternalChannelStatus } from '../lib/notifications.js';
import { requireAuth, requireRoles, hasRole } from '../middleware/auth.js';

export const settingsRouter = Router();

// Minimal public branding (no child PII!)
settingsRouter.get('/public/branding', (_req, res) => {
  const db = getDb();
  const church = db
    .prepare(
      `SELECT app_name, church_name, logo_monogram, logo_attachment_id, primary_color, accent_color,
              timezone, service_hours, response_estimate, urgent_contact_name, urgent_contact_phone
       FROM churches LIMIT 1`,
    )
    .get();
  res.json({ branding: church || null });
});

settingsRouter.get('/settings', requireAuth, (req, res) => {
  const db = getDb();
  const church = db
    .prepare(
      `SELECT id, app_name, church_name, logo_monogram, logo_attachment_id, primary_color, accent_color,
              timezone, service_hours, response_estimate, urgent_contact_name, urgent_contact_phone,
              absence_followup_threshold, retention_days, data_policy_summary, updated_at
       FROM churches WHERE id = ?`,
    )
    .get(req.user!.churchId);

  res.json({
    church,
    externalChannels: getExternalChannelStatus(),
  });
});

settingsRouter.patch('/settings', requireAuth, requireRoles('ADMIN'), (req, res) => {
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
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data pengaturan tidak valid.' });
    return;
  }

  const db = getDb();
  const fields: string[] = [];
  const values: (string | number)[] = [];
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v !== undefined) {
      fields.push(`${k} = ?`);
      values.push(v);
    }
  }
  if (fields.length === 0) {
    res.json({ ok: true });
    return;
  }
  fields.push('updated_at = ?');
  values.push(nowIso(), req.user!.churchId);

  db.prepare(`UPDATE churches SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: 'ADMIN',
    action: 'SETTINGS_UPDATED',
    targetType: 'church',
    targetId: req.user!.churchId,
    metadata: { keys: Object.keys(parsed.data).join(',') },
    ipAddress: req.ip || '',
  });

  const updated = db.prepare(`SELECT * FROM churches WHERE id = ?`).get(req.user!.churchId);
  res.json({ church: updated, externalChannels: getExternalChannelStatus() });
});

// Locations
settingsRouter.get('/locations', requireAuth, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM locations WHERE church_id = ? ORDER BY name ASC`)
    .all(req.user!.churchId) as Array<Record<string, unknown> & { service_times_json: string }>;
  res.json({
    locations: rows.map((r) => ({
      ...r,
      service_times: JSON.parse(r.service_times_json || '[]'),
    })),
  });
});

settingsRouter.post('/locations', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(120),
    address: z.string().trim().max(240).default(''),
    service_times: z.array(z.string().trim().min(4).max(10)).min(1).default(['08:00']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data lokasi tidak valid.' });
    return;
  }
  const db = getDb();
  const id = newId('loc');
  db.prepare(
    `INSERT INTO locations (id, church_id, name, address, service_times_json, active, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`,
  ).run(id, req.user!.churchId, parsed.data.name, parsed.data.address, JSON.stringify(parsed.data.service_times), nowIso());
  res.status(201).json({ id });
});

settingsRouter.patch('/locations/:id', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(120).optional(),
    address: z.string().trim().max(240).optional(),
    service_times: z.array(z.string().trim().min(4).max(10)).min(1).optional(),
    active: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data lokasi tidak valid.' });
    return;
  }
  const db = getDb();
  const existing = db
    .prepare(`SELECT id FROM locations WHERE id = ? AND church_id = ?`)
    .get(req.params.id, req.user!.churchId);
  if (!existing) {
    res.status(404).json({ error: 'Lokasi tidak ditemukan.' });
    return;
  }
  if (parsed.data.name !== undefined) {
    db.prepare(`UPDATE locations SET name = ? WHERE id = ?`).run(parsed.data.name, req.params.id);
  }
  if (parsed.data.address !== undefined) {
    db.prepare(`UPDATE locations SET address = ? WHERE id = ?`).run(parsed.data.address, req.params.id);
  }
  if (parsed.data.service_times !== undefined) {
    db.prepare(`UPDATE locations SET service_times_json = ? WHERE id = ?`).run(
      JSON.stringify(parsed.data.service_times),
      req.params.id,
    );
  }
  if (parsed.data.active !== undefined) {
    db.prepare(`UPDATE locations SET active = ? WHERE id = ?`).run(parsed.data.active ? 1 : 0, req.params.id);
  }
  res.json({ ok: true });
});

// Age groups
settingsRouter.get('/age-groups', requireAuth, (req, res) => {
  const db = getDb();
  const ageGroups = db
    .prepare(`SELECT * FROM age_groups WHERE church_id = ? ORDER BY sort_order ASC, min_age_years ASC`)
    .all(req.user!.churchId);
  res.json({ ageGroups });
});

settingsRouter.post('/age-groups', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(80),
    min_age_years: z.number().int().min(0).max(17),
    max_age_years: z.number().int().min(0).max(18),
    approach_type: z.enum(['YOUNG_CHILD', 'OLDER_CHILD']),
    description: z.string().trim().max(240).default(''),
    sort_order: z.number().int().min(0).max(100).default(10),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data kelompok usia tidak valid.' });
    return;
  }
  const db = getDb();
  const id = newId('age');
  db.prepare(
    `INSERT INTO age_groups (id, church_id, name, min_age_years, max_age_years, approach_type, description, sort_order, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
  ).run(
    id,
    req.user!.churchId,
    parsed.data.name,
    parsed.data.min_age_years,
    parsed.data.max_age_years,
    parsed.data.approach_type,
    parsed.data.description,
    parsed.data.sort_order,
  );
  res.status(201).json({ id });
});

settingsRouter.patch('/age-groups/:id', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    min_age_years: z.number().int().min(0).max(17).optional(),
    max_age_years: z.number().int().min(0).max(18).optional(),
    approach_type: z.enum(['YOUNG_CHILD', 'OLDER_CHILD']).optional(),
    description: z.string().trim().max(240).optional(),
    active: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data kelompok usia tidak valid.' });
    return;
  }
  const db = getDb();
  const row = db
    .prepare(`SELECT id FROM age_groups WHERE id = ? AND church_id = ?`)
    .get(req.params.id, req.user!.churchId);
  if (!row) {
    res.status(404).json({ error: 'Kelompok usia tidak ditemukan.' });
    return;
  }
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v === undefined) continue;
    db.prepare(`UPDATE age_groups SET ${k} = ? WHERE id = ?`).run(typeof v === 'boolean' ? (v ? 1 : 0) : v, req.params.id);
  }
  res.json({ ok: true });
});

// School years
settingsRouter.get('/school-years', requireAuth, (req, res) => {
  const db = getDb();
  const schoolYears = db
    .prepare(`SELECT * FROM school_years WHERE church_id = ? ORDER BY start_date DESC`)
    .all(req.user!.churchId);
  res.json({ schoolYears });
});

settingsRouter.post('/school-years', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(3).max(80),
    start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    is_active: z.boolean().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data tahun ajaran tidak valid.' });
    return;
  }
  const db = getDb();
  const id = newId('sy');
  const tx = db.transaction(() => {
    if (parsed.data.is_active) {
      db.prepare(`UPDATE school_years SET is_active = 0 WHERE church_id = ?`).run(req.user!.churchId);
    }
    db.prepare(
      `INSERT INTO school_years (id, church_id, name, start_date, end_date, is_active) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, req.user!.churchId, parsed.data.name, parsed.data.start_date, parsed.data.end_date, parsed.data.is_active ? 1 : 0);
  });
  tx();
  res.status(201).json({ id });
});

// Customizable observation areas
settingsRouter.get('/observation-areas', requireAuth, (req, res) => {
  const db = getDb();
  const areas = db
    .prepare(`SELECT * FROM observation_areas WHERE church_id = ? AND active = 1 ORDER BY sort_order ASC`)
    .all(req.user!.churchId);
  res.json({ areas });
});

settingsRouter.post('/observation-areas', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const schema = z.object({
    area_key: z.string().trim().regex(/^[A-Z0-9_]{3,40}$/),
    label: z.string().trim().min(3).max(120),
    description: z.string().trim().max(240).default(''),
    sort_order: z.number().int().min(0).max(100).default(20),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data area pengamatan tidak valid.' });
    return;
  }
  const db = getDb();
  const id = newId('oa');
  db.prepare(
    `INSERT INTO observation_areas (id, church_id, area_key, label, description, sort_order, active)
     VALUES (?, ?, ?, ?, ?, ?, 1)`,
  ).run(id, req.user!.churchId, parsed.data.area_key, parsed.data.label, parsed.data.description, parsed.data.sort_order);
  res.status(201).json({ id });
});

// Staff management (Admin & Coordinator read)
settingsRouter.get('/staff', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const db = getDb();
  const staff = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, u.phone, u.status, u.created_at
       FROM users u
       WHERE u.church_id = ?
         AND EXISTS (
           SELECT 1 FROM user_role_assignments r
           WHERE r.user_id = u.id AND r.role IN ('ADMIN','COORDINATOR','TEACHER','CHECKIN_STAFF')
         )
       ORDER BY u.full_name ASC`,
    )
    .all(req.user!.churchId) as Array<{ id: string; full_name: string; email: string; phone: string; status: string }>;

  const result = staff.map((s) => {
    const roles = db
      .prepare(
        `SELECT r.id, r.role, r.location_id, l.name AS location_name, r.class_id, r.active, r.revoked_at
         FROM user_role_assignments r
         LEFT JOIN locations l ON l.id = r.location_id
         WHERE r.user_id = ? ORDER BY r.active DESC, r.created_at DESC`,
      )
      .all(s.id);
    const assignedClasses = db
      .prepare(
        `SELECT ct.id, ct.class_id, c.name AS class_name, l.name AS location_name, ct.role_label, ct.active
         FROM class_teachers ct
         JOIN classes c ON c.id = ct.class_id
         JOIN locations l ON l.id = c.location_id
         WHERE ct.user_id = ? AND ct.active = 1`,
      )
      .all(s.id);
    return { ...s, roles, assignedClasses };
  });

  res.json({ staff: result });
});

settingsRouter.post('/staff', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const schema = z.object({
    full_name: z.string().trim().min(2).max(120),
    email: z.string().trim().email(),
    phone: z.string().trim().max(32).default(''),
    password: z.string().min(8),
    role: z.enum(['ADMIN', 'COORDINATOR', 'TEACHER', 'CHECKIN_STAFF']),
    location_id: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data petugas tidak valid.' });
    return;
  }

  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  const exists = db.prepare(`SELECT id FROM users WHERE lower(email) = ?`).get(email);
  if (exists) {
    res.status(409).json({ error: 'Email sudah terdaftar.' });
    return;
  }

  const now = nowIso();
  const userId = newId('usr');
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO users (id, church_id, full_name, email, phone, password_hash, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
    ).run(userId, req.user!.churchId, parsed.data.full_name, email, parsed.data.phone, hashPassword(parsed.data.password), now, now);

    db.prepare(
      `INSERT INTO user_role_assignments (id, church_id, user_id, role, location_id, active, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    ).run(newId('rol'), req.user!.churchId, userId, parsed.data.role, parsed.data.location_id || null, now);
  });
  tx();

  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: 'ADMIN',
    action: 'STAFF_CREATED',
    targetType: 'user',
    targetId: userId,
    metadata: { role: parsed.data.role },
    ipAddress: req.ip || '',
  });

  res.status(201).json({ id: userId });
});

settingsRouter.post('/staff/:userId/revoke', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const db = getDb();
  const targetUser = db
    .prepare(`SELECT id FROM users WHERE id = ? AND church_id = ?`)
    .get(req.params.userId, req.user!.churchId);
  if (!targetUser) {
    res.status(404).json({ error: 'Akun petugas tidak ditemukan.' });
    return;
  }
  if (req.params.userId === req.user!.id) {
    res.status(400).json({ error: 'Anda tidak dapat mencabut akses akun sendiri.' });
    return;
  }

  const now = nowIso();
  const tx = db.transaction(() => {
    db.prepare(`UPDATE user_role_assignments SET active = 0, revoked_at = ?, revoked_by = ? WHERE user_id = ? AND role != 'PARENT'`).run(
      now,
      req.user!.id,
      req.params.userId,
    );
    db.prepare(`UPDATE class_teachers SET active = 0, revoked_at = ? WHERE user_id = ?`).run(now, req.params.userId);
    // Revoke active sessions immediately so teacher/staff access stops right away!
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).run(now, req.params.userId);
  });
  tx();

  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: 'ADMIN',
    action: 'STAFF_ACCESS_REVOKED',
    targetType: 'user',
    targetId: req.params.userId,
    ipAddress: req.ip || '',
  });

  res.json({ ok: true });
});

settingsRouter.get('/audit-logs', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const db = getDb();
  const limit = Math.min(200, Math.max(10, Number(req.query.limit || 60)));
  const logs = db
    .prepare(
      `SELECT a.id, a.actor_role, a.action, a.target_type, a.target_id, a.metadata_json, a.created_at,
              u.full_name AS actor_name
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_user_id
       WHERE a.church_id = ?
       ORDER BY a.created_at DESC
       LIMIT ?`,
    )
    .all(req.user!.churchId, limit);

  res.json({
    logs: logs.map((l) => {
      const row = l as Record<string, unknown> & { metadata_json: string };
      return { ...row, metadata: JSON.parse(row.metadata_json || '{}') };
    }),
  });
});

// Check helper export
export { hasRole };
