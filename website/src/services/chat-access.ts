import {ANON_GROUP_IDS,ANON_HISTORY_SECONDS,seesAnonGroup} from './identity-mask'
import {now} from '../lib/time'
import {b33Internal} from '../legacy/live-app.js'
import {independentGuessRequest,guessBansSql} from './guess-access'
import type {C} from '../types'
import {needUser} from './auth'
import {fail} from '../lib/http'
// 欢迎消息由现有入群触发器原子写入；复用其 ID 为分页提供下界。
// 老数据没有欢迎消息时，入群当秒的先后无法确认，从该秒之后开始展示。
export const CHAT_HISTORY_FLOOR=`COALESCE((SELECT MAX(j.id) FROM chat_messages j INDEXED BY idx_chat_msg_user
 WHERE j.user_id=cm.user_id AND j.created_at=cm.joined_at AND j.group_id=cm.group_id AND j.system_kind='join'),
 (SELECT MAX(m.id)+1 FROM chat_messages m INDEXED BY idx_chat_msg_at WHERE m.created_at=cm.joined_at AND m.group_id=cm.group_id),0)`
// 阅读授权只作用于非匿名群，并且不会改变真实入群时间或历史消息的操作权限。
const fullHistoryRead=`cm.full_history_read=1 AND cm.group_id NOT IN (${[...ANON_GROUP_IDS].join(',')})
 AND NOT EXISTS (SELECT 1 FROM chat_bans ban WHERE ban.group_id=cm.group_id AND ban.user_id=cm.user_id)`
export const CHAT_READ_SINCE=`CASE WHEN ${fullHistoryRead} THEN 0 ELSE cm.joined_at END`
export const CHAT_READ_FLOOR=`CASE WHEN ${fullHistoryRead} THEN 0 ELSE ${CHAT_HISTORY_FLOOR} END`
// 收藏与链接预览直接查消息 m，在 SQL 执行时应用与 memberAccess 相同的匿名窗口。
export function anonHistorySql(c:C) {
 return seesAnonGroup(c.env,c.get('user')) ? '1'
  : `(m.group_id NOT IN (${[...ANON_GROUP_IDS].join(',')}) OR m.created_at>=unixepoch()-${ANON_HISTORY_SECONDS})`
}
export type ChatGroup={real_joined_at?:number;id:number;name:string;is_default:number;created_at:number;joined_at:number;history_floor:number;last_read:number|null;away_from:number|null;is_abyss?:number}
export type ChatHistoryBoundary=Pick<ChatGroup,'joined_at'|'history_floor'>
export function assertChatHistory(g:ChatHistoryBoundary,id:number,createdAt:number){
 if(createdAt<g.joined_at||id<g.history_floor)fail(404,'消息不在你的可见范围内')
}
export async function needMember(c:C,gid:number,_legacyJoinDefault=false){
 return memberAccess(c,gid,false)
}
export async function needHistoryReader(c:C,gid:number){
 return memberAccess(c,gid,true)
}
async function memberAccess(c:C,gid:number,readHistory:boolean){
 const u=needUser(c)
 const since=readHistory?CHAT_READ_SINCE:'cm.joined_at', floor=readHistory?CHAT_READ_FLOOR:CHAT_HISTORY_FLOOR
 const g=await c.env.DB.prepare(`SELECT g.id,g.name,g.is_default,g.created_at,${since} AS joined_at,cm.last_read,cm.away_from,${floor} AS history_floor,
 EXISTS(SELECT 1 FROM chat_group_policy p WHERE p.group_id=g.id AND p.kind='abyss') AS is_abyss
 FROM chat_groups g LEFT JOIN chat_members cm ON cm.group_id=g.id AND cm.user_id=?
 AND NOT EXISTS(SELECT 1 FROM chat_group_policy p WHERE p.group_id=g.id AND p.kind='abyss'
   AND (cm.joined_at+28800)/86400<>(unixepoch()+28800)/86400)
 WHERE g.id=?`).bind(u.id,gid).first<ChatGroup>()
 if(!g)fail(404,'群不存在')
 if(await independentGuessRequest(c,gid)){
  if(await c.env.DB.prepare(`SELECT 1 FROM ${guessBansSql} WHERE group_id=? AND user_id=?`).bind(gid,u.id).first())fail(403,'当前账号暂不可参与游戏')
  return {u,g:{...g!,joined_at:0,history_floor:0,last_read:0,away_from:null}}
 }
 if(g!.last_read==null){
  if(g!.is_abyss)fail(403,'请先申请加入今日地狱修罗','abyss_membership_expired')
  if(await b33Internal(c.env.DB,gid))fail(404,'群不存在')
  const ban=await c.env.DB.prepare('SELECT kind FROM chat_bans WHERE group_id=? AND user_id=?').bind(gid,u.id).first<{kind:string}>()
  if(ban)fail(403,ban.kind==='left'?'你已自行退出群聊，请保持看图的纯粹':'群聊已临时关闭')
  fail(403,'请先在群聊页面申请加入，管理员通过后可查看消息')
 }
 // 匿名群（chat/1）：除站长外只能看最近 24 小时的消息（消息列表、搜索、文件、跳转都以 joined_at 为下界）
 if(ANON_GROUP_IDS.has(gid)&&!seesAnonGroup(c.env,u))return {u,g:{...g!,real_joined_at:g!.joined_at,joined_at:Math.max(Number(g!.joined_at)||0,now()-ANON_HISTORY_SECONDS)}}
 return {u,g:g!}
}
export async function assertCurrentAccess(c:C,uid:number,gid?:number){
 const user=await c.env.DB.prepare("SELECT id FROM users WHERE id=? AND disabled=0 AND kind='user'").bind(uid).first()
 if(!user)fail(403,'账号暂不可用')
 if(gid!==undefined){
  if(await independentGuessRequest(c,gid)){
   if(await c.env.DB.prepare(`SELECT 1 FROM ${guessBansSql} WHERE group_id=? AND user_id=?`).bind(gid,uid).first())fail(403,'当前账号暂不可参与游戏')
   return
  }
  const member=await c.env.DB.prepare(`SELECT 1 FROM chat_members m JOIN chat_groups g ON g.id=m.group_id
  WHERE m.group_id=?1 AND m.user_id=?2
  AND NOT EXISTS(SELECT 1 FROM chat_group_policy p WHERE p.group_id=?1 AND p.kind='abyss'
    AND (m.joined_at+28800)/86400<>(unixepoch()+28800)/86400)
  AND NOT EXISTS(SELECT 1 FROM chat_bans b WHERE b.group_id=?1 AND b.user_id=?2)`).bind(gid,uid).first()
  if(!member)fail(403,'你不在这个群里')
 }
}
