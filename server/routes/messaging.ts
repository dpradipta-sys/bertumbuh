import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { newId } from '../lib/crypto.js';
import { nowIso } from '../lib/time.js';
import { logAudit } from '../lib/audit.js';
import { notifyChildVerifiedGuardians, notifyClassTeachers } from '../lib/notifications.js';
import {
  requireAuth,
  requireRoles,
  hasRole,
  canAccessChild,
  canAccessClass,
  isVerifiedGuardian,
} from '../middleware/auth.js';

export const messagingRouter = Router();

// Strictly block CHECKIN_STAFF from family conversations!
messagingRouter.get('/conversations', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  if (
    hasRole(user, 'CHECKIN_STAFF') &&
    !hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER', 'PARENT')
  ) {
    res.status(403).json({ error: 'Petugas check-in tidak memiliki akses ke percakapan keluarga.' });
    return;
  }

  const all = db
    .prepare(
      `SELECT cv.*, c.full_name AS child_name, c.nickname AS child_nickname,
              cl.name AS class_name, u.full_name AS assigned_teacher_name,
              (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = cv.id) AS message_count
       FROM conversations cv
       JOIN children c ON c.id = cv.child_id
       LEFT JOIN classes cl ON cl.id = cv.class_id
       LEFT JOIN users u ON u.id = cv.assigned_teacher_id
       WHERE cv.church_id = ?
       ORDER BY cv.last_message_at DESC`,
    )
    .all(user.churchId) as Array<Record<string, unknown> & { id: string; child_id: string; class_id: string | null }>;

  const visible = all.filter((cv) => {
    if (hasRole(user, 'ADMIN')) return true;
    if (hasRole(user, 'COORDINATOR') && cv.class_id && canAccessClass(db, user, cv.class_id, false)) return true;
    if (hasRole(user, 'TEACHER') && cv.class_id && user.assignedClassIds.includes(cv.class_id)) return true;
    if (hasRole(user, 'PARENT') && isVerifiedGuardian(db, user.id, cv.child_id)) return true;
    return false;
  });

  res.json({ conversations: visible });
});

messagingRouter.get('/conversations/:id', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const cv = db
    .prepare(
      `SELECT cv.*, c.full_name AS child_name, c.nickname AS child_nickname,
              cl.name AS class_name, u.full_name AS assigned_teacher_name
       FROM conversations cv
       JOIN children c ON c.id = cv.child_id
       LEFT JOIN classes cl ON cl.id = cv.class_id
       LEFT JOIN users u ON u.id = cv.assigned_teacher_id
       WHERE cv.id = ? AND cv.church_id = ?`,
    )
    .get(req.params.id, user.churchId) as
    | (Record<string, unknown> & { id: string; child_id: string; class_id: string | null })
    | undefined;
  if (!cv) {
    res.status(404).json({ error: 'Percakapan tidak ditemukan.' });
    return;
  }

  const allowed =
    hasRole(user, 'ADMIN') ||
    (hasRole(user, 'COORDINATOR') && cv.class_id && canAccessClass(db, user, cv.class_id, false)) ||
    (hasRole(user, 'TEACHER') && cv.class_id && user.assignedClassIds.includes(cv.class_id)) ||
    (hasRole(user, 'PARENT') && isVerifiedGuardian(db, user.id, cv.child_id));

  if (!allowed) {
    res.status(403).json({ error: 'Anda tidak memiliki izin membuka percakapan ini.' });
    return;
  }

  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  let msgSql = `
    SELECT m.id, m.conversation_id, m.sender_user_id, m.sender_role, m.body, m.message_kind, m.visibility, m.created_at,
           u.full_name AS sender_name
    FROM messages m
    LEFT JOIN users u ON u.id = m.sender_user_id
    WHERE m.conversation_id = ?
  `;
  if (!isStaff) {
    msgSql += ` AND m.visibility = 'FAMILY_AND_ASSIGNED'`;
  }
  msgSql += ` ORDER BY m.created_at ASC`;

  const messages = db.prepare(msgSql).all(cv.id);
  const church = db
    .prepare(`SELECT service_hours, response_estimate, urgent_contact_name, urgent_contact_phone FROM churches WHERE id = ?`)
    .get(user.churchId);

  res.json({ conversation: cv, messages, serviceInfo: church });
});

messagingRouter.post('/conversations', requireAuth, (req, res) => {
  const schema = z.object({
    child_id: z.string().min(1),
    subject: z.string().trim().min(3, 'Subjek percakapan wajib diisi.').max(140),
    body: z.string().trim().min(2, 'Isi pesan wajib diisi.').max(2000),
    message_kind: z.enum(['TEXT', 'PRAYER_REQUEST', 'FOLLOWUP']).default('TEXT'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data percakapan tidak valid.' });
    return;
  }

  const db = getDb();
  const user = req.user!;
  if (!canAccessChild(db, user, parsed.data.child_id, 'DEVELOPMENT')) {
    res.status(403).json({ error: 'Anda tidak memiliki izin memulai percakapan untuk anak ini.' });
    return;
  }

  const enrollment = db
    .prepare(`SELECT class_id FROM class_enrollments WHERE child_id = ? AND status = 'ACTIVE' LIMIT 1`)
    .get(parsed.data.child_id) as { class_id: string } | undefined;
  const lead = enrollment
    ? (db
        .prepare(`SELECT user_id FROM class_teachers WHERE class_id = ? AND active = 1 ORDER BY role_label = 'LEAD' DESC LIMIT 1`)
        .get(enrollment.class_id) as { user_id: string } | undefined)
    : undefined;

  const now = nowIso();
  const convId = newId('cnv');
  const senderRole = hasRole(user, 'ADMIN')
    ? 'ADMIN'
    : hasRole(user, 'COORDINATOR')
      ? 'COORDINATOR'
      : hasRole(user, 'TEACHER')
        ? 'TEACHER'
        : 'PARENT';

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO conversations (id, church_id, child_id, class_id, subject, status, assigned_teacher_id, last_message_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'UNREAD', ?, ?, ?)`,
    ).run(convId, user.churchId, parsed.data.child_id, enrollment?.class_id ?? null, parsed.data.subject, lead?.user_id ?? null, now, now);

    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_user_id, sender_role, body, message_kind, visibility, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'FAMILY_AND_ASSIGNED', ?)`,
    ).run(newId('msg'), convId, user.id, senderRole, parsed.data.body, parsed.data.message_kind, now);
  });
  tx();

  // Audit metadata NEVER includes message body!
  logAudit(db, {
    churchId: user.churchId,
    actorUserId: user.id,
    actorRole: senderRole,
    action: 'CONVERSATION_CREATED',
    targetType: 'conversation',
    targetId: convId,
    metadata: { childId: parsed.data.child_id, kind: parsed.data.message_kind },
    ipAddress: req.ip || '',
  });

  if (senderRole === 'PARENT' && enrollment?.class_id) {
    notifyClassTeachers(db, {
      churchId: user.churchId,
      classId: enrollment.class_id,
      type: 'NEW_MESSAGE',
      title: 'Pesan Orang Tua Baru',
      body: `Ada percakapan baru terkait anak di kelas Anda.`,
      linkPath: '/teacher/messages',
    });
  } else {
    notifyChildVerifiedGuardians(db, {
      churchId: user.churchId,
      childId: parsed.data.child_id,
      type: 'NEW_MESSAGE',
      title: 'Pesan dari Guru',
      body: `Guru mengirim pesan baru mengenai pendampingan anak Anda.`,
      linkPath: '/parent/messages',
    });
  }

  res.status(201).json({ id: convId });
});

messagingRouter.post('/conversations/:id/messages', requireAuth, (req, res) => {
  const schema = z.object({
    body: z.string().trim().min(1, 'Pesan tidak boleh kosong.').max(2000),
    message_kind: z.enum(['TEXT', 'PRAYER_REQUEST', 'FOLLOWUP']).default('TEXT'),
    visibility: z.enum(['FAMILY_AND_ASSIGNED', 'INTERNAL_ONLY']).default('FAMILY_AND_ASSIGNED'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Pesan tidak valid.' });
    return;
  }

  const db = getDb();
  const user = req.user!;
  const cv = db
    .prepare(`SELECT id, church_id, child_id, class_id FROM conversations WHERE id = ? AND church_id = ?`)
    .get(req.params.id, user.churchId) as
    | { id: string; church_id: string; child_id: string; class_id: string | null }
    | undefined;
  if (!cv) {
    res.status(404).json({ error: 'Percakapan tidak ditemukan.' });
    return;
  }

  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  const allowed =
    hasRole(user, 'ADMIN') ||
    (hasRole(user, 'COORDINATOR') && cv.class_id && canAccessClass(db, user, cv.class_id, false)) ||
    (hasRole(user, 'TEACHER') && cv.class_id && user.assignedClassIds.includes(cv.class_id)) ||
    (hasRole(user, 'PARENT') && isVerifiedGuardian(db, user.id, cv.child_id));

  if (!allowed) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengirim pesan di percakapan ini.' });
    return;
  }

  const visibility = isStaff ? parsed.data.visibility : 'FAMILY_AND_ASSIGNED';
  const senderRole = hasRole(user, 'ADMIN')
    ? 'ADMIN'
    : hasRole(user, 'COORDINATOR')
      ? 'COORDINATOR'
      : hasRole(user, 'TEACHER')
        ? 'TEACHER'
        : 'PARENT';

  const now = nowIso();
  const msgId = newId('msg');
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_user_id, sender_role, body, message_kind, visibility, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(msgId, cv.id, user.id, senderRole, parsed.data.body, parsed.data.message_kind, visibility, now);

    db.prepare(`UPDATE conversations SET last_message_at = ?, status = ? WHERE id = ?`).run(
      now,
      senderRole === 'PARENT' ? 'UNREAD' : 'READ',
      cv.id,
    );
  });
  tx();

  if (visibility === 'FAMILY_AND_ASSIGNED') {
    if (senderRole === 'PARENT' && cv.class_id) {
      notifyClassTeachers(db, {
        churchId: cv.church_id,
        classId: cv.class_id,
        type: 'NEW_MESSAGE',
        title: 'Balasan Orang Tua',
        body: 'Ada pesan baru di kotak masuk kelas Anda.',
        linkPath: '/teacher/messages',
      });
    } else if (senderRole !== 'PARENT') {
      notifyChildVerifiedGuardians(db, {
        churchId: cv.church_id,
        childId: cv.child_id,
        type: 'NEW_MESSAGE',
        title: 'Balasan Guru',
        body: 'Guru telah membalas percakapan Anda.',
        linkPath: '/parent/messages',
      });
    }
  }

  res.status(201).json({ id: msgId });
});

messagingRouter.patch('/conversations/:id', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), (req, res) => {
  const schema = z.object({
    status: z.enum(['UNREAD', 'READ', 'NEEDS_FOLLOWUP']).optional(),
    assigned_teacher_id: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data tidak valid.' });
    return;
  }
  const db = getDb();
  const cv = db
    .prepare(`SELECT id, class_id FROM conversations WHERE id = ? AND church_id = ?`)
    .get(req.params.id, req.user!.churchId) as { id: string; class_id: string | null } | undefined;
  if (!cv) {
    res.status(404).json({ error: 'Percakapan tidak ditemukan.' });
    return;
  }
  if (!hasRole(req.user!, 'ADMIN') && cv.class_id && !canAccessClass(db, req.user!, cv.class_id, false)) {
    res.status(403).json({ error: 'Tidak memiliki izin.' });
    return;
  }
  if (parsed.data.status) {
    db.prepare(`UPDATE conversations SET status = ? WHERE id = ?`).run(parsed.data.status, cv.id);
  }
  if (parsed.data.assigned_teacher_id !== undefined && hasRole(req.user!, 'ADMIN', 'COORDINATOR')) {
    db.prepare(`UPDATE conversations SET assigned_teacher_id = ? WHERE id = ?`).run(
      parsed.data.assigned_teacher_id,
      cv.id,
    );
  }
  res.json({ ok: true });
});

// --- ANNOUNCEMENTS ---
messagingRouter.get('/announcements', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER', 'CHECKIN_STAFF');
  const rows = db
    .prepare(
      `SELECT a.*, l.name AS location_name, u.full_name AS author_name
       FROM announcements a
       LEFT JOIN locations l ON l.id = a.location_id
       LEFT JOIN users u ON u.id = a.created_by_user_id
       WHERE a.church_id = ?
         AND (a.audience = 'ALL' OR (? = 1 AND a.audience = 'TEACHERS') OR (? = 0 AND a.audience = 'PARENTS') OR ? = 1)
       ORDER BY a.published_at DESC LIMIT 20`,
    )
    .all(user.churchId, isStaff ? 1 : 0, isStaff ? 1 : 0, hasRole(user, 'ADMIN', 'COORDINATOR') ? 1 : 0);
  res.json({ announcements: rows });
});

messagingRouter.post('/announcements', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const schema = z.object({
    title: z.string().trim().min(3).max(140),
    body: z.string().trim().min(5).max(1500),
    audience: z.enum(['ALL', 'PARENTS', 'TEACHERS']).default('ALL'),
    location_id: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Pengumuman tidak valid.' });
    return;
  }
  const db = getDb();
  const id = newId('ann');
  db.prepare(
    `INSERT INTO announcements (id, church_id, location_id, title, body, audience, published_at, created_by_user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, req.user!.churchId, parsed.data.location_id || null, parsed.data.title, parsed.data.body, parsed.data.audience, nowIso(), req.user!.id);
  res.status(201).json({ id });
});
