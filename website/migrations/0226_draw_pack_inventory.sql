-- 「抽一下」卡包背包库存：市场购买与等级领取先入背包，回主页再手动撕开
CREATE TABLE IF NOT EXISTS draw_pack_inventory (
  user_id INTEGER NOT NULL,
  pack_id TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 0 CHECK(qty >= 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, pack_id)
);

CREATE INDEX IF NOT EXISTS idx_draw_pack_inv_user ON draw_pack_inventory(user_id, qty DESC);
