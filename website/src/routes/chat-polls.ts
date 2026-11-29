import { Hono } from 'hono'
import type { C, Ctx } from '../types'
import { needUser } from '../services/auth'
import { assertCurrentAccess } from '../services/chat-access'
import { ANON_GROUP_IDS } from '../services/identity-mask'
import { boundedJson, fail, sameOrigin } from '../lib/http'
import { now } from '../lib/time'
import { settleAutumnTags } from '../services/autumn-tags'
import { activityDeadline, activityMessageId, activityRequestId, activityText, checkPollPosting, chatActivityMember, pollAnnouncement, pollInsert, pollMessage, rollcallIsLive, type PollInput } from '../services/chat-polls'

export const chatPolls = new Hono<Ctx>()
const base = '/api/chat/polls/:id'
chatPolls.use('/api/chat/polls/*', async (c,next) => {
  c.header('cache-control','private, no-store')
  await next()
})
chatPolls.get('/api/chat/groups/:id/activities', async c=>{
  const u=needUser(c),gid=activityMessageId(c.req.param('id')),kind=c.req.query('kind')
  await assertCurrentAccess(c,u.id,gid)
  if(kind!=='polls'&&kind!=='rollcalls') return fail(400,'活动类型无效')
  const poll=kind==='polls', table=poll?'chat_polls':'chat_rollcalls',title=poll?'question':'topic',system=poll?'chat_poll':'chat_rollcall'
  const items=(await c.env.DB.prepare(`SELECT m.id,p.${title} title,p.ends_at,
    (p.closed_at IS NOT NULL OR COALESCE(p.ends_at<=unixepoch(),0)) closed
    FROM ${table} p JOIN chat_messages m ON m.system_kind='${system}' AND m.system_ref=p.id AND m.group_id=p.group_id
    WHERE p.group_id=?1 AND m.deleted=0 AND (${chatActivityMember}) ORDER BY closed,p.created_at DESC,m.id DESC LIMIT 20`).bind(gid,u.id).all()).results
  const rollcall_in_progress=!poll&&!!(await c.env.DB.prepare(`SELECT 1 FROM chat_rollcalls a WHERE a.group_id=? AND ${rollcallIsLive('a')} LIMIT 1`).bind(gid).first())
  c.header('cache-control','private, no-store')
  return c.json({items,anonymous_only:ANON_GROUP_IDS.has(gid),rollcall_in_progress})
})
chatPolls.post('/api/chat/groups/:id/polls', async (c) => {
  sameOrigin(c)
  const u=needUser(c), gid=activityMessageId(c.req.param('id')), db=c.env.DB
  await assertCurrentAccess(c,u.id,gid)
  await checkPollPosting(c,u)
  const b=await boundedJson(c,8000), at=now(), ends=activityDeadline(b,at)!
  if (typeof b.anonymous!=='boolean') fail(400,'请选择实名或匿名投票')
  if (!b.anonymous && ANON_GROUP_IDS.has(gid)) fail(400,'匿名群仅支持匿名投票')
  if (!Array.isArray(b.options)||b.options.length<2||b.options.length>10) return fail(400,'请填写 2–10 个选项')
  const options=b.options.map(v=>activityText(v,60))
  if (new Set(options.map(s=>s.normalize('NFKC').toLowerCase())).size!==options.length) fail(400,'投票选项不能重复')
  const id=activityRequestId(b.request_id)
  const p:PollInput={id,gid,uid:u.id,question:activityText(b.question,120),options,anonymous:b.anonymous===true,kind:'general',at,ends}
  await db.batch([pollInsert(db,p),...pollAnnouncement(db,p)])
  const record=await db.prepare("SELECT 1 FROM chat_polls WHERE id=? AND group_id=? AND creator_id=? AND kind='general'").bind(id,gid,u.id).first()
  if (!record) fail(429,'发起投票过于频繁，请一分钟后再试')
  return c.json({message_id:(await pollMessage(db,id))?.id})
})

type PollRow = {id:string;group_id:number;group_name:string;creator_id:number;anonymous:number;question:string;options:string;kind:string;ends_at:number;closed_at:number|null;eligible:number;my_vote:number|null;revised:number|null;tag_state:string|null}
const from = `FROM chat_messages m JOIN chat_polls p ON p.id=m.system_ref AND p.group_id=m.group_id
 JOIN chat_groups g ON g.id=p.group_id`
const visible = `m.id=?1 AND m.deleted=0 AND m.system_kind='chat_poll' AND (${chatActivityMember})`
async function getPoll(c:C,mid:number) {
  const u=needUser(c)
  return await c.env.DB.prepare(`SELECT p.*,g.name group_name,
    EXISTS(SELECT 1 FROM chat_poll_recipients r WHERE r.poll_id=p.id AND r.user_id=?2) eligible,
    v.choice my_vote,v.revised,
    (SELECT state FROM autumn_tags WHERE poll_id=p.id) tag_state
    ${from} LEFT JOIN chat_poll_votes v ON v.poll_id=p.id AND v.user_id=?2 WHERE ${visible}`).bind(mid,u.id).first<PollRow>() ?? fail(404,'此投票不存在或不在你的可见范围内')
}
const isClosed = (p:PollRow) => p.closed_at!==null||p.ends_at<=now()

chatPolls.get(base, async (c) => {
  const u=needUser(c), db=c.env.DB, mid=activityMessageId(c.req.param('id'))
  let p=await getPoll(c,mid)
  if (p.kind==='autumn_tag' && p.tag_state==='pending' && isClosed(p)) {
    await settleAutumnTags(db)
    p=await getPoll(c,mid)
  }
  const options=JSON.parse(p.options) as string[], closed=isClosed(p)
  // No roster or voter IDs are read into an anonymous result, including for the site owner.
  const results=closed||p.my_vote!==null
  const voters=results&&!p.anonymous ? (await db.prepare(`SELECT v.choice,u.username,COALESCE(u.nick,u.name,u.username) AS name FROM chat_poll_votes v JOIN users u ON u.id=v.user_id WHERE v.poll_id=? ORDER BY v.choice,u.username`).bind(p.id).all<{choice:number;username:string;name:string}>()).results : null
  const tally=results&&p.anonymous ? (await db.prepare('SELECT choice,count(*) n FROM chat_poll_votes WHERE poll_id=? GROUP BY choice').bind(p.id).all<{choice:number;n:number}>()).results : []
  const choices=options.map((name,choice)=>{
    const roster=voters?.filter(v=>v.choice===choice).map(({username,name})=>({username,name}))
    return {name,...(results?{count:roster?.length??tally.find(r=>r.choice===choice)?.n??0}:{}),...(roster?{voters:roster}:{})}
  })
  return c.json({question:p.question,group:p.group_name,anonymous:!!p.anonymous,kind:p.kind,tag_state:p.tag_state,ends_at:p.ends_at,closed,ended_early:p.closed_at!==null&&p.kind==='general',my_vote:p.my_vote,
    can_vote:!closed&&!!p.eligible&&p.my_vote===null,can_change_vote:!closed&&!!p.eligible&&p.revised===0,can_end:!closed&&p.kind==='general'&&p.creator_id===u.id,
    options:choices})
})
async function voteRequest(c:C) {
  sameOrigin(c)
  const u=needUser(c), db=c.env.DB, mid=activityMessageId(c.req.param('id')), b=await boundedJson(c,512), choice=b.choice
  const p=await getPoll(c,mid)
  if (typeof choice!=='number'||!Number.isInteger(choice)||choice<0||choice>=JSON.parse(p.options).length) return fail(400,'请选择一个有效选项')
  if (!p.eligible) fail(403,p.kind==='autumn_tag'&&p.creator_id===u.id?'不能给自己申请的标签投票':'你不在本次投票的参与名单中')
  return {u,db,mid,choice,p}
}
chatPolls.post(base+'/vote', async (c) => {
  const {u,db,mid,choice,p}=await voteRequest(c)
  if (p.my_vote===choice) return c.json({ok:true})
  if (p.my_vote!==null||isClosed(p)) fail(409,'你已投票，或投票已截止')
  const vote=await db.prepare(`INSERT OR IGNORE INTO chat_poll_votes(poll_id,user_id,choice)
    SELECT p.id,?2,?3 ${from} JOIN chat_poll_recipients r ON r.poll_id=p.id AND r.user_id=?2
    WHERE ${visible} AND p.closed_at IS NULL AND p.ends_at>unixepoch() AND (p.kind='general' OR p.creator_id<>?2)`).bind(mid,u.id,choice).run()
  if (!vote.meta.changes && (await getPoll(c,mid)).my_vote!==choice) fail(409,'你已投票，或投票已截止')
  return c.json({ok:true})
})
chatPolls.patch(base+'/vote', async (c) => {
  const {u,db,mid,choice,p}=await voteRequest(c)
  if (p.my_vote===null) fail(409,'请先投票')
  if (p.my_vote===choice) return c.json({ok:true})
  if (isClosed(p)) fail(409,'投票已截止')
  if (p.revised) fail(409,'你已经改过一次票')
  const edited=await db.prepare(`UPDATE chat_poll_votes SET choice=?3,revised=1
    WHERE user_id=?2 AND revised=0 AND choice<>?3 AND poll_id=(SELECT p.id ${from}
    JOIN chat_poll_recipients r ON r.poll_id=p.id AND r.user_id=?2 WHERE ${visible}
    AND p.closed_at IS NULL AND p.ends_at>unixepoch() AND (p.kind='general' OR p.creator_id<>?2))`).bind(mid,u.id,choice).run()
  if (!edited.meta.changes && (await getPoll(c,mid)).my_vote!==choice) fail(409,'你已经改过一次票，或投票已截止')
  return c.json({ok:true})
})
chatPolls.post(base+'/end', async (c) => {
  sameOrigin(c)
  const u=needUser(c), db=c.env.DB, mid=activityMessageId(c.req.param('id')), p=await getPoll(c,mid)
  if (p.creator_id!==u.id || p.kind!=='general') fail(403,'只有普通投票的发起人可以提前结束投票')
  await db.prepare(`UPDATE chat_polls SET closed_at=unixepoch() WHERE id=(SELECT p.id ${from} WHERE ${visible} AND p.creator_id=?2 AND p.kind='general') AND closed_at IS NULL AND ends_at>unixepoch()`).bind(mid,u.id).run()
  return c.json({ok:true})
})
