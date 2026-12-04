-- 「抽一下」：主题人物卡包收集小游戏（云存档 + D 币购买 + 站内群像 + 群聊晒卡 + 全站榜单）
CREATE TABLE IF NOT EXISTS draw_players (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL DEFAULT 1 CHECK(level >= 1),
  exp INTEGER NOT NULL DEFAULT 0 CHECK(exp >= 0),
  free_packs INTEGER NOT NULL DEFAULT 10 CHECK(free_packs >= 0),
  free_refill_at INTEGER NOT NULL,
  total_draws INTEGER NOT NULL DEFAULT 0 CHECK(total_draws >= 0),
  total_ur INTEGER NOT NULL DEFAULT 0 CHECK(total_ur >= 0),
  total_ssr INTEGER NOT NULL DEFAULT 0 CHECK(total_ssr >= 0),
  jinhuan_draws INTEGER NOT NULL DEFAULT 0 CHECK(jinhuan_draws >= 0),
  owner_hits INTEGER NOT NULL DEFAULT 0 CHECK(owner_hits >= 0),
  best_score INTEGER NOT NULL DEFAULT 0 CHECK(best_score BETWEEN 0 AND 100),
  best_card_id TEXT,
  claimed_milestones TEXT NOT NULL DEFAULT '[]',
  pity_ssr INTEGER NOT NULL DEFAULT 0 CHECK(pity_ssr >= 0),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_draw_players_level ON draw_players(level DESC, exp DESC);
CREATE INDEX IF NOT EXISTS idx_draw_players_luck ON draw_players(total_ur DESC, total_ssr DESC, total_draws ASC);

CREATE TABLE IF NOT EXISTS draw_cards (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL,
  batch_idx INTEGER NOT NULL DEFAULT 0,
  pack_id TEXT NOT NULL,
  theme TEXT NOT NULL,
  char_key TEXT NOT NULL,
  target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  rarity TEXT NOT NULL CHECK(rarity IN ('N','R','SR','SSR','UR')),
  form_label TEXT NOT NULL DEFAULT '',
  serial INTEGER NOT NULL,
  score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 100),
  stats TEXT NOT NULL,
  talents TEXT NOT NULL,
  is_new INTEGER NOT NULL DEFAULT 0 CHECK(is_new IN (0,1)),
  favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1)),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_draw_cards_user ON draw_cards(user_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_draw_cards_batch ON draw_cards(user_id, batch_id, batch_idx);
CREATE INDEX IF NOT EXISTS idx_draw_cards_score ON draw_cards(score DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_draw_cards_fav ON draw_cards(user_id, favorite, created_at DESC);

CREATE TABLE IF NOT EXISTS draw_collection (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  theme TEXT NOT NULL,
  char_key TEXT NOT NULL,
  rarity TEXT NOT NULL CHECK(rarity IN ('N','R','SR','SSR','UR')),
  count INTEGER NOT NULL DEFAULT 1 CHECK(count >= 1),
  best_score INTEGER NOT NULL CHECK(best_score BETWEEN 0 AND 100),
  best_card_id TEXT NOT NULL,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, char_key, rarity)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_draw_collection_user_theme ON draw_collection(user_id, theme);

CREATE TABLE IF NOT EXISTS draw_achievements (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ach_id TEXT NOT NULL,
  got_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, ach_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS draw_opt_out (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  at INTEGER NOT NULL
);
