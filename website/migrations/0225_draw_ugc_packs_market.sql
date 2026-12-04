-- 「抽一下」社区共创卡包工坊 + 5 分钟随机 6 包集市货架 + 升级领取传说棱镜包
CREATE TABLE IF NOT EXISTS draw_custom_packs (
  id TEXT PRIMARY KEY,
  creator_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  forked_from TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  badge TEXT NOT NULL DEFAULT '社区共创',
  desc TEXT NOT NULL DEFAULT '',
  action_verb TEXT NOT NULL DEFAULT '',
  card_count INTEGER NOT NULL DEFAULT 1 CHECK(card_count BETWEEN 1 AND 10),
  min_rarity TEXT NOT NULL DEFAULT 'N' CHECK(min_rarity IN ('N','R','SR','SSR','UR')),
  allowed_rarities TEXT NOT NULL DEFAULT '["N","R","SR","SSR","UR"]',
  include_jinhuan INTEGER NOT NULL DEFAULT 0 CHECK(include_jinhuan IN (0,1)),
  base_themes TEXT NOT NULL DEFAULT '[]',
  colors TEXT NOT NULL DEFAULT '["#1e3a5f","#102038","#7cc4ff"]',
  price INTEGER NOT NULL CHECK(price >= 100),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
  open_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_draw_cpacks_status ON draw_custom_packs(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_draw_cpacks_creator ON draw_custom_packs(creator_user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS draw_custom_cards (
  id TEXT PRIMARY KEY,
  pack_id TEXT NOT NULL,
  creator_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  rarity TEXT NOT NULL CHECK(rarity IN ('N','R','SR','SSR','UR')),
  title TEXT NOT NULL DEFAULT '',
  era TEXT NOT NULL DEFAULT '',
  blurb TEXT NOT NULL DEFAULT '',
  quote TEXT NOT NULL DEFAULT '',
  bg_theme TEXT NOT NULL DEFAULT 'world',
  custom_bg TEXT NOT NULL DEFAULT '',
  custom_avatar TEXT NOT NULL DEFAULT '',
  palette_idx INTEGER NOT NULL DEFAULT -1,
  stats TEXT NOT NULL DEFAULT '[65,65,65,65,65,65]',
  talents TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_draw_ccards_pack ON draw_custom_cards(pack_id, status, rarity);
CREATE INDEX IF NOT EXISTS idx_draw_ccards_status ON draw_custom_cards(status, rarity);
CREATE INDEX IF NOT EXISTS idx_draw_ccards_creator ON draw_custom_cards(creator_user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS draw_market_state (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  window_start INTEGER NOT NULL,
  slots_json TEXT NOT NULL DEFAULT '[]',
  bought_json TEXT NOT NULL DEFAULT '[]',
  refresh_count INTEGER NOT NULL DEFAULT 0,
  claimed_legend_levels TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);
