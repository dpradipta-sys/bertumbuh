import type { Env } from '../types.js';
import { newId } from './crypto.js';
import { nowIso } from './time.js';

export async function qOne<T = Record<string, unknown>>(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<T | null> {
  const row = await db.prepare(sql).bind(...params).first<T>();
  return row ?? null;
}

export async function qAll<T = Record<string, unknown>>(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<T[]> {
  const res = await db.prepare(sql).bind(...params).all<T>();
  return res.results ?? [];
}

export async function qRun(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<D1Result> {
  return db.prepare(sql).bind(...params).run();
}

const FORBIDDEN_AUDIT_KEYS = new Set(['body', 'content', 'message', 'password', 'passwordHash', 'token', 'phone', 'email']);

export async function logAudit(
  db: D1Database,
  input: {
    churchId: string;
    actorUserId?: string | null;
    actorRole?: string;
    action: string;
    targetType: string;
    targetId?: string;
    metadata?: Record<string, string | number | boolean | null | undefined>;
    ipAddress?: string;
  },
): Promise<void> {
  const safeMeta: Record<string, string | number | boolean | null> = {};
  if (input.metadata) {
    for (const [k, v] of Object.entries(input.metadata)) {
      if (FORBIDDEN_AUDIT_KEYS.has(k) || v === undefined) continue;
      safeMeta[k] = v;
    }
  }
  await qRun(
    db,
    `INSERT INTO audit_logs (id, church_id, actor_user_id, actor_role, action, target_type, target_id, metadata_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('aud'),
    input.churchId,
    input.actorUserId ?? null,
    input.actorRole ?? '',
    input.action,
    input.targetType,
    input.targetId ?? '',
    JSON.stringify(safeMeta),
    input.ipAddress ?? '',
    nowIso(),
  );
}

export async function createNotification(
  db: D1Database,
  params: { churchId: string; userId: string; type: string; title: string; body: string; linkPath?: string },
): Promise<void> {
  await qRun(
    db,
    `INSERT INTO notifications (id, church_id, user_id, type, title, body, link_path, channel, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'IN_APP', 0, ?)`,
    newId('ntf'),
    params.churchId,
    params.userId,
    params.type,
    params.title,
    params.body,
    params.linkPath || '/',
    nowIso(),
  );
}

export async function notifyChildVerifiedGuardians(
  db: D1Database,
  params: { churchId: string; childId: string; type: string; title: string; body: string; linkPath: string },
): Promise<void> {
  const guardians = await qAll<{ user_id: string }>(
    db,
    `SELECT DISTINCT user_id FROM child_guardians WHERE child_id = ? AND status = 'VERIFIED' AND user_id IS NOT NULL`,
    params.childId,
  );
  for (const g of guardians) {
    await createNotification(db, { ...params, userId: g.user_id });
  }
}

export async function notifyClassTeachers(
  db: D1Database,
  params: { churchId: string; classId: string; type: string; title: string; body: string; linkPath: string },
): Promise<void> {
  const teachers = await qAll<{ user_id: string }>(
    db,
    `SELECT DISTINCT user_id FROM class_teachers WHERE class_id = ? AND active = 1`,
    params.classId,
  );
  for (const t of teachers) {
    await createNotification(db, { ...params, userId: t.user_id });
  }
}

export function getExternalChannelStatus(env: Env) {
  const wa = Boolean(env.WHATSAPP_API_URL && env.WHATSAPP_API_TOKEN);
  const em = Boolean(env.SMTP_HOST && env.SMTP_FROM);
  const pu = Boolean(env.WEB_PUSH_PUBLIC_KEY && env.WEB_PUSH_PRIVATE_KEY);
  return {
    inApp: { configured: true, label: 'Notifikasi Dalam Aplikasi', status: 'AKTIF' },
    whatsapp: { configured: wa, label: 'WhatsApp', status: wa ? 'SIAP' : 'BELUM_DIKONFIGURASI' },
    email: { configured: em, label: 'Email', status: em ? 'SIAP' : 'BELUM_DIKONFIGURASI' },
    push: { configured: pu, label: 'Push Notification', status: pu ? 'SIAP' : 'BELUM_DIKONFIGURASI' },
  };
}

export async function evaluateConsecutiveAbsenceFlags(
  db: D1Database,
  churchId: string,
  classId: string,
  childId: string,
): Promise<{ consecutiveCount: number; flagged: boolean }> {
  const church = await qOne<{ absence_followup_threshold: number }>(
    db,
    `SELECT absence_followup_threshold FROM churches WHERE id = ?`,
    churchId,
  );
  const threshold = Math.max(2, church?.absence_followup_threshold ?? 3);

  const recent = await qAll<{ status: string }>(
    db,
    `SELECT ar.status
     FROM attendance_records ar
     JOIN meetings m ON m.id = ar.meeting_id
     WHERE ar.child_id = ? AND m.class_id = ? AND m.status IN ('OPEN','COMPLETED')
     ORDER BY m.meeting_date DESC, m.service_time DESC
     LIMIT ?`,
    childId,
    classId,
    threshold + 2,
  );

  let consecutive = 0;
  for (const r of recent) {
    if (r.status === 'ABSENT') consecutive += 1;
    else if (r.status === 'PRESENT' || r.status === 'CHECKED_OUT' || r.status === 'EXCUSED') break;
  }

  if (consecutive >= threshold) {
    const existing = await qOne<{ id: string }>(
      db,
      `SELECT id FROM followup_flags
       WHERE church_id = ? AND child_id = ? AND class_id = ? AND reason_type = 'CONSECUTIVE_ABSENCE'
         AND status IN ('OPEN','IN_PROGRESS')`,
      churchId,
      childId,
      classId,
    );
    const child = await qOne<{ nickname: string }>(db, `SELECT nickname FROM children WHERE id = ?`, childId);
    const note = `${child?.nickname || 'Anak'} belum sempat hadir selama ${consecutive} pertemuan berturut-turut. Yuk menyapa keluarga dengan hangat untuk menanyakan kabar dan kebutuhan doa.`;

    if (existing) {
      await qRun(
        db,
        `UPDATE followup_flags SET consecutive_count = ?, note = ?, updated_at = ? WHERE id = ?`,
        consecutive,
        note,
        nowIso(),
        existing.id,
      );
    } else {
      const lead = await qOne<{ user_id: string }>(
        db,
        `SELECT user_id FROM class_teachers WHERE class_id = ? AND active = 1 ORDER BY role_label = 'LEAD' DESC LIMIT 1`,
        classId,
      );
      await qRun(
        db,
        `INSERT INTO followup_flags (id, church_id, child_id, class_id, reason_type, consecutive_count, note, status, assigned_to_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'CONSECUTIVE_ABSENCE', ?, ?, 'OPEN', ?, ?, ?)`,
        newId('flw'),
        churchId,
        childId,
        classId,
        consecutive,
        note,
        lead?.user_id ?? null,
        nowIso(),
        nowIso(),
      );
    }
    return { consecutiveCount: consecutive, flagged: true };
  }
  return { consecutiveCount: consecutive, flagged: false };
}
