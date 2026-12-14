UPDATE movie_record SET data=json_set(data,'$.status','wishlist') WHERE json_extract(data,'$.status')='watching';
INSERT OR IGNORE INTO archive_meta(key,value) VALUES('movie_status_cleanup','1');
