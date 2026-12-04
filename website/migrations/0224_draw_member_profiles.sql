-- 「抽一下」群友群像卡面共创：支持 N/R/SR/SSR/UR 分稀有度独立配置卡面/称号/简介/语录/不限数量自定义稀有度天赋 + 群友互相投稿、本人确认上卡
CREATE TABLE IF NOT EXISTS draw_member_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  custom_title TEXT NOT NULL DEFAULT '',
  custom_quote TEXT NOT NULL DEFAULT '',
  custom_talents TEXT NOT NULL DEFAULT '[]',
  forms_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL,
  updated_by INTEGER
);

CREATE TABLE IF NOT EXISTS draw_member_submissions (
  id TEXT PRIMARY KEY,
  target_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  author_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_rarity TEXT NOT NULL DEFAULT 'R' CHECK(target_rarity IN ('N','R','SR','SSR','UR')),
  kind TEXT NOT NULL CHECK(kind IN ('talent','quote','title','blurb')),
  talent_rarity TEXT NOT NULL DEFAULT 'R' CHECK(talent_rarity IN ('N','R','SR','SSR','UR')),
  content TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  reviewed_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_draw_sub_target ON draw_member_submissions(target_user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_draw_sub_author ON draw_member_submissions(author_user_id, created_at DESC);
