import { Hono } from 'hono';
import { z } from 'zod';
import QRCode from 'qrcode';
import type { AppVars, Env } from '../types.js';
import { hashToken, newId, normalizeName, randomToken } from '../lib/crypto.js';
import { createNotification, evaluateConsecutiveAbsenceFlags, logAudit, notifyChildVerifiedGuardians, qAll, qOne, qRun } from '../lib/db.js';
import { nowIso, todayJakarta } from '../lib/time.js';
import { canAccessChild, canAccessClass, canManageLocation, hasRole, isVerifiedGuardian, requireAuth, requireRoles } from '../lib/auth.js';

export const familiesClassesApp = new Hono<{ Bindings: Env; Variables: AppVars }>();

async function ensureUserFamily(db: D1Database, userId: string, churchId: string, fullName: string, phone: string): Promise<string> {
  const existing = await qOne<{ family_id: string }>(
    db,
    `SELECT c.family_id FROM child_guardians cg JOIN children c ON c.id = cg.child_id WHERE cg.user_id = ? LIMIT 1`,
    userId,
  );
  if (existing) return existing.family_id;
  const byName = await qOne<{ id: string }>(db, `SELECT id FROM families WHERE church_id = ? AND family_name = ? LIMIT 1`, churchId, `Keluarga ${fullName}`);
  if (byName) return byName.id;
  const id = newId('fam');
  const now = nowIso();
  await qRun(db, `INSERT INTO families (id, church_id, family_name, primary_phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, id, churchId, `Keluarga ${fullName}`, phone, now, now);
  return id;
}

async function hydrateChild(db: D1Database, childId: string, minimalForCheckin = false) {
  const child = await qOne<Record<string, unknown>>(
    db,
    `SELECT c.*, l.name AS location_name, f.family_name, f.primary_phone AS family_phone
     FROM children c LEFT JOIN locations l ON l.id = c.primary_location_id LEFT JOIN families f ON f.id = c.family_id WHERE c.id = ?`,
    childId,
  );
  if (!child) return null;
  const enrollment = await qOne(
    db,
    `SELECT ce.id, ce.class_id, cl.name AS class_name, cl.room_name, cl.service_time,
            ag.name AS age_group_name, ag.approach_type, sy.name AS school_year_name, ce.started_at
     FROM class_enrollments ce JOIN classes cl ON cl.id = ce.class_id
     JOIN age_groups ag ON ag.id = cl.age_group_id JOIN school_years sy ON sy.id = ce.school_year_id
     WHERE ce.child_id = ? AND ce.status = 'ACTIVE' ORDER BY ce.started_at DESC LIMIT 1`,
    childId,
  );
  const authorizedPickups = await qAll(db, `SELECT id, full_name, relation, phone, verification_note, active FROM authorized_pickups WHERE child_id = ? AND active = 1 ORDER BY created_at ASC`, childId);

  if (minimalForCheckin) {
    return {
      id: child.id,
      full_name: child.full_name,
      nickname: child.nickname,
      allergies: child.allergies,
      primary_location_id: child.primary_location_id,
      location_name: child.location_name,
      emergency_contact_name: child.emergency_contact_name,
      emergency_contact_phone: child.emergency_contact_phone,
      status: child.status,
      is_guest: child.is_guest,
      enrollment,
      authorizedPickups,
    };
  }
  const guardians = await qAll(
    db,
    `SELECT cg.id, cg.user_id, COALESCE(u.full_name, cg.invited_name) AS full_name,
            COALESCE(u.email, cg.invited_email) AS email, COALESCE(u.phone, cg.invited_phone) AS phone,
            cg.relation, cg.status, cg.is_primary, cg.verified_at, cg.created_at
     FROM child_guardians cg LEFT JOIN users u ON u.id = cg.user_id WHERE cg.child_id = ? ORDER BY cg.is_primary DESC, cg.created_at ASC`,
    childId,
  );
  const consents = await qAll(db, `SELECT consent_type, granted, version, notes, updated_at FROM consents WHERE child_id = ?`, childId);
  const classHistory = await qAll(
    db,
    `SELECT ce.id, ce.class_id, cl.name AS class_name, l.name AS location_name, ce.status, ce.started_at, ce.ended_at, ce.transfer_reason
     FROM class_enrollments ce JOIN classes cl ON cl.id = ce.class_id JOIN locations l ON l.id = cl.location_id
     WHERE ce.child_id = ? ORDER BY ce.started_at DESC`,
    childId,
  );
  return { ...child, enrollment, guardians, consents, authorizedPickups, classHistory };
}

familiesClassesApp.get('/children', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const statusFilter = c.req.query('status') || '';
  const search = (c.req.query('q') || '').trim().toLowerCase();
  const classFilter = c.req.query('classId') || '';
  const isOnlyCheckin = hasRole(user, 'CHECKIN_STAFF') && !hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER', 'PARENT');

  const idSet = new Set<string>();
  if (hasRole(user, 'ADMIN')) {
    const rows = await qAll<{ id: string }>(db, `SELECT id FROM children WHERE church_id = ? AND status != 'MERGED' ORDER BY full_name ASC`, user.churchId);
    rows.forEach((r) => idSet.add(r.id));
  } else {
    if (hasRole(user, 'COORDINATOR')) {
      const rows = await qAll<{ id: string }>(db, `SELECT id FROM children WHERE church_id = ? AND status != 'MERGED'`, user.churchId);
      for (const r of rows) if (await canAccessChild(db, user, r.id, 'SAFETY')) idSet.add(r.id);
    }
    if (hasRole(user, 'TEACHER') && user.assignedClassIds.length > 0) {
      const ph = user.assignedClassIds.map(() => '?').join(',');
      const rows = await qAll<{ id: string }>(db, `SELECT DISTINCT c.id FROM children c JOIN class_enrollments ce ON ce.child_id = c.id AND ce.status = 'ACTIVE' WHERE c.church_id = ? AND c.status != 'MERGED' AND ce.class_id IN (${ph})`, user.churchId, ...user.assignedClassIds);
      rows.forEach((r) => idSet.add(r.id));
    }
    if (hasRole(user, 'CHECKIN_STAFF')) {
      const rows = await qAll<{ id: string }>(db, `SELECT id FROM children WHERE church_id = ? AND status IN ('ACTIVE','PENDING_VERIFICATION')`, user.churchId);
      for (const r of rows) if (await canAccessChild(db, user, r.id, 'SAFETY')) idSet.add(r.id);
    }
    if (hasRole(user, 'PARENT')) {
      const rows = await qAll<{ id: string }>(db, `SELECT DISTINCT cg.child_id AS id FROM child_guardians cg JOIN children c ON c.id = cg.child_id WHERE cg.user_id = ? AND cg.status = 'VERIFIED' AND c.status != 'MERGED'`, user.id);
      rows.forEach((r) => idSet.add(r.id));
    }
  }

  let children = (await Promise.all([...idSet].map((id) => hydrateChild(db, id, isOnlyCheckin)))).filter(
    (x): x is NonNullable<typeof x> => Boolean(x),
  );
  if (statusFilter) children = children.filter((x) => x.status === statusFilter);
  if (classFilter) children = children.filter((x) => (x.enrollment as { class_id?: string } | null)?.class_id === classFilter);
  if (search) children = children.filter((x) => String(x.full_name).toLowerCase().includes(search) || String(x.nickname).toLowerCase().includes(search));

  const pendingInvites = hasRole(user, 'PARENT')
    ? await qAll(db, `SELECT cg.id, cg.relation, cg.status, cg.created_at, cg.invited_name FROM child_guardians cg WHERE (cg.user_id = ? OR lower(cg.invited_email) = ?) AND cg.status = 'PENDING_VERIFICATION'`, user.id, user.email.toLowerCase())
    : [];
  return c.json({ children, pendingInvites });
});

familiesClassesApp.get('/children/:id', requireAuth, async (c) => {
  const user = c.get('user');
  const childId = c.req.param('id')!;
  if (!(await canAccessChild(c.env.DB, user, childId, 'SAFETY'))) return c.json({ error: 'Anda tidak memiliki izin melihat data anak ini.' }, 403);
  const minimal = hasRole(user, 'CHECKIN_STAFF') && !hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER') && !(await isVerifiedGuardian(c.env.DB, user.id, childId));
  const child = await hydrateChild(c.env.DB, childId, minimal);
  if (!child) return c.json({ error: 'Data anak tidak ditemukan.' }, 404);
  return c.json({ child });
});

familiesClassesApp.post('/children', requireAuth, async (c) => {
  const schema = z.object({
    full_name: z.string().trim().min(2).max(120),
    nickname: z.string().trim().min(1).max(60),
    birth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    primary_location_id: z.string().nullable().optional(),
    preferred_class_id: z.string().nullable().optional(),
    parent_name: z.string().trim().max(120).optional(),
    parent_phone: z.string().trim().max(40).optional(),
    emergency_contact_name: z.string().trim().max(120).default(''),
    emergency_contact_phone: z.string().trim().max(40).default(''),
    emergency_contact_relation: z.string().trim().max(60).default(''),
    allergies: z.string().trim().max(300).default(''),
    support_needs: z.string().trim().max(500).default(''),
    additional_info: z.string().trim().max(500).default(''),
    save_as_draft: z.boolean().default(false),
    is_guest: z.boolean().default(false),
    consents: z.object({ DATA_PROCESSING: z.boolean().default(false), PHOTO_INTERNAL: z.boolean().default(false), PHOTO_PUBLICATION: z.boolean().default(false), EXTERNAL_NOTIFICATION: z.boolean().default(false) }).optional(),
    authorized_pickups: z.array(z.object({ full_name: z.string().trim().min(2), relation: z.string().trim().min(2), phone: z.string().trim().min(5), verification_note: z.string().default('') })).optional(),
  });
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || 'Data pendaftaran belum lengkap.' }, 400);
  const d = parsed.data;
  if (!d.save_as_draft && !d.is_guest) {
    if (!d.consents?.DATA_PROCESSING) return c.json({ error: 'Persetujuan pemrosesan data wajib diisi. Publikasi foto bersifat opsional.' }, 400);
    if (!d.emergency_contact_name || !d.emergency_contact_phone) return c.json({ error: 'Kontak darurat wajib diisi.' }, 400);
    if (!d.authorized_pickups?.length) return c.json({ error: 'Tambahkan minimal satu pihak penjemput.' }, 400);
  }
  const db = c.env.DB;
  const user = c.get('user');
  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'CHECKIN_STAFF', 'TEACHER');
  const status = d.save_as_draft ? 'DRAFT' : d.is_guest && isStaff ? 'ACTIVE' : hasRole(user, 'ADMIN') ? 'ACTIVE' : 'PENDING_VERIFICATION';
  const now = nowIso();
  const childId = newId('chd');
  const familyId = await ensureUserFamily(db, user.id, user.churchId, d.parent_name || user.fullName, d.parent_phone || user.phone);

  const stmts: D1PreparedStatement[] = [
    db.prepare(`INSERT INTO children (id, church_id, family_id, full_name, nickname, birth_date, allergies, support_needs, additional_info, primary_location_id, preferred_class_id, emergency_contact_name, emergency_contact_phone, emergency_contact_relation, status, is_guest, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(childId, user.churchId, familyId, d.full_name, d.nickname, d.birth_date, d.allergies, d.support_needs, d.additional_info, d.primary_location_id || null, d.preferred_class_id || null, d.emergency_contact_name, d.emergency_contact_phone, d.emergency_contact_relation, status, d.is_guest ? 1 : 0, now, now),
  ];
  if (hasRole(user, 'PARENT') || !isStaff) {
    stmts.push(db.prepare(`INSERT INTO child_guardians (id, child_id, user_id, invited_name, invited_email, invited_phone, relation, status, is_primary, verified_at, created_at) VALUES (?, ?, ?, ?, ?, ?, 'Orang Tua', 'VERIFIED', 1, ?, ?)`).bind(newId('grd'), childId, user.id, user.fullName, user.email, user.phone, now, now));
  } else if (d.parent_name || d.parent_phone) {
    stmts.push(db.prepare(`INSERT INTO child_guardians (id, child_id, user_id, invited_name, invited_email, invited_phone, relation, status, is_primary, verified_by_user_id, verified_at, created_at) VALUES (?, ?, NULL, ?, '', ?, 'Orang Tua/Wali Tamu', 'VERIFIED', 1, ?, ?, ?)`).bind(newId('grd'), childId, d.parent_name || 'Wali', d.parent_phone || '', user.id, now, now));
  }
  for (const ct of ['DATA_PROCESSING', 'PHOTO_INTERNAL', 'PHOTO_PUBLICATION', 'EXTERNAL_NOTIFICATION'] as const) {
    stmts.push(db.prepare(`INSERT INTO consents (id, child_id, consent_type, granted, granted_by_user_id, version, updated_at) VALUES (?, ?, ?, ?, ?, '1.0', ?)`).bind(newId('cns'), childId, ct, d.consents?.[ct] ? 1 : 0, user.id, now));
  }
  for (const p of d.authorized_pickups || []) {
    stmts.push(db.prepare(`INSERT INTO authorized_pickups (id, child_id, full_name, relation, phone, verification_note, active, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).bind(newId('pkp'), childId, p.full_name, p.relation, p.phone, p.verification_note, user.id, now));
  }
  await db.batch(stmts);
  await logAudit(db, { churchId: user.churchId, actorUserId: user.id, actorRole: user.roleNames[0] || '', action: d.save_as_draft ? 'CHILD_DRAFT_SAVED' : 'CHILD_REGISTERED', targetType: 'child', targetId: childId, metadata: { status } });
  return c.json({ child: await hydrateChild(db, childId) }, 201);
});

familiesClassesApp.patch('/children/:id', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const childId = c.req.param('id')!;
  if (!hasRole(user, 'ADMIN') && !(await isVerifiedGuardian(db, user.id, childId))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  const parsed = z.object({ submit_draft: z.boolean().optional(), status: z.enum(['DRAFT', 'PENDING_VERIFICATION', 'ACTIVE', 'INACTIVE']).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data tidak valid.' }, 400);
  if (parsed.data.submit_draft) {
    const dp = await qOne<{ granted: number }>(db, `SELECT granted FROM consents WHERE child_id = ? AND consent_type = 'DATA_PROCESSING'`, childId);
    if (!dp?.granted) return c.json({ error: 'Mohon setujui pemrosesan data terlebih dahulu.' }, 400);
    await qRun(db, `UPDATE children SET status = 'PENDING_VERIFICATION', updated_at = ? WHERE id = ?`, nowIso(), childId);
  } else if (parsed.data.status && hasRole(user, 'ADMIN')) {
    await qRun(db, `UPDATE children SET status = ?, updated_at = ? WHERE id = ?`, parsed.data.status, nowIso(), childId);
  }
  return c.json({ child: await hydrateChild(db, childId) });
});

familiesClassesApp.post('/children/:id/verify', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  const parsed = z.object({ class_id: z.string().nullable().optional(), status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE') }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Data verifikasi tidak valid.' }, 400);
  const db = c.env.DB;
  const user = c.get('user');
  const childId = c.req.param('id')!;
  const child = await qOne<{ id: string; nickname: string }>(db, `SELECT id, nickname FROM children WHERE id = ? AND church_id = ?`, childId, user.churchId);
  if (!child) return c.json({ error: 'Anak tidak ditemukan.' }, 404);
  const today = todayJakarta(c.env.APP_TIMEZONE);
  const stmts: D1PreparedStatement[] = [db.prepare(`UPDATE children SET status = ?, updated_at = ? WHERE id = ?`).bind(parsed.data.status, nowIso(), childId)];
  if (parsed.data.class_id) {
    const cls = await qOne<{ id: string; school_year_id: string; location_id: string }>(db, `SELECT id, school_year_id, location_id FROM classes WHERE id = ? AND church_id = ?`, parsed.data.class_id, user.churchId);
    if (!cls) return c.json({ error: 'Kelas tidak ditemukan.' }, 404);
    stmts.push(db.prepare(`UPDATE children SET primary_location_id = ? WHERE id = ?`).bind(cls.location_id, childId));
    const active = await qOne<{ id: string; class_id: string }>(db, `SELECT id, class_id FROM class_enrollments WHERE child_id = ? AND status = 'ACTIVE'`, childId);
    if (!active || active.class_id !== cls.id) {
      if (active) stmts.push(db.prepare(`UPDATE class_enrollments SET status = 'TRANSFERRED', ended_at = ?, transfer_reason = 'Penempatan saat verifikasi' WHERE id = ?`).bind(today, active.id));
      stmts.push(db.prepare(`INSERT INTO class_enrollments (id, child_id, class_id, school_year_id, status, started_at, created_by_user_id) VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)`).bind(newId('enr'), childId, cls.id, cls.school_year_id, today, user.id));
    }
  }
  await db.batch(stmts);
  await notifyChildVerifiedGuardians(db, { churchId: user.churchId, childId, type: 'CHILD_VERIFIED', title: 'Pendaftaran Terverifikasi', body: `Pendaftaran ${child.nickname} telah diverifikasi.`, linkPath: '/parent/children' });
  await logAudit(db, { churchId: user.churchId, actorUserId: user.id, actorRole: user.roleNames[0] || '', action: 'CHILD_VERIFIED', targetType: 'child', targetId: childId });
  return c.json({ child: await hydrateChild(db, childId) });
});

familiesClassesApp.post('/children/:id/transfer-class', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  const parsed = z.object({ new_class_id: z.string().min(1), reason: z.string().default('Pemindahan kelompok kelas') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Pilih kelas tujuan.' }, 400);
  const db = c.env.DB;
  const user = c.get('user');
  const childId = c.req.param('id')!;
  const cls = await qOne<{ id: string; school_year_id: string; location_id: string }>(db, `SELECT id, school_year_id, location_id FROM classes WHERE id = ? AND church_id = ?`, parsed.data.new_class_id, user.churchId);
  if (!cls) return c.json({ error: 'Kelas tujuan tidak ditemukan.' }, 404);
  const today = todayJakarta(c.env.APP_TIMEZONE);
  await db.batch([
    db.prepare(`UPDATE class_enrollments SET status = 'TRANSFERRED', ended_at = ?, transfer_reason = ? WHERE child_id = ? AND status = 'ACTIVE'`).bind(today, parsed.data.reason, childId),
    db.prepare(`INSERT INTO class_enrollments (id, child_id, class_id, school_year_id, status, started_at, transfer_reason, created_by_user_id) VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?)`).bind(newId('enr'), childId, cls.id, cls.school_year_id, today, parsed.data.reason, user.id),
    db.prepare(`UPDATE children SET primary_location_id = ?, updated_at = ? WHERE id = ?`).bind(cls.location_id, nowIso(), childId),
  ]);
  return c.json({ child: await hydrateChild(db, childId) });
});

familiesClassesApp.put('/children/:id/consents', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const childId = c.req.param('id')!;
  if (!hasRole(user, 'ADMIN') && !(await isVerifiedGuardian(db, user.id, childId))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  const parsed = z.object({ consent_type: z.enum(['DATA_PROCESSING', 'PHOTO_INTERNAL', 'PHOTO_PUBLICATION', 'EXTERNAL_NOTIFICATION']), granted: z.boolean(), notes: z.string().default('') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data tidak valid.' }, 400);
  await qRun(db, `INSERT INTO consents (id, child_id, consent_type, granted, granted_by_user_id, version, notes, updated_at) VALUES (?, ?, ?, ?, ?, '1.0', ?, ?) ON CONFLICT(child_id, consent_type) DO UPDATE SET granted = excluded.granted, granted_by_user_id = excluded.granted_by_user_id, notes = excluded.notes, updated_at = excluded.updated_at`, newId('cns'), childId, parsed.data.consent_type, parsed.data.granted ? 1 : 0, user.id, parsed.data.notes, nowIso());
  return c.json({ child: await hydrateChild(db, childId) });
});

familiesClassesApp.post('/children/:id/pickups', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const childId = c.req.param('id')!;
  if (!hasRole(user, 'ADMIN') && !(await isVerifiedGuardian(db, user.id, childId))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  const parsed = z.object({ full_name: z.string().min(2), relation: z.string().min(2), phone: z.string().min(5), verification_note: z.string().default('') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data penjemput tidak valid.' }, 400);
  const id = newId('pkp');
  await qRun(db, `INSERT INTO authorized_pickups (id, child_id, full_name, relation, phone, verification_note, active, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`, id, childId, parsed.data.full_name, parsed.data.relation, parsed.data.phone, parsed.data.verification_note, user.id, nowIso());
  return c.json({ id, child: await hydrateChild(db, childId) }, 201);
});

familiesClassesApp.delete('/children/:id/pickups/:pickupId', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const childId = c.req.param('id')!;
  if (!hasRole(user, 'ADMIN') && !(await isVerifiedGuardian(db, user.id, childId))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  await qRun(db, `UPDATE authorized_pickups SET active = 0 WHERE id = ? AND child_id = ?`, c.req.param('pickupId'), childId);
  return c.json({ ok: true });
});

familiesClassesApp.post('/children/:id/guardians', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const childId = c.req.param('id')!;
  if (!hasRole(user, 'ADMIN') && !(await isVerifiedGuardian(db, user.id, childId))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  const parsed = z.object({ invited_name: z.string().min(2), invited_email: z.string().email(), invited_phone: z.string().default(''), relation: z.string().min(2) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data undangan wali tidak valid.' }, 400);
  const email = parsed.data.invited_email.toLowerCase();
  const existingUser = await qOne<{ id: string }>(db, `SELECT id FROM users WHERE lower(email) = ? AND church_id = ?`, email, user.churchId);
  if (await qOne(db, `SELECT id FROM child_guardians WHERE child_id = ? AND lower(invited_email) = ? AND status != 'REVOKED'`, childId, email)) {
    return c.json({ error: 'Wali sudah ada atau menunggu verifikasi.' }, 409);
  }
  const id = newId('grd');
  await qRun(db, `INSERT INTO child_guardians (id, child_id, user_id, invited_name, invited_email, invited_phone, relation, status, is_primary, invited_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_VERIFICATION', 0, ?, ?)`, id, childId, existingUser?.id ?? null, parsed.data.invited_name, email, parsed.data.invited_phone, parsed.data.relation, user.id, nowIso());
  return c.json({ id, status: 'PENDING_VERIFICATION' }, 201);
});

familiesClassesApp.get('/guardians/pending', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  const pending = await qAll(
    c.env.DB,
    `SELECT cg.id, cg.child_id, c.full_name AS child_name, c.nickname AS child_nickname, cg.user_id,
            COALESCE(u.full_name, cg.invited_name) AS guardian_name, COALESCE(u.email, cg.invited_email) AS guardian_email,
            cg.relation, cg.status, cg.created_at
     FROM child_guardians cg JOIN children c ON c.id = cg.child_id LEFT JOIN users u ON u.id = cg.user_id
     WHERE c.church_id = ? AND cg.status = 'PENDING_VERIFICATION' ORDER BY cg.created_at ASC`,
    c.get('user').churchId,
  );
  return c.json({ pending });
});

familiesClassesApp.post('/guardians/:id/verify', requireAuth, requireRoles('ADMIN'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const row = await qOne<{ id: string; child_id: string; user_id: string | null; invited_email: string; nickname: string }>(
    db,
    `SELECT cg.id, cg.child_id, cg.user_id, cg.invited_email, c.nickname FROM child_guardians cg JOIN children c ON c.id = cg.child_id WHERE cg.id = ? AND c.church_id = ?`,
    c.req.param('id'),
    user.churchId,
  );
  if (!row) return c.json({ error: 'Tidak ditemukan.' }, 404);
  let linked = row.user_id;
  if (!linked && row.invited_email) {
    linked = (await qOne<{ id: string }>(db, `SELECT id FROM users WHERE lower(email) = ?`, row.invited_email.toLowerCase()))?.id ?? null;
  }
  await qRun(db, `UPDATE child_guardians SET status = 'VERIFIED', user_id = ?, verified_by_user_id = ?, verified_at = ? WHERE id = ?`, linked, user.id, nowIso(), row.id);
  if (linked) await createNotification(db, { churchId: user.churchId, userId: linked, type: 'GUARDIAN_VERIFIED', title: 'Akses Wali Terverifikasi', body: `Anda terhubung untuk ${row.nickname}.`, linkPath: '/parent/children' });
  return c.json({ ok: true, status: 'VERIFIED' });
});

familiesClassesApp.post('/guardians/:id/revoke', requireAuth, requireRoles('ADMIN'), async (c) => {
  await qRun(c.env.DB, `UPDATE child_guardians SET status = 'REVOKED', revoked_by_user_id = ?, revoked_at = ? WHERE id = ?`, c.get('user').id, nowIso(), c.req.param('id'));
  return c.json({ ok: true, status: 'REVOKED' });
});

familiesClassesApp.get('/duplicates', requireAuth, requireRoles('ADMIN'), async (c) => {
  const db = c.env.DB;
  const children = await qAll<{ id: string; full_name: string; nickname: string; birth_date: string; status: string; location_name: string }>(
    db,
    `SELECT c.id, c.full_name, c.nickname, c.birth_date, c.status, l.name AS location_name FROM children c LEFT JOIN locations l ON l.id = c.primary_location_id WHERE c.church_id = ? AND c.status NOT IN ('MERGED','ARCHIVED') ORDER BY c.full_name ASC`,
    c.get('user').churchId,
  );
  const dismissed = new Set((await qAll<{ child_a_id: string; child_b_id: string }>(db, `SELECT child_a_id, child_b_id FROM dismissed_duplicate_pairs`)).map((d) => [d.child_a_id, d.child_b_id].sort().join('::')));
  const duplicates = [];
  for (let i = 0; i < children.length; i++) {
    for (let j = i + 1; j < children.length; j++) {
      const a = children[i], b = children[j];
      if (dismissed.has([a.id, b.id].sort().join('::'))) continue;
      if (normalizeName(a.full_name) === normalizeName(b.full_name) || (a.birth_date === b.birth_date && normalizeName(a.nickname) === normalizeName(b.nickname))) {
        duplicates.push({ reason: 'Nama dan/atau tanggal lahir serupa', primary: a, duplicate: b });
      }
    }
  }
  return c.json({ duplicates });
});

familiesClassesApp.post('/duplicates/dismiss', requireAuth, requireRoles('ADMIN'), async (c) => {
  const parsed = z.object({ child_a_id: z.string(), child_b_id: z.string() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data tidak valid.' }, 400);
  const [a, b] = [parsed.data.child_a_id, parsed.data.child_b_id].sort();
  await qRun(c.env.DB, `INSERT OR IGNORE INTO dismissed_duplicate_pairs (id, child_a_id, child_b_id, dismissed_by_user_id, created_at) VALUES (?, ?, ?, ?, ?)`, newId('dup'), a, b, c.get('user').id, nowIso());
  return c.json({ ok: true });
});

familiesClassesApp.post('/duplicates/merge', requireAuth, requireRoles('ADMIN'), async (c) => {
  const parsed = z.object({ keep_child_id: z.string(), merge_child_id: z.string() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data tidak valid.' }, 400);
  const { keep_child_id: keepId, merge_child_id: mergeId } = parsed.data;
  const db = c.env.DB;
  await db.batch([
    db.prepare(`UPDATE OR IGNORE child_guardians SET child_id = ? WHERE child_id = ?`).bind(keepId, mergeId),
    db.prepare(`UPDATE OR IGNORE attendance_records SET child_id = ? WHERE child_id = ?`).bind(keepId, mergeId),
    db.prepare(`UPDATE growth_observations SET child_id = ? WHERE child_id = ?`).bind(keepId, mergeId),
    db.prepare(`UPDATE conversations SET child_id = ? WHERE child_id = ?`).bind(keepId, mergeId),
    db.prepare(`UPDATE children SET status = 'MERGED', merged_into_child_id = ?, updated_at = ? WHERE id = ?`).bind(keepId, nowIso(), mergeId),
  ]);
  return c.json({ ok: true });
});

// --- CLASSES & MEETINGS & ATTENDANCE ---
familiesClassesApp.get('/classes', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const all = await qAll<Record<string, unknown> & { id: string; location_id: string }>(
    db,
    `SELECT cl.*, l.name AS location_name, ag.name AS age_group_name, ag.approach_type, sy.name AS school_year_name,
            (SELECT COUNT(*) FROM class_enrollments ce WHERE ce.class_id = cl.id AND ce.status = 'ACTIVE') AS active_students_count
     FROM classes cl JOIN locations l ON l.id = cl.location_id JOIN age_groups ag ON ag.id = cl.age_group_id JOIN school_years sy ON sy.id = cl.school_year_id
     WHERE cl.church_id = ? ORDER BY l.name ASC, ag.sort_order ASC, cl.name ASC`,
    user.churchId,
  );
  const visible = [];
  for (const cl of all) {
    if (hasRole(user, 'ADMIN', 'PARENT') || (hasRole(user, 'COORDINATOR') && canManageLocation(user, cl.location_id)) || (hasRole(user, 'TEACHER') && user.assignedClassIds.includes(cl.id)) || (hasRole(user, 'CHECKIN_STAFF') && (await canAccessClass(db, user, cl.id, true)))) {
      const teachers = await qAll(db, `SELECT ct.id, ct.user_id, u.full_name, ct.role_label FROM class_teachers ct JOIN users u ON u.id = ct.user_id WHERE ct.class_id = ? AND ct.active = 1`, cl.id);
      visible.push({ ...cl, teachers });
    }
  }
  return c.json({ classes: visible });
});

familiesClassesApp.post('/classes', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  const parsed = z.object({ location_id: z.string(), age_group_id: z.string(), school_year_id: z.string(), name: z.string().min(2), room_name: z.string().default(''), service_time: z.string().default('08:00'), capacity: z.number().int().default(25) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data kelas tidak valid.' }, 400);
  const id = newId('cls');
  await qRun(c.env.DB, `INSERT INTO classes (id, church_id, location_id, age_group_id, school_year_id, name, room_name, service_time, capacity, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`, id, c.get('user').churchId, parsed.data.location_id, parsed.data.age_group_id, parsed.data.school_year_id, parsed.data.name, parsed.data.room_name, parsed.data.service_time, parsed.data.capacity, nowIso());
  return c.json({ id }, 201);
});

familiesClassesApp.post('/classes/:classId/teachers', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  const parsed = z.object({ user_id: z.string(), role_label: z.enum(['LEAD', 'ASSISTANT']).default('LEAD') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Pilih guru.' }, 400);
  const now = nowIso();
  await qRun(c.env.DB, `INSERT INTO class_teachers (id, class_id, user_id, role_label, active, assigned_at, revoked_at) VALUES (?, ?, ?, ?, 1, ?, NULL) ON CONFLICT(class_id, user_id) DO UPDATE SET active = 1, role_label = excluded.role_label, revoked_at = NULL`, newId('ct'), c.req.param('classId'), parsed.data.user_id, parsed.data.role_label, now);
  return c.json({ ok: true });
});

familiesClassesApp.delete('/classes/:classId/teachers/:userId', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  await qRun(c.env.DB, `UPDATE class_teachers SET active = 0, revoked_at = ? WHERE class_id = ? AND user_id = ?`, nowIso(), c.req.param('classId'), c.req.param('userId'));
  return c.json({ ok: true });
});

familiesClassesApp.get('/meetings', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const all = await qAll<Record<string, unknown> & { class_id: string }>(
    db,
    `SELECT m.*, cl.name AS class_name, cl.room_name, l.name AS location_name, ag.name AS age_group_name,
            (SELECT COUNT(*) FROM attendance_records ar WHERE ar.meeting_id = m.id AND ar.status IN ('PRESENT','CHECKED_OUT')) AS present_count,
            (SELECT COUNT(*) FROM class_enrollments ce WHERE ce.class_id = m.class_id AND ce.status = 'ACTIVE') AS enrolled_count,
            (SELECT CASE WHEN EXISTS (SELECT 1 FROM class_journals cj WHERE cj.meeting_id = m.id) THEN 1 ELSE 0 END) AS has_journal
     FROM meetings m JOIN classes cl ON cl.id = m.class_id JOIN locations l ON l.id = m.location_id JOIN age_groups ag ON ag.id = cl.age_group_id
     WHERE m.church_id = ? ORDER BY m.meeting_date DESC, m.service_time ASC LIMIT 80`,
    user.churchId,
  );
  const visible = [];
  for (const m of all) {
    if (hasRole(user, 'ADMIN')) visible.push(m);
    else if (hasRole(user, 'COORDINATOR') && (await canAccessClass(db, user, m.class_id, false))) visible.push(m);
    else if (hasRole(user, 'CHECKIN_STAFF') && (await canAccessClass(db, user, m.class_id, true))) visible.push(m);
    else if (hasRole(user, 'TEACHER') && user.assignedClassIds.includes(m.class_id)) visible.push(m);
    else if (hasRole(user, 'PARENT')) {
      const hasChild = await qOne(db, `SELECT 1 FROM class_enrollments ce JOIN child_guardians cg ON cg.child_id = ce.child_id WHERE ce.class_id = ? AND ce.status = 'ACTIVE' AND cg.user_id = ? AND cg.status = 'VERIFIED' LIMIT 1`, m.class_id, user.id);
      if (hasChild) visible.push(m);
    }
  }
  return c.json({ meetings: visible });
});

familiesClassesApp.post('/meetings', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  const parsed = z.object({ class_id: z.string(), curriculum_id: z.string().nullable().optional(), meeting_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), service_time: z.string(), topic_title: z.string().default(''), status: z.enum(['SCHEDULED', 'OPEN', 'COMPLETED', 'CANCELLED']).default('SCHEDULED') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data pertemuan tidak valid.' }, 400);
  const db = c.env.DB;
  const user = c.get('user');
  const cls = await qOne<{ id: string; location_id: string }>(db, `SELECT id, location_id FROM classes WHERE id = ? AND church_id = ?`, parsed.data.class_id, user.churchId);
  if (!cls) return c.json({ error: 'Kelas tidak ditemukan.' }, 404);
  const id = newId('mtg');
  await qRun(db, `INSERT INTO meetings (id, church_id, location_id, class_id, curriculum_id, meeting_date, service_time, topic_title, status, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, user.churchId, cls.location_id, cls.id, parsed.data.curriculum_id || null, parsed.data.meeting_date, parsed.data.service_time, parsed.data.topic_title, parsed.data.status, user.id, nowIso());
  return c.json({ id }, 201);
});

familiesClassesApp.get('/meetings/:id/attendance', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER', 'CHECKIN_STAFF'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const meeting = await qOne<Record<string, unknown> & { id: string; class_id: string }>(
    db,
    `SELECT m.*, cl.name AS class_name, cl.room_name, l.name AS location_name FROM meetings m JOIN classes cl ON cl.id = m.class_id JOIN locations l ON l.id = m.location_id WHERE m.id = ? AND m.church_id = ?`,
    c.req.param('id'),
    user.churchId,
  );
  if (!meeting) return c.json({ error: 'Pertemuan tidak ditemukan.' }, 404);
  if (!(await canAccessClass(db, user, meeting.class_id, true))) return c.json({ error: 'Tidak memiliki izin.' }, 403);

  const enrolled = await qAll<Record<string, unknown> & { child_id: string; attendance_id: string | null }>(
    db,
    `SELECT c.id AS child_id, c.full_name, c.nickname, c.allergies, c.is_guest, c.emergency_contact_name, c.emergency_contact_phone,
            ar.id AS attendance_id, COALESCE(ar.status, 'NOT_ARRIVED') AS status, ar.check_in_method, ar.checked_in_at, ar.checked_out_at,
            ar.pickup_person_id, ar.pickup_person_name, ar.pickup_verified, ar.notes
     FROM class_enrollments ce JOIN children c ON c.id = ce.child_id LEFT JOIN attendance_records ar ON ar.meeting_id = ? AND ar.child_id = c.id
     WHERE ce.class_id = ? AND ce.status = 'ACTIVE' AND c.status NOT IN ('MERGED','ARCHIVED','INACTIVE') ORDER BY c.full_name ASC`,
    meeting.id,
    meeting.class_id,
  );
  const roster = await Promise.all(
    enrolled.map(async (item) => ({
      ...item,
      authorizedPickups: await qAll(db, `SELECT id, full_name, relation, phone FROM authorized_pickups WHERE child_id = ? AND active = 1`, item.child_id),
      corrections: item.attendance_id
        ? await qAll(db, `SELECT ac.*, u.full_name AS corrected_by_name FROM attendance_corrections ac LEFT JOIN users u ON u.id = ac.corrected_by_user_id WHERE ac.attendance_id = ? ORDER BY ac.corrected_at DESC`, item.attendance_id)
        : [],
    })),
  );
  return c.json({ meeting, roster });
});

familiesClassesApp.post('/meetings/:id/qr-token', requireAuth, async (c) => {
  const parsed = z.object({ child_ids: z.array(z.string()).min(1) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Pilih minimal satu anak.' }, 400);
  const db = c.env.DB;
  const user = c.get('user');
  const meetingId = c.req.param('id');
  let familyId = '';
  for (const childId of parsed.data.child_ids) {
    if (!hasRole(user, 'ADMIN') && !(await isVerifiedGuardian(db, user.id, childId))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
    if (!familyId) familyId = (await qOne<{ family_id: string }>(db, `SELECT family_id FROM children WHERE id = ?`, childId))?.family_id || '';
  }
  const rawToken = `BTB-${randomToken(18)}`;
  const tokenHash = await hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
  await qRun(db, `INSERT INTO qr_tokens (id, meeting_id, family_id, child_ids_json, token_hash, expires_at, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, newId('qrt'), meetingId, familyId, JSON.stringify(parsed.data.child_ids), tokenHash, expiresAt, user.id, nowIso());
  const svg = await QRCode.toString(rawToken, { type: 'svg', width: 240, margin: 2, color: { dark: '#1F2926', light: '#FFFFFF' } });
  const qrDataUrl = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
  return c.json({ token: rawToken, qrDataUrl, expiresAt, meetingId, childCount: parsed.data.child_ids.length });
});

familiesClassesApp.post('/attendance/checkin-qr', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER', 'CHECKIN_STAFF'), async (c) => {
  const parsed = z.object({ token: z.string().min(10) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Token QR tidak valid.' }, 400);
  const db = c.env.DB;
  const user = c.get('user');
  const qr = await qOne<{ id: string; meeting_id: string; class_id: string; church_id: string; child_ids_json: string; expires_at: string }>(
    db,
    `SELECT qt.id, qt.meeting_id, m.class_id, m.church_id, qt.child_ids_json, qt.expires_at FROM qr_tokens qt JOIN meetings m ON m.id = qt.meeting_id WHERE qt.token_hash = ?`,
    await hashToken(parsed.data.token),
  );
  if (!qr || qr.church_id !== user.churchId) return c.json({ error: 'Kode QR tidak dikenali.' }, 404);
  if (!(await canAccessClass(db, user, qr.class_id, true))) return c.json({ error: 'Tidak bertugas di kelas ini.' }, 403);
  if (qr.expires_at < nowIso()) return c.json({ error: 'Kode QR sudah kedaluwarsa.' }, 400);

  const childIds = JSON.parse(qr.child_ids_json || '[]') as string[];
  const now = nowIso();
  const checkedIn = [];
  for (const childId of childIds) {
    const ch = await qOne<{ nickname: string; is_guest: number }>(db, `SELECT nickname, is_guest FROM children WHERE id = ?`, childId);
    if (!ch) continue;
    const ex = await qOne<{ id: string; status: string }>(db, `SELECT id, status FROM attendance_records WHERE meeting_id = ? AND child_id = ?`, qr.meeting_id, childId);
    if (ex && (ex.status === 'PRESENT' || ex.status === 'CHECKED_OUT')) {
      checkedIn.push({ childId, nickname: ch.nickname, alreadyPresent: true });
      continue;
    }
    if (ex) await qRun(db, `UPDATE attendance_records SET status = 'PRESENT', check_in_method = 'QR', checked_in_at = ?, checked_in_by_user_id = ? WHERE id = ?`, now, user.id, ex.id);
    else await qRun(db, `INSERT INTO attendance_records (id, meeting_id, child_id, status, check_in_method, checked_in_at, checked_in_by_user_id, is_guest) VALUES (?, ?, ?, 'PRESENT', 'QR', ?, ?, ?)`, newId('att'), qr.meeting_id, childId, now, user.id, ch.is_guest);
    checkedIn.push({ childId, nickname: ch.nickname, alreadyPresent: false });
  }
  await qRun(db, `UPDATE qr_tokens SET used_at = ? WHERE id = ?`, now, qr.id);
  return c.json({ ok: true, meetingId: qr.meeting_id, checkedIn });
});

familiesClassesApp.post('/meetings/:id/attendance', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER', 'CHECKIN_STAFF'), async (c) => {
  const parsed = z.object({ child_ids: z.array(z.string()).min(1), status: z.enum(['PRESENT', 'EXCUSED', 'ABSENT', 'NOT_ARRIVED']), method: z.enum(['QR', 'SEARCH', 'MANUAL']).default('MANUAL'), is_guest: z.boolean().default(false), notes: z.string().default(''), correction_reason: z.string().optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data absensi tidak valid.' }, 400);
  const db = c.env.DB;
  const user = c.get('user');
  const meeting = await qOne<{ id: string; class_id: string; church_id: string }>(db, `SELECT id, class_id, church_id FROM meetings WHERE id = ? AND church_id = ?`, c.req.param('id'), user.churchId);
  if (!meeting || !(await canAccessClass(db, user, meeting.class_id, true))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  const now = nowIso();
  const results = [];
  for (const childId of parsed.data.child_ids) {
    const ex = await qOne<{ id: string; status: string }>(db, `SELECT id, status FROM attendance_records WHERE meeting_id = ? AND child_id = ?`, meeting.id, childId);
    if (ex && ex.status === parsed.data.status && parsed.data.status === 'PRESENT') {
      results.push({ childId, status: ex.status, duplicatePrevented: true });
      continue;
    }
    if (ex) {
      if (ex.status !== parsed.data.status && parsed.data.correction_reason) {
        await qRun(db, `INSERT INTO attendance_corrections (id, attendance_id, previous_status, new_status, reason, corrected_by_user_id, corrected_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, newId('cor'), ex.id, ex.status, parsed.data.status, parsed.data.correction_reason, user.id, now);
      }
      await qRun(db, `UPDATE attendance_records SET status = ?, check_in_method = ?, notes = ?, checked_in_at = CASE WHEN ? = 'PRESENT' THEN COALESCE(checked_in_at, ?) ELSE checked_in_at END WHERE id = ?`, parsed.data.status, parsed.data.method, parsed.data.notes, parsed.data.status, now, ex.id);
    } else {
      await qRun(db, `INSERT INTO attendance_records (id, meeting_id, child_id, status, check_in_method, checked_in_at, checked_in_by_user_id, is_guest, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, newId('att'), meeting.id, childId, parsed.data.status, parsed.data.method, parsed.data.status === 'PRESENT' ? now : null, parsed.data.status === 'PRESENT' ? user.id : null, parsed.data.is_guest ? 1 : 0, parsed.data.notes);
    }
    let flagged = false;
    if (parsed.data.status === 'ABSENT') flagged = (await evaluateConsecutiveAbsenceFlags(db, meeting.church_id, meeting.class_id, childId)).flagged;
    results.push({ childId, status: parsed.data.status, duplicatePrevented: false, followupFlagged: flagged });
  }
  return c.json({ ok: true, results });
});

familiesClassesApp.post('/meetings/:id/checkout', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER', 'CHECKIN_STAFF'), async (c) => {
  const parsed = z.object({ child_id: z.string(), pickup_person_id: z.string() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Pilih penjemput terlebih dahulu.' }, 400);
  const db = c.env.DB;
  const user = c.get('user');
  const meeting = await qOne<{ id: string; class_id: string }>(db, `SELECT id, class_id FROM meetings WHERE id = ? AND church_id = ?`, c.req.param('id'), user.churchId);
  if (!meeting || !(await canAccessClass(db, user, meeting.class_id, true))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  const att = await qOne<{ id: string; status: string }>(db, `SELECT id, status FROM attendance_records WHERE meeting_id = ? AND child_id = ?`, meeting.id, parsed.data.child_id);
  if (!att || att.status !== 'PRESENT') return c.json({ error: 'Anak belum tercatat hadir.' }, 400);
  const pickup = await qOne<{ id: string; full_name: string; relation: string }>(db, `SELECT id, full_name, relation FROM authorized_pickups WHERE id = ? AND child_id = ? AND active = 1`, parsed.data.pickup_person_id, parsed.data.child_id);
  if (!pickup) return c.json({ error: 'Penjemput tidak terdaftar dalam daftar izin anak ini.' }, 403);
  const now = nowIso();
  const label = `${pickup.full_name} (${pickup.relation})`;
  await qRun(db, `UPDATE attendance_records SET status = 'CHECKED_OUT', checked_out_at = ?, checked_out_by_user_id = ?, pickup_person_id = ?, pickup_person_name = ?, pickup_verified = 1 WHERE id = ?`, now, user.id, pickup.id, label, att.id);
  return c.json({ ok: true, status: 'CHECKED_OUT', pickupPersonName: label, checkedOutAt: now });
});

familiesClassesApp.get('/followups', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const rows = await qAll<Record<string, unknown> & { class_id: string }>(
    db,
    `SELECT ff.*, c.full_name AS child_name, c.nickname AS child_nickname, cl.name AS class_name, l.name AS location_name, u.full_name AS assigned_to_name
     FROM followup_flags ff JOIN children c ON c.id = ff.child_id JOIN classes cl ON cl.id = ff.class_id JOIN locations l ON l.id = cl.location_id LEFT JOIN users u ON u.id = ff.assigned_to_user_id
     WHERE ff.church_id = ? ORDER BY CASE ff.status WHEN 'OPEN' THEN 0 WHEN 'IN_PROGRESS' THEN 1 ELSE 2 END, ff.updated_at DESC`,
    user.churchId,
  );
  const visible = [];
  for (const r of rows) if (await canAccessClass(db, user, r.class_id, false)) visible.push(r);
  return c.json({ followups: visible });
});

familiesClassesApp.patch('/followups/:id', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), async (c) => {
  const parsed = z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED']), note: z.string().optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data tidak valid.' }, 400);
  await qRun(c.env.DB, `UPDATE followup_flags SET status = ?, note = COALESCE(?, note), updated_at = ? WHERE id = ?`, parsed.data.status, parsed.data.note ?? null, nowIso(), c.req.param('id'));
  return c.json({ ok: true });
});
