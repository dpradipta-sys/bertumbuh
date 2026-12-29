import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { newId } from '../lib/crypto.js';
import { nowIso, todayJakarta } from '../lib/time.js';
import { logAudit } from '../lib/audit.js';
import { notifyChildVerifiedGuardians, notifyClassTeachers } from '../lib/notifications.js';
import {
  requireAuth,
  requireRoles,
  hasRole,
  canAccessClass,
  canAccessChild,
  isVerifiedGuardian,
} from '../middleware/auth.js';

export const learningRouter = Router();

// --- CURRICULA ---
learningRouter.get('/curricula', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const rows = db
    .prepare(
      `SELECT cur.*, ag.name AS age_group_name, l.name AS location_name, u.full_name AS author_name, ap.full_name AS approver_name
       FROM curricula cur
       LEFT JOIN age_groups ag ON ag.id = cur.age_group_id
       LEFT JOIN locations l ON l.id = cur.location_id
       LEFT JOIN users u ON u.id = cur.created_by_user_id
       LEFT JOIN users ap ON ap.id = cur.approved_by_user_id
       WHERE cur.church_id = ?
       ORDER BY cur.month_label DESC, cur.created_at DESC`,
    )
    .all(user.churchId) as Array<Record<string, unknown> & { approval_status: string; discussion_questions_json: string }>;

  // Parents only see PUBLISHED curricula
  const isStaffEditor = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  const visible = rows
    .filter((r) => isStaffEditor || r.approval_status === 'PUBLISHED')
    .map((r) => ({
      ...r,
      discussion_questions: JSON.parse(r.discussion_questions_json || '[]'),
    }));
  res.json({ curricula: visible });
});

learningRouter.post('/curricula', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const schema = z.object({
    age_group_id: z.string().nullable().optional(),
    location_id: z.string().nullable().optional(),
    month_label: z.string().trim().min(3).max(40),
    title: z.string().trim().min(3).max(160),
    learning_objective: z.string().trim().max(400).default(''),
    bible_reference: z.string().trim().min(3).max(120),
    teaching_summary: z.string().trim().max(1500).default(''),
    class_activity: z.string().trim().max(1000).default(''),
    discussion_questions: z.array(z.string().trim()).default([]),
    home_activity: z.string().trim().max(600).default(''),
    approval_status: z.enum(['DRAFT', 'REVIEW']).default('DRAFT'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data kurikulum tidak valid.' });
    return;
  }
  const db = getDb();
  const id = newId('cur');
  const now = nowIso();
  db.prepare(
    `INSERT INTO curricula (
      id, church_id, age_group_id, location_id, month_label, title, learning_objective, bible_reference,
      teaching_summary, class_activity, discussion_questions_json, home_activity, approval_status,
      created_by_user_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    req.user!.churchId,
    parsed.data.age_group_id || null,
    parsed.data.location_id || null,
    parsed.data.month_label,
    parsed.data.title,
    parsed.data.learning_objective,
    parsed.data.bible_reference,
    parsed.data.teaching_summary,
    parsed.data.class_activity,
    JSON.stringify(parsed.data.discussion_questions),
    parsed.data.home_activity,
    parsed.data.approval_status,
    req.user!.id,
    now,
    now,
  );
  res.status(201).json({ id });
});

learningRouter.patch('/curricula/:id/status', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), (req, res) => {
  const schema = z.object({
    approval_status: z.enum(['DRAFT', 'REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHED']),
    publish_at: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Status tidak valid.' });
    return;
  }
  const db = getDb();
  const isApproval = ['APPROVED', 'SCHEDULED', 'PUBLISHED'].includes(parsed.data.approval_status);
  db.prepare(
    `UPDATE curricula
     SET approval_status = ?, publish_at = ?,
         approved_by_user_id = CASE WHEN ? THEN ? ELSE approved_by_user_id END,
         approved_at = CASE WHEN ? THEN ? ELSE approved_at END,
         updated_at = ?
     WHERE id = ? AND church_id = ?`,
  ).run(
    parsed.data.approval_status,
    parsed.data.publish_at ?? null,
    isApproval ? 1 : 0,
    req.user!.id,
    isApproval ? 1 : 0,
    nowIso(),
    nowIso(),
    req.params.id,
    req.user!.churchId,
  );
  res.json({ ok: true });
});

// --- CLASS JOURNALS (Strictly separate parent_summary vs internal_followup_notes!) ---
learningRouter.get('/journals', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), (req, res) => {
  const db = getDb();
  const user = req.user!;
  const rows = db
    .prepare(
      `SELECT cj.*, m.meeting_date, m.service_time, m.topic_title, cl.name AS class_name,
              l.name AS location_name, u.full_name AS author_name
       FROM class_journals cj
       JOIN meetings m ON m.id = cj.meeting_id
       JOIN classes cl ON cl.id = cj.class_id
       JOIN locations l ON l.id = cl.location_id
       LEFT JOIN users u ON u.id = cj.author_user_id
       WHERE cl.church_id = ?
       ORDER BY m.meeting_date DESC, cj.updated_at DESC`,
    )
    .all(user.churchId) as Array<Record<string, unknown> & { class_id: string }>;

  const visible = rows.filter((r) => canAccessClass(db, user, r.class_id, false));
  res.json({ journals: visible });
});

learningRouter.post('/journals', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), (req, res) => {
  const schema = z.object({
    meeting_id: z.string().min(1),
    taught_material: z.string().trim().min(3, 'Materi yang disampaikan wajib diisi.').max(1000),
    activities_done: z.string().trim().max(1000).default(''),
    class_response: z.string().trim().max(800).default(''),
    parent_summary: z.string().trim().min(5, 'Ringkasan untuk orang tua wajib diisi.').max(1200),
    internal_followup_notes: z.string().trim().max(1200).default(''),
    auto_create_reports: z.boolean().default(false),
    home_question: z.string().trim().max(400).default(''),
    simple_activity: z.string().trim().max(400).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data jurnal tidak valid.' });
    return;
  }

  const db = getDb();
  const meeting = db
    .prepare(`SELECT id, class_id, church_id, topic_title FROM meetings WHERE id = ? AND church_id = ?`)
    .get(parsed.data.meeting_id, req.user!.churchId) as
    | { id: string; class_id: string; church_id: string; topic_title: string }
    | undefined;
  if (!meeting) {
    res.status(404).json({ error: 'Pertemuan tidak ditemukan.' });
    return;
  }
  if (!canAccessClass(db, req.user!, meeting.class_id, false)) {
    res.status(403).json({ error: 'Anda tidak bertugas pada kelas ini.' });
    return;
  }

  const now = nowIso();
  const journalId = newId('jrn');
  let generatedReports = 0;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO class_journals (
        id, meeting_id, class_id, author_user_id, taught_material, activities_done,
        class_response, parent_summary, internal_followup_notes, submitted_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(meeting_id) DO UPDATE SET
        taught_material = excluded.taught_material,
        activities_done = excluded.activities_done,
        class_response = excluded.class_response,
        parent_summary = excluded.parent_summary,
        internal_followup_notes = excluded.internal_followup_notes,
        updated_at = excluded.updated_at`,
    ).run(
      journalId,
      meeting.id,
      meeting.class_id,
      req.user!.id,
      parsed.data.taught_material,
      parsed.data.activities_done,
      parsed.data.class_response,
      parsed.data.parent_summary,
      parsed.data.internal_followup_notes,
      now,
      now,
    );

    db.prepare(`UPDATE meetings SET status = 'COMPLETED' WHERE id = ?`).run(meeting.id);

    // Optionally generate weekly parent reports from the journal (strictly EXCLUDING internal_followup_notes!)
    if (parsed.data.auto_create_reports) {
      const enrolled = db
        .prepare(
          `SELECT ce.child_id, COALESCE(ar.status, 'NOT_ARRIVED') AS att_status
           FROM class_enrollments ce
           LEFT JOIN attendance_records ar ON ar.meeting_id = ? AND ar.child_id = ce.child_id
           WHERE ce.class_id = ? AND ce.status = 'ACTIVE'`,
        )
        .all(meeting.id, meeting.class_id) as { child_id: string; att_status: string }[];

      for (const st of enrolled) {
        db.prepare(
          `INSERT INTO parent_reports (
            id, meeting_id, child_id, class_id, author_user_id, attendance_status,
            theme_title, key_message, home_question, simple_activity, individual_note, status, sent_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'SENT', ?, ?)
          ON CONFLICT(meeting_id, child_id) DO UPDATE SET
            theme_title = excluded.theme_title,
            key_message = excluded.key_message,
            home_question = excluded.home_question,
            simple_activity = excluded.simple_activity,
            status = 'SENT',
            sent_at = COALESCE(parent_reports.sent_at, excluded.sent_at)`,
        ).run(
          newId('rpt'),
          meeting.id,
          st.child_id,
          meeting.class_id,
          req.user!.id,
          st.att_status,
          meeting.topic_title || parsed.data.taught_material.slice(0, 80),
          parsed.data.parent_summary, // strictly parent_summary ONLY!
          parsed.data.home_question,
          parsed.data.simple_activity,
          now,
          now,
        );
        generatedReports += 1;
        notifyChildVerifiedGuardians(db, {
          churchId: meeting.church_id,
          childId: st.child_id,
          type: 'WEEKLY_REPORT_SENT',
          title: 'Laporan Mingguan Tersedia',
          body: `Ringkasan pertemuan "${meeting.topic_title || 'Sekolah Minggu'}" sudah dapat dibaca dan ditanggapi.`,
          linkPath: '/parent/children',
        });
      }
    }
  });
  tx();

  logAudit(db, {
    churchId: req.user!.churchId,
    actorUserId: req.user!.id,
    actorRole: req.user!.roleNames[0] || '',
    action: 'CLASS_JOURNAL_SAVED',
    targetType: 'meeting',
    targetId: meeting.id,
    metadata: { autoCreateReports: parsed.data.auto_create_reports, generatedReports },
    ipAddress: req.ip || '',
  });

  res.status(201).json({ ok: true, generatedReports });
});

// --- SPIRITUAL GROWTH NARRATIVE OBSERVATIONS (ZERO numeric scores / rankings!) ---
// CHECKIN_STAFF strictly receives 403!
learningRouter.get('/children/:childId/observations', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const childId = req.params.childId;

  if (!canAccessChild(db, user, childId, 'DEVELOPMENT')) {
    res.status(403).json({ error: 'Anda tidak memiliki izin membaca catatan perkembangan anak ini.' });
    return;
  }

  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  const isParentOnly = !isStaff && isVerifiedGuardian(db, user.id, childId);

  let sql = `
    SELECT go.*, oa.label AS area_label, u.full_name AS author_name, cl.name AS class_name
    FROM growth_observations go
    LEFT JOIN observation_areas oa ON oa.area_key = go.area_key AND oa.church_id = ?
    LEFT JOIN users u ON u.id = go.author_user_id
    LEFT JOIN classes cl ON cl.id = go.class_id
    WHERE go.child_id = ?
  `;
  const params: string[] = [user.churchId, childId];

  // CRITICAL: INTERNAL notes MUST NEVER leak to parent portal!
  if (isParentOnly) {
    sql += ` AND (go.visibility = 'SHARED' OR go.author_source = 'PARENT')`;
  }

  sql += ` ORDER BY go.observation_date DESC, go.created_at DESC`;
  const observations = db.prepare(sql).all(...params);
  res.json({ observations });
});

learningRouter.post('/children/:childId/observations', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const childId = req.params.childId;

  if (!canAccessChild(db, user, childId, 'DEVELOPMENT')) {
    res.status(403).json({ error: 'Anda tidak memiliki izin menambahkan catatan perkembangan anak ini.' });
    return;
  }

  const schema = z.object({
    area_key: z.string().trim().min(2).max(40),
    observation_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(todayJakarta()),
    context: z.string().trim().min(3, 'Konteks pengamatan wajib diisi.').max(240),
    concrete_behavior: z.string().trim().min(5, 'Tuliskan perilaku atau perkataan konkret yang teramati.').max(1000),
    next_step: z.string().trim().max(500).default(''),
    visibility: z.enum(['INTERNAL', 'SHARED']).default('INTERNAL'),
    class_id: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data pengamatan tidak valid.' });
    return;
  }

  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  const authorSource = isStaff ? 'TEACHER' : 'PARENT';
  const visibility = isStaff ? parsed.data.visibility : 'SHARED';
  const now = nowIso();
  const id = newId('obs');

  db.prepare(
    `INSERT INTO growth_observations (
      id, child_id, class_id, author_user_id, author_source, observation_date, area_key,
      context, concrete_behavior, next_step, visibility, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    childId,
    parsed.data.class_id || null,
    user.id,
    authorSource,
    parsed.data.observation_date,
    parsed.data.area_key,
    parsed.data.context,
    parsed.data.concrete_behavior,
    parsed.data.next_step,
    visibility,
    now,
    now,
  );

  if (authorSource === 'TEACHER' && visibility === 'SHARED') {
    notifyChildVerifiedGuardians(db, {
      churchId: user.churchId,
      childId,
      type: 'OBSERVATION_SHARED',
      title: 'Catatan Perkembangan Baru',
      body: 'Guru membagikan pengamatan positif baru tentang perjalanan bertumbuh anak Anda.',
      linkPath: '/parent/children',
    });
  } else if (authorSource === 'PARENT') {
    const enroll = db
      .prepare(`SELECT class_id FROM class_enrollments WHERE child_id = ? AND status = 'ACTIVE' LIMIT 1`)
      .get(childId) as { class_id: string } | undefined;
    if (enroll) {
      notifyClassTeachers(db, {
        churchId: user.churchId,
        classId: enroll.class_id,
        type: 'HOME_OBSERVATION',
        title: 'Pengamatan dari Rumah',
        body: 'Orang tua membagikan pengamatan dari rumah untuk melengkapi pendampingan anak.',
        linkPath: '/teacher/classes',
      });
    }
  }

  res.status(201).json({ id, author_source: authorSource, visibility });
});

// --- PARENT WEEKLY REPORTS & RESPONSES ---
learningRouter.get('/children/:childId/reports', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.user!;
  const childId = req.params.childId;

  if (!canAccessChild(db, user, childId, 'DEVELOPMENT')) {
    res.status(403).json({ error: 'Anda tidak memiliki izin membaca laporan anak ini.' });
    return;
  }

  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  let sql = `
    SELECT pr.*, m.meeting_date, m.service_time, cl.name AS class_name, u.full_name AS author_name
    FROM parent_reports pr
    JOIN meetings m ON m.id = pr.meeting_id
    JOIN classes cl ON cl.id = pr.class_id
    LEFT JOIN users u ON u.id = pr.author_user_id
    WHERE pr.child_id = ?
  `;
  if (!isStaff) {
    sql += ` AND pr.status = 'SENT'`;
  }
  sql += ` ORDER BY m.meeting_date DESC, pr.created_at DESC`;

  const reports = (db.prepare(sql).all(childId) as Array<Record<string, unknown> & { id: string }>).map((r) => ({
    ...r,
    responses: db
      .prepare(
        `SELECT rr.*, u.full_name AS author_name
         FROM report_responses rr
         LEFT JOIN users u ON u.id = rr.author_user_id
         WHERE rr.report_id = ?
         ORDER BY rr.created_at ASC`,
      )
      .all(r.id),
  }));

  res.json({ reports });
});

learningRouter.post('/reports', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), (req, res) => {
  const schema = z.object({
    meeting_id: z.string().min(1),
    child_id: z.string().min(1),
    theme_title: z.string().trim().min(2).max(160),
    key_message: z.string().trim().min(5).max(1200),
    home_question: z.string().trim().max(400).default(''),
    simple_activity: z.string().trim().max(400).default(''),
    individual_note: z.string().trim().max(800).default(''),
    status: z.enum(['DRAFT', 'SENT']).default('SENT'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data laporan tidak valid.' });
    return;
  }

  const db = getDb();
  const meeting = db
    .prepare(`SELECT id, class_id, church_id FROM meetings WHERE id = ? AND church_id = ?`)
    .get(parsed.data.meeting_id, req.user!.churchId) as { id: string; class_id: string; church_id: string } | undefined;
  if (!meeting || !canAccessClass(db, req.user!, meeting.class_id, false)) {
    res.status(403).json({ error: 'Anda tidak bertugas pada kelas ini.' });
    return;
  }

  const att = db
    .prepare(`SELECT status FROM attendance_records WHERE meeting_id = ? AND child_id = ?`)
    .get(meeting.id, parsed.data.child_id) as { status: string } | undefined;

  const now = nowIso();
  const id = newId('rpt');
  db.prepare(
    `INSERT INTO parent_reports (
      id, meeting_id, child_id, class_id, author_user_id, attendance_status,
      theme_title, key_message, home_question, simple_activity, individual_note, status, sent_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(meeting_id, child_id) DO UPDATE SET
      theme_title = excluded.theme_title,
      key_message = excluded.key_message,
      home_question = excluded.home_question,
      simple_activity = excluded.simple_activity,
      individual_note = excluded.individual_note,
      status = excluded.status,
      sent_at = CASE WHEN excluded.status = 'SENT' THEN COALESCE(parent_reports.sent_at, excluded.sent_at) ELSE parent_reports.sent_at END`,
  ).run(
    id,
    meeting.id,
    parsed.data.child_id,
    meeting.class_id,
    req.user!.id,
    att?.status || 'NOT_ARRIVED',
    parsed.data.theme_title,
    parsed.data.key_message,
    parsed.data.home_question,
    parsed.data.simple_activity,
    parsed.data.individual_note,
    parsed.data.status,
    parsed.data.status === 'SENT' ? now : null,
    now,
  );

  if (parsed.data.status === 'SENT') {
    notifyChildVerifiedGuardians(db, {
      churchId: meeting.church_id,
      childId: parsed.data.child_id,
      type: 'WEEKLY_REPORT_SENT',
      title: 'Laporan Mingguan Anak',
      body: `Ada laporan mingguan baru: "${parsed.data.theme_title}".`,
      linkPath: '/parent/children',
    });
  }

  res.status(201).json({ ok: true });
});

learningRouter.post('/reports/:reportId/responses', requireAuth, (req, res) => {
  const db = getDb();
  const report = db
    .prepare(`SELECT id, child_id, class_id FROM parent_reports WHERE id = ?`)
    .get(req.params.reportId) as { id: string; child_id: string; class_id: string } | undefined;
  if (!report) {
    res.status(404).json({ error: 'Laporan tidak ditemukan.' });
    return;
  }
  if (!canAccessChild(db, req.user!, report.child_id, 'DEVELOPMENT')) {
    res.status(403).json({ error: 'Anda tidak memiliki izin menanggapi laporan ini.' });
    return;
  }

  const schema = z.object({
    response_type: z.enum(['COMMENT', 'HOME_OBSERVATION', 'QUESTION', 'FOLLOWUP_REQUEST', 'PRAYER_REQUEST']).default('COMMENT'),
    content: z.string().trim().min(2, 'Isi tanggapan tidak boleh kosong.').max(1200),
    prayer_visibility: z
      .enum(['ASSIGNED_TEACHERS', 'TEACHERS_AND_COORDINATOR', 'PRIVATE_PASTORAL'])
      .default('ASSIGNED_TEACHERS'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Tanggapan tidak valid.' });
    return;
  }

  const id = newId('rsp');
  db.prepare(
    `INSERT INTO report_responses (id, report_id, child_id, author_user_id, response_type, content, prayer_visibility, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, report.id, report.child_id, req.user!.id, parsed.data.response_type, parsed.data.content, parsed.data.prayer_visibility, nowIso());

  notifyClassTeachers(db, {
    churchId: req.user!.churchId,
    classId: report.class_id,
    type: 'REPORT_RESPONSE',
    title: 'Tanggapan Orang Tua Baru',
    body: parsed.data.response_type === 'PRAYER_REQUEST'
      ? 'Orang tua mengirimkan pokok doa melalui laporan mingguan.'
      : 'Orang tua menanggapi laporan mingguan kelas Anda.',
    linkPath: '/teacher/messages',
  });

  res.status(201).json({ id });
});
