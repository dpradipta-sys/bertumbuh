import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { newId } from '../lib/crypto.js';
import { nowIso, todayJakarta } from '../lib/time.js';
import { logAudit } from '../lib/audit.js';
import {
  requireAuth,
  requireRoles,
  hasRole,
  isVerifiedGuardian,
  canAccessClass,
} from '../middleware/auth.js';

export const homeRouter = Router();

// --- BERTUMBUH DI RUMAH (Devotionals & Activities — NO scores, NO streaks, NO leaderboards!) ---
homeRouter.get('/devotionals', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const isEditor = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  const includeAll = isEditor && req.query.scope === 'manage';

  let sql = `
    SELECT d.*, ag.name AS age_group_name, cur.title AS curriculum_title,
           u.full_name AS author_name, ap.full_name AS approver_name
    FROM devotionals d
    LEFT JOIN age_groups ag ON ag.id = d.age_group_id
    LEFT JOIN curricula cur ON cur.id = d.curriculum_id
    LEFT JOIN users u ON u.id = d.created_by_user_id
    LEFT JOIN users ap ON ap.id = d.approved_by_user_id
    WHERE d.church_id = ?
  `;
  if (!includeAll) {
    // STRICT: Only PUBLISHED devotionals appear in Bertumbuh di Rumah / Mode Bersama Anak!
    sql += ` AND d.status = 'PUBLISHED'`;
  }
  sql += ` ORDER BY COALESCE(d.publish_date, d.created_at) DESC`;

  const rows = db.prepare(sql).all(user.churchId) as Array<Record<string, unknown> & { id: string }>;

  // Attach parent's own family completion marks (purely reflective, zero faith score!)
  const myChildren = hasRole(user, 'PARENT')
    ? (db
        .prepare(
          `SELECT DISTINCT c.id, c.nickname
           FROM child_guardians cg
           JOIN children c ON c.id = cg.child_id
           WHERE cg.user_id = ? AND cg.status = 'VERIFIED'`,
        )
        .all(user.id) as { id: string; nickname: string }[])
    : [];

  const devotionals = rows.map((d) => ({
    ...d,
    familyResponses:
      myChildren.length > 0
        ? db
            .prepare(
              `SELECT dr.child_id, c.nickname, dr.completed_together, dr.reflection_note, dr.completed_at
               FROM devotional_responses dr
               JOIN children c ON c.id = dr.child_id
               WHERE dr.devotional_id = ? AND dr.child_id IN (${myChildren.map(() => '?').join(',')})`,
            )
            .all(d.id, ...myChildren.map((c) => c.id))
        : [],
  }));

  res.json({ devotionals });
});

homeRouter.post('/devotionals', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), (req, res) => {
  const schema = z.object({
    age_group_id: z.string().nullable().optional(),
    curriculum_id: z.string().nullable().optional(),
    title: z.string().trim().min(3).max(140),
    bible_reference: z.string().trim().min(3).max(120),
    licensed_scripture_text: z.string().trim().max(1500).default(''),
    short_reading: z.string().trim().min(10).max(1500),
    conversation_question: z.string().trim().min(5).max(400),
    simple_action: z.string().trim().min(5).max(400),
    short_prayer: z.string().trim().min(5).max(500),
    approach_type: z.enum(['YOUNG_CHILD', 'OLDER_CHILD']).default('YOUNG_CHILD'),
    activity_category: z
      .enum(['GRATITUDE', 'PRAY_FAMILY', 'HELP_SOMEONE', 'DRAW_STORY', 'MEMORIZE_VERSE', 'ACT_OF_LOVE'])
      .default('GRATITUDE'),
    publish_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    status: z.enum(['DRAFT', 'REVIEW']).default('DRAFT'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data renungan tidak valid.' });
    return;
  }

  const db = getDb();
  const id = newId('dev');
  const now = nowIso();
  db.prepare(
    `INSERT INTO devotionals (
      id, church_id, age_group_id, curriculum_id, title, bible_reference, licensed_scripture_text,
      short_reading, conversation_question, simple_action, short_prayer, approach_type,
      activity_category, status, publish_date, created_by_user_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    req.user!.churchId,
    parsed.data.age_group_id || null,
    parsed.data.curriculum_id || null,
    parsed.data.title,
    parsed.data.bible_reference,
    parsed.data.licensed_scripture_text,
    parsed.data.short_reading,
    parsed.data.conversation_question,
    parsed.data.simple_action,
    parsed.data.short_prayer,
    parsed.data.approach_type,
    parsed.data.activity_category,
    parsed.data.status,
    parsed.data.publish_date || null,
    req.user!.id,
    now,
    now,
  );
  res.status(201).json({ id, status: parsed.data.status });
});

// Workflow: DRAFT -> REVIEW -> APPROVED -> SCHEDULED -> PUBLISHED (Only ADMIN/COORDINATOR can approve/publish!)
homeRouter.patch('/devotionals/:id/status', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const schema = z.object({
    status: z.enum(['DRAFT', 'REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHED']),
    publish_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Status tidak valid.' });
    return;
  }

  const db = getDb();
  const existing = db
    .prepare(`SELECT id, status FROM devotionals WHERE id = ? AND church_id = ?`)
    .get(req.params.id, req.user!.churchId) as { id: string; status: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Renungan tidak ditemukan.' });
    return;
  }

  const isApproval = ['APPROVED', 'SCHEDULED', 'PUBLISHED'].includes(parsed.data.status);
  const now = nowIso();
  db.prepare(
    `UPDATE devotionals
     SET status = ?,
         publish_date = COALESCE(?, publish_date, ?),
         approved_by_user_id = CASE WHEN ? THEN ? ELSE approved_by_user_id END,
         approved_at = CASE WHEN ? THEN ? ELSE approved_at END,
         updated_at = ?
     WHERE id = ?`,
  ).run(
    parsed.data.status,
    parsed.data.publish_date ?? null,
    parsed.data.status === 'PUBLISHED' ? todayJakarta() : null,
    isApproval ? 1 : 0,
    req.user!.id,
    isApproval ? 1 : 0,
    now,
    now,
    existing.id,
  );

  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: req.user!.roleNames[0] || '',
    action: 'DEVOTIONAL_STATUS_UPDATED',
    targetType: 'devotional',
    targetId: existing.id,
    metadata: { from: existing.status, to: parsed.data.status },
    ipAddress: req.ip || '',
  });

  res.json({ ok: true, status: parsed.data.status });
});

// Mark "Sudah dilakukan bersama" with optional reflection (NO score, NO streak, NO ranking!)
homeRouter.post('/devotionals/:id/complete', requireAuth, (req, res) => {
  const schema = z.object({
    child_id: z.string().min(1),
    reflection_note: z.string().trim().max(500).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pilih anak terlebih dahulu.' });
    return;
  }
  const db = getDb();
  if (!hasRole(req.user!, 'ADMIN') && !isVerifiedGuardian(db, req.user!.id, parsed.data.child_id)) {
    res.status(403).json({ error: 'Hanya wali terverifikasi yang dapat menandai aktivitas anak ini.' });
    return;
  }
  const dev = db
    .prepare(`SELECT id, status FROM devotionals WHERE id = ? AND church_id = ?`)
    .get(req.params.id, req.user!.churchId) as { id: string; status: string } | undefined;
  if (!dev || dev.status !== 'PUBLISHED') {
    res.status(404).json({ error: 'Renungan belum diterbitkan.' });
    return;
  }

  db.prepare(
    `INSERT INTO devotional_responses (id, devotional_id, child_id, parent_user_id, completed_together, reflection_note, completed_at)
     VALUES (?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT(devotional_id, child_id)
     DO UPDATE SET reflection_note = excluded.reflection_note, completed_at = excluded.completed_at`,
  ).run(newId('dvr'), dev.id, parsed.data.child_id, req.user!.id, parsed.data.reflection_note, nowIso());

  res.json({
    ok: true,
    completedTogether: true,
    message: 'Terima kasih sudah menemani saat teduh keluarga hari ini.',
  });
});

// --- NOTIFICATIONS ---
homeRouter.get('/notifications', requireAuth, (req, res) => {
  const db = getDb();
  const notifications = db
    .prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`)
    .all(req.user!.id);
  res.json({ notifications });
});

homeRouter.post('/notifications/read-all', requireAuth, (req, res) => {
  const db = getDb();
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`).run(req.user!.id);
  res.json({ ok: true });
});

homeRouter.post('/notifications/:id/read', requireAuth, (req, res) => {
  const db = getDb();
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?`).run(req.params.id, req.user!.id);
  res.json({ ok: true });
});

// --- DATA CORRECTION / DELETION REQUESTS ---
homeRouter.get('/data-requests', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const rows = hasRole(user, 'ADMIN')
    ? db
        .prepare(
          `SELECT dr.*, u.full_name AS requester_name, c.full_name AS child_name
           FROM data_requests dr
           LEFT JOIN users u ON u.id = dr.requested_by_user_id
           LEFT JOIN children c ON c.id = dr.child_id
           WHERE dr.church_id = ? ORDER BY dr.created_at DESC`,
        )
        .all(user.churchId)
    : db
        .prepare(
          `SELECT dr.*, c.full_name AS child_name
           FROM data_requests dr
           LEFT JOIN children c ON c.id = dr.child_id
           WHERE dr.requested_by_user_id = ? ORDER BY dr.created_at DESC`,
        )
        .all(user.id);
  res.json({ requests: rows });
});

homeRouter.post('/data-requests', requireAuth, (req, res) => {
  const schema = z.object({
    child_id: z.string().nullable().optional(),
    request_type: z.enum(['CORRECTION', 'DELETION', 'EXPORT']),
    details: z.string().trim().min(5).max(800),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Permintaan tidak valid.' });
    return;
  }
  const db = getDb();
  const id = newId('dreq');
  const now = nowIso();
  db.prepare(
    `INSERT INTO data_requests (id, church_id, child_id, requested_by_user_id, request_type, details, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
  ).run(id, req.user!.churchId, parsed.data.child_id || null, req.user!.id, parsed.data.request_type, parsed.data.details, now, now);
  res.status(201).json({ id });
});

homeRouter.patch('/data-requests/:id', requireAuth, requireRoles('ADMIN'), (req, res) => {
  const schema = z.object({
    status: z.enum(['PENDING', 'REVIEWING', 'COMPLETED', 'REJECTED']),
    resolution_note: z.string().trim().max(500).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data tidak valid.' });
    return;
  }
  const db = getDb();
  db.prepare(
    `UPDATE data_requests SET status = ?, resolution_note = ?, processed_by_user_id = ?, updated_at = ?
     WHERE id = ? AND church_id = ?`,
  ).run(parsed.data.status, parsed.data.resolution_note, req.user!.id, nowIso(), req.params.id, req.user!.churchId);
  res.json({ ok: true });
});

// --- DASHBOARDS (Aggregate & Role-Scoped!) ---
homeRouter.get('/dashboard/admin', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const db = getDb();
  const user = req.user!;
  const churchId = user.churchId;

  const activeByLocation = db
    .prepare(
      `SELECT l.id, l.name, COUNT(DISTINCT c.id) AS active_children
       FROM locations l
       LEFT JOIN children c ON c.primary_location_id = l.id AND c.status = 'ACTIVE'
       WHERE l.church_id = ?
       GROUP BY l.id, l.name
       ORDER BY l.name ASC`,
    )
    .all(churchId);

  const activeByClass = db
    .prepare(
      `SELECT cl.id, cl.name, l.name AS location_name, ag.name AS age_group_name,
              COUNT(DISTINCT ce.child_id) AS active_children,
              (SELECT COUNT(*) FROM class_teachers ct WHERE ct.class_id = cl.id AND ct.active = 1) AS teacher_count
       FROM classes cl
       JOIN locations l ON l.id = cl.location_id
       JOIN age_groups ag ON ag.id = cl.age_group_id
       LEFT JOIN class_enrollments ce ON ce.class_id = cl.id AND ce.status = 'ACTIVE'
       WHERE cl.church_id = ? AND cl.active = 1
       GROUP BY cl.id
       ORDER BY l.name ASC, ag.sort_order ASC`,
    )
    .all(churchId);

  const attendanceTrend = db
    .prepare(
      `SELECT m.meeting_date,
              SUM(CASE WHEN ar.status IN ('PRESENT','CHECKED_OUT') THEN 1 ELSE 0 END) AS present_count,
              SUM(CASE WHEN ar.status = 'ABSENT' THEN 1 ELSE 0 END) AS absent_count,
              SUM(CASE WHEN ar.status = 'EXCUSED' THEN 1 ELSE 0 END) AS excused_count
       FROM meetings m
       LEFT JOIN attendance_records ar ON ar.meeting_id = m.id
       WHERE m.church_id = ?
       GROUP BY m.meeting_date
       ORDER BY m.meeting_date DESC
       LIMIT 6`,
    )
    .all(churchId);

  const pendingRegistrations = (
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM children WHERE church_id = ? AND status = 'PENDING_VERIFICATION'`)
      .get(churchId) as { cnt: number }
  ).cnt;

  const pendingGuardians = (
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM child_guardians cg
         JOIN children c ON c.id = cg.child_id
         WHERE c.church_id = ? AND cg.status = 'PENDING_VERIFICATION'`,
      )
      .get(churchId) as { cnt: number }
  ).cnt;

  const newChildren30d = (
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM children
         WHERE church_id = ? AND status IN ('ACTIVE','PENDING_VERIFICATION')
           AND created_at >= datetime('now', '-30 days')`,
      )
      .get(churchId) as { cnt: number }
  ).cnt;

  const openFollowups = (
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM followup_flags WHERE church_id = ? AND status IN ('OPEN','IN_PROGRESS')`)
      .get(churchId) as { cnt: number }
  ).cnt;

  const unfilledJournals = (
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM meetings m
         WHERE m.church_id = ? AND m.meeting_date <= ?
           AND NOT EXISTS (SELECT 1 FROM class_journals cj WHERE cj.meeting_id = m.id)`,
      )
      .get(churchId, todayJakarta()) as { cnt: number }
  ).cnt;

  const waitingConversations = (
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM conversations WHERE church_id = ? AND status IN ('UNREAD','NEEDS_FOLLOWUP')`)
      .get(churchId) as { cnt: number }
  ).cnt;

  const homeParticipationCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM devotional_responses dr
         JOIN devotionals d ON d.id = dr.devotional_id
         WHERE d.church_id = ?`,
      )
      .get(churchId) as { cnt: number }
  ).cnt;

  const pendingContentReview = (
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM devotionals WHERE church_id = ? AND status IN ('REVIEW','DRAFT')`)
      .get(churchId) as { cnt: number }
  ).cnt;

  res.json({
    summary: {
      activeByLocation,
      activeByClass,
      attendanceTrend: (attendanceTrend as Array<Record<string, unknown>>).reverse(),
      pendingRegistrations,
      pendingGuardians,
      newChildren30d,
      openFollowups,
      unfilledJournals,
      waitingConversations,
      homeParticipationCount, // Participation count ONLY — never faith score!
      pendingContentReview,
    },
  });
});

homeRouter.get('/dashboard/teacher', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), (req, res) => {
  const db = getDb();
  const user = req.user!;

  const upcomingMeetings = (
    db
      .prepare(
        `SELECT m.*, cl.name AS class_name, cl.room_name, l.name AS location_name,
                (SELECT CASE WHEN EXISTS (SELECT 1 FROM class_journals cj WHERE cj.meeting_id = m.id) THEN 1 ELSE 0 END) AS has_journal,
                (SELECT COUNT(*) FROM class_enrollments ce WHERE ce.class_id = m.class_id AND ce.status = 'ACTIVE') AS student_count,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.meeting_id = m.id AND ar.status IN ('PRESENT','CHECKED_OUT')) AS present_count
         FROM meetings m
         JOIN classes cl ON cl.id = m.class_id
         JOIN locations l ON l.id = m.location_id
         WHERE m.church_id = ?
         ORDER BY m.meeting_date DESC, m.service_time ASC
         LIMIT 12`,
      )
      .all(user.churchId) as Array<Record<string, unknown> & { class_id: string }>
  ).filter((m) => hasRole(user, 'ADMIN') || canAccessClass(db, user, m.class_id, false));

  const followups = (
    db
      .prepare(
        `SELECT ff.*, c.nickname AS child_nickname, c.full_name AS child_name, cl.name AS class_name
         FROM followup_flags ff
         JOIN children c ON c.id = ff.child_id
         JOIN classes cl ON cl.id = ff.class_id
         WHERE ff.church_id = ? AND ff.status IN ('OPEN','IN_PROGRESS')
         ORDER BY ff.updated_at DESC`,
      )
      .all(user.churchId) as Array<Record<string, unknown> & { class_id: string }>
  ).filter((f) => hasRole(user, 'ADMIN') || canAccessClass(db, user, f.class_id, false));

  const unreadMessages = (
    db
      .prepare(
        `SELECT cv.id, cv.subject, cv.status, cv.last_message_at, c.nickname AS child_nickname, cv.class_id
         FROM conversations cv
         JOIN children c ON c.id = cv.child_id
         WHERE cv.church_id = ? AND cv.status IN ('UNREAD','NEEDS_FOLLOWUP')
         ORDER BY cv.last_message_at DESC`,
      )
      .all(user.churchId) as Array<Record<string, unknown> & { class_id: string | null }>
  ).filter((cv) => hasRole(user, 'ADMIN') || (cv.class_id && canAccessClass(db, user, cv.class_id, false)));

  const announcements = db
    .prepare(
      `SELECT id, title, body, published_at FROM announcements
       WHERE church_id = ? AND audience IN ('ALL','TEACHERS')
       ORDER BY published_at DESC LIMIT 3`,
    )
    .all(user.churchId);

  res.json({
    upcomingMeetings,
    followups,
    unreadMessages,
    announcements,
  });
});

homeRouter.get('/dashboard/parent', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;

  const children = (
    db
      .prepare(
        `SELECT DISTINCT c.id, c.full_name, c.nickname, c.status, c.birth_date, c.allergies,
                cl.id AS class_id, cl.name AS class_name, cl.room_name, cl.service_time,
                l.name AS location_name, ag.approach_type
         FROM child_guardians cg
         JOIN children c ON c.id = cg.child_id
         LEFT JOIN class_enrollments ce ON ce.child_id = c.id AND ce.status = 'ACTIVE'
         LEFT JOIN classes cl ON cl.id = ce.class_id
         LEFT JOIN locations l ON l.id = c.primary_location_id
         LEFT JOIN age_groups ag ON ag.id = cl.age_group_id
         WHERE cg.user_id = ? AND cg.status = 'VERIFIED' AND c.status != 'MERGED'
         ORDER BY c.full_name ASC`,
      )
      .all(user.id) as Array<Record<string, unknown> & { id: string; class_id: string | null }>
  );

  const classIds = [...new Set(children.map((c) => c.class_id).filter((x): x is string => Boolean(x)))];
  const nextMeetings =
    classIds.length > 0
      ? db
          .prepare(
            `SELECT m.*, cl.name AS class_name, cl.room_name, l.name AS location_name
             FROM meetings m
             JOIN classes cl ON cl.id = m.class_id
             JOIN locations l ON l.id = m.location_id
             WHERE m.class_id IN (${classIds.map(() => '?').join(',')}) AND m.meeting_date >= ?
             ORDER BY m.meeting_date ASC, m.service_time ASC LIMIT 5`,
          )
          .all(...classIds, todayJakarta())
      : [];

  const childIds = children.map((c) => c.id);
  const latestReports =
    childIds.length > 0
      ? db
          .prepare(
            `SELECT pr.id, pr.child_id, c.nickname AS child_nickname, pr.theme_title, pr.key_message,
                    pr.attendance_status, m.meeting_date, cl.name AS class_name
             FROM parent_reports pr
             JOIN children c ON c.id = pr.child_id
             JOIN meetings m ON m.id = pr.meeting_id
             JOIN classes cl ON cl.id = pr.class_id
             WHERE pr.child_id IN (${childIds.map(() => '?').join(',')}) AND pr.status = 'SENT'
             ORDER BY m.meeting_date DESC LIMIT 5`,
          )
          .all(...childIds)
      : [];

  const todayDevotional = db
    .prepare(
      `SELECT id, title, bible_reference, short_reading, conversation_question, simple_action, short_prayer,
              approach_type, activity_category, publish_date
       FROM devotionals
       WHERE church_id = ? AND status = 'PUBLISHED'
       ORDER BY COALESCE(publish_date, created_at) DESC LIMIT 1`,
    )
    .get(user.churchId);

  const unreadMessagesCount =
    childIds.length > 0
      ? (
          db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM conversations
               WHERE child_id IN (${childIds.map(() => '?').join(',')}) AND status = 'UNREAD'`,
            )
            .get(...childIds) as { cnt: number }
        ).cnt
      : 0;

  const announcements = db
    .prepare(
      `SELECT id, title, body, published_at FROM announcements
       WHERE church_id = ? AND audience IN ('ALL','PARENTS')
       ORDER BY published_at DESC LIMIT 3`,
    )
    .all(user.churchId);

  const pendingInvites = db
    .prepare(
      `SELECT cg.id, cg.relation, cg.status, cg.created_at
       FROM child_guardians cg
       WHERE (cg.user_id = ? OR lower(cg.invited_email) = ?) AND cg.status = 'PENDING_VERIFICATION'`,
    )
    .all(user.id, user.email.toLowerCase());

  res.json({
    children,
    nextMeetings,
    latestReports,
    todayDevotional: todayDevotional || null,
    unreadMessagesCount,
    announcements,
    pendingInvites,
  });
});
