export type RoleName = 'ADMIN' | 'COORDINATOR' | 'TEACHER' | 'PARENT' | 'CHECKIN_STAFF';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  APP_TIMEZONE?: string;
  AUTO_SEED_DEMO?: string;
  WHATSAPP_API_URL?: string;
  WHATSAPP_API_TOKEN?: string;
  SMTP_HOST?: string;
  SMTP_FROM?: string;
  WEB_PUSH_PUBLIC_KEY?: string;
  WEB_PUSH_PRIVATE_KEY?: string;
}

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

export type AppVars = {
  user: AuthUser;
};
