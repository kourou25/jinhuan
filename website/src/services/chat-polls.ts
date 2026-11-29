import type { C } from '../types'
import type { Env } from '../env'
import { fail } from '../lib/http'
import { CHAT_HISTORY_FLOOR } from './chat-access'

type DB = Env['DB']
export type PollInput = { id: string; gid: number; uid: number; question: string; options: string[]; anonymous: boolean; kind: 'general' | 'autumn_tag'; at: number; ends: number }
export const chatActivityMember = `EXISTS(SELECT 1 FROM chat_members cm WHERE cm.group_id=p.group_id AND cm.user_id=?2
 AND m.created_at>=cm.joined_at AND m.id>=${CHAT_HISTORY_FLOOR}) AND NOT EXISTS(SELECT 1 FROM chat_bans WHERE group_id=p.group_id AND user_id=?2)`

export const rollcallIsLive=(table:string)=>`${table}.closed_at IS NULL AND (${table}.ends_at IS NULL OR ${table}.ends_at>unixepoch())`

export function pollInsert(db: DB, p: PollInput) {
  return db.prepare(`INSERT OR IGNORE INTO chat_polls(id,group_id,creator_id,question,options,anonymous,kind,created_at,ends_at)
  SELECT ?1,g.id,?3,?4,?5,?6,?7,?8,?9 FROM chat_groups g WHERE g.id=?2 AND
  ((?7='autumn_tag' AND EXISTS(SELECT 1 FROM autumn_tags WHERE id=?1 AND creator_id=?3 AND state='pending')) OR (?7='general' AND EXISTS(SELECT 1 FROM chat_members WHERE group_id=g.id AND user_id=?3)
    AND NOT EXISTS(SELECT 1 FROM chat_bans WHERE group_id=g.id AND user_id=?3)
    AND NOT EXISTS(SELECT 1 FROM chat_polls WHERE creator_id=?3 AND created_at>?8-60 AND kind='general')))`)
    .bind(p.id,p.gid,p.uid,p.question,JSON.stringify(p.options),p.anonymous ? 1 : 0,p.kind,p.at,p.ends)
}

// All statements run in one transaction. The message is inserted last so its uniqueness also guards retries of the recipient snapshot.
export function pollAnnouncement(db: DB, p: PollInput) {
  const guard = `p.id=?1 AND p.creator_id=?2 AND p.group_id=?3 AND NOT EXISTS(SELECT 1 FROM chat_messages WHERE system_kind='chat_poll' AND system_ref=p.id)`
  return [db.prepare(`INSERT INTO chat_poll_recipients(poll_id,user_id)
    SELECT p.id,cm.user_id FROM chat_polls p JOIN chat_members cm ON cm.group_id=p.group_id JOIN users u ON u.id=cm.user_id
    WHERE ${guard} AND u.kind='user' AND u.disabled=0 AND (p.kind='general' OR u.id<>p.creator_id)
    AND NOT EXISTS(SELECT 1 FROM chat_bans WHERE group_id=cm.group_id AND user_id=cm.user_id)`).bind(p.id,p.uid,p.gid),
  db.prepare(`INSERT INTO chat_messages(group_id,user_id,body,created_at,updated_at,system_kind,system_ref)
    SELECT p.group_id,p.creator_id,p.question,p.created_at,p.created_at,'chat_poll',p.id FROM chat_polls p WHERE ${guard}`).bind(p.id,p.uid,p.gid)]
}

export function pollMessage(db: DB, id: string) {
  return db.prepare("SELECT id FROM chat_messages WHERE system_kind='chat_poll' AND system_ref=?").bind(id).first<{id:number}>()
}

export async function checkPollPosting(c: C, u: { id:number; silenced?:number|null }) {
  if (u.silenced) fail(403,'你在 Linux.DO 处于禁言状态')
  const limited = await c.env.DB.prepare("SELECT 1 FROM user_limits WHERE user_id=? AND kind='chat' AND (until=0 OR until>unixepoch())").bind(u.id).first()
  if (limited) fail(403,'当前账号暂不可发起投票')
}

export const activityMessageId = (raw: string | undefined) => {
  const id = Number(raw)
  if (!Number.isSafeInteger(id) || id<=0) fail(400,'编号无效')
  return id
}
export const activityRequestId = (raw: unknown) => typeof raw==='string'&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(raw)?raw:fail(400,'请求编号无效')
export function activityText(v:unknown,max:number,optional=false) {
  if (typeof v!=='string') return fail(400,'请输入文字')
  const s=v.trim()
  if ((!s&&!optional)||[...s].length>max||/[\p{Cc}\p{Cf}]/u.test(s)) fail(400,`请输入 ${optional?0:1}–${max} 个可见字符`)
  return s
}
export function activityDeadline(b:Record<string,unknown>,at:number,optional=false) {
  if (optional&&b.ends_at==null&&b.minutes==null) return null
  const end=b.ends_at===undefined&&typeof b.minutes==='number'?at+b.minutes*60:b.ends_at
  if (typeof end!=='number'||!Number.isSafeInteger(end)||end<=at||end>at+10080*60) return fail(400,'截止时间须在当前时间之后、7 天以内')
  return end
}
