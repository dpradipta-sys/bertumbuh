import type { Context, Next } from 'hono';
import { getCookie, deleteCookie } from 'hono/cookie';
import type { AppVars, AuthUser, Env, RoleAssignment, RoleName } from '../types.js';
import { hashToken } from './crypto.js';
import { qAll, qOne } from './db.js';
import { nowIso } from './time.js';

export const SESSION_COOKIE_NAME = 'bertumbuh_session';

export type AppContext = Context<{ Bindings: Env; Variables: AppVars }>;

export function hasRole(user: AuthUser, ...roles: RoleName[]): boolean {
  return roles.some((r) => user.roleNames.includes(r));
}

export async function loadAuthUser(db: D1Database, rawToken: string): Promise<AuthUser | null> {
  const tokenHash = await hashToken(rawToken);
  const now = nowIso();
  const row = await qOne<{
    session_id: string;
    id: string;
    church_id: string;
    full_name: string;
    email: string;
    phone: string;
  }>(
    db,
    `SELECT s.id AS session_id, u.id, u.church_id, u.full_name, u.email, u.phone
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.status = 'ACTIVE'`,
    tokenHash,
    now,
  );
  if (!row) return null;

  const rolesRaw = await qAll<{ id: string; role: RoleName; location_id: string | null; class_id: string | null }>(
    db,
    `SELECT id, role, location_id, class_id
     FROM user_role_assignments
     WHERE user_id = ? AND church_id = ? AND active = 1 AND revoked_at IS NULL`,
    row.id,
    row.church_id,
  );
  const roles: RoleAssignment[] = rolesRaw.map((r) => ({
    id: r.id,
    role: r.role,
    locationId: r.location_id,
    classId: r.class_id,
  }));

  const teacherClasses = await qAll<{ class_id: string }>(
    db,
    `SELECT class_id FROM class_teachers WHERE user_id = ? AND active = 1 AND revoked_at IS NULL`,
    row.id,
  );

  const classSet = new Set(teacherClasses.map((t) => t.class_id));
  const locSet = new Set<string>();
  for (const r of roles) {
    if (r.classId) classSet.add(r.classId);
    if (r.locationId) locSet.add(r.locationId);
  }

  return {
    id: row.id,
    churchId: row.church_id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    roles,
    roleNames: [...new Set(roles.map((r) => r.role))],
    assignedLocationIds: [...locSet],
    assignedClassIds: [...classSet],
    sessionId: row.session_id,
  };
}

export async function requireAuth(c: AppContext, next: Next) {
  const token = getCookie(c, SESSION_COOKIE_NAME);
  if (!token) return c.json({ error: 'Silakan masuk terlebih dahulu.' }, 401);
  const user = await loadAuthUser(c.env.DB, token);
  if (!user) {
    deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
    return c.json({ error: 'Sesi Anda telah berakhir. Silakan masuk kembali.' }, 401);
  }
  c.set('user', user);
  await next();
}

export function requireRoles(...roles: RoleName[]) {
  return async (c: AppContext, next: Next) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Silakan masuk terlebih dahulu.' }, 401);
    if (!hasRole(user, ...roles)) {
      return c.json({ error: 'Anda tidak memiliki izin untuk mengakses fitur ini.' }, 403);
    }
    await next();
  };
}

export async function isVerifiedGuardian(db: D1Database, userId: string, childId: string): Promise<boolean> {
  const row = await qOne(
    db,
    `SELECT id FROM child_guardians WHERE child_id = ? AND user_id = ? AND status = 'VERIFIED'`,
    childId,
    userId,
  );
  return Boolean(row);
}

export async function getChildActiveClassIds(db: D1Database, childId: string): Promise<string[]> {
  const rows = await qAll<{ class_id: string }>(
    db,
    `SELECT class_id FROM class_enrollments WHERE child_id = ? AND status = 'ACTIVE'`,
    childId,
  );
  return rows.map((r) => r.class_id);
}

export async function getChildLocationIds(db: D1Database, childId: string): Promise<string[]> {
  const ch = await qOne<{ primary_location_id: string | null }>(
    db,
    `SELECT primary_location_id FROM children WHERE id = ?`,
    childId,
  );
  const set = new Set<string>();
  if (ch?.primary_location_id) set.add(ch.primary_location_id);
  const clsLocs = await qAll<{ location_id: string }>(
    db,
    `SELECT c.location_id FROM class_enrollments ce JOIN classes c ON c.id = ce.class_id WHERE ce.child_id = ? AND ce.status = 'ACTIVE'`,
    childId,
  );
  for (const r of clsLocs) set.add(r.location_id);
  return [...set];
}

export function canManageLocation(user: AuthUser, locationId: string | null): boolean {
  if (hasRole(user, 'ADMIN')) return true;
  if (hasRole(user, 'COORDINATOR')) {
    if (!locationId) return user.assignedLocationIds.length === 0;
    return user.assignedLocationIds.length === 0 || user.assignedLocationIds.includes(locationId);
  }
  return false;
}

export async function canAccessClass(
  db: D1Database,
  user: AuthUser,
  classId: string,
  allowCheckin = false,
): Promise<boolean> {
  const cls = await qOne<{ id: string; church_id: string; location_id: string }>(
    db,
    `SELECT id, church_id, location_id FROM classes WHERE id = ?`,
    classId,
  );
  if (!cls || cls.church_id !== user.churchId) return false;
  if (hasRole(user, 'ADMIN')) return true;
  if (hasRole(user, 'COORDINATOR')) {
    return user.assignedLocationIds.length === 0 || user.assignedLocationIds.includes(cls.location_id);
  }
  if (hasRole(user, 'TEACHER') && user.assignedClassIds.includes(classId)) return true;
  if (allowCheckin && hasRole(user, 'CHECKIN_STAFF')) {
    return user.assignedLocationIds.length === 0 || user.assignedLocationIds.includes(cls.location_id);
  }
  return false;
}

export async function canAccessChild(
  db: D1Database,
  user: AuthUser,
  childId: string,
  mode: 'SAFETY' | 'DEVELOPMENT' | 'INTERNAL_NOTES' | 'PARENT_MANAGE',
): Promise<boolean> {
  const ch = await qOne<{ id: string; church_id: string }>(
    db,
    `SELECT id, church_id FROM children WHERE id = ?`,
    childId,
  );
  if (!ch || ch.church_id !== user.churchId) return false;
  if (hasRole(user, 'ADMIN')) return true;

  const guardian = await isVerifiedGuardian(db, user.id, childId);
  if (mode === 'PARENT_MANAGE') return guardian;

  if ((mode === 'DEVELOPMENT' || mode === 'INTERNAL_NOTES') && !hasRole(user, 'COORDINATOR', 'TEACHER', 'PARENT')) {
    return false;
  }
  if (mode === 'INTERNAL_NOTES' && !hasRole(user, 'COORDINATOR', 'TEACHER')) return false;

  if (hasRole(user, 'COORDINATOR')) {
    const locs = await getChildLocationIds(db, childId);
    if (user.assignedLocationIds.length === 0 || locs.some((l) => user.assignedLocationIds.includes(l))) return true;
  }
  if (hasRole(user, 'TEACHER')) {
    const activeClasses = await getChildActiveClassIds(db, childId);
    if (activeClasses.some((cid) => user.assignedClassIds.includes(cid))) return true;
  }
  if (mode === 'SAFETY' && hasRole(user, 'CHECKIN_STAFF')) {
    const locs = await getChildLocationIds(db, childId);
    if (user.assignedLocationIds.length === 0 || locs.some((l) => user.assignedLocationIds.includes(l))) return true;
  }
  if ((mode === 'SAFETY' || mode === 'DEVELOPMENT') && guardian) return true;
  return false;
}
