ALTER TABLE rudel_group_messages ADD COLUMN photo_id TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX rudel_message_photo ON rudel_group_messages(photo_id) WHERE photo_id<>'';
CREATE TABLE rudel_photos (
 id TEXT PRIMARY KEY,
 group_id TEXT NOT NULL REFERENCES rudel_groups(id),
 event_id TEXT NOT NULL,
 sender_id TEXT NOT NULL REFERENCES guest_participations(id),
 size INTEGER NOT NULL,
 digest TEXT NOT NULL,
 ready INTEGER NOT NULL DEFAULT 0 CHECK(ready IN (0,1)),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE INDEX rudel_photos_expiry ON rudel_photos(expires_at);
CREATE INDEX rudel_photos_group ON rudel_photos(group_id);
CREATE INDEX rudel_photos_sender ON rudel_photos(sender_id,created_at);
