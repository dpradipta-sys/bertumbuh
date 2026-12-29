import { Router } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { getDb } from '../db/index.js';
import { hashToken, newId, randomToken } from '../lib/crypto.js';
import { nowIso } from '../lib/time.js';
import { logAudit } from '../lib/audit.js';
import { evaluateConsecutiveAbsenceFlags } from '../lib/followup.js';
import {
  requireAuth,
  requireRoles,
  hasRole,
  canAccessClass,
  canManageLocation,
  isVerifiedGuardian,
} from '../middleware/auth.js';

export const classesRouter = Router();

// List classes (scoped by role)
classesRouter.get('/classes', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const all = db
    .prepare(
      `SELECT cl.*, l.name AS location_name, ag.name AS age_group_name, ag.approach_type, sy.name AS school_year_name,
              (SELECT COUNT(*) FROM class_enrollments ce WHERE ce.class_id = cl.id AND ce.status = 'ACTIVE') AS active_students_count
       FROM classes cl
       JOIN locations l ON l.id = cl.location_id
       JOIN age_groups ag ON ag.id = cl.age_group_id
       JOIN school_years sy ON sy.id = cl.school_year_id
       WHERE cl.church_id = ?
       ORDER BY l.name ASC, ag.sort_order ASC, cl.name ASC`,
    )
    .all(user.churchId) as Array<Record<string, unknown> & { id: string; location_id: string }>;

  const visible = all.filter((cl) => {
    if (hasRole(user, 'ADMIN', 'PARENT')) return true;
    if (hasRole(user, 'COORDINATOR')) return canManageLocation(user, cl.location_id);
    if (hasRole(user, 'CHECKIN_STAFF')) return canAccessClass(db, user, cl.id, true);
    if (hasRole(user, 'TEACHER')) return user.assignedClassIds.includes(cl.id);
    return false;
  });

  const classes = visible.map((cl) => ({
    ...cl,
    teachers: db
      .prepare(
        `SELECT ct.id, ct.user_id, u.full_name, ct.role_label
         FROM class_teachers ct
         JOIN users u ON u.id = ct.user_id
         WHERE ct.class_id = ? AND ct.active = 1
         ORDER BY ct.role_label = 'LEAD' DESC, u.full_name ASC`,
      )
      .all(cl.id),
  }));

  res.json({ classes });
});

classesRouter.post('/classes', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const schema = z.object({
    location_id: z.string().min(1),
    age_group_id: z.string().min(1),
    school_year_id: z.string().min(1),
    name: z.string().trim().min(2).max(100),
    room_name: z.string().trim().max(80).default(''),
    service_time: z.string().trim().min(4).max(10).default('08:00'),
    capacity: z.number().int().min(1).max(200).default(25),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data kelas tidak valid.' });
    return;
  }
  if (!canManageLocation(req.user!, parsed.data.location_id)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengelola lokasi ini.' });
    return;
  }
  const db = getDb();
  const id = newId('cls');
  db.prepare(
    `INSERT INTO classes (id, church_id, location_id, age_group_id, school_year_id, name, room_name, service_time, capacity, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  ).run(
    id,
    req.user!.churchId,
    parsed.data.location_id,
    parsed.data.age_group_id,
    parsed.data.school_year_id,
    parsed.data.name,
    parsed.data.room_name,
    parsed.data.service_time,
    parsed.data.capacity,
    nowIso(),
  );
  res.status(201).json({ id });
});

// Assign / revoke teacher
classesRouter.post('/classes/:classId/teachers', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const schema = z.object({
    user_id: z.string().min(1),
    role_label: z.enum(['LEAD', 'ASSISTANT']).default('LEAD'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pilih guru terlebih dahulu.' });
    return;
  }
  const db = getDb();
  if (!canAccessClass(db, req.user!, req.params.classId, false)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengelola kelas ini.' });
    return;
  }
  const now = nowIso();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO class_teachers (id, class_id, user_id, role_label, active, assigned_at, revoked_at)
       VALUES (?, ?, ?, ?, 1, ?, NULL)
       ON CONFLICT(class_id, user_id)
       DO UPDATE SET active = 1, role_label = excluded.role_label, revoked_at = NULL`,
    ).run(newId('ct'), req.params.classId, parsed.data.user_id, parsed.data.role_label, now);

    // Ensure user has active TEACHER role assignment if not already
    const hasTeacher = db
      .prepare(`SELECT id FROM user_role_assignments WHERE user_id = ? AND role = 'TEACHER' AND active = 1`)
      .get(parsed.data.user_id);
    if (!hasTeacher) {
      db.prepare(
        `INSERT INTO user_role_assignments (id, church_id, user_id, role, class_id, active, created_at)
         VALUES (?, ?, ?, 'TEACHER', ?, 1, ?)`,
      ).run(newId('rol'), req.user!.churchId, parsed.data.user_id, req.params.classId, now);
    }
  });
  tx();

  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: req.user!.roleNames[0] || '',
    action: 'TEACHER_ASSIGNED',
    targetType: 'class',
    targetId: req.params.classId,
    metadata: { teacherUserId: parsed.data.user_id, roleLabel: parsed.data.role_label },
    ipAddress: req.ip || '',
  });
  res.json({ ok: true });
});

classesRouter.delete('/classes/:classId/teachers/:userId', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const db = getDb();
  if (!canAccessClass(db, req.user!, req.params.classId, false)) {
    res.status(403).json({ error: 'Tidak memiliki izin.' });
    return;
  }
  db.prepare(`UPDATE class_teachers SET active = 0, revoked_at = ? WHERE class_id = ? AND user_id = ?`).run(
    nowIso(),
    req.params.classId,
    req.params.userId,
  );
  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: req.user!.roleNames[0] || '',
    action: 'TEACHER_REVOKED_FROM_CLASS',
    targetType: 'class',
    targetId: req.params.classId,
    metadata: { teacherUserId: req.params.userId },
    ipAddress: req.ip || '',
  });
  res.json({ ok: true });
});

// Meetings / Jadwal Pertemuan
classesRouter.get('/meetings', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const classId = typeof req.query.classId === 'string' ? req.query.classId : '';
  const dateFilter = typeof req.query.date === 'string' ? req.query.date : '';

  let sql = `
    SELECT m.*, cl.name AS class_name, cl.room_name, l.name AS location_name,
           ag.name AS age_group_name, cur.title AS curriculum_title, cur.bible_reference,
           (SELECT COUNT(*) FROM attendance_records ar WHERE ar.meeting_id = m.id AND ar.status IN ('PRESENT','CHECKED_OUT')) AS present_count,
           (SELECT COUNT(*) FROM class_enrollments ce WHERE ce.class_id = m.class_id AND ce.status = 'ACTIVE') AS enrolled_count,
           (SELECT CASE WHEN EXISTS (SELECT 1 FROM class_journals cj WHERE cj.meeting_id = m.id) THEN 1 ELSE 0 END) AS has_journal
    FROM meetings m
    JOIN classes cl ON cl.id = m.class_id
    JOIN locations l ON l.id = m.location_id
    JOIN age_groups ag ON ag.id = cl.age_group_id
    LEFT JOIN curricula cur ON cur.id = m.curriculum_id
    WHERE m.church_id = ?
  `;
  const params: string[] = [user.churchId];
  if (classId) {
    sql += ` AND m.class_id = ?`;
    params.push(classId);
  }
  if (dateFilter) {
    sql += ` AND m.meeting_date = ?`;
    params.push(dateFilter);
  }
  sql += ` ORDER BY m.meeting_date DESC, m.service_time ASC LIMIT 80`;

  const all = db.prepare(sql).all(...params) as Array<Record<string, unknown> & { class_id: string }>;

  const visible = all.filter((m) => {
    if (hasRole(user, 'ADMIN')) return true;
    if (hasRole(user, 'COORDINATOR')) return canAccessClass(db, user, m.class_id, false);
    if (hasRole(user, 'CHECKIN_STAFF')) return canAccessClass(db, user, m.class_id, true);
    if (hasRole(user, 'TEACHER')) return user.assignedClassIds.includes(m.class_id);
    if (hasRole(user, 'PARENT')) {
      const hasChild = db
        .prepare(
          `SELECT 1 FROM class_enrollments ce
           JOIN child_guardians cg ON cg.child_id = ce.child_id
           WHERE ce.class_id = ? AND ce.status = 'ACTIVE' AND cg.user_id = ? AND cg.status = 'VERIFIED' LIMIT 1`,
        )
        .get(m.class_id, user.id);
      return Boolean(hasChild);
    }
    return false;
  });

  res.json({ meetings: visible });
});

classesRouter.post('/meetings', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const schema = z.object({
    class_id: z.string().min(1),
    curriculum_id: z.string().nullable().optional(),
    meeting_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    service_time: z.string().trim().min(4).max(10),
    topic_title: z.string().trim().max(160).default(''),
    status: z.enum(['SCHEDULED', 'OPEN', 'COMPLETED', 'CANCELLED']).default('SCHEDULED'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data pertemuan tidak valid.' });
    return;
  }
  const db = getDb();
  const cls = db
    .prepare(`SELECT id, location_id, church_id FROM classes WHERE id = ? AND church_id = ?`)
    .get(parsed.data.class_id, req.user!.churchId) as { id: string; location_id: string; church_id: string } | undefined;
  if (!cls) {
    res.status(404).json({ error: 'Kelas tidak ditemukan.' });
    return;
  }
  if (!canManageLocation(req.user!, cls.location_id)) {
    res.status(403).json({ error: 'Tidak memiliki izin mengelola jadwal di lokasi ini.' });
    return;
  }
  const id = newId('mtg');
  db.prepare(
    `INSERT INTO meetings (id, church_id, location_id, class_id, curriculum_id, meeting_date, service_time, topic_title, status, created_by_user_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    cls.church_id,
    cls.location_id,
    cls.id,
    parsed.data.curriculum_id || null,
    parsed.data.meeting_date,
    parsed.data.service_time,
    parsed.data.topic_title,
    parsed.data.status,
    req.user!.id,
    nowIso(),
  );
  res.status(201).json({ id });
});

// Meeting roster + attendance (minimum safety info ONLY for CHECKIN_STAFF)
classesRouter.get('/meetings/:id/attendance', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER', 'CHECKIN_STAFF'), (req, res) => {
  const db = getDb();
  const meeting = db
    .prepare(
      `SELECT m.*, cl.name AS class_name, cl.room_name, l.name AS location_name, cur.title AS curriculum_title
       FROM meetings m
       JOIN classes cl ON cl.id = m.class_id
       JOIN locations l ON l.id = m.location_id
       LEFT JOIN curricula cur ON cur.id = m.curriculum_id
       WHERE m.id = ? AND m.church_id = ?`,
    )
    .get(req.params.id, req.user!.churchId) as Record<string, unknown> & { id: string; class_id: string } | undefined;
  if (!meeting) {
    res.status(404).json({ error: 'Pertemuan tidak ditemukan.' });
    return;
  }
  if (!canAccessClass(db, req.user!, meeting.class_id, true)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengakses absensi kelas ini.' });
    return;
  }

  const enrolled = db
    .prepare(
      `SELECT c.id AS child_id, c.full_name, c.nickname, c.allergies, c.is_guest,
              c.emergency_contact_name, c.emergency_contact_phone,
              ar.id AS attendance_id, COALESCE(ar.status, 'NOT_ARRIVED') AS status,
              ar.check_in_method, ar.checked_in_at, ar.checked_out_at,
              ar.pickup_person_id, ar.pickup_person_name, ar.pickup_verified, ar.notes
       FROM class_enrollments ce
       JOIN children c ON c.id = ce.child_id
       LEFT JOIN attendance_records ar ON ar.meeting_id = ? AND ar.child_id = c.id
       WHERE ce.class_id = ? AND ce.status = 'ACTIVE' AND c.status NOT IN ('MERGED','ARCHIVED','INACTIVE')
       ORDER BY c.full_name ASC`,
    )
    .all(meeting.id, meeting.class_id) as Array<Record<string, unknown> & { child_id: string; attendance_id: string | null }>;

  const guests = db
    .prepare(
      `SELECT c.id AS child_id, c.full_name, c.nickname, c.allergies, 1 AS is_guest,
              c.emergency_contact_name, c.emergency_contact_phone,
              ar.id AS attendance_id, ar.status, ar.check_in_method, ar.checked_in_at, ar.checked_out_at,
              ar.pickup_person_id, ar.pickup_person_name, ar.pickup_verified, ar.notes
       FROM attendance_records ar
       JOIN children c ON c.id = ar.child_id
       WHERE ar.meeting_id = ? AND ar.is_guest = 1
         AND NOT EXISTS (
           SELECT 1 FROM class_enrollments ce WHERE ce.child_id = c.id AND ce.class_id = ? AND ce.status = 'ACTIVE'
         )`,
    )
    .all(meeting.id, meeting.class_id) as Array<Record<string, unknown> & { child_id: string; attendance_id: string | null }>;

  const roster = [...enrolled, ...guests].map((item) => ({
    ...item,
    authorizedPickups: db
      .prepare(`SELECT id, full_name, relation, phone FROM authorized_pickups WHERE child_id = ? AND active = 1`)
      .all(item.child_id),
    corrections: item.attendance_id
      ? db
          .prepare(
            `SELECT ac.*, u.full_name AS corrected_by_name
             FROM attendance_corrections ac
             LEFT JOIN users u ON u.id = ac.corrected_by_user_id
             WHERE ac.attendance_id = ? ORDER BY ac.corrected_at DESC`,
          )
          .all(item.attendance_id)
      : [],
  }));

  res.json({ meeting, roster });
});

// Parent generates opaque random QR token (ZERO PII inside QR!)
classesRouter.post('/meetings/:id/qr-token', requireAuth, (req, res) => {
  const schema = z.object({
    child_ids: z.array(z.string().min(1)).min(1, 'Pilih minimal satu anak.'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Pilih anak untuk check-in.' });
    return;
  }

  const db = getDb();
  const meeting = db
    .prepare(`SELECT id, church_id, meeting_date, service_time, status FROM meetings WHERE id = ? AND church_id = ?`)
    .get(req.params.id, req.user!.churchId) as
    | { id: string; church_id: string; meeting_date: string; service_time: string; status: string }
    | undefined;
  if (!meeting) {
    res.status(404).json({ error: 'Pertemuan tidak ditemukan.' });
    return;
  }

  let familyId = '';
  for (const childId of parsed.data.child_ids) {
    if (!hasRole(req.user!, 'ADMIN') && !isVerifiedGuardian(db, req.user!.id, childId)) {
      res.status(403).json({ error: 'Hanya wali terverifikasi yang dapat membuat QR untuk anak tersebut.' });
      return;
    }
    const ch = db.prepare(`SELECT family_id FROM children WHERE id = ?`).get(childId) as { family_id: string } | undefined;
    if (ch && !familyId) familyId = ch.family_id;
  }

  const rawToken = `BTB-${randomToken(18)}`;
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 3 * 3600 * 1000).toISOString(); // 3 hours session window

  db.prepare(
    `INSERT INTO qr_tokens (id, meeting_id, family_id, child_ids_json, token_hash, expires_at, created_by_user_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(newId('qrt'), meeting.id, familyId, JSON.stringify(parsed.data.child_ids), tokenHash, expiresAt, req.user!.id, nowIso());

  QRCode.toDataURL(rawToken, { width: 260, margin: 2, color: { dark: '#1F2926', light: '#FFFFFF' } })
    .then((dataUrl) => {
      res.json({
        token: rawToken, // Opaque random string only — no names/phones/PII!
        qrDataUrl: dataUrl,
        expiresAt,
        meetingId: meeting.id,
        childCount: parsed.data.child_ids.length,
      });
    })
    .catch(() => {
      res.status(500).json({ error: 'Gagal membuat gambar QR.' });
    });
});

// Check-in by QR token (multi-sibling supported, duplicate-safe!)
classesRouter.post('/attendance/checkin-qr', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER', 'CHECKIN_STAFF'), (req, res) => {
  const schema = z.object({
    token: z.string().trim().min(10, 'Token QR tidak valid.'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Token QR tidak valid.' });
    return;
  }

  const db = getDb();
  const tokenHash = hashToken(parsed.data.token);
  const qr = db
    .prepare(
      `SELECT qt.*, m.class_id, m.church_id
       FROM qr_tokens qt
       JOIN meetings m ON m.id = qt.meeting_id
       WHERE qt.token_hash = ?`,
    )
    .get(tokenHash) as
    | {
        id: string;
        meeting_id: string;
        class_id: string;
        church_id: string;
        child_ids_json: string;
        expires_at: string;
        used_at: string | null;
      }
    | undefined;

  if (!qr || qr.church_id !== req.user!.churchId) {
    res.status(404).json({ error: 'Kode QR tidak dikenali atau sudah tidak berlaku.' });
    return;
  }
  if (!canAccessClass(db, req.user!, qr.class_id, true)) {
    res.status(403).json({ error: 'Anda tidak bertugas pada kelas pertemuan ini.' });
    return;
  }
  if (qr.expires_at < nowIso()) {
    res.status(400).json({ error: 'Masa berlaku kode QR sudah habis. Silakan buat QR baru.' });
    return;
  }

  const childIds = JSON.parse(qr.child_ids_json || '[]') as string[];
  const now = nowIso();
  const checkedIn: Array<{ childId: string; nickname: string; alreadyPresent: boolean }> = [];

  const tx = db.transaction(() => {
    for (const childId of childIds) {
      const child = db.prepare(`SELECT id, nickname, is_guest FROM children WHERE id = ?`).get(childId) as
        | { id: string; nickname: string; is_guest: number }
        | undefined;
      if (!child) continue;

      const existing = db
        .prepare(`SELECT id, status FROM attendance_records WHERE meeting_id = ? AND child_id = ?`)
        .get(qr.meeting_id, childId) as { id: string; status: string } | undefined;

      if (existing && (existing.status === 'PRESENT' || existing.status === 'CHECKED_OUT')) {
        checkedIn.push({ childId, nickname: child.nickname, alreadyPresent: true });
        continue;
      }

      if (existing) {
        db.prepare(
          `UPDATE attendance_records SET status = 'PRESENT', check_in_method = 'QR', checked_in_at = ?, checked_in_by_user_id = ?
           WHERE id = ?`,
        ).run(now, req.user!.id, existing.id);
      } else {
        db.prepare(
          `INSERT INTO attendance_records (id, meeting_id, child_id, status, check_in_method, checked_in_at, checked_in_by_user_id, is_guest)
           VALUES (?, ?, ?, 'PRESENT', 'QR', ?, ?, ?)`,
        ).run(newId('att'), qr.meeting_id, childId, now, req.user!.id, child.is_guest);
      }
      checkedIn.push({ childId, nickname: child.nickname, alreadyPresent: false });
    }
    db.prepare(`UPDATE qr_tokens SET used_at = ? WHERE id = ?`).run(now, qr.id);
    db.prepare(`UPDATE meetings SET status = 'OPEN' WHERE id = ? AND status = 'SCHEDULED'`).run(qr.meeting_id);
  });
  tx();

  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: req.user!.roleNames[0] || '',
    action: 'ATTENDANCE_QR_CHECKIN',
    targetType: 'meeting',
    targetId: qr.meeting_id,
    metadata: { count: checkedIn.length },
    ipAddress: req.ip || '',
  });

  res.json({ ok: true, meetingId: qr.meeting_id, checkedIn });
});

// Check-in single or multiple siblings by search/manual (strict duplicate prevention!)
classesRouter.post('/meetings/:id/attendance', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER', 'CHECKIN_STAFF'), (req, res) => {
  const schema = z.object({
    child_ids: z.array(z.string().min(1)).min(1),
    status: z.enum(['PRESENT', 'EXCUSED', 'ABSENT', 'NOT_ARRIVED']),
    method: z.enum(['QR', 'SEARCH', 'MANUAL']).default('MANUAL'),
    is_guest: z.boolean().default(false),
    notes: z.string().trim().max(240).default(''),
    correction_reason: z.string().trim().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data absensi tidak valid.' });
    return;
  }

  const db = getDb();
  const meeting = db
    .prepare(`SELECT id, class_id, church_id FROM meetings WHERE id = ? AND church_id = ?`)
    .get(req.params.id, req.user!.churchId) as { id: string; class_id: string; church_id: string } | undefined;
  if (!meeting) {
    res.status(404).json({ error: 'Pertemuan tidak ditemukan.' });
    return;
  }
  if (!canAccessClass(db, req.user!, meeting.class_id, true)) {
    res.status(403).json({ error: 'Anda tidak bertugas pada kelas ini.' });
    return;
  }

  const now = nowIso();
  const results: Array<{ childId: string; status: string; duplicatePrevented: boolean; followupFlagged?: boolean }> = [];

  const tx = db.transaction(() => {
    for (const childId of parsed.data.child_ids) {
      const existing = db
        .prepare(`SELECT id, status FROM attendance_records WHERE meeting_id = ? AND child_id = ?`)
        .get(meeting.id, childId) as { id: string; status: string } | undefined;

      // Prevent accidental duplicate check-in when already PRESENT/CHECKED_OUT and no correction reason given
      if (existing && existing.status === parsed.data.status && parsed.data.status === 'PRESENT') {
        results.push({ childId, status: existing.status, duplicatePrevented: true });
        continue;
      }

      if (existing) {
        if (existing.status !== parsed.data.status && parsed.data.correction_reason) {
          db.prepare(
            `INSERT INTO attendance_corrections (id, attendance_id, previous_status, new_status, reason, corrected_by_user_id, corrected_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).run(newId('cor'), existing.id, existing.status, parsed.data.status, parsed.data.correction_reason, req.user!.id, now);
        }
        db.prepare(
          `UPDATE attendance_records
           SET status = ?, check_in_method = ?, notes = ?,
               checked_in_at = CASE WHEN ? = 'PRESENT' THEN COALESCE(checked_in_at, ?) ELSE checked_in_at END,
               checked_in_by_user_id = CASE WHEN ? = 'PRESENT' THEN COALESCE(checked_in_by_user_id, ?) ELSE checked_in_by_user_id END
           WHERE id = ?`,
        ).run(
          parsed.data.status,
          parsed.data.method,
          parsed.data.notes,
          parsed.data.status,
          now,
          parsed.data.status,
          req.user!.id,
          existing.id,
        );
      } else {
        db.prepare(
          `INSERT INTO attendance_records (id, meeting_id, child_id, status, check_in_method, checked_in_at, checked_in_by_user_id, is_guest, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          newId('att'),
          meeting.id,
          childId,
          parsed.data.status,
          parsed.data.method,
          parsed.data.status === 'PRESENT' ? now : null,
          parsed.data.status === 'PRESENT' ? req.user!.id : null,
          parsed.data.is_guest ? 1 : 0,
          parsed.data.notes,
        );
      }

      let flagged = false;
      if (parsed.data.status === 'ABSENT') {
        const evalRes = evaluateConsecutiveAbsenceFlags(db, meeting.church_id, meeting.class_id, childId);
        flagged = evalRes.flagged;
      }
      results.push({ childId, status: parsed.data.status, duplicatePrevented: false, followupFlagged: flagged });
    }
    db.prepare(`UPDATE meetings SET status = 'OPEN' WHERE id = ? AND status = 'SCHEDULED'`).run(meeting.id);
  });
  tx();

  res.json({ ok: true, results });
});

// Check-out MUST verify authorized pickup person!
classesRouter.post('/meetings/:id/checkout', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER', 'CHECKIN_STAFF'), (req, res) => {
  const schema = z.object({
    child_id: z.string().min(1),
    pickup_person_id: z.string().min(1, 'Pilih penjemput dari daftar pihak yang diizinkan.'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Verifikasi penjemput wajib dilakukan.' });
    return;
  }

  const db = getDb();
  const meeting = db
    .prepare(`SELECT id, class_id, church_id FROM meetings WHERE id = ? AND church_id = ?`)
    .get(req.params.id, req.user!.churchId) as { id: string; class_id: string; church_id: string } | undefined;
  if (!meeting) {
    res.status(404).json({ error: 'Pertemuan tidak ditemukan.' });
    return;
  }
  if (!canAccessClass(db, req.user!, meeting.class_id, true)) {
    res.status(403).json({ error: 'Tidak memiliki izin.' });
    return;
  }

  const attendance = db
    .prepare(`SELECT id, status FROM attendance_records WHERE meeting_id = ? AND child_id = ?`)
    .get(meeting.id, parsed.data.child_id) as { id: string; status: string } | undefined;
  if (!attendance || attendance.status !== 'PRESENT') {
    res.status(400).json({ error: 'Anak belum tercatat hadir atau sudah dijemput sebelumnya.' });
    return;
  }

  // STRICT SERVER VERIFICATION against authorized_pickups table
  const pickup = db
    .prepare(`SELECT id, full_name, relation FROM authorized_pickups WHERE id = ? AND child_id = ? AND active = 1`)
    .get(parsed.data.pickup_person_id, parsed.data.child_id) as
    | { id: string; full_name: string; relation: string }
    | undefined;
  if (!pickup) {
    res.status(403).json({ error: 'Penjemput tidak terdaftar dalam daftar pihak yang diizinkan untuk anak ini.' });
    return;
  }

  const now = nowIso();
  db.prepare(
    `UPDATE attendance_records
     SET status = 'CHECKED_OUT', checked_out_at = ?, checked_out_by_user_id = ?,
         pickup_person_id = ?, pickup_person_name = ?, pickup_verified = 1
     WHERE id = ?`,
  ).run(now, req.user!.id, pickup.id, `${pickup.full_name} (${pickup.relation})`, attendance.id);

  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: req.user!.roleNames[0] || '',
    action: 'ATTENDANCE_CHECKOUT_VERIFIED',
    targetType: 'attendance',
    targetId: attendance.id,
    metadata: { childId: parsed.data.child_id, pickupVerified: true },
    ipAddress: req.ip || '',
  });

  res.json({ ok: true, status: 'CHECKED_OUT', pickupPersonName: `${pickup.full_name} (${pickup.relation})`, checkedOutAt: now });
});

// Follow-up list (consecutive absences & pastoral care)
classesRouter.get('/followups', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), (req, res) => {
  const db = getDb();
  const user = req.user!;
  const rows = db
    .prepare(
      `SELECT ff.*, c.full_name AS child_name, c.nickname AS child_nickname,
              cl.name AS class_name, l.name AS location_name, u.full_name AS assigned_to_name
       FROM followup_flags ff
       JOIN children c ON c.id = ff.child_id
       JOIN classes cl ON cl.id = ff.class_id
       JOIN locations l ON l.id = cl.location_id
       LEFT JOIN users u ON u.id = ff.assigned_to_user_id
       WHERE ff.church_id = ?
       ORDER BY CASE ff.status WHEN 'OPEN' THEN 0 WHEN 'IN_PROGRESS' THEN 1 ELSE 2 END, ff.updated_at DESC`,
    )
    .all(user.churchId) as Array<Record<string, unknown> & { class_id: string }>;

  const visible = rows.filter((r) => canAccessClass(db, user, r.class_id, false));
  res.json({ followups: visible });
});

classesRouter.patch('/followups/:id', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), (req, res) => {
  const schema = z.object({
    status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED']),
    note: z.string().trim().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data tidak valid.' });
    return;
  }
  const db = getDb();
  const row = db
    .prepare(`SELECT id, class_id FROM followup_flags WHERE id = ? AND church_id = ?`)
    .get(req.params.id, req.user!.churchId) as { id: string; class_id: string } | undefined;
  if (!row || !canAccessClass(db, req.user!, row.class_id, false)) {
    res.status(403).json({ error: 'Tidak memiliki izin.' });
    return;
  }
  db.prepare(
    `UPDATE followup_flags
     SET status = ?, note = COALESCE(?, note),
         resolved_at = CASE WHEN ? = 'RESOLVED' THEN ? ELSE NULL END,
         updated_at = ?
     WHERE id = ?`,
  ).run(parsed.data.status, parsed.data.note ?? null, parsed.data.status, nowIso(), nowIso(), row.id);
  res.json({ ok: true });
});
