import { Hono } from 'hono'
import type { C, Ctx, User } from '../types'
import { boundedJson, fail, sameOrigin } from '../lib/http'
import { isChatAdmin, isOwner, needUser } from '../services/auth'
import { assertCurrentAccess, assertChatHistory, needMember, needHistoryReader } from '../services/chat-access'
import { isAnonGroup, publicChatName, exileAuthorLabel } from '../services/anon-identity'
import { activityMessageId } from '../services/chat-polls'
import { AI_LEVELS, aiProfile, isAiLevel, boardView, finishComputerTurn, play, startTableBoard } from '../services/abyss-roulette-game'
import type { AiLevel, Board, Move, Seat } from '../services/abyss-roulette-game'
import { rouletteNicknames } from '../services/abyss-roulette-nicknames'
import { seesAnonGroup } from '../services/identity-mask'
import { rouletteProbation, settleRouletteProbation } from '../services/abyss-roulette-probation'
import { pendingRouletteInvitations } from '../services/abyss-roulette-invitations'

export const roulette = new Hono<Ctx>()
const base = '/api/chat/groups/:gid/roulette'
const emotes = ['👏','😂','😱','😈','🤫','💀'] as const
const daySQL = '(unixepoch()+28800)/86400'
const openSQL = 'EXISTS(SELECT 1 FROM abyss_chat WHERE group_id=?1) OR EXISTS(SELECT 1 FROM abyss_roulette_rooms WHERE group_id=?1)'
const eligibleSQL = 'EXISTS(SELECT 1 FROM abyss_roulette_entries WHERE group_id=?1 AND user_id=?2)'
const busySQL = 'EXISTS(SELECT 1 FROM abyss_roulette_seats WHERE user_id=?2)'
type Match = {
  id:string; group_id:number; mode:'pc'|'pvp'; status:'playing'|'waiting'|'finished'|'closed'
  host:number; guest:number|null; host_name:string; guest_name:string|null
  turn_deadline:number; board:string|null; version:number; winner:Seat|null; created_at:number; finished_at:number|null; expires_at:number
  invited_user:number|null;invited_name:string|null;invited_ref:string|null;invite_state:string|null;revenge_root:string|null;revenge_count:number
}
type Entry = {origin:number|null}
type Room = {gid:number; user:User; db:D1Database; hell:boolean; abyssId:number; entry:Entry|null; since:number; manager:boolean}
type Reward = {match_id:string;match_group:number;protected_until:number;origin:number|null;in_hell:number;
  choice:'stay'|'leave'|null;streak:number;streak_until:number;departure_tier:number}

function token(value:unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{32}$/.test(value)) return fail(400,'赌桌编号无效')
  return value
}

async function room(c:C,receipt?:string):Promise<Room> {
  const gid=activityMessageId(c.req.param('gid')), user=needUser(c), db=c.env.DB
  await settleRouletteProbation(db,user.id)
  const abyss=await db.prepare('SELECT group_id FROM abyss_chat').first<{group_id:number}>()
  const abyssId=abyss?.group_id ?? 0, hell=gid===abyssId
  let since=0
  if (!hell) {
    const {g}=await needMember(c,gid)
    await assertCurrentAccess(c,user.id,gid)
    since=g.joined_at
  }
  const entry=await db.prepare('SELECT origin FROM abyss_roulette_entries WHERE group_id=? AND user_id=? ORDER BY exiled_until DESC,origin LIMIT 1')
    .bind(gid,user.id).first<Entry>()
  if (hell && !entry) {
    const mine=receipt && await db.prepare(`SELECT 1 FROM abyss_roulette_matches m WHERE id=? AND group_id=? AND day=${daySQL}
      AND status='finished' AND ? IN (host,guest) AND NOT EXISTS(
        SELECT 1 FROM chat_bans WHERE group_id=m.group_id AND user_id=? AND kind<>'left')`).bind(receipt,gid,user.id,user.id).first()
    if (!mine) return fail(403,'请先进入今日地狱修罗，或在放逐期间进入轮盘。')
  }
  return {gid,user,db,hell,abyssId,entry,since,manager:isChatAdmin(user)||isOwner(c,user)}
}

function seat(m:Pick<Match,'host'|'guest'>,uid:number): Seat|null {
  return uid===m.host ? 0 : uid===m.guest ? 1 : null
}

async function duelOrigin(c:C,r:Room, requested:unknown) {
  if (!r.hell || r.entry?.origin != null || requested == null) return r.entry?.origin ?? null
  if (typeof requested!=='number' || !Number.isSafeInteger(requested) || requested<=0 || requested===r.gid)
    return fail(400,'请选择自己的普通群')
  await assertCurrentAccess(c,r.user.id,requested)
  return requested
}

async function match(r:Room,id:string) {
  const m=await r.db.prepare(`SELECT * FROM abyss_roulette_matches WHERE id=? AND group_id=? AND day=${daySQL}
    AND created_at>=?`).bind(id,r.gid,r.since).first<Match>()
  if (!m) return fail(404,'赌桌不存在或已在零点清场')
  return m
}

function summary(m:Match,uid:number) {
  return {id:m.id,group_id:m.group_id,mode:m.mode,status:m.status,names:[m.host_name,m.guest_name??m.invited_name],seat:seat(m,uid),
    winner:m.winner,expires_at:m.expires_at,turn_deadline:m.turn_deadline,revenge_count:m.revenge_count??0,
    invitation:m.invited_user==null?null:{mine:m.invited_user===uid,state:m.invite_state,deadline:m.expires_at}}
}

function reward(r:Pick<Room,'user'|'db'>) {
  return r.db.prepare(`SELECT match_id,match_group,protected_until,origin,in_hell,choice,
    CASE WHEN streak_until>unixepoch() AND (active_match IS NULL OR EXISTS(
      SELECT 1 FROM abyss_roulette_live WHERE id=active_match)) THEN streak ELSE 0 END AS streak,
    streak_until,departure_tier
    FROM abyss_roulette_rewards WHERE user_id=? AND (day=${daySQL} OR protected_until>unixepoch() OR streak_until>unixepoch())`)
    .bind(r.user.id).first<Reward>()
}

async function requireRetryConsent(r:Room,ack:unknown,replayed:()=>Promise<unknown>) {
  const pending=await rouletteProbation(r.db,r.user.id)
  if(pending.some(p=>p.attempts>0)&&ack!==true&&!await replayed()) fail(400,'再挑战将增加五分钟放逐禁言，请先确认','roulette_probation_retry_ack')
}

export function pendingRouletteCrowns(db:D1Database,uid:number) {
  return db.prepare(`SELECT m.id,m.group_id,m.body,m.created_at+600 AS expires_at FROM abyss_roulette_crowns q
    JOIN chat_messages m ON m.id=q.message_id JOIN chat_members cm ON cm.group_id=m.group_id AND cm.user_id=q.user_id
    WHERE q.user_id=? AND m.deleted=0 AND m.created_at>=cm.joined_at AND m.created_at>unixepoch()-600
      AND NOT EXISTS(SELECT 1 FROM chat_bans b WHERE b.group_id=cm.group_id AND b.user_id=cm.user_id)
    ORDER BY m.id`).bind(uid).all<{id:number;group_id:number;body:string;expires_at:number}>()
}
roulette.get('/api/chat/roulette/crowns',async c=>{
  const u=needUser(c)
  return c.json({viewer:u.id,items:(await pendingRouletteCrowns(c.env.DB,u.id)).results},200,{'cache-control':'private, no-store'})
})
roulette.get('/api/chat/roulette/invitations',async c=>{
  const u=needUser(c)
  return c.json({viewer:u.id,items:await pendingRouletteInvitations(c.env.DB,u.id),probation:await rouletteProbation(c.env.DB,u.id)},200,{'cache-control':'private, no-store'})
})
roulette.post('/api/chat/roulette/crowns/:mid/seen',async c=>{
  sameOrigin(c)
  const u=needUser(c),mid=activityMessageId(c.req.param('mid'))
  await c.env.DB.prepare('DELETE FROM abyss_roulette_crowns WHERE user_id=? AND message_id=?').bind(u.id,mid).run()
  return c.json({ok:true})
})

roulette.use(base+'/*',async (c,next)=>{
  if (c.req.method!=='GET') sameOrigin(c)
  c.header('cache-control','private, no-store')
  await next()
})
roulette.get(base,async c=>{
  c.header('cache-control','private, no-store')
  const r=await room(c)
  const [enabled,live,recent,mine,pass,hellEntry,probation]=await Promise.all([
    r.db.prepare('SELECT 1 FROM abyss_roulette_rooms WHERE group_id=?').bind(r.gid).first(),
    r.db.prepare('SELECT * FROM abyss_roulette_live WHERE group_id=? AND created_at>=? ORDER BY created_at DESC,id LIMIT 40')
      .bind(r.gid,r.since).all<Match>(),
    r.db.prepare(`SELECT * FROM abyss_roulette_matches
      WHERE group_id=? AND day=${daySQL} AND created_at>=? AND status='finished' ORDER BY finished_at DESC,id LIMIT 10`)
      .bind(r.gid,r.since).all<Match>(),
    r.db.prepare('SELECT id,group_id FROM abyss_roulette_seats WHERE user_id=? LIMIT 1').bind(r.user.id).first<{id:string;group_id:number}>(),
    reward(r),
    r.db.prepare('SELECT 1 FROM abyss_roulette_entries WHERE group_id=? AND user_id=?').bind(r.abyssId,r.user.id).first(),
    rouletteProbation(r.db,r.user.id),
  ])
  return c.json({enabled:r.hell||!!enabled,manager:r.manager&&!r.hell,eligible:!!r.entry,hell:r.hell,origin:r.entry?.origin??null,
    abyss:hellEntry?r.abyssId:null,mine,reward:pass,probation,ai_levels:AI_LEVELS.map(({id,name,help,shield})=>({id,name,help,shield})),tables:live.results.map(m=>summary(m,r.user.id)),
    results:recent.results.map(m=>summary(m,r.user.id))})
})

// 按当前可见消息批量刷新昵称，不接收用户 ID，也不返回真实身份。
roulette.get(base+'/nicknames',async c=>{
  const gid=activityMessageId(c.req.param('gid'))
  const {g,u}=await needHistoryReader(c,gid)
  await assertCurrentAccess(c,u.id,gid)
  const raw=c.req.query('messages')??''
  const ids=raw.split(',').map(Number)
  if (raw.length>1800 || ids.length>100 || ids.some(id=>!Number.isSafeInteger(id)||id<=0))
    return fail(400,'消息编号无效')
  const anonymous=isAnonGroup(gid)&&!seesAnonGroup(c.env,u)
  const {results}=await c.env.DB.prepare(`SELECT x.id,x.user_id FROM chat_messages x
    LEFT JOIN anon_messages a ON a.message_id=x.id
    WHERE x.group_id=? AND x.id IN (SELECT value FROM json_each(?)) AND x.created_at>=? AND x.id>=? AND x.deleted=0
      AND x.system_kind IS NULL ${anonymous?'AND (COALESCE(a.anon,0)=0 OR a.alias_id IS NOT NULL)':''}`)
    .bind(gid,JSON.stringify(ids),g.joined_at,g.history_floor).all<{id:number;user_id:number}>()
  const names=await rouletteNicknames(c.env.DB,results.map(r=>r.user_id))
  return c.json({items:results.map(r=>({id:r.id,roulette_nickname:names.get(r.user_id)??null}))})
})

roulette.post(base+'/settings',async c=>{
  const r=await room(c)
  if (!r.manager || !r.entry || r.hell) return fail(403,'只有普通群的管理员可以开关赌桌')
  const {enabled}=await boundedJson(c,256)
  if (typeof enabled!=='boolean') return fail(400,'请选择开启或关闭')
  if (enabled) await r.db.prepare('INSERT OR IGNORE INTO abyss_roulette_rooms(group_id) VALUES(?)').bind(r.gid).run()
  else await r.db.batch([
    r.db.prepare('DELETE FROM abyss_roulette_rooms WHERE group_id=?').bind(r.gid),
    r.db.prepare("UPDATE abyss_roulette_matches SET status='closed',version=version+1 WHERE group_id=? AND status='waiting'").bind(r.gid),
  ])
  return c.json({enabled})
})

roulette.get(base+'/ranks',async c=>{
  const r=await room(c)
  const leaders=async (by:'wins'|'losses')=>{
    const {results}=await r.db.prepare(`SELECT user_id=?2 AS mine,label,wins,losses,wins+losses AS games,
      rank() OVER (ORDER BY ${by} DESC) AS place FROM abyss_roulette_scores
      WHERE group_id=?1 AND ${by}>0 ORDER BY ${by} DESC,user_id LIMIT 50`).bind(r.gid,r.user.id)
      .all<{mine:number;label:string;wins:number;losses:number;games:number;place:number}>()
    return results.map(row=>({...row,label:isAnonGroup(r.gid)&&!row.mine?'鱼友':row.label}))
  }
  const [wins,losses]=await Promise.all([leaders('wins'),leaders('losses')])
  return c.json({wins,losses})
})

roulette.post(base+'/tables',async c=>{
  const r=await room(c), b=await boundedJson(c,512), id=token(b.id)
  if (b.mode!=='pc' && b.mode!=='pvp') return fail(400,'请选择玩家或电脑')
  const level=b.ai_level??'keeper'
  if(!isAiLevel(level)||(b.mode==='pvp'&&b.ai_level!==undefined)) return fail(400,'请选择有效的 AI 难度')
  const replay=await r.db.prepare(`SELECT board FROM abyss_roulette_matches WHERE id=? AND group_id=? AND host=? AND mode=? AND day=${daySQL}`)
    .bind(id,r.gid,r.user.id,b.mode).first()
  if(replay) {
    if(b.mode==='pc'&&(JSON.parse(String(replay.board)).aiLevel??'keeper')!==level) return fail(409,'该赌桌已选定其他 AI 难度')
    return c.json({id})
  }
  if (!r.entry) return fail(403,'当前无法入桌')
  if (!r.hell && b.accept_risk!==true) return fail(400,'入桌前请确认败者的原群放逐惩罚')
  await requireRetryConsent(r,b.accept_retry,()=>r.db.prepare(`SELECT 1 FROM abyss_roulette_matches
    WHERE id=? AND group_id=? AND host=? AND mode=? AND day=${daySQL}`).bind(id,r.gid,r.user.id,b.mode).first())
  const board=b.mode==='pc'?startTableBoard(level):null
  if (board) finishComputerTurn(board)
  const origin=await duelOrigin(c,r,b.origin),name=await publicChatName(r.db,origin??r.gid,r.user)
  const insert=r.db.prepare(`INSERT OR IGNORE INTO abyss_roulette_matches
    (group_id,host,id,day,mode,status,host_name,host_origin,guest_name,board,expires_at,host_retry_ack)
    SELECT ?1,?2,?3,${daySQL},?4,'waiting',?5,?6,?7,?8,unixepoch()+600,?9
    WHERE (${openSQL}) AND ${eligibleSQL} AND NOT ${busySQL}`)
    .bind(r.gid,r.user.id,id,b.mode,name,origin,board?aiProfile(level).name:null,board?JSON.stringify(board):null,b.accept_retry===true?1:0)
  const [created]=await r.db.batch(board?[insert,r.db.prepare(`UPDATE abyss_roulette_matches SET status='playing'
    WHERE id=? AND group_id=? AND host=? AND mode='pc' AND status='waiting'`).bind(id,r.gid,r.user.id),
    r.db.prepare(`UPDATE abyss_roulette_matches SET status='finished',winner=json_extract(board,'$.winner'),finished_at=unixepoch()
      WHERE id=? AND host=? AND status='playing' AND json_extract(board,'$.winner') IS NOT NULL`).bind(id,r.user.id)]:[insert])
  if (!created.meta.changes) {
    const replay=await r.db.prepare(`SELECT 1 FROM abyss_roulette_matches WHERE id=? AND group_id=? AND host=? AND mode=? AND day=${daySQL}
      AND (?='pvp' OR COALESCE(json_extract(board,'$.aiLevel'),'keeper')=?)`)
      .bind(id,r.gid,r.user.id,b.mode,b.mode,level).first()
    if (!replay) return fail(409,'本群赌桌未开放，或你已有一场对局')
  }
  return c.json({id})
})

// 目标只从本人可见的头像消息或刚刚落败的对局解析，不接收真实用户 ID。
roulette.post(base+'/invitations',async c=>{
  const r=await room(c),b=await boundedJson(c,512),id=token(b.id)
  if((b.message_id===undefined)===(b.rematch_id===undefined)) return fail(400,'请选择头像或复仇对局')
  const source=b.rematch_id!==undefined?'rematch:'+token(b.rematch_id):'message:'+activityMessageId(String(b.message_id))
  const replay=await r.db.prepare(`SELECT invited_ref FROM abyss_roulette_matches WHERE id=? AND group_id=? AND host=? AND day=${daySQL}`)
    .bind(id,r.gid,r.user.id).first<{invited_ref:string|null}>()
  if(replay) {if(replay.invited_ref!==source) return fail(409,'该邀请编号已用于另一位对手');return c.json({id})}
  if(!r.entry) return fail(403,'当前无法入桌')
  if(!r.hell&&b.accept_risk!==true) return fail(400,'邀请前请确认败者的原群放逐惩罚')
  await requireRetryConsent(r,b.accept_retry,async()=>false)
  let target:number|null=null,label='',level:AiLevel='keeper',previous:Match|null=null
  if(b.rematch_id!==undefined) {
    previous=await match(r,token(b.rematch_id))
    const s=seat(previous,r.user.id)
    if(previous.status!=='finished'||s===null||previous.winner===null||s===previous.winner) return fail(403,'只有本局败者可以发起复仇')
    target=previous.winner===0?previous.host:previous.guest
    label=(previous.winner===0?previous.host_name:previous.guest_name)??'地狱守门人'
    if(previous.mode==='pc') level=JSON.parse(previous.board!).aiLevel??'keeper'
  } else {
    const {g}=await needHistoryReader(c,r.gid),anonymous=isAnonGroup(r.gid)&&!seesAnonGroup(c.env,r.user)
    const author=await r.db.prepare(`SELECT x.id,x.user_id,x.created_at,u.name,u.username FROM chat_messages x
      JOIN users u ON u.id=x.user_id LEFT JOIN anon_messages a ON a.message_id=x.id
      WHERE x.id=? AND x.group_id=? AND x.deleted=0 AND x.system_kind IS NULL AND u.kind='user' AND u.disabled=0
        ${anonymous?'AND (COALESCE(a.anon,0)=0 OR a.alias_id IS NOT NULL)':''}`)
      .bind(b.message_id,r.gid).first<{id:number;user_id:number;created_at:number;name:string|null;username:string}>()
    if(!author) return fail(404,'这位玩家的消息不可见')
    assertChatHistory(g,author.id,author.created_at)
    target=author.user_id;label=isAnonGroup(r.gid)?await exileAuthorLabel(r.db,r.gid,author):author.name||author.username
  }
  if(target===r.user.id) return fail(400,'不能邀请自己')
  const pc=previous?.mode==='pc'
  const root=previous?(previous.revenge_root??previous.id):null
  const board=pc?startTableBoard(level):null
  if(board) finishComputerTurn(board)
  const origin=await duelOrigin(c,r,b.origin),name=await publicChatName(r.db,origin??r.gid,r.user)
  const insert=r.db.prepare(`INSERT OR IGNORE INTO abyss_roulette_matches
    (group_id,host,id,day,mode,status,host_name,host_origin,guest_name,board,expires_at,host_retry_ack,
      invited_user,invited_name,invited_ref,invite_state,revenge_root,revenge_count)
    SELECT ?1,?2,?3,${daySQL},?4,'waiting',?5,?6,?7,?8,unixepoch()+?9,?10,?11,?12,?13,?14,?15,
      CASE WHEN ?15 IS NULL THEN 0 ELSE 1+COALESCE((SELECT max(revenge_count) FROM abyss_roulette_matches WHERE revenge_root=?15 AND host=?2),0) END
    WHERE (${openSQL}) AND ${eligibleSQL} AND NOT ${busySQL}
      AND (?11 IS NULL OR (?11<>?2 AND EXISTS(SELECT 1 FROM abyss_roulette_entries WHERE group_id=?1 AND user_id=?11)
        AND NOT EXISTS(SELECT 1 FROM abyss_roulette_seats WHERE user_id=?11)
        AND NOT EXISTS(SELECT 1 FROM abyss_roulette_matches WHERE invited_user=?11 AND status='waiting' AND invite_state='pending' AND expires_at>unixepoch())))`)
    .bind(r.gid,r.user.id,id,pc?'pc':'pvp',name,origin,pc?label:null,board?JSON.stringify(board):null,pc?600:30,
      b.accept_retry===true?1:0,pc?null:target,pc?null:label,source,pc?null:'pending',root)
  const [created]=await r.db.batch(board?[insert,
    r.db.prepare("UPDATE abyss_roulette_matches SET status='playing' WHERE id=? AND host=? AND status='waiting' AND mode='pc'").bind(id,r.user.id),
    r.db.prepare("UPDATE abyss_roulette_matches SET status='finished',winner=json_extract(board,'$.winner'),finished_at=unixepoch() WHERE id=? AND host=? AND status='playing' AND json_extract(board,'$.winner') IS NOT NULL").bind(id,r.user.id)]:[insert])
  if(!created.meta.changes&&!await r.db.prepare('SELECT 1 FROM abyss_roulette_matches WHERE id=? AND group_id=? AND host=? AND invited_ref=?')
    .bind(id,r.gid,r.user.id,source).first()) return fail(409,'赌桌未开放、对方暂不能应战，或你们已有一场对局或待处理邀请')
  return c.json({id})
})

roulette.get(base+'/tables/:id',async c=>{
  const id=token(c.req.param('id')),r=await room(c,id),m=await match(r,id)
  if (m.status==='waiting' || m.status==='playing') {
    if (!await r.db.prepare('SELECT 1 FROM abyss_roulette_live WHERE id=?').bind(id).first()) m.status='closed'
  }
  const s=seat(m,r.user.id)
  const [messages,pass,hellEntry,nicknames,probation]=await Promise.all([
    r.db.prepare(`SELECT id,label,kind,body FROM (SELECT id,label,kind,body FROM abyss_roulette_chat
      WHERE match_id=? ORDER BY id DESC LIMIT 60) ORDER BY id`).bind(id).all(),
    reward(r),
    !r.hell && s!==null && m.status==='finished' && s!==m.winner
      ? r.db.prepare('SELECT 1 FROM abyss_roulette_entries WHERE group_id=? AND user_id=?').bind(r.abyssId,r.user.id).first()
      : null,
    rouletteNicknames(r.db,m.guest===null?[m.host]:[m.host,m.guest]),
    rouletteProbation(r.db,r.user.id),
  ])
  const board=m.board?JSON.parse(m.board) as Board:null
  if(board) {
    for(const log of [board.log,...(board.scene??[]).map(event=>event.log)]) {
      for(const entry of log) entry.text=entry.text.replaceAll('咒印','实弹').replaceAll('空印','空弹')
    }
  }
  return c.json({...summary(m,r.user.id),nicknames:[nicknames.get(m.host)??null,m.guest===null?null:nicknames.get(m.guest)??null],version:m.version,board:board?boardView(board,s):null,scene:board?.scene??[],
    ai_levels:AI_LEVELS.map(({id,name,help,shield})=>({id,name,help,shield})),messages:messages.results,emotes,canChat:m.status==='playing' && !!r.entry,reward:pass,probation,
    hell:r.hell,origin:r.entry?.origin??null,abyss_id:hellEntry?r.abyssId:null})
})

roulette.post(base+'/tables/:id/join',async c=>{
  const id=token(c.req.param('id')),r=await room(c),{accept_risk,accept_retry,origin:requested}=await boundedJson(c,256)
  const previous=await match(r,id)
  if(previous.guest===r.user.id&&previous.status==='playing') return c.json({id})
  if (!r.entry) return fail(403,'当前无法应战')
  if (!r.hell && accept_risk!==true) return fail(400,'应战前请确认败者的原群放逐惩罚')
  await requireRetryConsent(r,accept_retry,()=>r.db.prepare(`SELECT 1 FROM abyss_roulette_matches
    WHERE id=? AND group_id=? AND guest=? AND status='playing'`).bind(id,r.gid,r.user.id).first())
  const origin=await duelOrigin(c,r,requested)
  const res=await r.db.prepare(`UPDATE abyss_roulette_matches SET guest=?2,guest_name=?4,guest_origin=?5,
    board=?6,guest_retry_ack=?8,status='playing',version=version+1,expires_at=unixepoch()+600 WHERE group_id=?1 AND id=?3
    AND status='waiting' AND host<>?2 AND created_at>=?7 AND (${openSQL}) AND ${eligibleSQL}
    AND (invited_user IS NULL OR (invited_user=?2 AND invite_state='pending'))
    AND id IN (SELECT id FROM abyss_roulette_live WHERE id=?3) AND NOT ${busySQL}`)
    .bind(r.gid,r.user.id,id,await publicChatName(r.db,origin??r.gid,r.user),origin,JSON.stringify(startTableBoard()),r.since,accept_retry===true?1:0).run()
  if (!res.meta.changes) {
    const m=await match(r,id)
    if (m.guest!==r.user.id || m.status!=='playing') return fail(409,'座位已被占用、赌桌已关闭，或你已有一场对局')
  }
  return c.json({id})
})

roulette.post(base+'/tables/:id/cancel',async c=>{
  const id=token(c.req.param('id')),r=await room(c)
  const res=await r.db.prepare("UPDATE abyss_roulette_matches SET status='closed',version=version+1 WHERE group_id=? AND id=? AND host=? AND status='waiting'")
    .bind(r.gid,id,r.user.id).run()
  if (!res.meta.changes&&!await r.db.prepare("SELECT 1 FROM abyss_roulette_matches WHERE id=? AND group_id=? AND host=? AND status='closed'").bind(id,r.gid,r.user.id).first()) return fail(409,'只能撤回自己尚未被接受的赌局')
  return c.json({ok:true})
})

roulette.post(base+'/tables/:id/decline',async c=>{
  const id=token(c.req.param('id')),r=await room(c)
  const res=await r.db.prepare("UPDATE abyss_roulette_matches SET status='closed',invite_state='rejected',version=version+1 WHERE group_id=? AND id=? AND invited_user=? AND status='waiting' AND expires_at>unixepoch()")
    .bind(r.gid,id,r.user.id).run()
  if(!res.meta.changes&&!await r.db.prepare("SELECT 1 FROM abyss_roulette_matches WHERE id=? AND group_id=? AND invited_user=? AND status='closed' AND invite_state='rejected'")
    .bind(id,r.gid,r.user.id).first()) return fail(409,'邀请已撤回、过期或已经开战')
  return c.json({ok:true})
})

roulette.post(base+'/tables/:id/move',async c=>{
  const id=token(c.req.param('id')),r=await room(c,id),m=await match(r,id),s=seat(m,r.user.id)
  if (s===null) return fail(403,'只有桌上的玩家可以出牌')
  const {version,move}=await boundedJson(c,512)
  if (m.status!=='playing' || !m.board || m.version!==version) return fail(409,'盘面已经变化，请看最新回合')
  if (!r.entry) return fail(403,'当前无法出牌')
  const board=JSON.parse(m.board) as Board
  board.scene??=[]
  if (move==='resign') {
    board.winner=s===0?1:0
    if(board.series) board.log.push({seat:s,text:'主动认输，整局结束。'})
  }
  else if (!play(board,s,move as Move)) return fail(409,'这个回合不能执行该动作')
  if (m.mode==='pc') finishComputerTurn(board)
  const final=board.winner!==null
  const res=await r.db.prepare(`UPDATE abyss_roulette_matches SET board=?1,version=version+1,status=?2,
    winner=?3,finished_at=CASE WHEN ?4 THEN unixepoch() END,expires_at=unixepoch()+600,
    turn_deadline=CASE WHEN COALESCE(json_extract(board,'$.turnSerial'),0)<>?7 THEN unixepoch()+60 ELSE turn_deadline END
    WHERE id=?5 AND version=?6 AND id IN (SELECT id FROM abyss_roulette_live WHERE id=?5 AND status='playing')`)
    .bind(JSON.stringify(board),final?'finished':'playing',board.winner,final?1:0,id,version,board.turnSerial??0).run()
  if (!res.meta.changes) return fail(409,'盘面已经变化，请看最新回合')
  if(final) {
    await settleRouletteProbation(r.db,m.host)
    if(m.guest!==null) await settleRouletteProbation(r.db,m.guest)
  }
  return c.json({ok:true})
})

roulette.post(base+'/tables/:id/chat',async c=>{
  const id=token(c.req.param('id')),r=await room(c),m=await match(r,id)
  const b=await boundedJson(c,1600),nonce=token(b.nonce),kind=b.kind
  const message=typeof b.body==='string' ? b.body.trim() : ''
  if (kind!=='text' && kind!=='emoji') return fail(400,'发言类型无效')
  if (!message || [...message].length>160) return fail(400,'每条发言限 1 至 160 个字')
  if (kind==='emoji' && !emotes.some(e=>e===message)) return fail(400,'请选择桌上的预设表情')
  if (!r.entry || (seat(m,r.user.id)!==null && kind==='text')) return fail(403,'对战中的玩家只能发表情')
  const res=await r.db.prepare(`INSERT OR IGNORE INTO abyss_roulette_chat(match_id,user_id,nonce,label,kind,body)
    SELECT m.id,?2,?4,?5,?6,?7 FROM abyss_roulette_live m WHERE m.group_id=?1 AND m.id=?3 AND m.status='playing'
      AND ${eligibleSQL} AND (?6='emoji' OR (m.host<>?2 AND (m.guest IS NULL OR m.guest<>?2)))`)
    .bind(r.gid,r.user.id,id,nonce,await publicChatName(r.db,r.entry.origin??r.gid,r.user),kind,message).run()
  if (!res.meta.changes && !await r.db.prepare('SELECT 1 FROM abyss_roulette_chat WHERE match_id=? AND user_id=? AND nonce=? AND kind=? AND body=?')
    .bind(id,r.user.id,nonce,kind,message).first()) return fail(409,'对局已结束或你的席位已变更')
  return c.json({ok:true})
})

roulette.post(base+'/tables/:id/choice',async c=>{
  const id=token(c.req.param('id')),gid=activityMessageId(c.req.param('gid')),db=c.env.DB,user=needUser(c)
  const {choice}=await boundedJson(c,256)
  if (choice!=='stay' && choice!=='leave') return fail(400,'请选择留下或离开')
  // 只凭自己的最新结算回执领奖。跨零点不再读取昨天的牌桌或聊天。
  const receipt=await reward({db,user})
  if (receipt?.match_id!==id || receipt.match_group!==gid) return fail(403,'只有本局胜者持有这张回执')
  if (receipt.choice===null) {
    const label=await publicChatName(db,receipt.origin??gid,user)
    await db.prepare(`UPDATE abyss_roulette_rewards SET choice=?1,departure_label=?2,
      departure_tier=CASE WHEN ?1='leave' AND streak_until>unixepoch() AND EXISTS(SELECT 1 FROM chat_members m WHERE m.group_id=origin
        AND m.user_id=?3 AND NOT EXISTS(SELECT 1 FROM chat_bans b WHERE b.group_id=m.group_id AND b.user_id=m.user_id))
        THEN CASE WHEN streak>=5 THEN 5 WHEN streak>=4 THEN 4 WHEN streak>=3 THEN 3 ELSE 0 END ELSE 0 END
      WHERE user_id=?3 AND match_id=?4 AND match_group=?5 AND in_hell=1 AND choice IS NULL AND active_match IS NULL
        AND (day=${daySQL} OR streak_until>unixepoch())
        AND NOT EXISTS(SELECT 1 FROM abyss_roulette_seats WHERE user_id=?3)
        AND NOT EXISTS(SELECT 1 FROM chat_bans b JOIN abyss_chat r USING(group_id) WHERE b.user_id=?3 AND b.kind<>'left')`)
      .bind(choice,label,user.id,id,gid).run()
  }
  const pass=await db.prepare('SELECT choice,origin,protected_until,departure_tier FROM abyss_roulette_rewards WHERE user_id=? AND match_id=?')
    .bind(user.id,id).first<Reward>()
  if (!pass || pass.choice!==choice) return fail(409,'已进入下一局，或这次胜利的选择已经结束')
  return c.json({choice,origin:pass.origin,protected_until:pass.protected_until,tier:pass.departure_tier})
})
