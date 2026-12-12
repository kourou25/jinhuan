import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {settleRouletteInvitations} from '../src/services/abyss-roulette-invitations.ts'
const nonce=()=>randomUUID().replaceAll('-','')
const now=()=>Math.floor(Date.now()/1000)
export async function testRouletteInvitations({db,fixture,api,post,address,tickets,admin}) {
 const alice=1081,bob=1082,carol=1083,outsider=1084,base='/api/chat/groups/8/roulette'
 const get=async(path,uid,status=200)=>(await api(path,uid,status)).body
 const send=async(path,uid,body={},status=200)=>(await post(path,uid,status,body)).body
 const one=(sql,...args)=>db.prepare(sql).get(...args),run=(sql,...args)=>db.prepare(sql).run(...args)
 for(const uid of [alice,bob,carol,outsider]) {
  fixture(uid)
  run('INSERT INTO chat_members(group_id,user_id,joined_at) VALUES(1,?,?)',uid,now()-30*86400)
  if(uid!==outsider) run('INSERT INTO chat_members(group_id,user_id,joined_at) VALUES(8,?,?)',uid,now()-86400)
 }
 await send(base+'/settings',admin,{enabled:true})
 const message=async uid=>(await send('/api/chat/groups/8/messages',uid,{body:'PK 邀请测试 '+uid})).message.id
 const mid=await message(bob),ownMid=await message(alice),otherMid=await message(carol)
 const invite=async(body,status=200)=>{const id=body.id||nonce();await send(base+'/invitations',alice,{id,accept_risk:true,accept_retry:true,...body},status);return base+'/tables/'+id}
 const row=path=>one('SELECT * FROM abyss_roulette_matches WHERE id=?',path.split('/').at(-1))
 const loss=async path=>{const t=await get(path,alice);await send(path+'/move',alice,{version:t.version,move:'resign'})}
 const clear=()=>{for(const uid of [alice,bob,carol]) {run('DELETE FROM abyss_roulette_probation WHERE user_id=?',uid);run('UPDATE chat_exile_mutes SET until_at=unixepoch() WHERE user_id=?',uid)}}
 const race=async(path,uid,body)=>{
  const call=async()=>{const r=await fetch(address+path,{method:'POST',headers:{origin:address,cookie:tickets.get(uid),'content-type':'application/json'},body:JSON.stringify(body)});await r.arrayBuffer();return r.status}
  return (await Promise.all([call(),call()])).sort()
 }
 await invite({message_id:ownMid},400)
 await invite({message_id:mid,accept_risk:false},400)
 await invite({message_id:mid,rematch_id:nonce()},400)
 await invite({message_id:nonce()},400)
 const foreign=(await send('/api/chat/groups/1/messages',bob,{body:'不可跨群邀请'})).message.id
 await invite({message_id:foreign},404)
 const path=await invite({message_id:mid}),first=row(path)
 assert.equal(first.expires_at-first.created_at,30)
 assert.equal(first.invited_user,bob);assert.equal(first.guest,null)
 assert.equal(first.invite_state,'pending')
 assert.equal((await get('/api/chat/roulette/invitations',bob)).items.find(i=>i.id===first.id).incoming,1)
 assert.ok((await get('/api/chat/groups',bob)).roulette_invitations.some(i=>i.id===first.id))
 assert.equal((await get('/api/chat/roulette/invitations',outsider)).items.length,0)
 const visible=await get(path,carol)
 assert.equal(visible.invitation.mine,false);assert.ok(!('invited_user' in visible));assert.ok(!('host' in visible))
 await send(path+'/join',carol,{accept_risk:true},409)
 await send(path+'/decline',carol,{},409)
 await send(path+'/join',bob,{},400)
 assert.deepEqual(await race(path+'/join',bob,{accept_risk:true}),[200,200])
 assert.equal(row(path).invite_state,'accepted')
 assert.equal(one("SELECT count(*) n FROM chat_messages WHERE system_ref=? AND system_kind='roulette_join'",first.id).n,1)
 await loss(path)
 const deadline=one('SELECT deadline FROM abyss_roulette_probation WHERE user_id=?',alice).deadline
 await invite({rematch_id:first.id,accept_retry:false}).then(async revenge=>{
  const r=row(revenge)
  assert.equal(r.revenge_root,first.id);assert.equal(r.revenge_count,1)
  const body=one("SELECT body FROM chat_messages WHERE system_ref=? AND system_kind='roulette_open'",r.id).body
  assert.match(body,/1081.*向.*1082.*第 1 次复仇/)
  await send(base+'/invitations',alice,{id:r.id,rematch_id:first.id,accept_risk:true})
  await send(base+'/invitations',alice,{id:r.id,message_id:otherMid,accept_risk:true},409)
  assert.deepEqual(await race(revenge+'/decline',bob,{}),[200,200])
  assert.equal(row(revenge).invite_state,'rejected')
  assert.equal(one('SELECT losses FROM abyss_roulette_scores WHERE group_id=8 AND user_id=?',alice).losses,1,'unaccepted revenge does not change scores')
  assert.equal(one('SELECT attempts FROM abyss_roulette_probation WHERE user_id=?',alice).attempts,0)
 })
 const second=await invite({rematch_id:first.id})
 assert.equal(row(second).revenge_count,2)
 await send(second+'/join',bob,{accept_risk:true})
 assert.equal(one('SELECT deadline FROM abyss_roulette_probation WHERE user_id=?',alice).deadline,deadline)
 assert.equal(one("SELECT count(*) n FROM chat_messages WHERE system_ref=? AND system_kind='roulette_join'",row(second).id).n,0)
 await loss(second)
 await invite({rematch_id:row(second).id,accept_retry:false},400)
 const third=await invite({rematch_id:row(second).id})
 assert.equal(row(third).revenge_count,3)
 assert.deepEqual(await race(third+'/cancel',alice,{}),[200,200])
 assert.equal(row(third).invite_state,'cancelled')
 assert.equal(one('SELECT penalty_seconds FROM abyss_roulette_probation WHERE user_id=?',alice).penalty_seconds,600)
 const fourth=await invite({rematch_id:row(second).id})
 assert.equal(row(fourth).revenge_count,4)
 await send(fourth+'/join',bob,{accept_risk:true})
 assert.equal(one('SELECT penalty_seconds FROM abyss_roulette_probation WHERE user_id=?',alice).penalty_seconds,900)
 await loss(fourth);clear()
 await send(base+'/invitations',bob,{id:nonce(),rematch_id:first.id,accept_risk:true},403)
 const expired=await invite({message_id:mid})
 run('UPDATE abyss_roulette_matches SET expires_at=unixepoch() WHERE id=?',row(expired).id)
 await send(expired+'/join',bob,{accept_risk:true},409)
 assert.equal(row(expired).status,'closed');assert.equal(row(expired).invite_state,'expired')
 assert.equal((await get('/api/chat/roulette/invitations',bob)).items.length,0)
 const cancelled=await invite({message_id:mid})
 const calls=[['/join',bob,{accept_risk:true}],['/cancel',alice,{}]].map(async([action,uid,body])=>{
  const r=await fetch(address+cancelled+action,{method:'POST',headers:{origin:address,cookie:tickets.get(uid),'content-type':'application/json'},body:JSON.stringify(body)});await r.arrayBuffer();return r.status
 })
 assert.deepEqual((await Promise.all(calls)).sort(),[200,409])
 assert.ok(['playing','closed'].includes(row(cancelled).status))
 if(row(cancelled).status==='playing') await loss(cancelled)
 clear()
 const reversed=nonce()
 await send(base+'/tables',carol,{id:reversed,mode:'pvp',accept_risk:true})
 await send(base+'/tables/'+reversed+'/join',alice,{accept_risk:true})
 await loss(base+'/tables/'+reversed)
 const guestRevenge=await invite({rematch_id:reversed})
 assert.equal(row(guestRevenge).host,alice);assert.equal(row(guestRevenge).invited_user,carol)
 await send(guestRevenge+'/cancel',alice);clear()
 const pc=nonce()
 await send(base+'/tables',alice,{id:pc,mode:'pc',ai_level:'death',accept_risk:true})
 await loss(base+'/tables/'+pc)
 const pcRevenge=await invite({rematch_id:pc}),pcRow=row(pcRevenge)
 assert.equal(pcRow.mode,'pc');assert.equal(pcRow.invited_user,null);assert.equal(pcRow.revenge_count,1)
 const pcBoard=JSON.parse(pcRow.board)
 assert.equal(pcBoard.aiLevel,'death')
 assert.ok(pcBoard.series.maxHp>=3&&pcBoard.series.maxHp<=5)
 assert.deepEqual(pcBoard.series.initialShield,[3,0])
 assert.match(one("SELECT body FROM chat_messages WHERE system_ref=? AND system_kind='roulette_open'",pcRow.id).body,/1081.*向.*死神.*第 1 次复仇/)
 assert.equal(one("SELECT count(*) n FROM chat_messages WHERE system_ref=? AND system_kind='roulette_join'",pcRow.id).n,0)
 if(pcRow.status==='playing') await loss(pcRevenge)
 clear()
 // Anonymous avatars resolve through visible message snapshots, never a client-supplied real ID.
 run('INSERT OR IGNORE INTO abyss_roulette_rooms(group_id) VALUES(1)')
 await api('/api/chat/groups/1/anon',bob,200,{method:'PUT',body:{enabled:true}})
 const faceless=(await send('/api/chat/groups/1/messages',bob,{body:'未选角色不可定位'})).message.id
 await send('/api/chat/groups/1/roulette/invitations',alice,{id:nonce(),message_id:faceless,accept_risk:true},404)
 await send('/api/chat/groups/1/anon/draw',bob)
 await send('/api/chat/groups/1/anon/claim',bob,{action:'take'})
 const secret=(await send('/api/chat/groups/1/messages',bob,{body:'匿名头像 PK'})).message.id
 const anonId=nonce(),anonBase='/api/chat/groups/1/roulette'
 await send(anonBase+'/invitations',alice,{id:anonId,message_id:secret,accept_risk:true})
 const anonView=await get(anonBase+'/tables/'+anonId,alice)
 assert.ok(!JSON.stringify(anonView).includes('abyss-fixture-'+bob))
 assert.ok(!('invited_user' in anonView))
 await send(anonBase+'/tables/'+anonId+'/cancel',alice)
 run('UPDATE chat_messages SET created_at=unixepoch()-86401 WHERE id=?',secret)
 await send(anonBase+'/invitations',alice,{id:nonce(),message_id:secret,accept_risk:true},404)
 // Exact clock boundary without real thirty-second sleeps; the server uses these same SQLite gates.
 db.exec('SAVEPOINT invitation_clock')
 let clock=now();db.function('unixepoch',()=>BigInt(clock))
 const id=nonce()
 try {
  run(`INSERT INTO abyss_roulette_matches(id,group_id,host,day,mode,status,host_name,expires_at,invited_user,invited_name,invite_state)
    VALUES(?,8,?,(unixepoch()+28800)/86400,'pvp','waiting','clock-host',unixepoch()+30,?,'clock-target','pending')`,id,alice,bob)
  clock+=29;assert.ok(one('SELECT 1 FROM abyss_roulette_live WHERE id=?',id))
  clock++;assert.equal(one('SELECT 1 FROM abyss_roulette_live WHERE id=?',id),undefined)
  assert.throws(()=>run("UPDATE abyss_roulette_matches SET status='playing',guest=? WHERE id=?",bob,id),/roulette_invitation_unavailable/)
  await settleRouletteInvitations({prepare(sql){return {async run(){return db.prepare(sql).run()}}}})
  assert.equal(one('SELECT invite_state FROM abyss_roulette_matches WHERE id=?',id).invite_state,'expired')
  assert.equal(one('SELECT count(*) n FROM abyss_roulette_seats WHERE id=?',id).n,0)
 } finally {db.exec('ROLLBACK TO invitation_clock; RELEASE invitation_clock');db.function('unixepoch',()=>BigInt(now()))}
 console.log('Passed PK invitations: private recipient and anonymous history boundaries, no seat stealing, acceptance/rejection/cancellation replay and races, exact 30s expiry, PvP/AI revenge chains, unchanged probation deadline and charge only on accepted start.')
 if(process.env.ROULETTE_BROWSER==='1') {
  const {rouletteInvitationsBrowser}=await import('./test-abyss-roulette-invitations-browser.mjs')
  await rouletteInvitationsBrowser({db,address,tickets,alice,bob,carol,mid,ownMid})
 }
}
