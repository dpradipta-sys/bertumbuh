import { Hono } from 'hono';
import { z } from 'zod';
import type { AppVars, Env } from '../types.js';
import { newId } from '../lib/crypto.js';
import { notifyChildVerifiedGuardians, notifyClassTeachers, qAll, qOne, qRun } from '../lib/db.js';
import { nowIso, todayJakarta } from '../lib/time.js';
import { canAccessChild, canAccessClass, hasRole, isVerifiedGuardian, requireAuth, requireRoles } from '../lib/auth.js';

export const learningHomeApp = new Hono<{ Bindings: Env; Variables: AppVars }>();

// --- CURRICULA ---
learningHomeApp.get('/curricula', requireAuth, async (c) => {
  const user = c.get('user');
  const rows = await qAll<Record<string, unknown> & { approval_status: string; discussion_questions_json: string }>(
    c.env.DB,
    `SELECT cur.*, ag.name AS age_group_name, l.name AS location_name, u.full_name AS author_name
     FROM curricula cur LEFT JOIN age_groups ag ON ag.id = cur.age_group_id LEFT JOIN locations l ON l.id = cur.location_id LEFT JOIN users u ON u.id = cur.created_by_user_id
     WHERE cur.church_id = ? ORDER BY cur.month_label DESC, cur.created_at DESC`,
    user.churchId,
  );
  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  return c.json({ curricula: rows.filter((r) => isStaff || r.approval_status === 'PUBLISHED').map((r) => ({ ...r, discussion_questions: JSON.parse(r.discussion_questions_json || '[]') })) });
});

learningHomeApp.post('/curricula', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  const parsed = z.object({ month_label: z.string().min(3), title: z.string().min(3), bible_reference: z.string().min(3), learning_objective: z.string().default(''), teaching_summary: z.string().default(''), home_activity: z.string().default(''), approval_status: z.enum(['DRAFT', 'REVIEW']).default('DRAFT') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data kurikulum tidak valid.' }, 400);
  const id = newId('cur');
  const now = nowIso();
  await qRun(c.env.DB, `INSERT INTO curricula (id, church_id, month_label, title, learning_objective, bible_reference, teaching_summary, home_activity, approval_status, created_by_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, c.get('user').churchId, parsed.data.month_label, parsed.data.title, parsed.data.learning_objective, parsed.data.bible_reference, parsed.data.teaching_summary, parsed.data.home_activity, parsed.data.approval_status, c.get('user').id, now, now);
  return c.json({ id }, 201);
});

learningHomeApp.patch('/curricula/:id/status', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  const parsed = z.object({ approval_status: z.enum(['DRAFT', 'REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHED']) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Status tidak valid.' }, 400);
  await qRun(c.env.DB, `UPDATE curricula SET approval_status = ?, updated_at = ? WHERE id = ? AND church_id = ?`, parsed.data.approval_status, nowIso(), c.req.param('id'), c.get('user').churchId);
  return c.json({ ok: true });
});

// --- JOURNALS ---
learningHomeApp.get('/journals', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const rows = await qAll<Record<string, unknown> & { class_id: string }>(
    db,
    `SELECT cj.*, m.meeting_date, m.service_time, m.topic_title, cl.name AS class_name, u.full_name AS author_name
     FROM class_journals cj JOIN meetings m ON m.id = cj.meeting_id JOIN classes cl ON cl.id = cj.class_id LEFT JOIN users u ON u.id = cj.author_user_id
     WHERE cl.church_id = ? ORDER BY m.meeting_date DESC`,
    user.churchId,
  );
  const visible = [];
  for (const r of rows) if (await canAccessClass(db, user, r.class_id, false)) visible.push(r);
  return c.json({ journals: visible });
});

learningHomeApp.post('/journals', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), async (c) => {
  const parsed = z.object({ meeting_id: z.string(), taught_material: z.string().min(3), activities_done: z.string().default(''), class_response: z.string().default(''), parent_summary: z.string().min(5), internal_followup_notes: z.string().default(''), auto_create_reports: z.boolean().default(false), home_question: z.string().default(''), simple_activity: z.string().default('') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data jurnal tidak valid.' }, 400);
  const db = c.env.DB;
  const user = c.get('user');
  const meeting = await qOne<{ id: string; class_id: string; church_id: string; topic_title: string }>(db, `SELECT id, class_id, church_id, topic_title FROM meetings WHERE id = ? AND church_id = ?`, parsed.data.meeting_id, user.churchId);
  if (!meeting || !(await canAccessClass(db, user, meeting.class_id, false))) return c.json({ error: 'Tidak bertugas di kelas ini.' }, 403);
  const now = nowIso();
  await qRun(
    db,
    `INSERT INTO class_journals (id, meeting_id, class_id, author_user_id, taught_material, activities_done, class_response, parent_summary, internal_followup_notes, submitted_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(meeting_id) DO UPDATE SET taught_material = excluded.taught_material, activities_done = excluded.activities_done, class_response = excluded.class_response, parent_summary = excluded.parent_summary, internal_followup_notes = excluded.internal_followup_notes, updated_at = excluded.updated_at`,
    newId('jrn'), meeting.id, meeting.class_id, user.id, parsed.data.taught_material, parsed.data.activities_done, parsed.data.class_response, parsed.data.parent_summary, parsed.data.internal_followup_notes, now, now,
  );
  let generatedReports = 0;
  if (parsed.data.auto_create_reports) {
    const enrolled = await qAll<{ child_id: string; att_status: string }>(
      db,
      `SELECT ce.child_id, COALESCE(ar.status, 'NOT_ARRIVED') AS att_status FROM class_enrollments ce LEFT JOIN attendance_records ar ON ar.meeting_id = ? AND ar.child_id = ce.child_id WHERE ce.class_id = ? AND ce.status = 'ACTIVE'`,
      meeting.id, meeting.class_id,
    );
    for (const st of enrolled) {
      await qRun(
        db,
        `INSERT INTO parent_reports (id, meeting_id, child_id, class_id, author_user_id, attendance_status, theme_title, key_message, home_question, simple_activity, individual_note, status, sent_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'SENT', ?, ?)
         ON CONFLICT(meeting_id, child_id) DO UPDATE SET key_message = excluded.key_message, home_question = excluded.home_question, simple_activity = excluded.simple_activity, status = 'SENT'`,
        newId('rpt'), meeting.id, st.child_id, meeting.class_id, user.id, st.att_status, meeting.topic_title || parsed.data.taught_material.slice(0, 80), parsed.data.parent_summary, parsed.data.home_question, parsed.data.simple_activity, now, now,
      );
      generatedReports += 1;
      await notifyChildVerifiedGuardians(db, { churchId: meeting.church_id, childId: st.child_id, type: 'WEEKLY_REPORT_SENT', title: 'Laporan Mingguan Tersedia', body: `Ringkasan pertemuan sudah dapat dibaca.`, linkPath: '/parent/children' });
    }
  }
  return c.json({ ok: true, generatedReports }, 201);
});

// --- OBSERVATIONS ---
learningHomeApp.get('/children/:childId/observations', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const childId = c.req.param('childId')!;
  if (!(await canAccessChild(db, user, childId, 'DEVELOPMENT'))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  const extra = isStaff ? '' : `AND (go.visibility = 'SHARED' OR go.author_source = 'PARENT')`;
  const observations = await qAll(
    db,
    `SELECT go.*, oa.label AS area_label, u.full_name AS author_name, cl.name AS class_name
     FROM growth_observations go LEFT JOIN observation_areas oa ON oa.area_key = go.area_key AND oa.church_id = ?
     LEFT JOIN users u ON u.id = go.author_user_id LEFT JOIN classes cl ON cl.id = go.class_id
     WHERE go.child_id = ? ${extra} ORDER BY go.observation_date DESC, go.created_at DESC`,
    user.churchId, childId,
  );
  return c.json({ observations });
});

learningHomeApp.post('/children/:childId/observations', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const childId = c.req.param('childId')!;
  if (!(await canAccessChild(db, user, childId, 'DEVELOPMENT'))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  const parsed = z.object({ area_key: z.string(), observation_date: z.string().default(todayJakarta(c.env.APP_TIMEZONE)), context: z.string().min(3), concrete_behavior: z.string().min(5), next_step: z.string().default(''), visibility: z.enum(['INTERNAL', 'SHARED']).default('INTERNAL'), class_id: z.string().nullable().optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data pengamatan tidak valid.' }, 400);
  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  const source = isStaff ? 'TEACHER' : 'PARENT';
  const vis = isStaff ? parsed.data.visibility : 'SHARED';
  const id = newId('obs');
  const now = nowIso();
  await qRun(db, `INSERT INTO growth_observations (id, child_id, class_id, author_user_id, author_source, observation_date, area_key, context, concrete_behavior, next_step, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, childId, parsed.data.class_id || null, user.id, source, parsed.data.observation_date, parsed.data.area_key, parsed.data.context, parsed.data.concrete_behavior, parsed.data.next_step, vis, now, now);
  return c.json({ id, author_source: source, visibility: vis }, 201);
});

// --- REPORTS ---
learningHomeApp.get('/children/:childId/reports', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const childId = c.req.param('childId')!;
  if (!(await canAccessChild(db, user, childId, 'DEVELOPMENT'))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  const rows = await qAll<Record<string, unknown> & { id: string }>(
    db,
    `SELECT pr.*, m.meeting_date, m.service_time, cl.name AS class_name, u.full_name AS author_name
     FROM parent_reports pr JOIN meetings m ON m.id = pr.meeting_id JOIN classes cl ON cl.id = pr.class_id LEFT JOIN users u ON u.id = pr.author_user_id
     WHERE pr.child_id = ? ${isStaff ? '' : "AND pr.status = 'SENT'"} ORDER BY m.meeting_date DESC`,
    childId,
  );
  const reports = await Promise.all(
    rows.map(async (r) => ({ ...r, responses: await qAll(db, `SELECT rr.*, u.full_name AS author_name FROM report_responses rr LEFT JOIN users u ON u.id = rr.author_user_id WHERE rr.report_id = ? ORDER BY rr.created_at ASC`, r.id) })),
  );
  return c.json({ reports });
});

learningHomeApp.post('/reports/:reportId/responses', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const report = await qOne<{ id: string; child_id: string; class_id: string }>(db, `SELECT id, child_id, class_id FROM parent_reports WHERE id = ?`, c.req.param('reportId'));
  if (!report || !(await canAccessChild(db, user, report.child_id, 'DEVELOPMENT'))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  const parsed = z.object({ response_type: z.enum(['COMMENT', 'HOME_OBSERVATION', 'QUESTION', 'FOLLOWUP_REQUEST', 'PRAYER_REQUEST']).default('COMMENT'), content: z.string().min(2), prayer_visibility: z.enum(['ASSIGNED_TEACHERS', 'TEACHERS_AND_COORDINATOR', 'PRIVATE_PASTORAL']).default('ASSIGNED_TEACHERS') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Tanggapan tidak valid.' }, 400);
  const id = newId('rsp');
  await qRun(db, `INSERT INTO report_responses (id, report_id, child_id, author_user_id, response_type, content, prayer_visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, report.id, report.child_id, user.id, parsed.data.response_type, parsed.data.content, parsed.data.prayer_visibility, nowIso());
  await notifyClassTeachers(db, { churchId: user.churchId, classId: report.class_id, type: 'REPORT_RESPONSE', title: 'Tanggapan Orang Tua Baru', body: 'Ada tanggapan baru pada laporan mingguan.', linkPath: '/messages' });
  return c.json({ id }, 201);
});

// --- MESSAGING ---
learningHomeApp.get('/conversations', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  if (hasRole(user, 'CHECKIN_STAFF') && !hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER', 'PARENT')) return c.json({ error: 'Petugas check-in tidak dapat mengakses percakapan.' }, 403);
  const all = await qAll<Record<string, unknown> & { id: string; child_id: string; class_id: string | null }>(
    db,
    `SELECT cv.*, c.full_name AS child_name, c.nickname AS child_nickname, cl.name AS class_name, u.full_name AS assigned_teacher_name
     FROM conversations cv JOIN children c ON c.id = cv.child_id LEFT JOIN classes cl ON cl.id = cv.class_id LEFT JOIN users u ON u.id = cv.assigned_teacher_id
     WHERE cv.church_id = ? ORDER BY cv.last_message_at DESC`,
    user.churchId,
  );
  const visible = [];
  for (const cv of all) {
    if (hasRole(user, 'ADMIN') || (hasRole(user, 'COORDINATOR') && cv.class_id && (await canAccessClass(db, user, cv.class_id, false))) || (hasRole(user, 'TEACHER') && cv.class_id && user.assignedClassIds.includes(cv.class_id)) || (hasRole(user, 'PARENT') && (await isVerifiedGuardian(db, user.id, cv.child_id)))) {
      visible.push(cv);
    }
  }
  return c.json({ conversations: visible });
});

learningHomeApp.get('/conversations/:id', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const cv = await qOne<Record<string, unknown> & { id: string; child_id: string; class_id: string | null }>(db, `SELECT cv.*, c.nickname AS child_nickname, cl.name AS class_name FROM conversations cv JOIN children c ON c.id = cv.child_id LEFT JOIN classes cl ON cl.id = cv.class_id WHERE cv.id = ? AND cv.church_id = ?`, c.req.param('id'), user.churchId);
  if (!cv) return c.json({ error: 'Tidak ditemukan.' }, 404);
  const allowed = hasRole(user, 'ADMIN') || (hasRole(user, 'COORDINATOR') && cv.class_id && (await canAccessClass(db, user, cv.class_id, false))) || (hasRole(user, 'TEACHER') && cv.class_id && user.assignedClassIds.includes(cv.class_id)) || (hasRole(user, 'PARENT') && (await isVerifiedGuardian(db, user.id, cv.child_id)));
  if (!allowed) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  const messages = await qAll(db, `SELECT m.*, u.full_name AS sender_name FROM messages m LEFT JOIN users u ON u.id = m.sender_user_id WHERE m.conversation_id = ? ${isStaff ? '' : "AND m.visibility = 'FAMILY_AND_ASSIGNED'"} ORDER BY m.created_at ASC`, cv.id);
  const serviceInfo = await qOne(db, `SELECT service_hours, response_estimate, urgent_contact_name, urgent_contact_phone FROM churches WHERE id = ?`, user.churchId);
  return c.json({ conversation: cv, messages, serviceInfo });
});

learningHomeApp.post('/conversations', requireAuth, async (c) => {
  const parsed = z.object({ child_id: z.string(), subject: z.string().min(3), body: z.string().min(2), message_kind: z.enum(['TEXT', 'PRAYER_REQUEST', 'FOLLOWUP']).default('TEXT') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data percakapan tidak valid.' }, 400);
  const db = c.env.DB;
  const user = c.get('user');
  if (!(await canAccessChild(db, user, parsed.data.child_id, 'DEVELOPMENT'))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  const enr = await qOne<{ class_id: string }>(db, `SELECT class_id FROM class_enrollments WHERE child_id = ? AND status = 'ACTIVE' LIMIT 1`, parsed.data.child_id);
  const lead = enr ? await qOne<{ user_id: string }>(db, `SELECT user_id FROM class_teachers WHERE class_id = ? AND active = 1 LIMIT 1`, enr.class_id) : null;
  const id = newId('cnv');
  const now = nowIso();
  const role = hasRole(user, 'ADMIN') ? 'ADMIN' : hasRole(user, 'COORDINATOR') ? 'COORDINATOR' : hasRole(user, 'TEACHER') ? 'TEACHER' : 'PARENT';
  await db.batch([
    db.prepare(`INSERT INTO conversations (id, church_id, child_id, class_id, subject, status, assigned_teacher_id, last_message_at, created_at) VALUES (?, ?, ?, ?, ?, 'UNREAD', ?, ?, ?)`).bind(id, user.churchId, parsed.data.child_id, enr?.class_id ?? null, parsed.data.subject, lead?.user_id ?? null, now, now),
    db.prepare(`INSERT INTO messages (id, conversation_id, sender_user_id, sender_role, body, message_kind, visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, 'FAMILY_AND_ASSIGNED', ?)`).bind(newId('msg'), id, user.id, role, parsed.data.body, parsed.data.message_kind, now),
  ]);
  return c.json({ id }, 201);
});

learningHomeApp.post('/conversations/:id/messages', requireAuth, async (c) => {
  const parsed = z.object({ body: z.string().min(1), message_kind: z.enum(['TEXT', 'PRAYER_REQUEST', 'FOLLOWUP']).default('TEXT'), visibility: z.enum(['FAMILY_AND_ASSIGNED', 'INTERNAL_ONLY']).default('FAMILY_AND_ASSIGNED') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Pesan kosong.' }, 400);
  const db = c.env.DB;
  const user = c.get('user');
  const cv = await qOne<{ id: string; child_id: string; class_id: string | null }>(db, `SELECT id, child_id, class_id FROM conversations WHERE id = ? AND church_id = ?`, c.req.param('id'), user.churchId);
  if (!cv) return c.json({ error: 'Tidak ditemukan.' }, 404);
  const isStaff = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER');
  const vis = isStaff ? parsed.data.visibility : 'FAMILY_AND_ASSIGNED';
  const role = hasRole(user, 'ADMIN') ? 'ADMIN' : hasRole(user, 'COORDINATOR') ? 'COORDINATOR' : hasRole(user, 'TEACHER') ? 'TEACHER' : 'PARENT';
  const now = nowIso();
  const id = newId('msg');
  await db.batch([
    db.prepare(`INSERT INTO messages (id, conversation_id, sender_user_id, sender_role, body, message_kind, visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, cv.id, user.id, role, parsed.data.body, parsed.data.message_kind, vis, now),
    db.prepare(`UPDATE conversations SET last_message_at = ?, status = ? WHERE id = ?`).bind(now, role === 'PARENT' ? 'UNREAD' : 'READ', cv.id),
  ]);
  return c.json({ id }, 201);
});

learningHomeApp.patch('/conversations/:id', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), async (c) => {
  const parsed = z.object({ status: z.enum(['UNREAD', 'READ', 'NEEDS_FOLLOWUP']).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data tidak valid.' }, 400);
  if (parsed.data.status) await qRun(c.env.DB, `UPDATE conversations SET status = ? WHERE id = ?`, parsed.data.status, c.req.param('id'));
  return c.json({ ok: true });
});

learningHomeApp.get('/announcements', requireAuth, async (c) => {
  const announcements = await qAll(c.env.DB, `SELECT a.*, u.full_name AS author_name FROM announcements a LEFT JOIN users u ON u.id = a.created_by_user_id WHERE a.church_id = ? ORDER BY a.published_at DESC LIMIT 20`, c.get('user').churchId);
  return c.json({ announcements });
});

learningHomeApp.post('/announcements', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  const parsed = z.object({ title: z.string().min(3), body: z.string().min(5), audience: z.enum(['ALL', 'PARENTS', 'TEACHERS']).default('ALL') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Pengumuman tidak valid.' }, 400);
  const id = newId('ann');
  await qRun(c.env.DB, `INSERT INTO announcements (id, church_id, title, body, audience, published_at, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)`, id, c.get('user').churchId, parsed.data.title, parsed.data.body, parsed.data.audience, nowIso(), c.get('user').id);
  return c.json({ id }, 201);
});

// --- DEVOTIONALS ---
learningHomeApp.get('/devotionals', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const includeAll = hasRole(user, 'ADMIN', 'COORDINATOR', 'TEACHER') && c.req.query('scope') === 'manage';
  const rows = await qAll<Record<string, unknown> & { id: string }>(
    db,
    `SELECT d.*, ag.name AS age_group_name FROM devotionals d LEFT JOIN age_groups ag ON ag.id = d.age_group_id WHERE d.church_id = ? ${includeAll ? '' : "AND d.status = 'PUBLISHED'"} ORDER BY COALESCE(d.publish_date, d.created_at) DESC`,
    user.churchId,
  );
  const myChildren = hasRole(user, 'PARENT')
    ? await qAll<{ id: string }>(db, `SELECT DISTINCT c.id FROM child_guardians cg JOIN children c ON c.id = cg.child_id WHERE cg.user_id = ? AND cg.status = 'VERIFIED'`, user.id)
    : [];
  const devotionals = await Promise.all(
    rows.map(async (d) => ({
      ...d,
      familyResponses: myChildren.length > 0
        ? await qAll(db, `SELECT dr.child_id, c.nickname, dr.completed_together, dr.reflection_note, dr.completed_at FROM devotional_responses dr JOIN children c ON c.id = dr.child_id WHERE dr.devotional_id = ? AND dr.child_id IN (${myChildren.map(() => '?').join(',')})`, d.id, ...myChildren.map((x) => x.id))
        : [],
    })),
  );
  return c.json({ devotionals });
});

learningHomeApp.post('/devotionals', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), async (c) => {
  const parsed = z.object({ title: z.string().min(3), bible_reference: z.string().min(3), short_reading: z.string().min(10), conversation_question: z.string().min(5), simple_action: z.string().min(5), short_prayer: z.string().min(5), approach_type: z.enum(['YOUNG_CHILD', 'OLDER_CHILD']).default('YOUNG_CHILD'), activity_category: z.enum(['GRATITUDE', 'PRAY_FAMILY', 'HELP_SOMEONE', 'DRAW_STORY', 'MEMORIZE_VERSE', 'ACT_OF_LOVE']).default('GRATITUDE'), status: z.enum(['DRAFT', 'REVIEW']).default('DRAFT') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Data renungan tidak valid.' }, 400);
  const id = newId('dev');
  const now = nowIso();
  await qRun(c.env.DB, `INSERT INTO devotionals (id, church_id, title, bible_reference, licensed_scripture_text, short_reading, conversation_question, simple_action, short_prayer, approach_type, activity_category, status, created_by_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, c.get('user').churchId, parsed.data.title, parsed.data.bible_reference, parsed.data.short_reading, parsed.data.conversation_question, parsed.data.simple_action, parsed.data.short_prayer, parsed.data.approach_type, parsed.data.activity_category, parsed.data.status, c.get('user').id, now, now);
  return c.json({ id, status: parsed.data.status }, 201);
});

learningHomeApp.patch('/devotionals/:id/status', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  const parsed = z.object({ status: z.enum(['DRAFT', 'REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHED']) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Status tidak valid.' }, 400);
  const today = todayJakarta(c.env.APP_TIMEZONE);
  await qRun(c.env.DB, `UPDATE devotionals SET status = ?, publish_date = CASE WHEN ? = 'PUBLISHED' THEN COALESCE(publish_date, ?) ELSE publish_date END, updated_at = ? WHERE id = ? AND church_id = ?`, parsed.data.status, parsed.data.status, today, nowIso(), c.req.param('id'), c.get('user').churchId);
  return c.json({ ok: true, status: parsed.data.status });
});

learningHomeApp.post('/devotionals/:id/complete', requireAuth, async (c) => {
  const parsed = z.object({ child_id: z.string(), reflection_note: z.string().default('') }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Pilih anak.' }, 400);
  const db = c.env.DB;
  const user = c.get('user');
  if (!hasRole(user, 'ADMIN') && !(await isVerifiedGuardian(db, user.id, parsed.data.child_id))) return c.json({ error: 'Tidak memiliki izin.' }, 403);
  await qRun(db, `INSERT INTO devotional_responses (id, devotional_id, child_id, parent_user_id, completed_together, reflection_note, completed_at) VALUES (?, ?, ?, ?, 1, ?, ?) ON CONFLICT(devotional_id, child_id) DO UPDATE SET reflection_note = excluded.reflection_note, completed_at = excluded.completed_at`, newId('dvr'), c.req.param('id'), parsed.data.child_id, user.id, parsed.data.reflection_note, nowIso());
  return c.json({ ok: true, completedTogether: true });
});

// --- NOTIFICATIONS & DATA REQUESTS ---
learningHomeApp.get('/notifications', requireAuth, async (c) => {
  return c.json({ notifications: await qAll(c.env.DB, `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`, c.get('user').id) });
});
learningHomeApp.post('/notifications/read-all', requireAuth, async (c) => {
  await qRun(c.env.DB, `UPDATE notifications SET is_read = 1 WHERE user_id = ?`, c.get('user').id);
  return c.json({ ok: true });
});
learningHomeApp.get('/data-requests', requireAuth, async (c) => {
  const user = c.get('user');
  const rows = hasRole(user, 'ADMIN')
    ? await qAll(c.env.DB, `SELECT dr.*, u.full_name AS requester_name FROM data_requests dr LEFT JOIN users u ON u.id = dr.requested_by_user_id WHERE dr.church_id = ? ORDER BY dr.created_at DESC`, user.churchId)
    : await qAll(c.env.DB, `SELECT * FROM data_requests WHERE requested_by_user_id = ? ORDER BY created_at DESC`, user.id);
  return c.json({ requests: rows });
});
learningHomeApp.post('/data-requests', requireAuth, async (c) => {
  const parsed = z.object({ request_type: z.enum(['CORRECTION', 'DELETION', 'EXPORT']), details: z.string().min(5) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Permintaan tidak valid.' }, 400);
  const id = newId('dreq');
  const now = nowIso();
  await qRun(c.env.DB, `INSERT INTO data_requests (id, church_id, requested_by_user_id, request_type, details, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?)`, id, c.get('user').churchId, c.get('user').id, parsed.data.request_type, parsed.data.details, now, now);
  return c.json({ id }, 201);
});

// --- DASHBOARDS ---
learningHomeApp.get('/dashboard/admin', requireAuth, requireRoles('ADMIN', 'COORDINATOR'), async (c) => {
  const db = c.env.DB;
  const churchId = c.get('user').churchId;
  const activeByLocation = await qAll(db, `SELECT l.id, l.name, COUNT(DISTINCT c.id) AS active_children FROM locations l LEFT JOIN children c ON c.primary_location_id = l.id AND c.status = 'ACTIVE' WHERE l.church_id = ? GROUP BY l.id, l.name`, churchId);
  const activeByClass = await qAll(db, `SELECT cl.id, cl.name, l.name AS location_name, ag.name AS age_group_name, COUNT(DISTINCT ce.child_id) AS active_children, (SELECT COUNT(*) FROM class_teachers ct WHERE ct.class_id = cl.id AND ct.active = 1) AS teacher_count FROM classes cl JOIN locations l ON l.id = cl.location_id JOIN age_groups ag ON ag.id = cl.age_group_id LEFT JOIN class_enrollments ce ON ce.class_id = cl.id AND ce.status = 'ACTIVE' WHERE cl.church_id = ? AND cl.active = 1 GROUP BY cl.id`, churchId);
  const attendanceTrend = (await qAll(db, `SELECT m.meeting_date, SUM(CASE WHEN ar.status IN ('PRESENT','CHECKED_OUT') THEN 1 ELSE 0 END) AS present_count, SUM(CASE WHEN ar.status = 'ABSENT' THEN 1 ELSE 0 END) AS absent_count, SUM(CASE WHEN ar.status = 'EXCUSED' THEN 1 ELSE 0 END) AS excused_count FROM meetings m LEFT JOIN attendance_records ar ON ar.meeting_id = m.id WHERE m.church_id = ? GROUP BY m.meeting_date ORDER BY m.meeting_date DESC LIMIT 6`, churchId)).reverse();
  return c.json({
    summary: {
      activeByLocation,
      activeByClass,
      attendanceTrend,
      pendingRegistrations: (await qOne<{ cnt: number }>(db, `SELECT COUNT(*) AS cnt FROM children WHERE church_id = ? AND status = 'PENDING_VERIFICATION'`, churchId))?.cnt ?? 0,
      pendingGuardians: (await qOne<{ cnt: number }>(db, `SELECT COUNT(*) AS cnt FROM child_guardians cg JOIN children c ON c.id = cg.child_id WHERE c.church_id = ? AND cg.status = 'PENDING_VERIFICATION'`, churchId))?.cnt ?? 0,
      newChildren30d: (await qOne<{ cnt: number }>(db, `SELECT COUNT(*) AS cnt FROM children WHERE church_id = ? AND status IN ('ACTIVE','PENDING_VERIFICATION')`, churchId))?.cnt ?? 0,
      openFollowups: (await qOne<{ cnt: number }>(db, `SELECT COUNT(*) AS cnt FROM followup_flags WHERE church_id = ? AND status IN ('OPEN','IN_PROGRESS')`, churchId))?.cnt ?? 0,
      unfilledJournals: (await qOne<{ cnt: number }>(db, `SELECT COUNT(*) AS cnt FROM meetings m WHERE m.church_id = ? AND m.meeting_date <= ? AND NOT EXISTS (SELECT 1 FROM class_journals cj WHERE cj.meeting_id = m.id)`, churchId, todayJakarta(c.env.APP_TIMEZONE)))?.cnt ?? 0,
      waitingConversations: (await qOne<{ cnt: number }>(db, `SELECT COUNT(*) AS cnt FROM conversations WHERE church_id = ? AND status IN ('UNREAD','NEEDS_FOLLOWUP')`, churchId))?.cnt ?? 0,
      homeParticipationCount: (await qOne<{ cnt: number }>(db, `SELECT COUNT(*) AS cnt FROM devotional_responses dr JOIN devotionals d ON d.id = dr.devotional_id WHERE d.church_id = ?`, churchId))?.cnt ?? 0,
      pendingContentReview: (await qOne<{ cnt: number }>(db, `SELECT COUNT(*) AS cnt FROM devotionals WHERE church_id = ? AND status IN ('REVIEW','DRAFT')`, churchId))?.cnt ?? 0,
    },
  });
});

learningHomeApp.get('/dashboard/teacher', requireAuth, requireRoles('ADMIN', 'COORDINATOR', 'TEACHER'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const meetingsAll = await qAll<Record<string, unknown> & { class_id: string }>(db, `SELECT m.*, cl.name AS class_name, cl.room_name, l.name AS location_name, (SELECT CASE WHEN EXISTS (SELECT 1 FROM class_journals cj WHERE cj.meeting_id = m.id) THEN 1 ELSE 0 END) AS has_journal, (SELECT COUNT(*) FROM class_enrollments ce WHERE ce.class_id = m.class_id AND ce.status = 'ACTIVE') AS student_count, (SELECT COUNT(*) FROM attendance_records ar WHERE ar.meeting_id = m.id AND ar.status IN ('PRESENT','CHECKED_OUT')) AS present_count FROM meetings m JOIN classes cl ON cl.id = m.class_id JOIN locations l ON l.id = m.location_id WHERE m.church_id = ? ORDER BY m.meeting_date DESC LIMIT 12`, user.churchId);
  const upcomingMeetings = [];
  for (const m of meetingsAll) if (hasRole(user, 'ADMIN') || (await canAccessClass(db, user, m.class_id, false))) upcomingMeetings.push(m);
  const followupsAll = await qAll<Record<string, unknown> & { class_id: string }>(db, `SELECT ff.*, c.nickname AS child_nickname, c.full_name AS child_name, cl.name AS class_name FROM followup_flags ff JOIN children c ON c.id = ff.child_id JOIN classes cl ON cl.id = ff.class_id WHERE ff.church_id = ? AND ff.status IN ('OPEN','IN_PROGRESS')`, user.churchId);
  const followups = [];
  for (const f of followupsAll) if (hasRole(user, 'ADMIN') || (await canAccessClass(db, user, f.class_id, false))) followups.push(f);
  const unreadMessages = (await qAll<Record<string, unknown> & { class_id: string | null }>(db, `SELECT cv.id, cv.subject, cv.status, c.nickname AS child_nickname, cv.class_id FROM conversations cv JOIN children c ON c.id = cv.child_id WHERE cv.church_id = ? AND cv.status IN ('UNREAD','NEEDS_FOLLOWUP')`, user.churchId));
  const announcements = await qAll(db, `SELECT id, title, body, published_at FROM announcements WHERE church_id = ? AND audience IN ('ALL','TEACHERS') ORDER BY published_at DESC LIMIT 3`, user.churchId);
  return c.json({ upcomingMeetings, followups, unreadMessages, announcements });
});

learningHomeApp.get('/dashboard/parent', requireAuth, async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const children = await qAll<Record<string, unknown> & { id: string; class_id: string | null }>(
    db,
    `SELECT DISTINCT c.id, c.full_name, c.nickname, c.status, c.birth_date, c.allergies, cl.id AS class_id, cl.name AS class_name, cl.room_name, cl.service_time, l.name AS location_name, ag.approach_type
     FROM child_guardians cg JOIN children c ON c.id = cg.child_id LEFT JOIN class_enrollments ce ON ce.child_id = c.id AND ce.status = 'ACTIVE'
     LEFT JOIN classes cl ON cl.id = ce.class_id LEFT JOIN locations l ON l.id = c.primary_location_id LEFT JOIN age_groups ag ON ag.id = cl.age_group_id
     WHERE cg.user_id = ? AND cg.status = 'VERIFIED' AND c.status != 'MERGED' ORDER BY c.full_name ASC`,
    user.id,
  );
  const classIds = [...new Set(children.map((x) => x.class_id).filter((x): x is string => Boolean(x)))];
  const nextMeetings = classIds.length > 0 ? await qAll(db, `SELECT m.*, cl.name AS class_name, cl.room_name, l.name AS location_name FROM meetings m JOIN classes cl ON cl.id = m.class_id JOIN locations l ON l.id = m.location_id WHERE m.class_id IN (${classIds.map(() => '?').join(',')}) AND m.meeting_date >= ? ORDER BY m.meeting_date ASC LIMIT 5`, ...classIds, todayJakarta(c.env.APP_TIMEZONE)) : [];
  const childIds = children.map((x) => x.id);
  const latestReports = childIds.length > 0 ? await qAll(db, `SELECT pr.id, pr.child_id, c.nickname AS child_nickname, pr.theme_title, pr.key_message, pr.attendance_status, m.meeting_date, cl.name AS class_name FROM parent_reports pr JOIN children c ON c.id = pr.child_id JOIN meetings m ON m.id = pr.meeting_id JOIN classes cl ON cl.id = pr.class_id WHERE pr.child_id IN (${childIds.map(() => '?').join(',')}) AND pr.status = 'SENT' ORDER BY m.meeting_date DESC LIMIT 5`, ...childIds) : [];
  const todayDevotional = await qOne(db, `SELECT id, title, bible_reference, short_reading FROM devotionals WHERE church_id = ? AND status = 'PUBLISHED' ORDER BY COALESCE(publish_date, created_at) DESC LIMIT 1`, user.churchId);
  const unreadMessagesCount = childIds.length > 0 ? (await qOne<{ cnt: number }>(db, `SELECT COUNT(*) AS cnt FROM conversations WHERE child_id IN (${childIds.map(() => '?').join(',')}) AND status = 'UNREAD'`, ...childIds))?.cnt ?? 0 : 0;
  const announcements = await qAll(db, `SELECT id, title, body, published_at FROM announcements WHERE church_id = ? AND audience IN ('ALL','PARENTS') ORDER BY published_at DESC LIMIT 3`, user.churchId);
  const pendingInvites = await qAll(db, `SELECT cg.id, cg.relation, cg.status, cg.created_at FROM child_guardians cg WHERE (cg.user_id = ? OR lower(cg.invited_email) = ?) AND cg.status = 'PENDING_VERIFICATION'`, user.id, user.email.toLowerCase());
  return c.json({ children, nextMeetings, latestReports, todayDevotional, unreadMessagesCount, announcements, pendingInvites });
});
