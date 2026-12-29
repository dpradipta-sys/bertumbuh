import type Database from 'better-sqlite3';
import { newId } from './crypto.js';
import { nowIso } from './time.js';

export function evaluateConsecutiveAbsenceFlags(
  db: Database.Database,
  churchId: string,
  classId: string,
  childId: string,
): { consecutiveCount: number; flagged: boolean } {
  const church = db
    .prepare(`SELECT absence_followup_threshold FROM churches WHERE id = ?`)
    .get(churchId) as { absence_followup_threshold: number } | undefined;
  const threshold = Math.max(2, church?.absence_followup_threshold ?? 3);

  const recentRecords = db
    .prepare(
      `SELECT ar.status, m.meeting_date
       FROM attendance_records ar
       JOIN meetings m ON m.id = ar.meeting_id
       WHERE ar.child_id = ? AND m.class_id = ? AND m.status IN ('OPEN','COMPLETED')
       ORDER BY m.meeting_date DESC, m.service_time DESC
       LIMIT ?`,
    )
    .all(childId, classId, threshold + 2) as { status: string; meeting_date: string }[];

  let consecutive = 0;
  for (const r of recentRecords) {
    if (r.status === 'ABSENT') {
      consecutive += 1;
    } else if (r.status === 'PRESENT' || r.status === 'CHECKED_OUT' || r.status === 'EXCUSED') {
      break;
    }
  }

  if (consecutive >= threshold) {
    const existing = db
      .prepare(
        `SELECT id FROM followup_flags
         WHERE church_id = ? AND child_id = ? AND class_id = ? AND reason_type = 'CONSECUTIVE_ABSENCE'
           AND status IN ('OPEN','IN_PROGRESS')`,
      )
      .get(churchId, childId, classId) as { id: string } | undefined;

    const child = db
      .prepare(`SELECT nickname FROM children WHERE id = ?`)
      .get(childId) as { nickname: string } | undefined;
    const warmNote = `${child?.nickname || 'Anak'} belum sempat hadir selama ${consecutive} pertemuan berturut-turut. Yuk menyapa keluarga dengan hangat untuk menanyakan kabar dan kebutuhan doa.`;

    if (existing) {
      db.prepare(`UPDATE followup_flags SET consecutive_count = ?, note = ?, updated_at = ? WHERE id = ?`).run(
        consecutive,
        warmNote,
        nowIso(),
        existing.id,
      );
    } else {
      const lead = db
        .prepare(`SELECT user_id FROM class_teachers WHERE class_id = ? AND active = 1 ORDER BY role_label = 'LEAD' DESC LIMIT 1`)
        .get(classId) as { user_id: string } | undefined;

      db.prepare(
        `INSERT INTO followup_flags (id, church_id, child_id, class_id, reason_type, consecutive_count, note, status, assigned_to_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'CONSECUTIVE_ABSENCE', ?, ?, 'OPEN', ?, ?, ?)`,
      ).run(newId('flw'), churchId, childId, classId, consecutive, warmNote, lead?.user_id ?? null, nowIso(), nowIso());
    }
    return { consecutiveCount: consecutive, flagged: true };
  }

  return { consecutiveCount: consecutive, flagged: false };
}
