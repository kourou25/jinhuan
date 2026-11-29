import type { Hono } from 'hono'
import type { Ctx } from '../types'
import { needUser } from '../services/auth'
import { boundedJson, fail, sameOrigin } from '../lib/http'
import { now } from '../lib/time'
import { AUTUMN_REVIEW_ROOM } from '../services/autumn-access'
import { normalizeAutumnTag, settleAutumnTags } from '../services/autumn-tags'
import { checkPollPosting, pollAnnouncement, pollInsert, type PollInput } from '../services/chat-polls'

export function registerAutumnTagRoutes(app:Hono<Ctx>) {
  const base='/api/autumn/tags'
  app.get(base,async c=>{
    const u=needUser(c), db=c.env.DB
    await settleAutumnTags(db)
    const [tags,mine]=await db.batch([
      db.prepare(`SELECT id,name FROM autumn_tags WHERE state='approved' ORDER BY CASE id WHEN 'menswear' THEN 0 WHEN 'womenswear' THEN 1 WHEN '4i' THEN 2 ELSE 3 END,name`),
      db.prepare(`SELECT t.id,t.name,t.state,p.ends_at FROM autumn_tags t LEFT JOIN chat_polls p ON p.id=t.poll_id
        WHERE t.creator_id=? AND t.state IN ('pending','approved','rejected') ORDER BY CASE WHEN t.state='rejected' THEN 1 ELSE 0 END,t.created_at DESC LIMIT 100`).bind(u.id),
    ])
    return c.json({ tags:tags.results, mine:mine.results, review_group:AUTUMN_REVIEW_ROOM })
  })
  app.post(base,async c=>{
    sameOrigin(c)
    const u=needUser(c), db=c.env.DB, input=await boundedJson(c,512), {name,key}=normalizeAutumnTag(input.name)
    await checkPollPosting(c,u)
    await settleAutumnTags(db)
    const {results:groups}=await db.prepare('SELECT id FROM chat_groups WHERE name=? LIMIT 2').bind(AUTUMN_REVIEW_ROOM).all<{id:number}>()
    if(groups.length!==1) fail(503,groups.length?'有多个同名审核群，请联系管理员':'审核群「天上人间」尚未建立')
    const at=now(), id=crypto.randomUUID(), p:PollInput={id,gid:groups[0].id,uid:u.id,question:`秋叶标签审核：${name}`,options:['赞成','反对'],anonymous:true,kind:'autumn_tag',at,ends:at+600}
    const [created]=await db.batch([
      db.prepare(`INSERT OR IGNORE INTO autumn_tags(id,name,name_key,creator_id,state,created_at)
        SELECT ?1,?2,?3,?4,'pending',?5 WHERE EXISTS(SELECT 1 FROM chat_groups WHERE id=?6 AND name=?7)
        AND NOT EXISTS(SELECT 1 FROM autumn_tags WHERE creator_id=?4 AND (state='pending' OR created_at>?5-60))`).bind(id,name,key,u.id,at,p.gid,AUTUMN_REVIEW_ROOM),
      pollInsert(db,p),
      db.prepare('UPDATE autumn_tags SET poll_id=id WHERE id=? AND EXISTS(SELECT 1 FROM chat_polls WHERE id=autumn_tags.id)').bind(id),
      ...pollAnnouncement(db,p),
    ])
    if (!created.meta.changes) {
      if (await db.prepare("SELECT 1 FROM autumn_tags WHERE name_key=? AND state IN ('pending','approved')").bind(key).first()) fail(409,'已有同名标签，或同名标签正在审核')
      if (await db.prepare("SELECT 1 FROM autumn_tags WHERE creator_id=? AND state='pending'").bind(u.id).first()) fail(409,'请等上一个标签审核结束后再申请')
      if (await db.prepare('SELECT 1 FROM autumn_tags WHERE creator_id=? AND created_at>?').bind(u.id,at-60).first()) fail(429,'请一分钟后再申请新标签')
      fail(503,'审核群发生变化，请重试')
    }
    return c.json({id,ends_at:p.ends,review_group:AUTUMN_REVIEW_ROOM})
  })
  app.delete(base+'/:id',async c=>{
    sameOrigin(c)
    const u=needUser(c), db=c.env.DB, id=c.req.param('id')
    await settleAutumnTags(db)
    const tag=await db.prepare("SELECT creator_id FROM autumn_tags WHERE id=? AND state IN ('approved','pending')").bind(id).first<{creator_id:number|null}>()
    if(!tag) return fail(404,'标签不存在或已删除')
    if(tag.creator_id!==u.id) fail(403,'只能删除自己创建的标签')
    await db.batch([
      db.prepare(`UPDATE chat_polls SET closed_at=unixepoch() WHERE ends_at>unixepoch() AND closed_at IS NULL AND id=(SELECT poll_id FROM autumn_tags WHERE id=? AND creator_id=? AND state='pending')`).bind(id,u.id),
      db.prepare("UPDATE autumn_tags SET state='deleted' WHERE id=? AND creator_id=? AND state IN ('pending','approved')").bind(id,u.id),
    ])
    return c.json({ok:true})
  })
}
