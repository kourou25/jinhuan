// 等待邀请不算开打，不结算胜负、不增加缓刑罚时；在线请求和后台任务共同清理。
export async function settleRouletteInvitations(db:D1Database) {
  await db.prepare(`UPDATE abyss_roulette_matches SET status='closed',version=version+1
    WHERE status='waiting' AND invited_user IS NOT NULL AND (expires_at<=unixepoch()
      OR id NOT IN (SELECT id FROM abyss_roulette_live)
      OR NOT EXISTS(SELECT 1 FROM abyss_roulette_entries e WHERE e.group_id=abyss_roulette_matches.group_id AND e.user_id=invited_user)
      OR NOT (EXISTS(SELECT 1 FROM abyss_chat WHERE group_id=abyss_roulette_matches.group_id)
        OR EXISTS(SELECT 1 FROM abyss_roulette_rooms WHERE group_id=abyss_roulette_matches.group_id)))`).run()
}

export async function pendingRouletteInvitations(db:D1Database,uid:number) {
  return (await db.prepare(`SELECT m.id,m.group_id,g.name AS group_name,m.host_name,m.invited_name,
    m.expires_at AS deadline,m.invited_user=?1 AS incoming,
    EXISTS(SELECT 1 FROM abyss_chat WHERE group_id=m.group_id) AS hell
    FROM abyss_roulette_matches m JOIN chat_groups g ON g.id=m.group_id
    WHERE (m.host=?1 OR m.invited_user=?1) AND m.status='waiting' AND m.invite_state='pending'
      AND m.expires_at>unixepoch() AND m.id IN (SELECT id FROM abyss_roulette_live)
    ORDER BY m.created_at,m.id LIMIT 20`).bind(uid).all()).results
}
