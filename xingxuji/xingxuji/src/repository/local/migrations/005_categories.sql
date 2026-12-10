CREATE TABLE IF NOT EXISTS categories (
  id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  module TEXT NOT NULL,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (profile_id,id)
);
CREATE INDEX IF NOT EXISTS idx_categories_module ON categories(profile_id,module,sort);
CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_name ON categories(profile_id,module,name_key);
CREATE INDEX IF NOT EXISTS idx_book_category ON book_record(profile_id,json_extract(data,'$.category_id'),is_archived,record_date);
CREATE INDEX IF NOT EXISTS idx_movie_category ON movie_record(profile_id,json_extract(data,'$.category_id'),is_archived,record_date);
CREATE INDEX IF NOT EXISTS idx_sport_category ON sport_record(profile_id,json_extract(data,'$.category_id'),is_archived,record_date);
CREATE INDEX IF NOT EXISTS idx_travel_category ON travel_record(profile_id,json_extract(data,'$.category_id'),is_archived,record_date);
CREATE INDEX IF NOT EXISTS idx_social_category ON social_record(profile_id,json_extract(data,'$.category_id'),is_archived,record_date);
CREATE INDEX IF NOT EXISTS idx_essay_category ON essay_record(profile_id,json_extract(data,'$.category_id'),is_archived,record_date);
CREATE INDEX IF NOT EXISTS idx_wish_category ON wishlist(profile_id,json_extract(data,'$.category_id'),is_archived,record_date);
CREATE INDEX IF NOT EXISTS idx_diary_category ON diary_entry(profile_id,json_extract(data,'$.category_id'),is_archived,record_date);
CREATE INDEX IF NOT EXISTS idx_contact_category ON contacts(profile_id,json_extract(data,'$.category_id'),is_archived,record_date);
INSERT OR IGNORE INTO archive_meta(key,value) VALUES('category_catalog','1');
