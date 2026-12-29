import { createDivineHub } from '../services/chat-divine.mjs'
import { boundedJson, sameOrigin, fail } from '../lib/http'
import { assertCurrentAccess, needMember } from '../services/chat-access'
import { isAnonGroup, messagePeople, publicCtx } from '../services/anon-identity'
import { requireGroupSpeaking } from '../services/chat-exile'

// Use exactly the message ids visible to this group. Sender names, pictures,
// media and quotes are resolved by the existing chat projection on each client.
const fromChat = ' FROM chat_messages x JOIN users u ON u.id=x.user_id '+
 'JOIN chat_members cm ON cm.group_id=x.group_id AND cm.user_id=x.user_id '+
 'WHERE x.group_id=?1 AND x.id>=?2 AND x.created_at>=?3 AND x.created_at>=cm.joined_at '+
 'AND x.deleted=0 AND x.system_kind IS NULL AND x.redpack_id IS NULL AND u.disabled=0 AND u.kind=\'user\' '+
 'AND NOT EXISTS(SELECT 1 FROM chat_bot_space_messages sp WHERE sp.message_id=x.id) '+
 'AND NOT EXISTS(SELECT 1 FROM chat_bans b WHERE b.user_id=x.user_id AND b.group_id=x.group_id) '
const time = () => Math.floor(Date.now()/1000)
const recent = g => [g.id,g.history_floor,Math.max(g.joined_at,time()-3600)]

async function sourceFor(db,g,mid){
  const query='SELECT x.id AS mid,x.user_id AS uid,x.created_at AS at,x.body,x.image_key IS NOT NULL AS photo'+fromChat+
    'AND length(x.body)>0 AND substr(x.body,1,1)<> \'/\' '+(mid?'AND x.id=?4 ':'')+'ORDER BY x.id DESC LIMIT 1'
  const m=await db.prepare(query).bind(...recent(g),...(mid?[mid]:[])).first()
  if(mid&&!m)fail(409,'请引用最近一小时内本群可见的普通发言')
  return m
}
async function recipient(c,g,m){
  const db=c.env.DB
  if(m.reply){
    const target=await db.prepare('SELECT x.id AS mid,x.user_id AS uid,x.created_at AS at'+fromChat+'AND x.id=?4')
      .bind(...recent(g),m.reply).first()
    if(target&&target.uid!==m.uid)return target
  }
  if(!/[@＠]/.test(m.body))return null
  // In role-based rooms never match a real username hidden behind an alias.
  const rows=(await db.prepare('SELECT x.id,x.user_id,x.created_at,u.username,u.name'+fromChat+'AND x.id<?4 ORDER BY x.id DESC LIMIT 80')
    .bind(...recent(g),m.mid).all()).results
  const people=isAnonGroup(g.id)?await messagePeople(publicCtx(c.env),rows.map(r=>({...r,person:{username:r.username,name:r.name}})),g.id):null
  const body=m.body.replace(/\[quote[^\]]*\][\s\S]*?\[\/quote\]/g,' ').replaceAll('＠','@')
  const seen=new Set()
  for(const r of rows){
    if(seen.has(r.user_id)||r.user_id===m.uid)continue
    seen.add(r.user_id)
    const p=people?people.get(r.id):r
    const name=p?.anon?p.anon.name:p?.username
    if(!name||p?.anon?.generic)continue
    const at=body.indexOf('@'+name)
    if(at<0||/[\p{L}\p{N}_.-]/u.test(body[at+1+name.length]||''))continue
    return {mid:r.id,uid:r.user_id,at:r.created_at}
  }
  return null
}

const rooms = createDivineHub()
export function invalidateDivine(gid,mid){rooms.invalidate(gid,mid)}
export async function observeDivine(c,g,m){
  try{
    const target=rooms.wantsTarget(g.id)?await recipient(c,g,m):null
    rooms.observe(g.id,m,target)
  }catch{
    // A scene must never cause a successful chat send to be retried.
    console.warn('chat_divine_observe_failed')
  }
}

export function registerDivine(app,{needNotLimited,isChatAdmin}){
  const path='/api/chat/groups/:id/divine'
  async function access(c){
    c.header('Cache-Control','private, no-store')
    const gid=Number(c.req.param('id'))
    if(!Number.isSafeInteger(gid)||gid<=0)fail(400,'群编号无效')
    const {u,g}=await needMember(c,gid)
    await assertCurrentAccess(c,u.id,gid)
    return {u,g,manage:!!isChatAdmin(u)}
  }
  app.get(path,async c=>{
    const {u,g,manage}=await access(c)
    return c.json(rooms.view(g.id,u.id,g,manage))
  })
  app.post(path,async c=>{
    sameOrigin(c)
    const {u,g,manage}=await access(c)
    if(u.silenced)fail(403,'禁言期间无法发起神临')
    await needNotLimited(c,u,'chat')
    await requireGroupSpeaking(c,g.id,u.id)
    const action=await boundedJson(c,720)
    if(!action||!['summon','pick','reroll','stop'].includes(action.do))fail(400,'无法识别这个操作')
    if(action.mid!=null&&(!Number.isSafeInteger(action.mid)||action.mid<0))fail(400,'消息编号无效')
    const source=action.do==='summon'?await sourceFor(c.env.DB,g,action.mid):null
    await assertCurrentAccess(c,u.id,g.id)
    const reason=rooms.act(g.id,u.id,action,g,source,manage)
    if(reason)fail(409,reason)
    return c.json(rooms.view(g.id,u.id,g,manage))
  })
}
