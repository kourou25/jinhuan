ALTER TABLE memes ADD COLUMN autumn_tag_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE leap_posts ADD COLUMN autumn_tag_ids TEXT NOT NULL DEFAULT '[]';

CREATE TABLE chat_polls (
  id TEXT PRIMARY KEY NOT NULL,
  group_id INTEGER NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
  creator_id INTEGER NOT NULL REFERENCES users(id),
  question TEXT NOT NULL,
  options TEXT NOT NULL,
  anonymous INTEGER NOT NULL CHECK (anonymous IN (0,1)),
  kind TEXT NOT NULL CHECK (kind IN ('general','autumn_tag')),
  created_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE INDEX chat_polls_creator ON chat_polls(creator_id,created_at);
CREATE INDEX chat_polls_group ON chat_polls(group_id);
CREATE UNIQUE INDEX chat_poll_message_ref ON chat_messages(system_ref) WHERE system_kind='chat_poll';
CREATE TABLE chat_poll_recipients (
  poll_id TEXT NOT NULL REFERENCES chat_polls(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (poll_id,user_id)
) WITHOUT ROWID;
CREATE INDEX chat_poll_recipients_user ON chat_poll_recipients(user_id);
CREATE TABLE chat_poll_votes (
  poll_id TEXT NOT NULL REFERENCES chat_polls(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  choice INTEGER NOT NULL CHECK (choice >= 0),
  revised INTEGER NOT NULL DEFAULT 0 CHECK (revised IN (0,1)),
  PRIMARY KEY (poll_id,user_id)
) WITHOUT ROWID;
CREATE INDEX chat_poll_votes_user ON chat_poll_votes(user_id);

CREATE TABLE autumn_tags (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  creator_id INTEGER REFERENCES users(id),
  poll_id TEXT UNIQUE REFERENCES chat_polls(id) ON DELETE SET NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','approved','rejected','deleted')),
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX autumn_tags_active_name ON autumn_tags(name_key) WHERE state IN ('pending','approved');
CREATE INDEX autumn_tags_pending ON autumn_tags(poll_id) WHERE state='pending';
CREATE INDEX autumn_tags_creator ON autumn_tags(creator_id,created_at DESC);
INSERT INTO autumn_tags (id,name,name_key,state,created_at) VALUES
  ('menswear','男装','男装','approved',0),
  ('womenswear','女装','女装','approved',0),
  ('4i','4i','4i','approved',0);

CREATE TABLE chat_rollcalls (
  id TEXT PRIMARY KEY NOT NULL,
  group_id INTEGER NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
  creator_id INTEGER NOT NULL REFERENCES users(id),
  topic TEXT NOT NULL,
  capacity INTEGER CHECK (capacity > 0),
  created_at INTEGER NOT NULL,
  ends_at INTEGER,
  closed_at INTEGER
);
CREATE INDEX chat_rollcalls_group ON chat_rollcalls(group_id);
CREATE INDEX chat_rollcalls_active ON chat_rollcalls(group_id,ends_at) WHERE closed_at IS NULL;
CREATE INDEX chat_rollcalls_creator ON chat_rollcalls(creator_id,created_at);
CREATE UNIQUE INDEX chat_rollcall_message_ref ON chat_messages(system_ref) WHERE system_kind='chat_rollcall';
CREATE TABLE chat_rollcall_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rollcall_id TEXT NOT NULL REFERENCES chat_rollcalls(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  UNIQUE(rollcall_id,user_id)
);
CREATE INDEX chat_rollcall_entries_order ON chat_rollcall_entries(rollcall_id,id);
CREATE INDEX chat_rollcall_entries_user ON chat_rollcall_entries(user_id);
