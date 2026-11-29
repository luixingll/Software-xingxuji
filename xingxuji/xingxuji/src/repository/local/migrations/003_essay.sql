CREATE TABLE IF NOT EXISTS essay_record (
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
  duration_sec INTEGER NOT NULL DEFAULT 0,
  title TEXT,
  content TEXT,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX IF NOT EXISTS ix_essay_date ON essay_record(profile_id,is_archived,record_date DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_essay_sync ON essay_record(profile_id,sync_state,updated_at);
CREATE INDEX IF NOT EXISTS ix_essay_deleted ON essay_record(profile_id,deleted_at);
UPDATE sync_binding SET cursor_time=NULL,cursor_id=NULL;
INSERT OR IGNORE INTO archive_meta(key,value) VALUES('essay_table','1');
