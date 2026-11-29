// Run after npm run build:server. Uses a disposable local database and a real HTTP server.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'

const site=fileURLToPath(new URL('../',import.meta.url)), root=mkdtempSync(join(tmpdir(),'chat-activities-'))
const listener=createServer().listen(0,'127.0.0.1');await once(listener,'listening')
const port=listener.address().port,origin=`http://127.0.0.1:${port}`
await new Promise(resolve=>listener.close(resolve))
mkdirSync(join(root,'data/db'),{recursive:true});mkdirSync(join(root,'config'))
writeFileSync(join(root,'config/.env'),'RATE_LIMIT=off\nMAIN_ACTIVATION=off\nADMIN_USER_IDS=701\n')
const db=new DatabaseSync(join(root,'data/db/meme-hall.sqlite'))
const session=uid=>`chat-activity-fixture-${uid}`
let child,logs=''
const post=(body,status=200)=>({method:'POST',body,status})
const del=(status=200)=>({method:'DELETE',status})
const patch=(body,status=200)=>({method:'PATCH',body,status})
const member=(gid,uid,at=0)=>db.prepare('INSERT INTO chat_members(group_id,user_id,joined_at) VALUES(?,?,unixepoch()+?)').run(gid,uid,at)
const msg=(id)=>db.prepare('SELECT id FROM chat_messages WHERE system_ref=?').get(id).id
const expire=(id)=>db.prepare('UPDATE chat_polls SET ends_at=unixepoch()-1 WHERE id=?').run(id)
const binary=(id)=>db.prepare('SELECT COUNT(*) n FROM chat_poll_votes WHERE poll_id=?').get(id).n
async function api(path,uid,{method='GET',body,status=200}={}) {
  const response=await fetch(origin+'/api'+path,{method,headers:{origin,...(uid?{cookie:'sid='+session(uid)}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined})
  const data=await response.json()
  assert.equal(response.status,status,`${method} ${path} (${uid}): ${JSON.stringify(data)}`)
  return data
}
try {
  db.exec(readFileSync(join(site,'schema.sql'),'utf8'))
  for(const f of ['0180_anon_series.sql','0182_anon_pick.sql','0202_bottle_mini.sql','0203_bottle_mini_profiles.sql','0204_bottle_anon_replies.sql','0220_personal_chat_pin.sql']) db.exec(readFileSync(join(site,'migrations',f),'utf8'))
  db.exec(`INSERT INTO chat_groups(id,name,created_at) VALUES(1,'匿名测试',unixepoch()-900),(8,'天上人间',unixepoch()-900),(9,'其他群',unixepoch()-900)`)
  for(let u=701;u<=714;u++){
    db.prepare('INSERT INTO users(id,username,trust_level,is_admin,created_at,updated_at) VALUES(?,?,2,?,unixepoch()-10000000,unixepoch())').run(u,'fixture-'+u,u===701?1:0)
    db.prepare('INSERT INTO sessions(id,user_id,expires_at) VALUES(?,?,unixepoch()+3600)').run(createHash('sha256').update(session(u)).digest('hex'),u)
    if(u<=710)member(8,u,-600)
  }
  member(9,711,-500);member(1,702,-500);member(1,703,-500)
  child=spawn(process.execPath,['server/main.mjs'],{cwd:site,env:{...process.env,HOST:'127.0.0.1',PORT:String(port),MEME_ROOT:root,CLIENT_DIR:join(site,'public'),DISABLE_CRON:'1'},stdio:['ignore','pipe','pipe']})
  for(const s of [child.stdout,child.stderr])s.on('data',c=>{logs=(logs+c).slice(-12000)})
  for(let i=0;i<100;i++){if(await fetch(origin+'/api/me').then(r=>r.ok).catch(()=>false))break;await delay(50)}

  const presets=await api('/autumn/tags',702)
  assert.deepEqual(presets.tags.map(t=>t.name),['男装','女装','4i'])
  await api('/autumn/tags/menswear',701,del(403))
  await api('/autumn/tags',702,post({name:'４Ｉ'},409))
  const submitted=await api('/autumn/tags',702,post({name:'测试标签'})), review=msg(submitted.id)
  const first=await api(`/chat/polls/${review}`,703)
  assert.equal(first.ends_at,submitted.ends_at);assert.ok(first.can_vote)
  assert.ok(first.options.every(o=>!('count' in o)&&!('voters' in o)))
  assert.ok(!('count' in first.options[0]))
  await api(`/chat/polls/${review}/vote`,702,post({choice:0},403))
  await api(`/chat/polls/${review}/vote`,702,patch({choice:0},403))
  await api(`/chat/polls/${review}/vote`,711,post({choice:0},404))
  await api(`/chat/polls/${review}/end`,702,post(undefined,403))
  await api('/memes',702,post({kind:'text',title:'待审核',tags:'死如秋叶',autumn_tag_ids:[submitted.id]},400))
  const notifications=await api('/notifs?system=1',703)
  const todo=notifications.items.filter(n=>n.kind==='chat_poll'&&n.meme_id===review)
  assert.equal(todo.length,1);assert.equal(todo[0].unread,true)
  assert.equal((await api('/notifs?system=1',702)).items.filter(n=>n.kind==='chat_poll').length,0)
  assert.equal((await api('/notifs?system=1',711)).items.filter(n=>n.kind==='chat_poll').length,0)
  member(8,712,1)
  assert.equal((await api('/notifs?system=1',712)).items.filter(n=>n.kind==='chat_poll').length,0)
  await api('/notifs/read',703,post({item:todo[0]}))
  assert.equal((await api('/notifs?system=1',703)).items.find(n=>n.meme_id===review&&n.kind==='chat_poll').unread,false)
  await Promise.all([703,704,705,706,707,708,709].map((uid,i)=>api(`/chat/polls/${review}/vote`,uid,post({choice:i<4?0:1}))))
  await api(`/chat/polls/${review}/vote`,703,post({choice:0}));await api(`/chat/polls/${review}/vote`,703,post({choice:1},409))
  assert.equal(binary(submitted.id),7)
  assert.ok(!(await api('/autumn/tags',702)).tags.some(t=>t.id===submitted.id))
  expire(submitted.id)
  const tally=await api(`/chat/polls/${review}`,701)
  assert.equal(tally.tag_state,'approved');assert.deepEqual(tally.options.map(o=>o.count),[4,3]);assert.ok(tally.options.every(o=>!('voters' in o)))
  assert.ok(!JSON.stringify(tally).includes('fixture-'))
  await api(`/chat/polls/${review}/vote`,710,post({choice:0},409))
  await api(`/chat/polls/${review}/vote`,703,patch({choice:1},409))
  for(const [applicant,ups,downs] of [[713,3,0],[714,4,4]]){
    const tag=await api('/autumn/tags',applicant,post({name:`终审${applicant}`})),id=msg(tag.id)
    for(let i=0;i<ups+downs;i++)await api(`/chat/polls/${id}/vote`,701+i,post({choice:i<ups?0:1}))
    expire(tag.id)
    assert.equal((await api(`/chat/polls/${id}`,701)).tag_state,'rejected')
  }
  const parent='生如夏花', tags=[submitted.id,'4i']
  await api('/memes',702,post({kind:'text',title:'没有主标签',autumn_tag_ids:tags},400))
  const ordinary=(await api('/memes',702,post({kind:'text',title:'普通帖子',tags:parent,autumn_tag_ids:tags}))).id
  assert.deepEqual((await api(`/memes/${ordinary}`,702)).meme.autumn_tags.map(t=>t.id),tags)
  await api(`/memes/${ordinary}`,702,{method:'PATCH',body:{tags:[]}})
  assert.deepEqual((await api(`/memes/${ordinary}`,702)).meme.autumn_tags,[])
  const leap=await api('/autumn/leap/posts',702,post({request_id:randomUUID(),title:'测试细分',body:'有内容',category:'life',autumn_tag_ids:tags,anon:true}))
  assert.deepEqual((await api(`/autumn/leap/posts/${leap.pid}`,703)).post.autumn_tags.map(t=>t.id),tags)
  assert.ok((await api('/autumn/leap/posts?category=life&subtag='+submitted.id,703)).items.some(p=>p.pid===leap.pid))
  await api('/autumn/tags/'+submitted.id,701,del(403))
  await api('/autumn/tags/'+submitted.id,702,del())
  assert.deepEqual((await api(`/autumn/leap/posts/${leap.pid}`,703)).post.autumn_tags.map(t=>t.id),['4i'])

  const named={request_id:randomUUID(),question:'实名投票',options:['同意','不同意','弃权'],minutes:10,anonymous:false}
  await api('/chat/groups/1/polls',702,post(named,400))
  await api('/chat/groups/8/polls',711,post(named,403))
  const {message_id:id}=await api('/chat/groups/8/polls',701,post(named))
  assert.equal((await api('/chat/groups/8/polls',701,post(named))).message_id,id)
  assert.equal(db.prepare('SELECT count(*) n FROM chat_messages WHERE system_ref=?').get(named.request_id).n,1)
  assert.equal(db.prepare('SELECT count(*) n FROM chat_poll_recipients WHERE poll_id=?').get(named.request_id).n,11)
  await api(`/chat/polls/${id}/vote`,703,patch({choice:0},409))
  await api(`/chat/polls/${id}/vote`,703,post({choice:0}))
  assert.deepEqual((await api(`/chat/polls/${id}`,703)).options[0].voters,[{username:'fixture-703',name:'fixture-703'}])
  assert.equal((await api(`/chat/polls/${id}`,703)).can_change_vote,true)
  const racingEdits=await Promise.all([1,2].map(choice=>fetch(origin+`/api/chat/polls/${id}/vote`,{method:'PATCH',headers:{origin,cookie:'sid='+session(703),'content-type':'application/json'},body:JSON.stringify({choice})}).then(r=>r.status)))
  assert.deepEqual(racingEdits.sort(),[200,409])
  const finalVote=await api(`/chat/polls/${id}`,703)
  assert.equal(finalVote.can_change_vote,false);assert.equal(finalVote.options[0].count,0)
  assert.equal(finalVote.options[finalVote.my_vote].count,1)
  await api(`/chat/polls/${id}/vote`,703,patch({choice:finalVote.my_vote}))
  await api(`/chat/polls/${id}/vote`,703,patch({choice:0},409))
  await api(`/chat/polls/${id}/end`,703,post(undefined,403));await api(`/chat/polls/${id}/end`,701,post())
  assert.equal((await api(`/chat/polls/${id}`,704)).ended_early,true)

  const request={request_id:randomUUID(),topic:'周末活动接龙',capacity:2,minutes:10}
  const startRoll=(uid,data)=>fetch(origin+'/api/chat/groups/8/rollcalls',{method:'POST',headers:{origin,cookie:'sid='+session(uid),'content-type':'application/json'},body:JSON.stringify(data)})
  const reserve={...request,request_id:randomUUID()}
  const starts=await Promise.all([startRoll(702,request),startRoll(705,reserve)])
  assert.deepEqual(starts.map(r=>r.status).sort(),[200,409]);const organizer=starts[0].ok?702:705,active=starts[0].ok?request:reserve
  const roll=(await starts.find(r=>r.ok).json()).message_id
  await api('/chat/groups/9/rollcalls',711,post({...request,request_id:randomUUID()}))
  assert.equal((await api('/chat/groups/8/activities?kind=rollcalls',704)).rollcall_in_progress,true)
  assert.equal((await api('/chat/groups/8/rollcalls',organizer,post(active))).message_id,roll)
  await api(`/chat/rollcalls/${roll}`,711,{status:404})
  await api(`/chat/rollcalls/${roll}/join`,703,post({text:'我也来'}))
  await api(`/chat/rollcalls/${roll}/join`,704,post({}))
  await api(`/chat/rollcalls/${roll}/join`,705,post({},409))
  assert.deepEqual((await api(`/chat/rollcalls/${roll}`,704)).entries.map(e=>[e.position,e.name,e.text]),[[1,'fixture-703','我也来'],[2,'fixture-704','']])
  await api(`/chat/rollcalls/${roll}/join`,703,del())
  const contested=await Promise.allSettled([705,706].map(uid=>fetch(origin+`/api/chat/rollcalls/${roll}/join`,{method:'POST',headers:{origin,cookie:'sid='+session(uid),'content-type':'application/json'},body:'{}'}).then(r=>r.status)))
  assert.deepEqual(contested.map(r=>r.value).sort(),[200,409])
  assert.equal((await api(`/chat/rollcalls/${roll}`,704)).my_order,1)
  const afterRace=await api(`/chat/rollcalls/${roll}`,704)
  const winner=Number(afterRace.entries[1].name.slice('fixture-'.length))
  await api(`/chat/rollcalls/${roll}/join`,winner,del())
  await api(`/chat/rollcalls/${roll}/join`,703,post({text:'重新参加'}))
  const rejoined=await api(`/chat/rollcalls/${roll}`,703)
  assert.equal(rejoined.my_order,2);assert.equal(rejoined.entries[1].text,'重新参加')
  await api(`/chat/rollcalls/${roll}/end`,704,post(undefined,403));await api(`/chat/rollcalls/${roll}/end`,organizer,post())
  assert.ok((await api(`/chat/rollcalls/${roll}`,704)).closed)
  await api(`/chat/rollcalls/${roll}/join`,704,del(409))
  assert.ok((await api('/chat/groups/8/activities?kind=rollcalls',704)).items.some(x=>x.id===roll&&x.closed))
  const expiry=await api('/chat/groups/8/rollcalls',organizer,post({...request,request_id:randomUUID(),capacity:null}))
  db.prepare('UPDATE chat_rollcalls SET ends_at=unixepoch()-1 WHERE id=(SELECT system_ref FROM chat_messages WHERE id=?)').run(expiry.message_id)
  await api(`/chat/rollcalls/${expiry.message_id}/join`,704,post({},409))
  await api('/chat/groups/8/rollcalls',organizer,post({...request,request_id:randomUUID(),capacity:null,minutes:undefined}))
  console.log('群投票、站内待办、标签审核和群接龙 HTTP 验证通过')
} catch(e){console.error(logs);throw e}
finally {
  if(child?.exitCode===null){child.kill();await once(child,'exit').catch(()=>{})}
  db.close();rmSync(root,{force:true,recursive:true})
}
