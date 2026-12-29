PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS _migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS churches (
  id TEXT PRIMARY KEY,
  app_name TEXT NOT NULL DEFAULT 'Bertumbuh',
  church_name TEXT NOT NULL DEFAULT 'Gereja Damai Sejahtera',
  logo_attachment_id TEXT,
  logo_monogram TEXT NOT NULL DEFAULT 'B',
  primary_color TEXT NOT NULL DEFAULT '#235D52',
  accent_color TEXT NOT NULL DEFAULT '#C86D3B',
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  service_hours TEXT NOT NULL DEFAULT 'Selasa–Jumat, 09.00–17.00 WIB & Minggu, 07.30–12.30 WIB',
  response_estimate TEXT NOT NULL DEFAULT 'Dalam 1–2 hari kerja',
  urgent_contact_name TEXT NOT NULL DEFAULT 'Sekretariat Gereja',
  urgent_contact_phone TEXT NOT NULL DEFAULT '021-555-0199',
  absence_followup_threshold INTEGER NOT NULL DEFAULT 3,
  retention_days INTEGER NOT NULL DEFAULT 1095,
  data_policy_summary TEXT NOT NULL DEFAULT 'Data keluarga dan anak disimpan secara privat hanya untuk keperluan pelayanan, keselamatan, dan pendampingan Sekolah Minggu.',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  service_times_json TEXT NOT NULL DEFAULT '["08:00","10:00"]',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS age_groups (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  min_age_years INTEGER NOT NULL DEFAULT 3,
  max_age_years INTEGER NOT NULL DEFAULT 5,
  approach_type TEXT NOT NULL CHECK (approach_type IN ('YOUNG_CHILD','OLDER_CHILD')) DEFAULT 'YOUNG_CHILD',
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS school_years (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','SUSPENDED','REVOKED')) DEFAULT 'ACTIVE',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_role_assignments (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('ADMIN','COORDINATOR','TEACHER','PARENT','CHECKIN_STAFF')),
  location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  class_id TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  revoked_at TEXT,
  revoked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS families (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  family_name TEXT NOT NULL,
  home_address TEXT NOT NULL DEFAULT '',
  primary_phone TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  is_private INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS children (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  nickname TEXT NOT NULL,
  birth_date TEXT NOT NULL,
  photo_attachment_id TEXT REFERENCES attachments(id) ON DELETE SET NULL,
  allergies TEXT NOT NULL DEFAULT '',
  support_needs TEXT NOT NULL DEFAULT '',
  additional_info TEXT NOT NULL DEFAULT '',
  primary_location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  preferred_class_id TEXT,
  emergency_contact_name TEXT NOT NULL DEFAULT '',
  emergency_contact_phone TEXT NOT NULL DEFAULT '',
  emergency_contact_relation TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('DRAFT','PENDING_VERIFICATION','ACTIVE','INACTIVE','MERGED','ARCHIVED')) DEFAULT 'DRAFT',
  is_guest INTEGER NOT NULL DEFAULT 0,
  merged_into_child_id TEXT REFERENCES children(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS child_guardians (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  invited_name TEXT NOT NULL DEFAULT '',
  invited_email TEXT NOT NULL DEFAULT '',
  invited_phone TEXT NOT NULL DEFAULT '',
  relation TEXT NOT NULL DEFAULT 'Orang Tua',
  status TEXT NOT NULL CHECK (status IN ('PENDING_VERIFICATION','VERIFIED','REVOKED')) DEFAULT 'PENDING_VERIFICATION',
  is_primary INTEGER NOT NULL DEFAULT 0,
  invited_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  verified_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  verified_at TEXT,
  revoked_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dismissed_duplicate_pairs (
  id TEXT PRIMARY KEY,
  child_a_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  child_b_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  dismissed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE(child_a_id, child_b_id)
);

CREATE TABLE IF NOT EXISTS consents (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  consent_type TEXT NOT NULL CHECK (consent_type IN ('DATA_PROCESSING','PHOTO_INTERNAL','PHOTO_PUBLICATION','EXTERNAL_NOTIFICATION')),
  granted INTEGER NOT NULL DEFAULT 0,
  granted_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  version TEXT NOT NULL DEFAULT '1.0',
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE(child_id, consent_type)
);

CREATE TABLE IF NOT EXISTS authorized_pickups (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  relation TEXT NOT NULL,
  phone TEXT NOT NULL,
  verification_note TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  age_group_id TEXT NOT NULL REFERENCES age_groups(id) ON DELETE RESTRICT,
  school_year_id TEXT NOT NULL REFERENCES school_years(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  room_name TEXT NOT NULL DEFAULT '',
  service_time TEXT NOT NULL DEFAULT '08:00',
  capacity INTEGER NOT NULL DEFAULT 25,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS class_enrollments (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  school_year_id TEXT NOT NULL REFERENCES school_years(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','TRANSFERRED','ENDED')) DEFAULT 'ACTIVE',
  started_at TEXT NOT NULL,
  ended_at TEXT,
  transfer_reason TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS class_teachers (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_label TEXT NOT NULL CHECK (role_label IN ('LEAD','ASSISTANT')) DEFAULT 'LEAD',
  active INTEGER NOT NULL DEFAULT 1,
  assigned_at TEXT NOT NULL,
  revoked_at TEXT,
  UNIQUE(class_id, user_id)
);

CREATE TABLE IF NOT EXISTS curricula (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  age_group_id TEXT REFERENCES age_groups(id) ON DELETE SET NULL,
  location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  month_label TEXT NOT NULL,
  title TEXT NOT NULL,
  learning_objective TEXT NOT NULL DEFAULT '',
  bible_reference TEXT NOT NULL,
  teaching_summary TEXT NOT NULL DEFAULT '',
  class_activity TEXT NOT NULL DEFAULT '',
  discussion_questions_json TEXT NOT NULL DEFAULT '[]',
  home_activity TEXT NOT NULL DEFAULT '',
  approval_status TEXT NOT NULL CHECK (approval_status IN ('DRAFT','REVIEW','APPROVED','SCHEDULED','PUBLISHED')) DEFAULT 'DRAFT',
  publish_at TEXT,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meetings (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  curriculum_id TEXT REFERENCES curricula(id) ON DELETE SET NULL,
  meeting_date TEXT NOT NULL,
  service_time TEXT NOT NULL,
  topic_title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('SCHEDULED','OPEN','COMPLETED','CANCELLED')) DEFAULT 'SCHEDULED',
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS qr_tokens (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  child_ids_json TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attendance_records (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('NOT_ARRIVED','PRESENT','EXCUSED','ABSENT','CHECKED_OUT')) DEFAULT 'NOT_ARRIVED',
  check_in_method TEXT CHECK (check_in_method IN ('QR','SEARCH','MANUAL')),
  checked_in_at TEXT,
  checked_in_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  checked_out_at TEXT,
  checked_out_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  pickup_person_id TEXT REFERENCES authorized_pickups(id) ON DELETE SET NULL,
  pickup_person_name TEXT NOT NULL DEFAULT '',
  pickup_verified INTEGER NOT NULL DEFAULT 0,
  is_guest INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  UNIQUE(meeting_id, child_id)
);

CREATE TABLE IF NOT EXISTS attendance_corrections (
  id TEXT PRIMARY KEY,
  attendance_id TEXT NOT NULL REFERENCES attendance_records(id) ON DELETE CASCADE,
  previous_status TEXT NOT NULL,
  new_status TEXT NOT NULL,
  reason TEXT NOT NULL,
  corrected_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  corrected_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS followup_flags (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  reason_type TEXT NOT NULL CHECK (reason_type IN ('CONSECUTIVE_ABSENCE','PASTORAL_CARE','OTHER')) DEFAULT 'CONSECUTIVE_ABSENCE',
  consecutive_count INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('OPEN','IN_PROGRESS','RESOLVED')) DEFAULT 'OPEN',
  assigned_to_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS class_journals (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL UNIQUE REFERENCES meetings(id) ON DELETE CASCADE,
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  author_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  taught_material TEXT NOT NULL,
  activities_done TEXT NOT NULL DEFAULT '',
  class_response TEXT NOT NULL DEFAULT '',
  parent_summary TEXT NOT NULL,
  internal_followup_notes TEXT NOT NULL DEFAULT '',
  submitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS observation_areas (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  area_key TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(church_id, area_key)
);

CREATE TABLE IF NOT EXISTS growth_observations (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
  author_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  author_source TEXT NOT NULL CHECK (author_source IN ('TEACHER','PARENT')),
  observation_date TEXT NOT NULL,
  area_key TEXT NOT NULL,
  context TEXT NOT NULL,
  concrete_behavior TEXT NOT NULL,
  next_step TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL CHECK (visibility IN ('INTERNAL','SHARED')) DEFAULT 'INTERNAL',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS parent_reports (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  author_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  attendance_status TEXT NOT NULL DEFAULT 'PRESENT',
  theme_title TEXT NOT NULL,
  key_message TEXT NOT NULL,
  home_question TEXT NOT NULL DEFAULT '',
  simple_activity TEXT NOT NULL DEFAULT '',
  individual_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('DRAFT','SENT')) DEFAULT 'DRAFT',
  sent_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(meeting_id, child_id)
);

CREATE TABLE IF NOT EXISTS report_responses (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES parent_reports(id) ON DELETE CASCADE,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  author_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  response_type TEXT NOT NULL CHECK (response_type IN ('COMMENT','HOME_OBSERVATION','QUESTION','FOLLOWUP_REQUEST','PRAYER_REQUEST')),
  content TEXT NOT NULL,
  prayer_visibility TEXT NOT NULL CHECK (prayer_visibility IN ('ASSIGNED_TEACHERS','TEACHERS_AND_COORDINATOR','PRIVATE_PASTORAL')) DEFAULT 'ASSIGNED_TEACHERS',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('UNREAD','READ','NEEDS_FOLLOWUP')) DEFAULT 'UNREAD',
  assigned_teacher_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  last_message_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  sender_role TEXT NOT NULL,
  body TEXT NOT NULL,
  message_kind TEXT NOT NULL CHECK (message_kind IN ('TEXT','PRAYER_REQUEST','FOLLOWUP')) DEFAULT 'TEXT',
  visibility TEXT NOT NULL CHECK (visibility IN ('FAMILY_AND_ASSIGNED','INTERNAL_ONLY')) DEFAULT 'FAMILY_AND_ASSIGNED',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devotionals (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  age_group_id TEXT REFERENCES age_groups(id) ON DELETE SET NULL,
  curriculum_id TEXT REFERENCES curricula(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  bible_reference TEXT NOT NULL,
  licensed_scripture_text TEXT NOT NULL DEFAULT '',
  short_reading TEXT NOT NULL,
  conversation_question TEXT NOT NULL,
  simple_action TEXT NOT NULL,
  short_prayer TEXT NOT NULL,
  approach_type TEXT NOT NULL CHECK (approach_type IN ('YOUNG_CHILD','OLDER_CHILD')) DEFAULT 'YOUNG_CHILD',
  activity_category TEXT NOT NULL CHECK (activity_category IN ('GRATITUDE','PRAY_FAMILY','HELP_SOMEONE','DRAW_STORY','MEMORIZE_VERSE','ACT_OF_LOVE')) DEFAULT 'GRATITUDE',
  status TEXT NOT NULL CHECK (status IN ('DRAFT','REVIEW','APPROVED','SCHEDULED','PUBLISHED')) DEFAULT 'DRAFT',
  publish_date TEXT,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devotional_responses (
  id TEXT PRIMARY KEY,
  devotional_id TEXT NOT NULL REFERENCES devotionals(id) ON DELETE CASCADE,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  parent_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  completed_together INTEGER NOT NULL DEFAULT 1,
  reflection_note TEXT NOT NULL DEFAULT '',
  completed_at TEXT NOT NULL,
  UNIQUE(devotional_id, child_id)
);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL CHECK (audience IN ('ALL','PARENTS','TEACHERS')) DEFAULT 'ALL',
  published_at TEXT NOT NULL,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link_path TEXT NOT NULL DEFAULT '/',
  channel TEXT NOT NULL DEFAULT 'IN_APP',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS data_requests (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  family_id TEXT REFERENCES families(id) ON DELETE SET NULL,
  child_id TEXT REFERENCES children(id) ON DELETE SET NULL,
  requested_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  request_type TEXT NOT NULL CHECK (request_type IN ('CORRECTION','DELETION','EXPORT')),
  details TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','REVIEWING','COMPLETED','REJECTED')) DEFAULT 'PENDING',
  resolution_note TEXT NOT NULL DEFAULT '',
  processed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  church_id TEXT NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
  actor_user_id TEXT,
  actor_role TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- Indexes for fast, safe queries
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_roles_user ON user_role_assignments(user_id, active);
CREATE INDEX IF NOT EXISTS idx_children_family ON children(family_id);
CREATE INDEX IF NOT EXISTS idx_children_church_status ON children(church_id, status);
CREATE INDEX IF NOT EXISTS idx_guardians_child ON child_guardians(child_id, status);
CREATE INDEX IF NOT EXISTS idx_guardians_user ON child_guardians(user_id, status);
CREATE INDEX IF NOT EXISTS idx_enrollments_child ON class_enrollments(child_id, status);
CREATE INDEX IF NOT EXISTS idx_enrollments_class ON class_enrollments(class_id, status);
CREATE INDEX IF NOT EXISTS idx_meetings_class_date ON meetings(class_id, meeting_date);
CREATE INDEX IF NOT EXISTS idx_attendance_meeting ON attendance_records(meeting_id);
CREATE INDEX IF NOT EXISTS idx_attendance_child ON attendance_records(child_id);
CREATE INDEX IF NOT EXISTS idx_observations_child ON growth_observations(child_id, visibility);
CREATE INDEX IF NOT EXISTS idx_reports_child ON parent_reports(child_id, status);
CREATE INDEX IF NOT EXISTS idx_conversations_child ON conversations(child_id);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_devotionals_status ON devotionals(church_id, status, publish_date);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_audit_church_created ON audit_logs(church_id, created_at);
