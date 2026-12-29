import type { Request, Response, NextFunction } from 'express';
import type Database from 'better-sqlite3';
import { getDb } from '../db/index.js';
import { hashToken } from '../lib/crypto.js';
import { nowIso } from '../lib/time.js';

export type RoleName = 'ADMIN' | 'COORDINATOR' | 'TEACHER' | 'PARENT' | 'CHECKIN_STAFF';

export interface RoleAssignment {
  id: string;
  role: RoleName;
  locationId: string | null;
  classId: string | null;
}

export interface AuthUser {
  id: string;
  churchId: string;
  fullName: string;
  email: string;
  phone: string;
  roles: RoleAssignment[];
  roleNames: RoleName[];
  assignedLocationIds: string[];
  assignedClassIds: string[];
  sessionId: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const SESSION_COOKIE_NAME = 'bertumbuh_session';

export function loadAuthUser(db: Database.Database, rawToken: string): AuthUser | null {
  const tokenHash = hashToken(rawToken);
  const now = nowIso();
  const row = db
    .prepare(
      `SELECT s.id AS session_id, u.id, u.church_id, u.full_name, u.email, u.phone, u.status
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.status = 'ACTIVE'`,
    )
    .get(tokenHash, now) as
    | {
        session_id: string;
        id: string;
        church_id: string;
        full_name: string;
        email: string;
        phone: string;
        status: string;
      }
    | undefined;

  if (!row) return null;

  const rolesRaw = db
    .prepare(
      `SELECT id, role, location_id, class_id
       FROM user_role_assignments
       WHERE user_id = ? AND church_id = ? AND active = 1 AND revoked_at IS NULL`,
    )
    .all(row.id, row.church_id) as {
    id: string;
    role: RoleName;
    location_id: string | null;
    class_id: string | null;
  }[];

  const roles: RoleAssignment[] = rolesRaw.map((r) => ({
    id: r.id,
    role: r.role,
    locationId: r.location_id,
    classId: r.class_id,
  }));

  const teacherClasses = db
    .prepare(`SELECT class_id FROM class_teachers WHERE user_id = ? AND active = 1 AND revoked_at IS NULL`)
    .all(row.id) as { class_id: string }[];

  const assignedClassSet = new Set<string>(teacherClasses.map((t) => t.class_id));
  const assignedLocationSet = new Set<string>();
  for (const r of roles) {
    if (r.classId) assignedClassSet.add(r.classId);
    if (r.locationId) assignedLocationSet.add(r.locationId);
  }

  return {
    id: row.id,
    churchId: row.church_id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    roles,
    roleNames: [...new Set(roles.map((r) => r.role))],
    assignedLocationIds: [...assignedLocationSet],
    assignedClassIds: [...assignedClassSet],
    sessionId: row.session_id,
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (!rawToken || typeof rawToken !== 'string') {
    res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
    return;
  }

  const db = getDb();
  const user = loadAuthUser(db, rawToken);
  if (!user) {
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    res.status(401).json({ error: 'Sesi Anda telah berakhir. Silakan masuk kembali.' });
    return;
  }

  req.user = user;
  next();
}

export function hasRole(user: AuthUser, ...roles: RoleName[]): boolean {
  return roles.some((role) => user.roleNames.includes(role));
}

export function requireRoles(...roles: RoleName[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
      return;
    }
    if (!hasRole(req.user, ...roles)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin untuk mengakses fitur ini.' });
      return;
    }
    next();
  };
}

export function isVerifiedGuardian(db: Database.Database, userId: string, childId: string): boolean {
  const row = db
    .prepare(
      `SELECT id FROM child_guardians
       WHERE child_id = ? AND user_id = ? AND status = 'VERIFIED'`,
    )
    .get(childId, userId);
  return Boolean(row);
}

export function getChildActiveClassIds(db: Database.Database, childId: string): string[] {
  const rows = db
    .prepare(`SELECT class_id FROM class_enrollments WHERE child_id = ? AND status = 'ACTIVE'`)
    .all(childId) as { class_id: string }[];
  return rows.map((r) => r.class_id);
}

export function getChildLocationIds(db: Database.Database, childId: string): string[] {
  const child = db
    .prepare(`SELECT primary_location_id FROM children WHERE id = ?`)
    .get(childId) as { primary_location_id: string | null } | undefined;
  const set = new Set<string>();
  if (child?.primary_location_id) set.add(child.primary_location_id);
  const classLocs = db
    .prepare(
      `SELECT c.location_id FROM class_enrollments ce
       JOIN classes c ON c.id = ce.class_id
       WHERE ce.child_id = ? AND ce.status = 'ACTIVE'`,
    )
    .all(childId) as { location_id: string }[];
  for (const r of classLocs) set.add(r.location_id);
  return [...set];
}

export function canAccessClass(
  db: Database.Database,
  user: AuthUser,
  classId: string,
  allowCheckin = false,
): boolean {
  const cls = db
    .prepare(`SELECT id, church_id, location_id FROM classes WHERE id = ?`)
    .get(classId) as { id: string; church_id: string; location_id: string } | undefined;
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

export function canManageLocation(user: AuthUser, locationId: string | null): boolean {
  if (hasRole(user, 'ADMIN')) return true;
  if (hasRole(user, 'COORDINATOR')) {
    if (!locationId) return user.assignedLocationIds.length === 0;
    return user.assignedLocationIds.length === 0 || user.assignedLocationIds.includes(locationId);
  }
  return false;
}

export type ChildAccessMode = 'SAFETY' | 'DEVELOPMENT' | 'INTERNAL_NOTES' | 'PARENT_MANAGE';

export function canAccessChild(
  db: Database.Database,
  user: AuthUser,
  childId: string,
  mode: ChildAccessMode,
): boolean {
  const child = db
    .prepare(`SELECT id, church_id, primary_location_id FROM children WHERE id = ?`)
    .get(childId) as { id: string; church_id: string; primary_location_id: string | null } | undefined;
  if (!child || child.church_id !== user.churchId) return false;

  // Admin has full church-scoped access
  if (hasRole(user, 'ADMIN')) return true;

  const isGuardian = isVerifiedGuardian(db, user.id, childId);

  if (mode === 'PARENT_MANAGE') {
    return isGuardian;
  }

  // Strictly block CHECKIN_STAFF from development, journals, messages, and internal notes
  if ((mode === 'DEVELOPMENT' || mode === 'INTERNAL_NOTES') && !hasRole(user, 'COORDINATOR', 'TEACHER', 'PARENT')) {
    return false;
  }

  if (mode === 'INTERNAL_NOTES' && !hasRole(user, 'COORDINATOR', 'TEACHER')) {
    return false;
  }

  // Coordinator scoped to location
  if (hasRole(user, 'COORDINATOR')) {
    const locs = getChildLocationIds(db, childId);
    if (user.assignedLocationIds.length === 0 || locs.some((l) => user.assignedLocationIds.includes(l))) {
      return true;
    }
  }

  // Teacher strictly scoped to assigned classes
  if (hasRole(user, 'TEACHER')) {
    const activeClasses = getChildActiveClassIds(db, childId);
    if (activeClasses.some((cid) => user.assignedClassIds.includes(cid))) {
      return true;
    }
  }

  // Check-in staff strictly SAFETY only
  if (mode === 'SAFETY' && hasRole(user, 'CHECKIN_STAFF')) {
    const locs = getChildLocationIds(db, childId);
    if (user.assignedLocationIds.length === 0 || locs.some((l) => user.assignedLocationIds.includes(l))) {
      return true;
    }
  }

  // Verified guardian can read SAFETY and DEVELOPMENT (filtered to SHARED/SENT at query level)
  if ((mode === 'SAFETY' || mode === 'DEVELOPMENT') && isGuardian) {
    return true;
  }

  return false;
}

export function primaryRoleLabel(user: AuthUser): RoleName {
  if (user.roleNames.includes('ADMIN')) return 'ADMIN';
  if (user.roleNames.includes('COORDINATOR')) return 'COORDINATOR';
  if (user.roleNames.includes('TEACHER')) return 'TEACHER';
  if (user.roleNames.includes('CHECKIN_STAFF')) return 'CHECKIN_STAFF';
  return 'PARENT';
}
