import { Hono } from 'hono'
import type { C, Ctx } from '../types'
import { needUser } from '../services/auth'
import { assertCurrentAccess } from '../services/chat-access'
import { charName, identitiesOf, isAnonGroup } from '../services/anon-identity'
import { boundedJson, fail, sameOrigin } from '../lib/http'
import { now } from '../lib/time'
import { activityDeadline, activityMessageId, activityRequestId, activityText, chatActivityMember, checkPollPosting } from '../services/chat-polls'

export const chatRollcalls=new Hono<Ctx>()
const base='/api/chat/rollcalls/:id'
const from=`FROM chat_messages m JOIN chat_rollcalls p ON p.id=m.system_ref AND p.group_id=m.group_id JOIN chat_groups g ON g.id=p.group_id`
const visible=`m.id=?1 AND m.deleted=0 AND m.system_kind='chat_rollcall' AND (${chatActivityMember})`
const live=`p.closed_at IS NULL AND (p.ends_at IS NULL OR p.ends_at>unixepoch())`
type Rollcall={id:string;group_id:number;group_name:string;creator_id:number;topic:string;ends_at:number|null;closed_at:number|null;capacity:number|null;count:number;my_order:number|null}
const getRollcall=async(c:C,mid:number)=>await c.env.DB.prepare(`SELECT p.*,g.name group_name,
  (SELECT count(*) FROM chat_rollcall_entries WHERE rollcall_id=p.id) count,
  CASE WHEN me.id IS NOT NULL THEN (SELECT count(*) FROM chat_rollcall_entries WHERE rollcall_id=p.id AND id<=me.id) END my_order
  ${from} LEFT JOIN chat_rollcall_entries me ON me.rollcall_id=p.id AND me.user_id=?2 WHERE ${visible}`)
  .bind(mid,needUser(c).id).first<Rollcall>() ?? fail(404,'此接龙不存在或不在你的可见范围内')
const closed=(p:Rollcall)=>p.closed_at!==null||(p.ends_at!==null&&p.ends_at<=now())

chatRollcalls.use('/api/chat/rollcalls/*',async(c,next)=>{c.header('cache-control','private, no-store');await next()})
chatRollcalls.post('/api/chat/groups/:id/rollcalls',async c=>{
  sameOrigin(c)
  const u=needUser(c),gid=activityMessageId(c.req.param('id')),db=c.env.DB
  await assertCurrentAccess(c,u.id,gid)
  await checkPollPosting(c,u)
  const b=await boundedJson(c,1500),id=activityRequestId(b.request_id),topic=activityText(b.topic,120),at=now(),ends=activityDeadline(b,at,true),cap=b.capacity??null
  if (cap!==null&&(typeof cap!=='number'||!Number.isSafeInteger(cap)||cap<1||cap>10000)) return fail(400,'接龙人数上限须为 1–10000，留空则不限')
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO chat_rollcalls(id,group_id,creator_id,topic,capacity,created_at,ends_at)
    SELECT ?1,g.id,?3,?4,?5,?6,?7 FROM chat_groups g WHERE g.id=?2 AND EXISTS(SELECT 1 FROM chat_members WHERE group_id=g.id AND user_id=?3)
    AND NOT EXISTS(SELECT 1 FROM chat_bans WHERE group_id=g.id AND user_id=?3)
    AND NOT EXISTS(SELECT 1 FROM chat_rollcalls WHERE creator_id=?3 AND created_at>?6-60)`).bind(id,gid,u.id,topic,cap,at,ends),
    db.prepare(`INSERT OR IGNORE INTO chat_messages(group_id,user_id,body,created_at,updated_at,system_kind,system_ref)
    SELECT group_id,creator_id,topic,created_at,created_at,'chat_rollcall',id FROM chat_rollcalls WHERE id=? AND group_id=? AND creator_id=?`).bind(id,gid,u.id),
  ])
  const message=await db.prepare(`SELECT id FROM chat_messages WHERE system_kind='chat_rollcall' AND system_ref=? AND group_id=? AND user_id=?`).bind(id,gid,u.id).first<{id:number}>()
  if (!message) return fail(429,'发起接龙过于频繁，请一分钟后再试')
  return c.json({message_id:message.id})
})
chatRollcalls.get(base,async c=>{
  const p=await getRollcall(c,activityMessageId(c.req.param('id'))),u=needUser(c)
  const offset=Number(c.req.query('offset')??0)
  if(!Number.isSafeInteger(offset)||offset<0) fail(400,'分页位置无效')
  const {results}=await c.env.DB.prepare(`SELECT name,text,user_id=?2 mine FROM chat_rollcall_entries WHERE rollcall_id=?1 ORDER BY id LIMIT 51 OFFSET ?3`).bind(p.id,u.id,offset).all<{name:string;text:string;mine:number}>()
  const ended=closed(p)
  return c.json({topic:p.topic,group:p.group_name,count:p.count,capacity:p.capacity,ends_at:p.ends_at,closed:ended,my_order:p.my_order,
    can_join:!ended&&!p.my_order&&(p.capacity===null||p.count<p.capacity),can_leave:!ended&&p.my_order!==null,can_end:!ended&&p.creator_id===u.id,
    entries:results.slice(0,50).map((r,i)=>({...r,position:offset+i+1})),prev:offset>0?Math.max(0,offset-50):null,next:results.length>50?offset+50:null})
})
chatRollcalls.post(base+'/join',async c=>{
  sameOrigin(c)
  const u=needUser(c),db=c.env.DB,mid=activityMessageId(c.req.param('id')),b=await boundedJson(c,1200),note=activityText(b.text??'',100,true)
  const p=await getRollcall(c,mid)
  if(p.my_order!==null) return c.json({ok:true})
  if(closed(p)) fail(409,'接龙已结束')
  await checkPollPosting(c,u)
  const anon=isAnonGroup(p.group_id),role=anon?(await identitiesOf(db,p.group_id,[u.id])).get(u.id):null
  const joined=await db.prepare(`INSERT OR IGNORE INTO chat_rollcall_entries(rollcall_id,user_id,name,text)
    SELECT p.id,?2,CASE WHEN ?4=1 AND EXISTS(SELECT 1 FROM anon_members WHERE group_id=p.group_id AND user_id=?2 AND anon=1) THEN ?5 ELSE ?6 END,?3
    ${from} WHERE ${visible} AND ${live}
    AND (p.capacity IS NULL OR (SELECT count(*) FROM chat_rollcall_entries WHERE rollcall_id=p.id)<p.capacity)`)
    .bind(mid,u.id,note,anon?1:0,role?charName(role):'匿名群友',u.username).run()
  if(!joined.meta.changes&&!(await getRollcall(c,mid)).my_order) fail(409,'接龙已满或已结束')
  return c.json({ok:true})
})
chatRollcalls.delete(base+'/join',async c=>{
  sameOrigin(c)
  const u=needUser(c),mid=activityMessageId(c.req.param('id')),p=await getRollcall(c,mid)
  if(!p.my_order) return c.json({ok:true})
  const r=await c.env.DB.prepare(`DELETE FROM chat_rollcall_entries WHERE user_id=?2 AND rollcall_id=(SELECT p.id ${from} WHERE ${visible} AND ${live})`).bind(mid,u.id).run()
  if(!r.meta.changes&&(await getRollcall(c,mid)).my_order!==null) fail(409,'接龙已结束')
  return c.json({ok:true})
})
chatRollcalls.post(base+'/end',async c=>{
  sameOrigin(c)
  const u=needUser(c),mid=activityMessageId(c.req.param('id')),p=await getRollcall(c,mid)
  if(p.creator_id!==u.id) fail(403,'只有发起人可以结束接龙')
  await c.env.DB.prepare(`UPDATE chat_rollcalls SET closed_at=unixepoch() WHERE id=(SELECT p.id ${from} WHERE ${visible} AND ${live} AND p.creator_id=?2)`).bind(mid,u.id).run()
  return c.json({ok:true})
})
