-- 礼物码领取记录：每个用户每个码只能领一次
CREATE TABLE IF NOT EXISTS draw_gift_claims (
  user_id    INTEGER NOT NULL,
  code       TEXT    NOT NULL,
  card_id    TEXT    NOT NULL,
  claimed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, code)
);
CREATE INDEX IF NOT EXISTS idx_draw_gift_claims_card ON draw_gift_claims(card_id);
