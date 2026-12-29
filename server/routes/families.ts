import { Router } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { config } from '../config.js';
import { newId, normalizeName } from '../lib/crypto.js';
import { nowIso, todayJakarta } from '../lib/time.js';
import { logAudit } from '../lib/audit.js';
import { createNotification, notifyChildVerifiedGuardians } from '../lib/notifications.js';
import {
  requireAuth,
  requireRoles,
  hasRole,
  canAccessChild,
  isVerifiedGuardian,
} from '../middleware/auth.js';
import { privateUpload, saveValidatedPrivateFile } from '../middleware/upload.js';

export const familiesRouter = Router();

function ensureUserFamily(userId: string, churchId: string, fullName: string, phone: string): string {
  const db = getDb();
  const existing = db
    .prepare(
      `SELECT c.family_id FROM child_guardians cg
       JOIN children c ON c.id = cg.child_id
       WHERE cg.user_id = ? LIMIT 1`,
    )
    .get(userId) as { family_id: string } | undefined;
  if (existing) return existing.family_id;

  const byName = db
    .prepare(`SELECT id FROM families WHERE church_id = ? AND family_name = ? LIMIT 1`)
    .get(churchId, `Keluarga ${fullName}`) as { id: string } | undefined;
  if (byName) return byName.id;

  const id = newId('fam');
  const now = nowIso();
  db.prepare(
    `INSERT INTO families (id, church_id, family_name, primary_phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, churchId, `Keluarga ${fullName}`, phone, now, now);
  return id;
}

function hydrateChild(db: ReturnType<typeof getDb>, childId: string, minimalForCheckin = false) {
  const child = db
    .prepare(
      `SELECT c.*, l.name AS location_name, f.family_name, f.primary_phone AS family_phone
       FROM children c
       LEFT JOIN locations l ON l.id = c.primary_location_id
       LEFT JOIN families f ON f.id = c.family_id
       WHERE c.id = ?`,
    )
    .get(childId) as Record<string, unknown> | undefined;
  if (!child) return null;

  const enrollment = db
    .prepare(
      `SELECT ce.id, ce.class_id, cl.name AS class_name, cl.room_name, cl.service_time,
              ag.name AS age_group_name, ag.approach_type, sy.name AS school_year_name, ce.started_at
       FROM class_enrollments ce
       JOIN classes cl ON cl.id = ce.class_id
       JOIN age_groups ag ON ag.id = cl.age_group_id
       JOIN school_years sy ON sy.id = ce.school_year_id
       WHERE ce.child_id = ? AND ce.status = 'ACTIVE'
       ORDER BY ce.started_at DESC LIMIT 1`,
    )
    .get(childId);

  const authorizedPickups = db
    .prepare(`SELECT id, full_name, relation, phone, verification_note, active FROM authorized_pickups WHERE child_id = ? AND active = 1 ORDER BY created_at ASC`)
    .all(childId);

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

  const guardians = db
    .prepare(
      `SELECT cg.id, cg.user_id, COALESCE(u.full_name, cg.invited_name) AS full_name,
              COALESCE(u.email, cg.invited_email) AS email,
              COALESCE(u.phone, cg.invited_phone) AS phone,
              cg.relation, cg.status, cg.is_primary, cg.verified_at, cg.created_at
       FROM child_guardians cg
       LEFT JOIN users u ON u.id = cg.user_id
       WHERE cg.child_id = ? ORDER BY cg.is_primary DESC, cg.created_at ASC`,
    )
    .all(childId);

  const consents = db
    .prepare(`SELECT consent_type, granted, version, notes, updated_at FROM consents WHERE child_id = ?`)
    .all(childId);

  const classHistory = db
    .prepare(
      `SELECT ce.id, ce.class_id, cl.name AS class_name, l.name AS location_name, ce.status,
              ce.started_at, ce.ended_at, ce.transfer_reason
       FROM class_enrollments ce
       JOIN classes cl ON cl.id = ce.class_id
       JOIN locations l ON l.id = cl.location_id
       WHERE ce.child_id = ? ORDER BY ce.started_at DESC`,
    )
    .all(childId);

  return {
    ...child,
    enrollment,
    guardians,
    consents,
    authorizedPickups,
    classHistory,
  };
}

// List children accessible to current user
familiesRouter.get('/children', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const classFilter = typeof req.query.classId === 'string' ? req.query.classId : '';

  const isOnlyCheckin =
    hasRole(user, 'CHECKIN_STAFF') && !hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER', 'PARENT');

  let rows: { id: string }[] = [];

  if (hasRole(user, 'ADMIN')) {
    rows = db
      .prepare(`SELECT id FROM children WHERE church_id = ? AND status != 'MERGED' ORDER BY full_name ASC`)
      .all(user.churchId) as { id: string }[];
  } else {
    const idSet = new Set<string>();

    if (hasRole(user, 'COORDINATOR')) {
      const locRows = db
        .prepare(
          `SELECT DISTINCT c.id FROM children c
           LEFT JOIN class_enrollments ce ON ce.child_id = c.id AND ce.status = 'ACTIVE'
           LEFT JOIN classes cl ON cl.id = ce.class_id
           WHERE c.church_id = ? AND c.status != 'MERGED'`,
        )
        .all(user.churchId) as { id: string }[];
      for (const r of locRows) {
        if (canAccessChild(db, user, r.id, 'SAFETY')) idSet.add(r.id);
      }
    }

    if (hasRole(user, 'TEACHER') && user.assignedClassIds.length > 0) {
      const ph = user.assignedClassIds.map(() => '?').join(',');
      const tRows = db
        .prepare(
          `SELECT DISTINCT c.id FROM children c
           JOIN class_enrollments ce ON ce.child_id = c.id AND ce.status = 'ACTIVE'
           WHERE c.church_id = ? AND c.status != 'MERGED' AND ce.class_id IN (${ph})`,
        )
        .all(user.churchId, ...user.assignedClassIds) as { id: string }[];
      for (const r of tRows) idSet.add(r.id);
    }

    if (hasRole(user, 'CHECKIN_STAFF')) {
      const sRows = db
        .prepare(`SELECT id FROM children WHERE church_id = ? AND status IN ('ACTIVE','PENDING_VERIFICATION')`)
        .all(user.churchId) as { id: string }[];
      for (const r of sRows) {
        if (canAccessChild(db, user, r.id, 'SAFETY')) idSet.add(r.id);
      }
    }

    if (hasRole(user, 'PARENT')) {
      // STRICT: only VERIFIED guardian relationships return children!
      const pRows = db
        .prepare(
          `SELECT DISTINCT cg.child_id AS id
           FROM child_guardians cg
           JOIN children c ON c.id = cg.child_id
           WHERE cg.user_id = ? AND cg.status = 'VERIFIED' AND c.status != 'MERGED'`,
        )
        .all(user.id) as { id: string }[];
      for (const r of pRows) idSet.add(r.id);
    }

    rows = [...idSet].map((id) => ({ id }));
  }

  let children = rows
    .map((r) => hydrateChild(db, r.id, isOnlyCheckin))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  if (statusFilter) {
    children = children.filter((c) => c.status === statusFilter);
  }
  if (classFilter) {
    children = children.filter((c) => (c.enrollment as { class_id?: string } | undefined)?.class_id === classFilter);
  }
  if (search) {
    children = children.filter(
      (c) =>
        String(c.full_name).toLowerCase().includes(search) ||
        String(c.nickname).toLowerCase().includes(search),
    );
  }

  // Include parent's own pending guardian invites (without revealing full child details!)
  const pendingInvites = hasRole(user, 'PARENT')
    ? db
        .prepare(
          `SELECT cg.id, cg.relation, cg.status, cg.created_at, cg.invited_name
           FROM child_guardians cg
           WHERE (cg.user_id = ? OR lower(cg.invited_email) = ?) AND cg.status = 'PENDING_VERIFICATION'`,
        )
        .all(user.id, user.email.toLowerCase())
    : [];

  res.json({ children, pendingInvites });
});

familiesRouter.get('/children/:id', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const childId = req.params.id;
  if (!canAccessChild(db, user, childId, 'SAFETY')) {
    res.status(403).json({ error: 'Anda tidak memiliki izin melihat data anak ini.' });
    return;
  }

  const isOnlyCheckin =
    hasRole(user, 'CHECKIN_STAFF') &&
    !hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER') &&
    !isVerifiedGuardian(db, user.id, childId);

  const child = hydrateChild(db, childId, isOnlyCheckin);
  if (!child) {
    res.status(404).json({ error: 'Data anak tidak ditemukan.' });
    return;
  }
  res.json({ child });
});

// Create / register child (supports DRAFT saving, full submission, or minimum guest first-visit)
const childCreateSchema = z.object({
  full_name: z.string().trim().min(2, 'Nama lengkap anak wajib diisi.').max(120),
  nickname: z.string().trim().min(1, 'Nama panggilan wajib diisi.').max(60),
  birth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tanggal lahir tidak valid (YYYY-MM-DD).'),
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
  consents: z
    .object({
      DATA_PROCESSING: z.boolean().default(false),
      PHOTO_INTERNAL: z.boolean().default(false),
      PHOTO_PUBLICATION: z.boolean().default(false),
      EXTERNAL_NOTIFICATION: z.boolean().default(false),
    })
    .optional(),
  authorized_pickups: z
    .array(
      z.object({
        full_name: z.string().trim().min(2).max(120),
        relation: z.string().trim().min(2).max(60),
        phone: z.string().trim().min(5).max(40),
        verification_note: z.string().trim().max(160).default(''),
      }),
    )
    .optional(),
});

familiesRouter.post('/children', requireAuth, (req, res) => {
  const parsed = childCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data pendaftaran belum lengkap.' });
    return;
  }

  const d = parsed.data;
  const user = req.user!;
  const db = getDb();

  if (!d.save_as_draft && !d.is_guest) {
    if (!d.consents?.DATA_PROCESSING) {
      res.status(400).json({
        error: 'Persetujuan pemrosesan data diperlukan untuk pendaftaran pelayanan. Publikasi foto bersifat opsional.',
      });
      return;
    }
    if (!d.emergency_contact_name || !d.emergency_contact_phone) {
      res.status(400).json({ error: 'Kontak darurat wajib diisi sebelum mengirim pendaftaran.' });
      return;
    }
    if (!d.authorized_pickups || d.authorized_pickups.length === 0) {
      res.status(400).json({ error: 'Tambahkan minimal satu pihak yang diizinkan menjemput.' });
      return;
    }
  }

  const isStaffCreator = hasRole(user, 'ADMIN', 'COORDINATOR', 'CHECKIN_STAFF', 'TEACHER');
  const status = d.save_as_draft
    ? 'DRAFT'
    : d.is_guest && isStaffCreator
      ? 'ACTIVE'
      : hasRole(user, 'ADMIN')
        ? 'ACTIVE'
        : 'PENDING_VERIFICATION';

  const now = nowIso();
  const childId = newId('chd');
  const familyId = ensureUserFamily(user.id, user.churchId, d.parent_name || user.fullName, d.parent_phone || user.phone);

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO children (
        id, church_id, family_id, full_name, nickname, birth_date, allergies, support_needs,
        additional_info, primary_location_id, preferred_class_id, emergency_contact_name,
        emergency_contact_phone, emergency_contact_relation, status, is_guest, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      childId,
      user.churchId,
      familyId,
      d.full_name,
      d.nickname,
      d.birth_date,
      d.allergies,
      d.support_needs,
      d.additional_info,
      d.primary_location_id || null,
      d.preferred_class_id || null,
      d.emergency_contact_name,
      d.emergency_contact_phone,
      d.emergency_contact_relation,
      status,
      d.is_guest ? 1 : 0,
      now,
      now,
    );

    if (hasRole(user, 'PARENT') || !isStaffCreator) {
      db.prepare(
        `INSERT INTO child_guardians (id, child_id, user_id, invited_name, invited_email, invited_phone, relation, status, is_primary, verified_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'Orang Tua', 'VERIFIED', 1, ?, ?)`,
      ).run(newId('grd'), childId, user.id, user.fullName, user.email, user.phone, now, now);
    } else if (d.parent_name || d.parent_phone) {
      db.prepare(
        `INSERT INTO child_guardians (id, child_id, user_id, invited_name, invited_email, invited_phone, relation, status, is_primary, verified_by_user_id, verified_at, created_at)
         VALUES (?, ?, NULL, ?, '', ?, 'Orang Tua/Wali Tamu', 'VERIFIED', 1, ?, ?, ?)`,
      ).run(newId('grd'), childId, d.parent_name || 'Wali', d.parent_phone || '', user.id, now, now);
    }

    const consentTypes: Array<'DATA_PROCESSING' | 'PHOTO_INTERNAL' | 'PHOTO_PUBLICATION' | 'EXTERNAL_NOTIFICATION'> = [
      'DATA_PROCESSING',
      'PHOTO_INTERNAL',
      'PHOTO_PUBLICATION',
      'EXTERNAL_NOTIFICATION',
    ];
    for (const ct of consentTypes) {
      db.prepare(
        `INSERT INTO consents (id, child_id, consent_type, granted, granted_by_user_id, version, updated_at)
         VALUES (?, ?, ?, ?, ?, '1.0', ?)`,
      ).run(newId('cns'), childId, ct, d.consents?.[ct] ? 1 : 0, user.id, now);
    }

    for (const p of d.authorized_pickups || []) {
      db.prepare(
        `INSERT INTO authorized_pickups (id, child_id, full_name, relation, phone, verification_note, active, created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      ).run(newId('pkp'), childId, p.full_name, p.relation, p.phone, p.verification_note, user.id, now);
    }
  });

  tx();

  logAudit(db, {
    churchId: user.churchId,
    actorUserId: user.id,
    actorRole: user.roleNames[0] || '',
    action: d.save_as_draft ? 'CHILD_DRAFT_SAVED' : d.is_guest ? 'CHILD_GUEST_CREATED' : 'CHILD_REGISTERED',
    targetType: 'child',
    targetId: childId,
    metadata: { status, isGuest: d.is_guest },
    ipAddress: req.ip || '',
  });

  if (status === 'PENDING_VERIFICATION') {
    const admins = db
      .prepare(
        `SELECT DISTINCT user_id FROM user_role_assignments
         WHERE church_id = ? AND role IN ('ADMIN','COORDINATOR') AND active = 1`,
      )
      .all(user.churchId) as { user_id: string }[];
    for (const a of admins) {
      createNotification(db, {
        churchId: user.churchId,
        userId: a.user_id,
        type: 'REGISTRATION_PENDING',
        title: 'Pendaftaran Anak Baru',
        body: `Ada pendaftaran baru untuk ${d.nickname} yang menunggu verifikasi.`,
        linkPath: '/admin/children',
      });
    }
  }

  res.status(201).json({ child: hydrateChild(db, childId) });
});

// Update child data (draft edit, submit draft, or parent/admin update)
familiesRouter.patch('/children/:id', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const childId = req.params.id;
  if (!hasRole(user, 'ADMIN') && !isVerifiedGuardian(db, user.id, childId)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengubah data anak ini.' });
    return;
  }

  const schema = z.object({
    full_name: z.string().trim().min(2).max(120).optional(),
    nickname: z.string().trim().min(1).max(60).optional(),
    birth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    primary_location_id: z.string().nullable().optional(),
    preferred_class_id: z.string().nullable().optional(),
    emergency_contact_name: z.string().trim().max(120).optional(),
    emergency_contact_phone: z.string().trim().max(40).optional(),
    emergency_contact_relation: z.string().trim().max(60).optional(),
    allergies: z.string().trim().max(300).optional(),
    support_needs: z.string().trim().max(500).optional(),
    additional_info: z.string().trim().max(500).optional(),
    submit_draft: z.boolean().optional(),
    status: z.enum(['DRAFT', 'PENDING_VERIFICATION', 'ACTIVE', 'INACTIVE']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data tidak valid.' });
    return;
  }

  const d = parsed.data;
  if (d.status && !hasRole(user, 'ADMIN') && d.status !== 'PENDING_VERIFICATION') {
    res.status(403).json({ error: 'Hanya admin yang dapat mengubah status ke aktif/tidak aktif.' });
    return;
  }

  const updates: string[] = [];
  const params: (string | null)[] = [];
  for (const k of [
    'full_name',
    'nickname',
    'birth_date',
    'primary_location_id',
    'preferred_class_id',
    'emergency_contact_name',
    'emergency_contact_phone',
    'emergency_contact_relation',
    'allergies',
    'support_needs',
    'additional_info',
  ] as const) {
    if (d[k] !== undefined) {
      updates.push(`${k} = ?`);
      params.push(d[k] ?? null);
    }
  }

  if (d.submit_draft) {
    const dp = db
      .prepare(`SELECT granted FROM consents WHERE child_id = ? AND consent_type = 'DATA_PROCESSING'`)
      .get(childId) as { granted: number } | undefined;
    if (!dp?.granted) {
      res.status(400).json({ error: 'Mohon setujui pemrosesan data terlebih dahulu sebelum mengirim pendaftaran.' });
      return;
    }
    updates.push(`status = 'PENDING_VERIFICATION'`);
  } else if (d.status && hasRole(user, 'ADMIN')) {
    updates.push(`status = ?`);
    params.push(d.status);
  }

  if (updates.length > 0) {
    updates.push(`updated_at = ?`);
    params.push(nowIso(), childId);
    db.prepare(`UPDATE children SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  }

  res.json({ child: hydrateChild(db, childId) });
});

// Verify child & optionally place into class (Admin / Coordinator)
familiesRouter.post('/children/:id/verify', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const schema = z.object({
    class_id: z.string().nullable().optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data verifikasi tidak valid.' });
    return;
  }

  const db = getDb();
  const child = db
    .prepare(`SELECT id, church_id, nickname FROM children WHERE id = ? AND church_id = ?`)
    .get(req.params.id, req.user!.churchId) as { id: string; church_id: string; nickname: string } | undefined;
  if (!child) {
    res.status(404).json({ error: 'Anak tidak ditemukan.' });
    return;
  }

  const now = nowIso();
  const today = todayJakarta();

  const tx = db.transaction(() => {
    db.prepare(`UPDATE children SET status = ?, updated_at = ? WHERE id = ?`).run(
      parsed.data.status,
      now,
      child.id,
    );

    if (parsed.data.class_id) {
      const cls = db
        .prepare(`SELECT id, school_year_id, location_id FROM classes WHERE id = ? AND church_id = ?`)
        .get(parsed.data.class_id, req.user!.churchId) as
        | { id: string; school_year_id: string; location_id: string }
        | undefined;
      if (!cls) throw new Error('Kelas tidak ditemukan.');

      db.prepare(`UPDATE children SET primary_location_id = ? WHERE id = ?`).run(cls.location_id, child.id);

      const currentActive = db
        .prepare(`SELECT id, class_id FROM class_enrollments WHERE child_id = ? AND status = 'ACTIVE'`)
        .get(child.id) as { id: string; class_id: string } | undefined;

      if (!currentActive || currentActive.class_id !== cls.id) {
        if (currentActive) {
          db.prepare(
            `UPDATE class_enrollments SET status = 'TRANSFERRED', ended_at = ?, transfer_reason = 'Penempatan saat verifikasi' WHERE id = ?`,
          ).run(today, currentActive.id);
        }
        db.prepare(
          `INSERT INTO class_enrollments (id, child_id, class_id, school_year_id, status, started_at, created_by_user_id)
           VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)`,
        ).run(newId('enr'), child.id, cls.id, cls.school_year_id, today, req.user!.id);
      }
    }
  });

  try {
    tx();
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
    return;
  }

  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: req.user!.roleNames[0] || '',
    action: 'CHILD_VERIFIED',
    targetType: 'child',
    targetId: child.id,
    metadata: { status: parsed.data.status, classId: parsed.data.class_id || null },
    ipAddress: req.ip || '',
  });

  notifyChildVerifiedGuardians(db, {
    churchId: req.user!.churchId,
    childId: child.id,
    type: 'CHILD_VERIFIED',
    title: 'Pendaftaran Terverifikasi',
    body: `Pendaftaran ${child.nickname} telah diverifikasi. Terima kasih telah bergabung bersama keluarga besar kami!`,
    linkPath: '/parent/children',
  });

  res.json({ child: hydrateChild(db, child.id) });
});

// Transfer class keeping history
familiesRouter.post('/children/:id/transfer-class', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const schema = z.object({
    new_class_id: z.string().min(1),
    reason: z.string().trim().max(240).default('Pemindahan kelompok kelas'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pilih kelas tujuan terlebih dahulu.' });
    return;
  }

  const db = getDb();
  const child = db
    .prepare(`SELECT id, church_id FROM children WHERE id = ? AND church_id = ?`)
    .get(req.params.id, req.user!.churchId);
  if (!child) {
    res.status(404).json({ error: 'Anak tidak ditemukan.' });
    return;
  }
  const targetClass = db
    .prepare(`SELECT id, school_year_id, location_id, name FROM classes WHERE id = ? AND church_id = ?`)
    .get(parsed.data.new_class_id, req.user!.churchId) as
    | { id: string; school_year_id: string; location_id: string; name: string }
    | undefined;
  if (!targetClass) {
    res.status(404).json({ error: 'Kelas tujuan tidak ditemukan.' });
    return;
  }

  const today = todayJakarta();
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE class_enrollments SET status = 'TRANSFERRED', ended_at = ?, transfer_reason = ?
       WHERE child_id = ? AND status = 'ACTIVE'`,
    ).run(today, parsed.data.reason, req.params.id);

    db.prepare(
      `INSERT INTO class_enrollments (id, child_id, class_id, school_year_id, status, started_at, transfer_reason, created_by_user_id)
       VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?)`,
    ).run(newId('enr'), req.params.id, targetClass.id, targetClass.school_year_id, today, parsed.data.reason, req.user!.id);

    db.prepare(`UPDATE children SET primary_location_id = ?, updated_at = ? WHERE id = ?`).run(
      targetClass.location_id,
      nowIso(),
      req.params.id,
    );
  });
  tx();

  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: req.user!.roleNames[0] || '',
    action: 'CHILD_CLASS_TRANSFERRED',
    targetType: 'child',
    targetId: req.params.id,
    metadata: { newClassId: targetClass.id },
    ipAddress: req.ip || '',
  });

  res.json({ child: hydrateChild(db, req.params.id) });
});

// Update individual consent (strictly separated; PHOTO_PUBLICATION optional)
familiesRouter.put('/children/:id/consents', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  if (!hasRole(user, 'ADMIN') && !isVerifiedGuardian(db, user.id, req.params.id)) {
    res.status(403).json({ error: 'Hanya wali terverifikasi atau admin yang dapat mengatur persetujuan.' });
    return;
  }
  const schema = z.object({
    consent_type: z.enum(['DATA_PROCESSING', 'PHOTO_INTERNAL', 'PHOTO_PUBLICATION', 'EXTERNAL_NOTIFICATION']),
    granted: z.boolean(),
    notes: z.string().trim().max(240).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data persetujuan tidak valid.' });
    return;
  }

  db.prepare(
    `INSERT INTO consents (id, child_id, consent_type, granted, granted_by_user_id, version, notes, updated_at)
     VALUES (?, ?, ?, ?, ?, '1.0', ?, ?)
     ON CONFLICT(child_id, consent_type)
     DO UPDATE SET granted = excluded.granted, granted_by_user_id = excluded.granted_by_user_id,
                   notes = excluded.notes, updated_at = excluded.updated_at`,
  ).run(newId('cns'), req.params.id, parsed.data.consent_type, parsed.data.granted ? 1 : 0, user.id, parsed.data.notes, nowIso());

  logAudit(db, {
    churchId: user.churchId,
    actorUserId: user.id,
    actorRole: user.roleNames[0] || '',
    action: 'CONSENT_UPDATED',
    targetType: 'child',
    targetId: req.params.id,
    metadata: { consentType: parsed.data.consent_type, granted: parsed.data.granted },
    ipAddress: req.ip || '',
  });

  res.json({ child: hydrateChild(db, req.params.id) });
});

// Authorized pickups CRUD
familiesRouter.post('/children/:id/pickups', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  if (!hasRole(user, 'ADMIN') && !isVerifiedGuardian(db, user.id, req.params.id)) {
    res.status(403).json({ error: 'Hanya wali terverifikasi atau admin yang dapat menambah penjemput.' });
    return;
  }
  const schema = z.object({
    full_name: z.string().trim().min(2).max(120),
    relation: z.string().trim().min(2).max(60),
    phone: z.string().trim().min(5).max(40),
    verification_note: z.string().trim().max(160).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data penjemput tidak valid.' });
    return;
  }
  const id = newId('pkp');
  db.prepare(
    `INSERT INTO authorized_pickups (id, child_id, full_name, relation, phone, verification_note, active, created_by_user_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  ).run(id, req.params.id, parsed.data.full_name, parsed.data.relation, parsed.data.phone, parsed.data.verification_note, user.id, nowIso());
  res.status(201).json({ id, child: hydrateChild(db, req.params.id) });
});

familiesRouter.delete('/children/:id/pickups/:pickupId', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  if (!hasRole(user, 'ADMIN') && !isVerifiedGuardian(db, user.id, req.params.id)) {
    res.status(403).json({ error: 'Tidak memiliki izin.' });
    return;
  }
  db.prepare(`UPDATE authorized_pickups SET active = 0 WHERE id = ? AND child_id = ?`).run(
    req.params.pickupId,
    req.params.id,
  );
  res.json({ ok: true });
});

// Invite additional guardian (ALWAYS starts as PENDING_VERIFICATION!)
familiesRouter.post('/children/:id/guardians', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  if (!hasRole(user, 'ADMIN') && !isVerifiedGuardian(db, user.id, req.params.id)) {
    res.status(403).json({ error: 'Hanya wali terverifikasi atau admin yang dapat mengundang wali tambahan.' });
    return;
  }
  const schema = z.object({
    invited_name: z.string().trim().min(2).max(120),
    invited_email: z.string().trim().email(),
    invited_phone: z.string().trim().max(40).default(''),
    relation: z.string().trim().min(2).max(60),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data undangan wali tidak valid.' });
    return;
  }

  const email = parsed.data.invited_email.toLowerCase();
  const existingUser = db
    .prepare(`SELECT id FROM users WHERE lower(email) = ? AND church_id = ?`)
    .get(email, user.churchId) as { id: string } | undefined;

  const existingLink = db
    .prepare(
      `SELECT id FROM child_guardians
       WHERE child_id = ? AND lower(invited_email) = ? AND status != 'REVOKED'`,
    )
    .get(req.params.id, email);
  if (existingLink) {
    res.status(409).json({ error: 'Wali dengan email tersebut sudah ada atau menunggu verifikasi.' });
    return;
  }

  const id = newId('grd');
  db.prepare(
    `INSERT INTO child_guardians (id, child_id, user_id, invited_name, invited_email, invited_phone, relation, status, is_primary, invited_by_user_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_VERIFICATION', 0, ?, ?)`,
  ).run(id, req.params.id, existingUser?.id ?? null, parsed.data.invited_name, email, parsed.data.invited_phone, parsed.data.relation, user.id, nowIso());

  logAudit(db, {
    churchId: user.churchId,
    actorUserId: user.id,
    actorRole: user.roleNames[0] || '',
    action: 'GUARDIAN_INVITED',
    targetType: 'child',
    targetId: req.params.id,
    metadata: { guardianRecordId: id },
    ipAddress: req.ip || '',
  });

  res.status(201).json({ id, status: 'PENDING_VERIFICATION' });
});

// Admin verify or revoke guardian link
familiesRouter.get('/guardians/pending', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const db = getDb();
  const pending = db
    .prepare(
      `SELECT cg.id, cg.child_id, c.full_name AS child_name, c.nickname AS child_nickname,
              cg.user_id, COALESCE(u.full_name, cg.invited_name) AS guardian_name,
              COALESCE(u.email, cg.invited_email) AS guardian_email,
              COALESCE(u.phone, cg.invited_phone) AS guardian_phone,
              cg.relation, cg.status, cg.created_at
       FROM child_guardians cg
       JOIN children c ON c.id = cg.child_id
       LEFT JOIN users u ON u.id = cg.user_id
       WHERE c.church_id = ? AND cg.status = 'PENDING_VERIFICATION'
       ORDER BY cg.created_at ASC`,
    )
    .all(req.user!.churchId);
  res.json({ pending });
});

familiesRouter.post('/guardians/:id/verify', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT cg.id, cg.child_id, cg.user_id, cg.invited_email, c.church_id, c.nickname
       FROM child_guardians cg
       JOIN children c ON c.id = cg.child_id
       WHERE cg.id = ? AND c.church_id = ?`,
    )
    .get(req.params.id, req.user!.churchId) as
    | { id: string; child_id: string; user_id: string | null; invited_email: string; church_id: string; nickname: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Permintaan wali tidak ditemukan.' });
    return;
  }

  let linkedUserId = row.user_id;
  if (!linkedUserId && row.invited_email) {
    const matched = db
      .prepare(`SELECT id FROM users WHERE lower(email) = ?`)
      .get(row.invited_email.toLowerCase()) as { id: string } | undefined;
    linkedUserId = matched?.id ?? null;
  }

  db.prepare(
    `UPDATE child_guardians SET status = 'VERIFIED', user_id = ?, verified_by_user_id = ?, verified_at = ? WHERE id = ?`,
  ).run(linkedUserId, req.user!.id, nowIso(), row.id);

  logAudit(db, {
    churchId: row.church_id,
    actorUserId: req.user!.id,
    actorRole: 'ADMIN',
    action: 'GUARDIAN_VERIFIED',
    targetType: 'child_guardian',
    targetId: row.id,
    metadata: { childId: row.child_id },
    ipAddress: req.ip || '',
  });

  if (linkedUserId) {
    createNotification(db, {
      churchId: row.church_id,
      userId: linkedUserId,
      type: 'GUARDIAN_VERIFIED',
      title: 'Akses Wali Terverifikasi',
      body: `Anda kini terhubung sebagai wali terverifikasi untuk ${row.nickname}.`,
      linkPath: '/parent/children',
    });
  }

  res.json({ ok: true, status: 'VERIFIED' });
});

familiesRouter.post('/guardians/:id/revoke', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT cg.id, cg.child_id, c.church_id
       FROM child_guardians cg
       JOIN children c ON c.id = cg.child_id
       WHERE cg.id = ? AND c.church_id = ?`,
    )
    .get(req.params.id, req.user!.churchId) as { id: string; child_id: string; church_id: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Relasi wali tidak ditemukan.' });
    return;
  }

  db.prepare(
    `UPDATE child_guardians SET status = 'REVOKED', revoked_by_user_id = ?, revoked_at = ? WHERE id = ?`,
  ).run(req.user!.id, nowIso(), row.id);

  logAudit(db, {
    churchId: row.church_id,
    actorUserId: req.user!.id,
    actorRole: 'ADMIN',
    action: 'GUARDIAN_REVOKED',
    targetType: 'child_guardian',
    targetId: row.id,
    metadata: { childId: row.child_id },
    ipAddress: req.ip || '',
  });

  res.json({ ok: true, status: 'REVOKED' });
});

// Duplicate detection & admin review/merge
familiesRouter.get('/duplicates', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const db = getDb();
  const children = db
    .prepare(
      `SELECT c.id, c.full_name, c.nickname, c.birth_date, c.status, l.name AS location_name, c.family_id
       FROM children c
       LEFT JOIN locations l ON l.id = c.primary_location_id
       WHERE c.church_id = ? AND c.status NOT IN ('MERGED','ARCHIVED')
       ORDER BY c.full_name ASC`,
    )
    .all(req.user!.churchId) as Array<{
    id: string;
    full_name: string;
    nickname: string;
    birth_date: string;
    status: string;
    location_name: string;
    family_id: string;
  }>;

  const dismissedRows = db
    .prepare(`SELECT child_a_id, child_b_id FROM dismissed_duplicate_pairs`)
    .all() as { child_a_id: string; child_b_id: string }[];
  const dismissed = new Set(dismissedRows.map((d) => [d.child_a_id, d.child_b_id].sort().join('::')));

  const pairs: Array<{ reason: string; primary: typeof children[number]; duplicate: typeof children[number] }> = [];
  for (let i = 0; i < children.length; i++) {
    for (let j = i + 1; j < children.length; j++) {
      const a = children[i];
      const b = children[j];
      const key = [a.id, b.id].sort().join('::');
      if (dismissed.has(key)) continue;

      const normA = normalizeName(a.full_name);
      const normB = normalizeName(b.full_name);
      const nickA = normalizeName(a.nickname);
      const nickB = normalizeName(b.nickname);

      const sameBirth = a.birth_date === b.birth_date;
      const sameFull = normA === normB;
      const similarFirst = normA.split(' ')[0] === normB.split(' ')[0] || nickA === nickB;

      if (sameFull || (sameBirth && similarFirst)) {
        pairs.push({
          reason: sameFull && sameBirth
            ? 'Nama lengkap dan tanggal lahir sama'
            : sameFull
              ? 'Nama lengkap sama'
              : 'Tanggal lahir dan nama depan/panggilan serupa',
          primary: a,
          duplicate: b,
        });
      }
    }
  }
  res.json({ duplicates: pairs });
});

familiesRouter.post('/duplicates/dismiss', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const schema = z.object({ child_a_id: z.string(), child_b_id: z.string() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data tidak valid.' });
    return;
  }
  const [a, b] = [parsed.data.child_a_id, parsed.data.child_b_id].sort();
  const db = getDb();
  db.prepare(
    `INSERT OR IGNORE INTO dismissed_duplicate_pairs (id, child_a_id, child_b_id, dismissed_by_user_id, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(newId('dup'), a, b, req.user!.id, nowIso());
  res.json({ ok: true });
});

familiesRouter.post('/duplicates/merge', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const schema = z.object({ keep_child_id: z.string(), merge_child_id: z.string() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || parsed.data.keep_child_id === parsed.data.merge_child_id) {
    res.status(400).json({ error: 'Pilih dua data anak yang berbeda.' });
    return;
  }
  const { keep_child_id: keepId, merge_child_id: mergeId } = parsed.data;
  const db = getDb();

  const tx = db.transaction(() => {
    db.prepare(`UPDATE OR IGNORE child_guardians SET child_id = ? WHERE child_id = ?`).run(keepId, mergeId);
    db.prepare(`UPDATE OR IGNORE attendance_records SET child_id = ? WHERE child_id = ?`).run(keepId, mergeId);
    db.prepare(`UPDATE growth_observations SET child_id = ? WHERE child_id = ?`).run(keepId, mergeId);
    db.prepare(`UPDATE conversations SET child_id = ? WHERE child_id = ?`).run(keepId, mergeId);
    db.prepare(`UPDATE children SET status = 'MERGED', merged_into_child_id = ?, updated_at = ? WHERE id = ?`).run(
      keepId,
      nowIso(),
      mergeId,
    );
  });
  tx();

  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: 'ADMIN',
    action: 'CHILD_DUPLICATE_MERGED',
    targetType: 'child',
    targetId: keepId,
    metadata: { mergedChildId: mergeId },
    ipAddress: req.ip || '',
  });
  res.json({ ok: true });
});

// Private attachment upload for child photo or church logo
familiesRouter.post('/children/:id/photo', requireAuth, privateUpload.single('file'), (req, res) => {
  const db = getDb();
  const user = req.user!;
  if (!hasRole(user, 'ADMIN') && !isVerifiedGuardian(db, user.id, req.params.id)) {
    res.status(403).json({ error: 'Hanya wali terverifikasi atau admin yang dapat mengunggah foto anak.' });
    return;
  }
  if (!req.file) {
    res.status(400).json({ error: 'File gambar wajib dipilih.' });
    return;
  }
  try {
    const saved = saveValidatedPrivateFile(req.file);
    if (!saved.detectedMime.startsWith('image/')) {
      res.status(400).json({ error: 'Foto anak harus berformat JPG, PNG, atau WebP.' });
      return;
    }
    const id = newId('att');
    db.prepare(
      `INSERT INTO attachments (id, church_id, owner_user_id, entity_type, entity_id, storage_key, original_name, mime_type, size_bytes, is_private, created_at)
       VALUES (?, ?, ?, 'CHILD_PHOTO', ?, ?, ?, ?, ?, 1, ?)`,
    ).run(id, user.churchId, user.id, req.params.id, saved.storageKey, saved.safeOriginalName, saved.detectedMime, req.file.size, nowIso());
    db.prepare(`UPDATE children SET photo_attachment_id = ?, updated_at = ? WHERE id = ?`).run(id, nowIso(), req.params.id);
    res.status(201).json({ attachmentId: id });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

familiesRouter.get('/attachments/:id', requireAuth, (req, res) => {
  const db = getDb();
  const att = db
    .prepare(`SELECT * FROM attachments WHERE id = ? AND church_id = ?`)
    .get(req.params.id, req.user!.churchId) as
    | { id: string; entity_type: string; entity_id: string; storage_key: string; mime_type: string; original_name: string }
    | undefined;
  if (!att) {
    res.status(404).json({ error: 'Berkas tidak ditemukan.' });
    return;
  }

  if (att.entity_type === 'CHILD_PHOTO' && !canAccessChild(db, req.user!, att.entity_id, 'SAFETY')) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengakses berkas ini.' });
    return;
  }

  const fullPath = path.join(config.privateUploadDir, path.basename(att.storage_key));
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Berkas fisik tidak ditemukan.' });
    return;
  }

  res.setHeader('Content-Type', att.mime_type);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(fullPath).pipe(res);
});
