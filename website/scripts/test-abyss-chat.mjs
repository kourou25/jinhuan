// Starts a local site and uses an isolated database and mock user sessions.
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
import {applyChatRealtimeTestMigrations,initializeChatRealtimeTestDb} from './chat-realtime-test-db.mjs'
import {testAbyssRoulette} from './test-abyss-roulette.mjs'

const site=fileURLToPath(new URL('../',import.meta.url)),data=mkdtempSync(join(tmpdir(),'abyss-test-'))
mkdirSync(join(data,'data/db'),{recursive:true})
const db=new DatabaseSync(join(data,'data/db/meme-hall.sqlite'))
const now=Math.floor(Date.now()/1000), day=Math.floor((now+28800)/86400)
const member=91, other=92, below=93, admin=94, owner=95, exceptional=96
const tickets=new Map()
let app, address, trace=''

function fixture(uid,isAdmin=0) {
  const sid=randomUUID()
  tickets.set(uid,'sid='+sid)
  db.prepare('INSERT INTO users(id,username,created_at,updated_at,trust_level,is_admin) VALUES(?,?,?,?,2,?)')
    .run(uid,'abyss-fixture-'+uid,now-40*86400,now,isAdmin)
  db.prepare('INSERT INTO sessions(id,user_id,expires_at,created_at,seen_at) VALUES(?,?,?,?,?)')
    .run(createHash('sha256').update(sid).digest('hex'),uid,now+1800,now,now)
}

async function api(path,uid,status,{method='GET',body,redirect='follow'}={}) {
  const headers={origin:address,cookie:tickets.get(uid)||''}
  let payload=body
  if(body && !(body instanceof FormData)){
    headers['content-type']='application/json'
    payload=JSON.stringify(body)
  }
  const res=await fetch(address+path,{method,headers,body:payload,redirect})
  const bytes=Buffer.from(await res.arrayBuffer())
  assert.equal(res.status,status,method+' '+path+' '+bytes.toString().slice(0,180))
  return {body:res.headers.get('content-type')?.includes('application/json')?JSON.parse(bytes):bytes,headers:res.headers}
}
const post=(path,uid,status,body)=>api(path,uid,status,{method:'POST',body})
const qualify=(uid,total)=>{
  for(let i=0;i<14;i++) db.prepare('INSERT OR IGNORE INTO site_activity_login_days VALUES(?,?)').run(uid,day-i-1)
  db.prepare('INSERT INTO site_activity_chat_totals VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET messages=excluded.messages').run(uid,total)
}

try {
  initializeChatRealtimeTestDb(db,259)
  db.exec('PRAGMA foreign_keys=ON')
  for(const uid of [member,other,below,admin,owner,exceptional]) fixture(uid,uid===admin?1:0)
  db.exec(`INSERT OR IGNORE INTO chat_groups(id,name,is_default,created_at) VALUES(1,'普通一群',1,1),(8,'普通八群',1,1);
    INSERT INTO chat_groups(id,name,created_at) VALUES(100,'天上人间',1);
    INSERT INTO chat_group_policy VALUES(100,'inner',1,1);`)
  for(const gid of [1,8]) {
    for(const uid of [member,other]) db.prepare('INSERT INTO chat_members(group_id,user_id,joined_at) VALUES(?,?,?)').run(gid,uid,now-30*86400)
    const send=db.prepare("INSERT INTO chat_messages(group_id,user_id,body,created_at,updated_at) VALUES(?,?,'backfill',?,?)")
    for(let i=0;i<126;i++) send.run(gid,member,now-(1+i%14)*86400,now)
  }
  applyChatRealtimeTestMigrations(db,270)
  assert.equal(db.prepare('SELECT messages FROM site_activity_chat_totals WHERE user_id=?').get(member).messages,252)
  assert.equal(db.prepare('SELECT count(*) n FROM site_activity_login_days WHERE user_id=?').get(member).n,15)
  qualify(below,251);qualify(other,252);qualify(exceptional,252)
  for(let i=0;i<12;i++){
    const {lastInsertRowid}=db.prepare("INSERT INTO memes(author_id,created_at,title,kind) VALUES(?,?,?,'text')").run(exceptional,now,'authored-'+i)
    for(const reader of [member,other,below,admin,owner]) db.prepare('INSERT INTO likes VALUES(?,?,?)').run(reader,lastInsertRowid,now)
    db.prepare('INSERT INTO likes VALUES(?,?,?)').run(exceptional,lastInsertRowid,now)
  }
  const thread=db.prepare("INSERT INTO memes(author_id,created_at,title,kind) VALUES(?,?,'thread','text')").run(owner,now).lastInsertRowid
  for(let i=0;i<50;i++) db.prepare("INSERT INTO comments(meme_id,user_id,body,created_at) VALUES(?,?,'reply',?)").run(thread,exceptional,now)
  for(let i=0;i<5;i++) db.prepare("INSERT INTO road_items(user_id,kind,title,status,created_at,updated_at) VALUES(?,'idea','adopted','done',?,?)").run(exceptional,now,now)

  const group=db.prepare('SELECT group_id FROM abyss_chat').get().group_id
  const root='/api/chat/groups/'+group, joinPath=root+'/join-req'
  const listener=createServer().listen(0,'127.0.0.1')
  await once(listener,'listening')
  const port=listener.address().port
  await new Promise(done=>listener.close(done))
  address='http://127.0.0.1:'+port
  const fixtureEnv=join(data,'fixture.env')
  writeFileSync(fixtureEnv,'RATE_LIMIT=off\nMAIN_ACTIVATION=off\nADMIN_USER_IDS='+owner+'\n')
  app=spawn(process.execPath,['server/main.mjs'],{cwd:site,stdio:['ignore','pipe','pipe'],env:{...process.env,PORT:String(port),
    HOST:'127.0.0.1',MEME_ROOT:data,ENV_FILE:fixtureEnv,CLIENT_DIR:join(site,'web/dist/client'),DISABLE_CRON:'1'}})
  for(const stream of [app.stdout,app.stderr]) stream.on('data',b=>{trace=(trace+b).slice(-4000)})
  for(let i=0;i<140;i++){
    if(await fetch(address+'/api/me').then(r=>r.ok).catch(()=>false))break
    if(app.exitCode!==null)throw Error('test site failed to start')
    await delay(60)
  }
  const progress=(await api('/api/me/activity',member,200)).body.activity
  for (const path of ['/','/gallery','/chat/1','/m/123','/img/example.webp','/touhou/sanae/index.html']) {
    const blocked=await api(path,null,503)
    assert.match(blocked.body.toString(),/503 Service Temporarily Unavailable/)
    assert.match(blocked.headers.get('cache-control'),/no-store/)
  }
  const direct=await api('/',member,302,{redirect:'manual'})
  assert.equal(direct.headers.get('location'),'/gallery')
  assert.match(direct.headers.get('cache-control'),/no-store/)
  assert.equal((await api('/',member,302,{method:'HEAD',redirect:'manual'})).headers.get('location'),'/gallery')
  await api('/',below,503)
  await api('/',owner,503)
  db.prepare("INSERT INTO chat_bans(group_id,user_id,kind,created_at) VALUES(8,?,'left',?)").run(other,now)
  await api('/',other,503)
  db.prepare('DELETE FROM chat_bans WHERE group_id=8 AND user_id=?').run(other)
  db.prepare('UPDATE users SET disabled=1 WHERE id=?').run(member)
  await api('/',member,503)
  db.prepare('UPDATE users SET disabled=0 WHERE id=?').run(member)
  await api('/gallery',member,200)
  assert.deepEqual((await api('/api/me',null,200)).body,{user:null})
  assert.equal((await api('/api/auth/config',null,200)).body.register_mode,'invite')
  assert.equal((await api('/api/memes',null,503)).body.code,'site_unavailable')
  assert.equal((await api('/api/internal/session-check',member,204)).body.length,0)
  await api('/api/internal/session-check',null,401)
  assert.match((await api('/login',null,200)).body.toString(),/\/assets\/app-[\w-]+\.js/)
  assert.deepEqual([progress.level,progress.login_days,progress.messages],[3,15,252])
  assert.equal((await api('/api/me/activity',below,200)).body.activity.level,2)
  const special=(await api('/api/me/activity',exceptional,200)).body.activity
  assert.deepEqual([special.level,special.posts,special.received,special.adopted],[5,12,60,5])
  const groups=(await api('/api/chat/groups',member,200)).body
  assert.equal(groups.gone.find(g=>g.id===group).name,'地狱修罗')
  assert.equal(groups.gone.find(g=>g.id===100).activity_required,5)
  await api(root+'/messages',member,403)
  await post(joinPath,null,503,{adult_content_ack:true})
  await post(joinPath,member,400,{})
  await post(joinPath,below,403,{adult_content_ack:true})
  await post(root+'/members',admin,403,{usernames:['abyss-fixture-'+below]})
  await post('/api/chat/abyss/invite',member,403)
  const joined=await Promise.all(Array.from({length:5},()=>post(joinPath,member,200,{adult_content_ack:true})))
  assert.ok(joined.every(x=>x.body.visits===1&&x.body.joined))
  const firstIdentity=joined[0].body.identity
  assert.ok(firstIdentity&&joined.every(x=>x.body.identity===firstIdentity))
  assert.equal(db.prepare('SELECT count(*) n FROM chat_members WHERE group_id=?').get(group).n,1)
  const sent=await post(root+'/messages',member,200,{body:'message to clear at midnight'})
  const mid=sent.body.message.id
  assert.equal(sent.body.message.user.abyss_visits,1)
  assert.equal(sent.body.message.user.abyss_identity,firstIdentity)
  assert.equal((await api(root+'/members',member,200)).body.members.find(m=>m.id===member).abyss_identity,firstIdentity)
  await post(root+'/exile',owner,403,{message_id:mid})
  const image=new FormData()
  image.set('for','abyss')
  image.set('file',new Blob([readFileSync(join(site,'public/chat-abyss/badge.webp'))],{type:'image/webp'}),'test.webp')
  const upload=(await post('/api/uploads',member,200,image)).body
  await post(root+'/messages',member,200,{body:'image',media:[{key:upload.key,w:144,h:129}]})
  await api(upload.url,null,503)
  await api(upload.url,other,404)
  assert.match((await api(upload.url,member,200)).headers.get('cache-control'),/no-store/)
  await post('/api/chat/messages/'+mid+'/favorite',member,403)
  await post('/api/chat/messages/'+mid+'/to-post',member,403)
  await api('/api/chat/messages/'+mid+'/reactions',member,200)
  const invitation=(await post('/api/chat/abyss/invite',member,200)).body
  const token=new URL(invitation.url,address).searchParams.get('abyss')
  const invitePath='/api/chat/abyss/invite/'+token
  await api(invitePath,other,200)
  const share=await post('/api/chat/groups/8/messages',member,200,{body:address+invitation.url})
  assert.match(share.body.message.body,/abyss=/)
  assert.equal(share.body.message.user.abyss_visits,undefined)
  assert.equal(share.body.message.user.abyss_identity,undefined)
  await api(invitePath,below,200)
  await post(joinPath,below,403,{adult_content_ack:true})
  await post(joinPath,other,200,{adult_content_ack:true})
  await api(upload.url,other,200)

  await post('/api/chat/groups/100/join-req',member,403,{adult_content_ack:true})
  assert.equal((await post('/api/chat/groups/100/join-req',exceptional,200,{adult_content_ack:true})).body.req,0)
  await post('/api/chat/groups/100/members',admin,200,{usernames:['abyss-fixture-'+below]})
  await post('/api/chat/groups/100/members',owner,200,{usernames:['abyss-fixture-'+other]})
  db.prepare('UPDATE chat_group_policy SET open_apply=0 WHERE group_id=100').run()
  await post('/api/chat/groups/100/join-req',exceptional,404,{adult_content_ack:true})
  await post('/api/chat/groups/100/members',admin,200,{usernames:['abyss-fixture-'+member]})

  const firstGroup='/api/chat/groups/1'
  const requestPath=firstGroup+'/join-req'
  db.prepare('INSERT INTO chat_join_reqs(group_id,user_id,status,created_at) VALUES(1,?,0,?)').run(below,now-60)
  await post(firstGroup+'/members',admin,403,{usernames:['abyss-fixture-'+below]})
  await post(requestPath,below,400,{adult_content_ack:true,reason:'字'.repeat(30)+' ，。'})
  await post(requestPath,below,200,{adult_content_ack:true,reason:'字'.repeat(31)})
  await api(firstGroup+'/messages',below,403)
  const review=(await api(firstGroup+'/outside?view=membership&kind=req',admin,200)).body.users[0]
  assert.equal(review.reason,'字'.repeat(31))
  assert.match(review.review_key,/^[a-f\d]{32}$/)
  assert.notEqual(review.id,below)
  await post(requestPath+'/'+review.review_key,other,403,{ok:true})
  const reviews=await Promise.all([200,409].map(async()=>fetch(address+requestPath+'/'+review.review_key,{method:'POST',
    headers:{origin:address,cookie:tickets.get(admin),'content-type':'application/json'},body:JSON.stringify({ok:true})})))
  assert.deepEqual(reviews.map(r=>r.status).sort(),[200,409])
  await api(firstGroup+'/messages',below,200)
  assert.equal(db.prepare('SELECT reason FROM chat_join_reqs WHERE group_id=1 AND user_id=?').get(below).reason,'字'.repeat(31))
  db.prepare('UPDATE users SET disabled=1 WHERE id=?').run(exceptional)
  await api('/gallery',exceptional,503)
  db.prepare('UPDATE users SET disabled=0 WHERE id=?').run(exceptional)

  // Move the fixture room to the previous calendar slot and let normal HTTP clients race the reset.
  db.prepare('UPDATE abyss_chat SET day=?').run(day-1)
  db.prepare('UPDATE abyss_chat_visits SET last_day=?').run(day-1)
  await Promise.all([api('/api/chat/groups',member,200),api('/api/chat/groups',other,200)])
  assert.equal(db.prepare('SELECT day FROM abyss_chat').get().day,day)
  assert.equal(db.prepare('SELECT count(*) n FROM chat_messages WHERE group_id=?').get(group).n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM chat_members WHERE group_id=?').get(group).n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM chat_messages WHERE group_id=8 AND id=?').get(share.body.message.id).n,1)
  await api(invitePath,member,404)
  await api(upload.url,member,404)
  assert.equal((await api('/api/me/activity',member,200)).body.abyss_identity,null)
  const next=(await post(joinPath,member,200,{adult_content_ack:true})).body
  assert.equal(next.visits,2)
  assert.ok(next.identity&&next.identity!==firstIdentity)
  assert.equal((await api('/api/me/activity',member,200)).body.activity.messages,255)
  const later=(await post(root+'/messages',member,200,{body:'每日称号验收'})).body.message
  assert.equal(later.user.abyss_visits,2)
  assert.equal((await api(root+'/messages/'+later.id,member,200)).body.message.user.abyss_visits,2)
  assert.equal(later.user.abyss_identity,next.identity)

  // Duplicate votes and a negative vote do not meet the threshold.
  for(const uid of [below,admin,owner]) {
    for(const gid of [1,8]) db.prepare('INSERT OR IGNORE INTO chat_members(group_id,user_id,joined_at) VALUES(?,?,?)').run(gid,uid,now-30*86400)
  }
  const ordinary='/api/chat/groups/8',exile=ordinary+'/exile'
  const targetMid=(await post(ordinary+'/messages',member,200,{body:'moderation fixture'})).body.message.id
  await post(exile,other,403,{message_id:targetMid})
  await post('/api/chat/groups/1/exile',admin,404,{message_id:targetMid})
  await post(exile,admin,200,{message_id:targetMid})
  await post(exile,owner,409,{message_id:targetMid})
  const notice=db.prepare("SELECT id FROM chat_messages WHERE group_id=8 AND system_kind='chat_exile'").get().id
  const vote=exile+'/'+notice+'/vote'
  await post(vote,exceptional,403,{agree:true})
  await post(vote,other,200,{agree:false})
  await post(vote,other,409,{agree:true})
  await Promise.all([post(vote,admin,200,{agree:true}),post(vote,admin,200,{agree:true}),post(vote,owner,200,{agree:true}),post(vote,below,200,{agree:true})])
  const active=(await api(ordinary+'/messages/'+notice,member,200)).body.message.exile
  assert.deepEqual([active.state,active.yes,active.no,active.my_vote],['open',3,1,null])
  assert.equal(db.prepare('SELECT count(*) n FROM chat_exile_mutes').get().n,0)
  await post(ordinary+'/messages',member,200,{body:'allowed with three yes votes'})
  const [passing]=await Promise.all([post(vote,member,200,{agree:true}),post(vote,member,200,{agree:true})])
  assert.deepEqual([passing.body.state,passing.body.yes],['approved',4])
  const results=db.prepare("SELECT body FROM chat_messages WHERE group_id=8 AND system_kind='chat_exile_result'").all()
  assert.deepEqual(results.map(r=>r.body),['abyss-fixture-91已被驱逐进入地狱修罗，无法继续在本群发言'])
  const expires=db.prepare('SELECT until_at-unixepoch() seconds FROM chat_exile_mutes WHERE group_id=8 AND user_id=?').get(member).seconds
  assert.ok(expires>=598&&expires<=600)
  assert.equal((await post(ordinary+'/messages',member,403,{body:'blocked',command_id:randomUUID()})).body.code,'chat_exile_muted')
  await post(ordinary+'/redpacks',member,403,{})
  await post(ordinary+'/polls',member,403,{})
  await api('/api/chat/messages/'+targetMid,member,403,{method:'PATCH',body:{body:'blocked edit'}})
  await api(ordinary+'/messages',member,200)
  await post('/api/chat/groups/1/messages',member,200,{body:'allowed in other group'})
  db.prepare('UPDATE chat_exile_mutes SET until_at=unixepoch() WHERE group_id=8 AND user_id=?').run(member)
  await post(ordinary+'/messages',member,200,{body:'allowed after auto-unmute'})

  // An owner uses the public snapshot even when their own view contains the real name.
  db.prepare('INSERT INTO anon_members(group_id,user_id,anon,changed_at) VALUES(1,?,1,?)').run(member,now-10)
  const anon='/api/chat/groups/1'
  const anonymous=(await post(anon+'/messages',member,200,{body:'anonymous target'})).body.message.id
  const masked=(await api(anon+'/messages/'+anonymous,other,200)).body.message.user
  assert.ok(masked.anon)
  await post(anon+'/exile',owner,200,{message_id:anonymous})
  const anonNotice=db.prepare("SELECT id FROM chat_messages WHERE group_id=1 AND system_kind='chat_exile'").get().id
  const publicNotice=(await api(anon+'/messages/'+anonNotice,other,200)).body.message
  assert.equal(publicNotice.body,'是否同意将'+masked.name+'驱逐至地狱？')
  assert.ok(!JSON.stringify(publicNotice).includes('abyss-fixture-91'))
  assert.ok(!JSON.stringify(publicNotice).includes('abyss-fixture-95'))
  db.prepare('UPDATE chat_exile_proposals SET expires_at=unixepoch() WHERE group_id=1').run()
  await post(anon+'/exile/'+anonNotice+'/vote',other,409,{agree:true})

  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  console.log('Passed: activity and Autumn gates, daily identity and cumulative level, invite and media scopes, anonymous vote display, four distinct approvals, group-only mute and automatic expiry.')
  if(process.env.ABYSS_BROWSER_SCRIPT){
    db.prepare('UPDATE abyss_chat_visits SET visits=4 WHERE user_id=?').run(other)
    db.prepare('UPDATE users SET deco=? WHERE id=?').run(JSON.stringify({pt:'owner-52b'}),member)
    db.exec('UPDATE chat_members SET last_read=(SELECT MAX(id) FROM chat_messages WHERE group_id=8) WHERE group_id=8')
    const browser=spawn(process.env.ABYSS_BROWSER_PYTHON,[process.env.ABYSS_BROWSER_SCRIPT],{stdio:'inherit',
      env:{...process.env,ABYSS_ORIGIN:address,ABYSS_ID:String(group),ABYSS_SID:tickets.get(member),ABYSS_OTHER:tickets.get(other),ABYSS_ADMIN:tickets.get(admin),ABYSS_EXILE_TARGET:String(targetMid)}})
    assert.equal((await once(browser,'exit'))[0],0)
  }
  await testAbyssRoulette({db,fixture,qualify,tickets,address,group,admin,api,post})
} catch(e) {
  if(trace)console.error(trace)
  throw e
} finally {
  if(app&&app.exitCode===null){const exit=once(app,'exit');app.kill();await exit}
  db.close()
  rmSync(data,{recursive:true,force:true})
}
