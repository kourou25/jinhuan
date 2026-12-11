ALTER TABLE abyss_roulette_matches ADD COLUMN invited_user INTEGER REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE abyss_roulette_matches ADD COLUMN invited_name TEXT;
ALTER TABLE abyss_roulette_matches ADD COLUMN invited_ref TEXT;
ALTER TABLE abyss_roulette_matches ADD COLUMN invite_state TEXT CHECK(invite_state IN ('pending','accepted','rejected','cancelled','expired'));
ALTER TABLE abyss_roulette_matches ADD COLUMN revenge_root TEXT;
ALTER TABLE abyss_roulette_matches ADD COLUMN revenge_count INTEGER NOT NULL DEFAULT 0;
CREATE INDEX abyss_roulette_invited ON abyss_roulette_matches(invited_user,status,expires_at) WHERE invited_user IS NOT NULL;
CREATE INDEX abyss_roulette_invite_waiting ON abyss_roulette_matches(expires_at) WHERE status='waiting' AND invited_user IS NOT NULL;
CREATE INDEX abyss_roulette_revenge ON abyss_roulette_matches(revenge_root,host,revenge_count) WHERE revenge_root IS NOT NULL;

CREATE TRIGGER abyss_roulette_invite_created AFTER INSERT ON abyss_roulette_matches
WHEN NEW.invited_user IS NOT NULL BEGIN
  INSERT INTO chat_realtime_user_events(user_id,group_id,kind)
    VALUES(NEW.host,NEW.group_id,'group'),(NEW.invited_user,NEW.group_id,'group');
END;

DROP TRIGGER abyss_roulette_open;
CREATE TRIGGER abyss_roulette_open AFTER INSERT ON abyss_roulette_matches BEGIN
  UPDATE abyss_roulette_matches SET status='closed',version=version+1
    WHERE day=NEW.day AND status IN ('waiting','playing') AND id<>NEW.id AND (host=NEW.host OR guest=NEW.host);
  INSERT INTO chat_messages(group_id,user_id,body,created_at,updated_at,system_kind,system_ref)
  VALUES(NEW.group_id,NEW.host,CASE WHEN NEW.revenge_root IS NOT NULL THEN
      NEW.host_name||' 向 '||COALESCE(NEW.invited_name,NEW.guest_name)||' 发起了第 '||NEW.revenge_count||' 次复仇。'
    WHEN NEW.invited_user IS NOT NULL THEN NEW.host_name||' 向 '||NEW.invited_name||' 发出了恶魔轮盘 PK 邀请，三十秒内接招，看看谁会成为下一只乌鸡！'
    ELSE NEW.host_name||' 摆下了恶魔轮盘赌桌：有胆应战，没胆围观，今晚谁来当乌鸡？' END,
    unixepoch(),unixepoch(),'roulette_open',NEW.id);
END;
DROP TRIGGER abyss_roulette_accept;
CREATE TRIGGER abyss_roulette_accept AFTER UPDATE OF status ON abyss_roulette_matches
WHEN OLD.status='waiting' AND NEW.status='playing' BEGIN
  UPDATE abyss_roulette_matches SET status='closed',version=version+1
    WHERE day=NEW.day AND status IN ('waiting','playing') AND id<>NEW.id AND (host=NEW.guest OR guest=NEW.guest);
  DELETE FROM abyss_roulette_opponents WHERE user_id IN (
    SELECT user_id FROM abyss_roulette_rewards WHERE user_id IN (NEW.host,NEW.guest)
      AND (active_match IS NOT NULL OR streak_until<=unixepoch() OR NOT EXISTS(SELECT 1 FROM abyss_chat WHERE group_id=NEW.group_id)));
  UPDATE abyss_roulette_rewards SET active_match=NEW.id,
    streak=(SELECT count(*) FROM abyss_roulette_opponents WHERE user_id=abyss_roulette_rewards.user_id),
    streak_until=COALESCE((SELECT max(credited_at)+7200 FROM abyss_roulette_opponents WHERE user_id=abyss_roulette_rewards.user_id),0),
    choice=CASE WHEN in_hell=1 AND choice IS NULL THEN 'stay' ELSE choice END
    WHERE user_id IN (NEW.host,NEW.guest);
  INSERT INTO chat_messages(group_id,user_id,body,created_at,updated_at,system_kind,system_ref)
  SELECT NEW.group_id,NEW.host,NEW.guest_name||' 接下了 '||NEW.host_name||' 的赌局，围观席的瓜子可以端上来了！',
    unixepoch(),unixepoch(),'roulette_join',NEW.id WHERE NEW.revenge_root IS NULL;
END;
CREATE TRIGGER abyss_roulette_invite_resolved AFTER UPDATE OF status ON abyss_roulette_matches
WHEN NEW.invited_user IS NOT NULL AND OLD.status='waiting' AND NEW.status<>'waiting' BEGIN
  UPDATE abyss_roulette_matches SET invite_state=CASE WHEN NEW.status='playing' THEN 'accepted'
    WHEN OLD.expires_at<=unixepoch() THEN 'expired'
    WHEN NEW.invite_state='rejected' THEN 'rejected' ELSE 'cancelled' END WHERE id=NEW.id;
END;
CREATE TRIGGER abyss_roulette_invite_notify AFTER UPDATE OF invite_state ON abyss_roulette_matches
WHEN OLD.invite_state IS NOT NEW.invite_state BEGIN
  INSERT INTO chat_realtime_user_events(user_id,group_id,kind)
    VALUES(NEW.host,NEW.group_id,'group'),(NEW.invited_user,NEW.group_id,'group');
END;
CREATE TRIGGER abyss_roulette_invite_target BEFORE UPDATE OF status ON abyss_roulette_matches
WHEN OLD.status='waiting' AND NEW.status='playing' AND OLD.invited_user IS NOT NULL BEGIN
  SELECT CASE WHEN NEW.guest IS NOT OLD.invited_user OR OLD.expires_at<=unixepoch()
    THEN RAISE(ABORT,'roulette_invitation_unavailable') END;
END;
