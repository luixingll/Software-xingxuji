CREATE TABLE IF NOT EXISTS meta_cache (
  ext_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  cover_path TEXT,
  cached_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meta_cache_recent ON meta_cache(cached_at DESC);
INSERT OR IGNORE INTO archive_meta(key,value) VALUES('media_metadata_cache','1');
