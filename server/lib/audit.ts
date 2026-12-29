import type Database from 'better-sqlite3';
import { newId } from './crypto.js';
import { nowIso } from './time.js';

export interface AuditInput {
  churchId: string;
  actorUserId?: string | null;
  actorRole?: string;
  action: string;
  targetType: string;
  targetId?: string;
  metadata?: Record<string, string | number | boolean | null | undefined>;
  ipAddress?: string;
}

const FORBIDDEN_KEYS = new Set(['body', 'content', 'message', 'password', 'passwordHash', 'token', 'phone', 'email']);

export function logAudit(db: Database.Database, input: AuditInput): void {
  const safeMeta: Record<string, string | number | boolean | null> = {};
  if (input.metadata) {
    for (const [key, value] of Object.entries(input.metadata)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      if (value === undefined) continue;
      safeMeta[key] = value;
    }
  }

  db.prepare(
    `INSERT INTO audit_logs (id, church_id, actor_user_id, actor_role, action, target_type, target_id, metadata_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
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
