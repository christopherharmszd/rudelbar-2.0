CREATE TABLE IF NOT EXISTS rudel_groups (
 id TEXT PRIMARY KEY,
 event_id TEXT NOT NULL,
 name TEXT NOT NULL,
 admin_id TEXT NOT NULL REFERENCES guest_participations(id),
 created_by TEXT NOT NULL REFERENCES guest_participations(id),
 client_key TEXT NOT NULL,
 invite TEXT NOT NULL UNIQUE,
 created_at INTEGER NOT NULL,
 UNIQUE(event_id,created_by,client_key)
);

CREATE TABLE IF NOT EXISTS rudel_group_members (
 group_id TEXT NOT NULL REFERENCES rudel_groups(id) ON DELETE CASCADE,
 participant_id TEXT NOT NULL REFERENCES guest_participations(id),
 state TEXT NOT NULL CHECK(state IN ('pending','active','denied','removed','left')),
 joined_seq INTEGER NOT NULL DEFAULT 0,
 read_seq INTEGER NOT NULL DEFAULT 0,
 changed_at INTEGER NOT NULL,
 PRIMARY KEY(group_id,participant_id)
);
CREATE INDEX IF NOT EXISTS rudel_member_by_guest ON rudel_group_members(participant_id,state,group_id);

CREATE TABLE IF NOT EXISTS rudel_group_messages (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 group_id TEXT NOT NULL REFERENCES rudel_groups(id) ON DELETE CASCADE,
 sender_id TEXT NOT NULL REFERENCES guest_participations(id),
 client_key TEXT NOT NULL,
 name TEXT NOT NULL,
 body TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 UNIQUE(group_id,sender_id,client_key)
);
CREATE INDEX IF NOT EXISTS rudel_group_message_history ON rudel_group_messages(group_id,seq);
CREATE INDEX IF NOT EXISTS rudel_group_message_expiry ON rudel_group_messages(expires_at);

CREATE TRIGGER IF NOT EXISTS rudel_signal_join_request AFTER INSERT ON rudel_group_members BEGIN
 UPDATE app_live_signal_clock SET revision=revision+1 WHERE id=1;
 INSERT INTO app_live_signals(event_id,audience,recipient,topic,revision,changed_at)
 SELECT g.event_id,'guest','g:'||g.admin_id,'rudel',c.revision,NEW.changed_at
 FROM rudel_groups g,app_live_signal_clock c WHERE g.id=NEW.group_id AND c.id=1
 ON CONFLICT(event_id,audience,recipient,topic) DO UPDATE SET revision=excluded.revision,changed_at=excluded.changed_at;
END;

CREATE TRIGGER IF NOT EXISTS rudel_signal_membership AFTER UPDATE OF state ON rudel_group_members
 WHEN NEW.state<>OLD.state BEGIN
 UPDATE app_live_signal_clock SET revision=revision+1 WHERE id=1;
 INSERT INTO app_live_signals(event_id,audience,recipient,topic,revision,changed_at)
 SELECT g.event_id,'guest','g:'||m.participant_id,'rudel',c.revision,NEW.changed_at
 FROM rudel_groups g JOIN rudel_group_members m ON m.group_id=g.id,app_live_signal_clock c
 WHERE g.id=NEW.group_id AND c.id=1 AND (m.participant_id=NEW.participant_id OR m.participant_id=g.admin_id OR m.state='active' AND (NEW.state='active' OR OLD.state='active'))
 ON CONFLICT(event_id,audience,recipient,topic) DO UPDATE SET revision=excluded.revision,changed_at=excluded.changed_at;
END;

CREATE TRIGGER IF NOT EXISTS rudel_signal_admin AFTER UPDATE OF admin_id ON rudel_groups
 WHEN NEW.admin_id<>OLD.admin_id BEGIN
 UPDATE app_live_signal_clock SET revision=revision+1 WHERE id=1;
 INSERT INTO app_live_signals(event_id,audience,recipient,topic,revision,changed_at)
 SELECT NEW.event_id,'guest','g:'||m.participant_id,'rudel',c.revision,CAST(unixepoch('subsec')*1000 AS INTEGER)
 FROM rudel_group_members m,app_live_signal_clock c WHERE m.group_id=NEW.id AND m.state='active' AND c.id=1
 ON CONFLICT(event_id,audience,recipient,topic) DO UPDATE SET revision=excluded.revision,changed_at=excluded.changed_at;
END;

CREATE TRIGGER IF NOT EXISTS rudel_signal_message AFTER INSERT ON rudel_group_messages BEGIN
 UPDATE app_live_signal_clock SET revision=revision+1 WHERE id=1;
 INSERT INTO app_live_signals(event_id,audience,recipient,topic,revision,changed_at)
 SELECT g.event_id,'guest','g:'||m.participant_id,'rudel',c.revision,NEW.created_at
 FROM rudel_groups g JOIN rudel_group_members m ON m.group_id=g.id,app_live_signal_clock c
 WHERE g.id=NEW.group_id AND m.state='active' AND m.participant_id<>NEW.sender_id AND c.id=1
 ON CONFLICT(event_id,audience,recipient,topic) DO UPDATE SET revision=excluded.revision,changed_at=excluded.changed_at;
END;
