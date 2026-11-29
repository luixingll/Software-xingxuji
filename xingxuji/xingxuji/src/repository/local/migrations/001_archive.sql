-- Shared Tauri / Capacitor / portable SQLite migration.
CREATE TABLE study_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  kind TEXT DEFAULT 'focus', title TEXT, mode TEXT, planned_sec INTEGER DEFAULT 0, is_completed INTEGER DEFAULT 0, end_reason TEXT, task_id TEXT, subject TEXT, notes TEXT,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_study_record_date ON study_record(profile_id, record_date DESC);
CREATE INDEX ix_study_record_deleted ON study_record(profile_id, deleted_at);
CREATE INDEX ix_study_record_sync ON study_record(profile_id, sync_state, updated_at);

CREATE TABLE book_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  title TEXT, status TEXT, author TEXT, end_date TEXT,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_book_record_date ON book_record(profile_id, record_date DESC);
CREATE INDEX ix_book_record_deleted ON book_record(profile_id, deleted_at);
CREATE INDEX ix_book_record_sync ON book_record(profile_id, sync_state, updated_at);

CREATE TABLE sport_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  title TEXT, distance REAL, calories REAL,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_sport_record_date ON sport_record(profile_id, record_date DESC);
CREATE INDEX ix_sport_record_deleted ON sport_record(profile_id, deleted_at);
CREATE INDEX ix_sport_record_sync ON sport_record(profile_id, sync_state, updated_at);

CREATE TABLE movie_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  title TEXT, rating REAL, poster_url TEXT,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_movie_record_date ON movie_record(profile_id, record_date DESC);
CREATE INDEX ix_movie_record_deleted ON movie_record(profile_id, deleted_at);
CREATE INDEX ix_movie_record_sync ON movie_record(profile_id, sync_state, updated_at);

CREATE TABLE travel_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  title TEXT, end_date TEXT,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_travel_record_date ON travel_record(profile_id, record_date DESC);
CREATE INDEX ix_travel_record_deleted ON travel_record(profile_id, deleted_at);
CREATE INDEX ix_travel_record_sync ON travel_record(profile_id, sync_state, updated_at);

CREATE TABLE social_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  title TEXT, type TEXT, people TEXT, cost REAL,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_social_record_date ON social_record(profile_id, record_date DESC);
CREATE INDEX ix_social_record_deleted ON social_record(profile_id, deleted_at);
CREATE INDEX ix_social_record_sync ON social_record(profile_id, sync_state, updated_at);

CREATE TABLE contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  name TEXT, birthday TEXT,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_contacts_date ON contacts(profile_id, record_date DESC);
CREATE INDEX ix_contacts_deleted ON contacts(profile_id, deleted_at);
CREATE INDEX ix_contacts_sync ON contacts(profile_id, sync_state, updated_at);

CREATE TABLE diary_entry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  title TEXT, content TEXT, mood TEXT, is_private INTEGER DEFAULT 1, word_count INTEGER DEFAULT 0,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_diary_entry_date ON diary_entry(profile_id, record_date DESC);
CREATE INDEX ix_diary_entry_deleted ON diary_entry(profile_id, deleted_at);
CREATE INDEX ix_diary_entry_sync ON diary_entry(profile_id, sync_state, updated_at);

CREATE TABLE habit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  title TEXT, frequency INTEGER, check_window_start TEXT, check_window_end TEXT,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_habit_date ON habit(profile_id, record_date DESC);
CREATE INDEX ix_habit_deleted ON habit(profile_id, deleted_at);
CREATE INDEX ix_habit_sync ON habit(profile_id, sync_state, updated_at);

CREATE TABLE habit_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  status TEXT, check_time TEXT, is_on_time INTEGER,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_habit_checkins_date ON habit_checkins(profile_id, record_date DESC);
CREATE INDEX ix_habit_checkins_deleted ON habit_checkins(profile_id, deleted_at);
CREATE INDEX ix_habit_checkins_sync ON habit_checkins(profile_id, sync_state, updated_at);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  title TEXT, subject TEXT, status TEXT, completed_at TEXT, linked_study_id TEXT,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_tasks_date ON tasks(profile_id, record_date DESC);
CREATE INDEX ix_tasks_deleted ON tasks(profile_id, deleted_at);
CREATE INDEX ix_tasks_sync ON tasks(profile_id, sync_state, updated_at);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  title TEXT, solar_date TEXT, mode TEXT, repeat_type TEXT,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_events_date ON events(profile_id, record_date DESC);
CREATE INDEX ix_events_deleted ON events(profile_id, deleted_at);
CREATE INDEX ix_events_sync ON events(profile_id, sync_state, updated_at);

CREATE TABLE wishlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  title TEXT, status TEXT, category TEXT, target_month TEXT, fulfilled_at TEXT,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_wishlist_date ON wishlist(profile_id, record_date DESC);
CREATE INDEX ix_wishlist_deleted ON wishlist(profile_id, deleted_at);
CREATE INDEX ix_wishlist_sync ON wishlist(profile_id, sync_state, updated_at);

CREATE TABLE wishlist_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  kind TEXT, content TEXT,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_wishlist_logs_date ON wishlist_logs(profile_id, record_date DESC);
CREATE INDEX ix_wishlist_logs_deleted ON wishlist_logs(profile_id, deleted_at);
CREATE INDEX ix_wishlist_logs_sync ON wishlist_logs(profile_id, sync_state, updated_at);

CREATE TABLE profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  label TEXT, nickname TEXT, theme TEXT, is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0,1)),
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_profiles_date ON profiles(profile_id, record_date DESC);
CREATE INDEX ix_profiles_deleted ON profiles(profile_id, deleted_at);
CREATE INDEX ix_profiles_sync ON profiles(profile_id, sync_state, updated_at);

CREATE TABLE conflict_backup (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL,
  record_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sync_state TEXT NOT NULL DEFAULT 'local' CHECK (sync_state IN ('local','dirty','synced')),
  base_version TEXT,
  recovered_at TEXT,
  parent_uuid TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  entity TEXT NOT NULL, record_uuid TEXT NOT NULL, source TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX ix_conflict_backup_date ON conflict_backup(profile_id, record_date DESC);
CREATE INDEX ix_conflict_backup_deleted ON conflict_backup(profile_id, deleted_at);
CREATE INDEX ix_conflict_backup_sync ON conflict_backup(profile_id, sync_state, updated_at);

CREATE UNIQUE INDEX ix_profiles_active ON profiles(is_active) WHERE is_active = 1;
CREATE UNIQUE INDEX ix_diary_date ON diary_entry(profile_id, record_date) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX ix_habit_checkin_day ON habit_checkins(profile_id,parent_uuid,record_date) WHERE deleted_at IS NULL;
CREATE INDEX ix_wishlist_logs_parent ON wishlist_logs(profile_id,parent_uuid,created_at);
CREATE TABLE archive_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE sync_binding (
  profile_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  last_sync_at TEXT,
  cursor_time TEXT,
  cursor_id TEXT,
  last_error TEXT
);
CREATE TABLE photo_files (
  profile_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  uuid TEXT NOT NULL,
  original TEXT,
  thumbnail TEXT NOT NULL,
  thumb_dirty INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  PRIMARY KEY(profile_id,kind,uuid)
);
CREATE INDEX ix_photo_record ON photo_files(profile_id,ref_id,deleted_at);
INSERT INTO archive_meta (key,value) VALUES ('schema_version','1');
