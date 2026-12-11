import {settleRouletteTimeouts} from './abyss-roulette-timeouts.ts'
import {settleRouletteInvitations} from './abyss-roulette-invitations.ts'
export type RouletteProbation = {group_id:number;deadline:number;penalty_seconds:number;attempts:number;active_match:string|null}

export async function rouletteProbation(db:D1Database,uid:number) {
  return (await db.prepare(`SELECT group_id,deadline,penalty_seconds,attempts,active_match
    FROM abyss_roulette_probation WHERE user_id=? ORDER BY deadline,group_id`).bind(uid).all<RouletteProbation>()).results
}

// 请求和定时任务共用原子结算。离线也执行，晚调度不会延长实际禁言期限。
export async function settleRouletteProbation(db:D1Database,uid?:number) {
  await settleRouletteInvitations(db)
  await settleRouletteTimeouts(db)
  const rows=db.prepare(`SELECT match_id FROM abyss_roulette_probation_due ${uid===undefined?'':'WHERE user_id=?'}`)
  const due=await (uid===undefined?rows:rows.bind(uid)).all<{match_id:string}>()
  if(!due.results.length) return
  const ids=JSON.stringify(due.results.map(r=>r.match_id))
  const selected='match_id IN (SELECT value FROM json_each(?))'
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO chat_messages(group_id,user_id,body,created_at,updated_at,system_kind,system_ref)
      SELECT group_id,user_id,'狱门已开！'||label||' 未能在缓刑内翻盘，现已被送入地狱修罗，本群禁言 '
        ||(penalty_seconds/60)||' 分钟。群友们，目送这位勇士一路走好！',
        unixepoch(),unixepoch(),'roulette_exile_due',match_id
      FROM abyss_roulette_probation_due WHERE ${selected} AND due_at+penalty_seconds>unixepoch()`)
      .bind(ids),
    db.prepare(`WITH due AS MATERIALIZED (SELECT * FROM abyss_roulette_probation_due WHERE ${selected})
      INSERT INTO chat_exile_mutes(group_id,user_id,until_at)
      SELECT group_id,user_id,due_at+penalty_seconds FROM due WHERE due_at+penalty_seconds>unixepoch()
      ON CONFLICT(group_id,user_id) DO UPDATE SET until_at=max(until_at,excluded.until_at)`).bind(ids),
    db.prepare(`DELETE FROM abyss_roulette_probation WHERE match_id IN (
      SELECT match_id FROM abyss_roulette_probation_due WHERE ${selected})`).bind(ids),
  ])
}
