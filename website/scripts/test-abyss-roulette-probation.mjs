import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {settleRouletteProbation} from '../src/services/abyss-roulette-probation.ts'

const nonce=()=>randomUUID().replaceAll('-','')
const now=()=>Math.floor(Date.now()/1000)

export async function testRouletteProbation({db,fixture,qualify,api,post,address,tickets,group,open,move,duel,beatKeeper}) {
  const alice=1041,bob=1042
  const root='/api/chat/groups/8',base=root+'/roulette'
  const get=async(path,uid,status=200)=>(await api(path,uid,status)).body
  const send=async(path,uid,body={},status=200)=>(await post(path,uid,status,body)).body
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  const one=(sql,...args)=>db.prepare(sql).get(...args)
  const pending=uid=>one('SELECT * FROM abyss_roulette_probation WHERE group_id=8 AND user_id=?',uid)
  const unprotect=uid=>run('UPDATE abyss_roulette_rewards SET protected_until=unixepoch() WHERE user_id=?',uid)
  for(const uid of [alice,bob]) {
    fixture(uid);qualify(uid,252)
    for(const gid of [1,8]) run('INSERT INTO chat_members(group_id,user_id,joined_at) VALUES(?,?,?)',gid,uid,now()-30*86400)
  }
  const levels=(await get(base,alice)).ai_levels
  assert.deepEqual(levels.map(p=>p.name),['地狱守门人','不死者','摆渡人','死亡执政官','苍白皇帝','死神'])
  await send(base+'/tables',alice,{id:nonce(),mode:'pc',accept_risk:true,ai_level:'god'},400)
  await send(base+'/tables',alice,{id:nonce(),mode:'pvp',accept_risk:true,ai_level:'death'},400)
  for(const level of levels) {
    const id=nonce()
    await send(base+'/tables',alice,{id,mode:'pc',accept_risk:true,ai_level:level.id})
    const path=base+'/tables/'+id,table=await get(path,alice)
    assert.equal(table.names[1],level.name)
    assert.equal(table.board.aiLevel,level.id)
    const {maxHp}=table.board.series
    assert.ok(maxHp>=3&&maxHp<=5)
    assert.deepEqual(table.board.maxHps,[maxHp,maxHp])
    assert.equal(table.board.shield[1],0)
    assert.ok(table.board.shield[0]<=level.shield)
    await send(base+'/tables',alice,{id,mode:'pc',accept_risk:true,ai_level:level.id})
    await send(base+'/tables',alice,{id,mode:'pc',accept_risk:true,ai_level:level.id==='death'?'keeper':'death'},409)
    if(table.status==='playing') await move(path,alice,'resign')
    run('DELETE FROM abyss_roulette_probation WHERE user_id=?',alice)
  }
  unprotect(alice)
  run('UPDATE chat_exile_mutes SET until_at=unixepoch() WHERE user_id=?',alice)
  const lost=await duel(8,bob,alice),cause=lost.split('/').at(-1)
  let p=pending(alice)
  assert.deepEqual([p.penalty_seconds,p.attempts,p.deadline-one('SELECT finished_at FROM abyss_roulette_matches WHERE id=?',cause).finished_at],[600,0,180])
  const deadline=p.deadline
  await send(root+'/messages',alice,{body:'缓刑内可以说话找人 PK'})
  await get('/api/chat/groups/'+group+'/roulette',alice,403)
  const inbox=await get('/api/chat/groups',alice)
  assert.equal(inbox.groups.find(g=>g.id===8).roulette_probation.deadline,deadline)
  assert.match(one("SELECT body FROM chat_messages WHERE system_ref=? AND system_kind='roulette_probation'",cause).body,/地狱守门人/)

  const firstId=nonce(),first=base+'/tables/'+firstId
  await Promise.all([0,1].map(()=>send(base+'/tables',alice,{id:firstId,mode:'pc',accept_risk:true})))
  assert.deepEqual([pending(alice).attempts,pending(alice).penalty_seconds],[1,600])
  await move(first,alice,'resign')
  assert.equal(pending(alice).deadline,deadline)
  const retry=nonce()
  await send(base+'/tables',alice,{id:retry,mode:'pc',accept_risk:true},400)
  assert.equal(one('SELECT 1 FROM abyss_roulette_matches WHERE id=?',retry),undefined)
  await send(base+'/tables',alice,{id:retry,mode:'pc',accept_risk:true,accept_retry:true})
  await send(base+'/tables',alice,{id:retry,mode:'pc',accept_risk:true})
  assert.deepEqual([pending(alice).attempts,pending(alice).penalty_seconds],[2,900])
  await move(base+'/tables/'+retry,alice,'resign')
  const cancelled=await open(8,alice,'pvp')
  await send(cancelled+'/cancel',alice)
  assert.deepEqual([pending(alice).attempts,pending(alice).penalty_seconds],[2,900],'unaccepted invitation is not charged')

  unprotect(bob)
  const saved=await open(8,alice,'pvp')
  await send(saved+'/join',bob,{accept_risk:true,accept_retry:true})
  assert.deepEqual([pending(alice).attempts,pending(alice).penalty_seconds],[3,1200])
  await move(saved,bob,'resign')
  assert.equal(pending(alice),undefined)
  assert.deepEqual([pending(bob).attempts,pending(bob).penalty_seconds],[0,600],'new loser starts their own base sentence')
  assert.equal(pending(bob).deadline,one('SELECT finished_at FROM abyss_roulette_matches WHERE id=?',saved.split('/').at(-1)).finished_at+180)
  assert.match(one("SELECT body FROM chat_messages WHERE system_kind='roulette_probation_saved' AND system_ref=?",saved.split('/').at(-1)).body,/1041.*翻盘成功/)
  assert.equal(one("SELECT count(*) AS n FROM chat_messages WHERE system_kind='roulette_exile_due' AND system_ref=?",cause).n,0)
  const keeper=await beatKeeper(await open(8,bob,'pc'),bob)
  assert.equal((await get(keeper,bob)).winner,0)
  assert.equal(pending(bob),undefined,'beating the keeper cancels pending exile')
  await send(root+'/messages',bob,{body:'战胜守门人，取消下地狱'})

  if(process.env.ROULETTE_BROWSER==='1') {
    unprotect(alice)
    await duel(8,bob,alice)
    const {probationBrowser}=await import('./test-abyss-roulette-probation-browser.mjs')
    await probationBrowser({db,address,tickets,alice,bob,duel,unprotect})
  }
  // A new ordinary loss expires exactly once, even if two clients refresh together.
  run('UPDATE chat_exile_mutes SET until_at=unixepoch() WHERE user_id=?',alice)
  unprotect(alice)
  const expired=await duel(8,bob,alice),expiredId=expired.split('/').at(-1)
  run('UPDATE abyss_roulette_probation SET deadline=unixepoch()-1 WHERE user_id=?',alice)
  const due=pending(alice).deadline
  await Promise.all([get('/api/chat/groups',alice),get('/api/chat/groups',alice)])
  assert.equal(pending(alice),undefined)
  assert.equal(one('SELECT until_at FROM chat_exile_mutes WHERE group_id=8 AND user_id=?',alice).until_at,due+600)
  const announcement=one("SELECT count(*) AS n,min(body) AS body FROM chat_messages WHERE system_kind='roulette_exile_due' AND system_ref=?",expiredId)
  assert.equal(announcement.n,1)
  assert.match(announcement.body,/1041.*地狱修罗.*10 分钟/)
  await send(root+'/messages',alice,{body:'期限已到，无法发言'},403)
  assert.equal((await get('/api/chat/groups/'+group+'/roulette',alice)).origin,8)
  await testProbationClock(db,alice)
  for(const uid of [1051,1052]) {fixture(uid);db.prepare('INSERT INTO chat_members(group_id,user_id,joined_at) VALUES(8,?,?)').run(uid,now()-86400)}
  const timed=await open(8,1051,'pvp'),timedId=timed.split('/').at(-1)
  await send(timed+'/join',1052,{accept_risk:true})
  const raw=one('SELECT * FROM abyss_roulette_matches WHERE id=?',timedId)
  assert.ok(raw.turn_deadline>=now()+59)
  const timedBoard=JSON.parse(raw.board)
  Object.assign(timedBoard,{turn:0,hands:[['lens','barrel'],[]],deck:[true,false,true,false],hp:[3,3]})
  run('UPDATE abyss_roulette_matches SET board=?,turn_deadline=unixepoch()+20 WHERE id=?',JSON.stringify(timedBoard),timedId)
  const original=one('SELECT turn_deadline FROM abyss_roulette_matches WHERE id=?',timedId).turn_deadline
  await move(timed,1051,'lens');await move(timed,1051,'barrel')
  assert.equal(one('SELECT turn_deadline FROM abyss_roulette_matches WHERE id=?',timedId).turn_deadline,original,'items cannot keep a turn alive')
  await move(timed,1051,'opponent')
  assert.ok(one('SELECT turn_deadline FROM abyss_roulette_matches WHERE id=?',timedId).turn_deadline>=now()+59)
  run('UPDATE abyss_roulette_matches SET turn_deadline=unixepoch()-1 WHERE id=?',timedId)
  const versions=await Promise.all([get(timed,1051),get(timed,1052)])
  assert.ok(versions.every(v=>v.status==='finished'&&v.winner===0))
  assert.match(versions[0].board.log.at(-1).text,/出牌超时/)
  assert.equal(one("SELECT count(*) AS n FROM chat_messages WHERE system_kind='roulette_result' AND system_ref=?",timedId).n,1)
  assert.equal(one('SELECT losses FROM abyss_roulette_scores WHERE group_id=8 AND user_id=1052').losses,1)
  assert.ok(pending(1052))
  const freed=await open(8,1051,'pvp');await send(freed+'/cancel',1051)
  console.log('Passed turn timeout HTTP: new 60s clock, no item refresh, fresh clock on handoff, concurrent timeout settlement, one score/announcement and released seats.')
  console.log('Passed probation HTTP: three-minute speaking window and personal status, keeper redemption, fresh loser sentence, explicit retry consent, +5 minutes only on start, cancelled/replayed invitations, actual exile announcement and concurrent idempotence.')
}

async function testProbationClock(db,uid) {
  let clock=now()+5000
  db.exec('SAVEPOINT probation_clock')
  db.function('unixepoch',()=>BigInt(clock))
  const q=(sql,...args)=>db.prepare(sql).get(...args)
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  const pending=()=>q('SELECT * FROM abyss_roulette_probation WHERE group_id=8 AND user_id=?',uid)
  function statement(sql,args=[]) {
    return {bind(...values){return statement(sql,values)},async all(){return {results:db.prepare(sql).all(...args)}},async first(){return db.prepare(sql).get(...args)||null},
      async run(){return {meta:db.prepare(sql).run(...args)}},
      execute(){return db.prepare(sql).run(...args)}}
  }
  const d1={prepare:statement,async batch(statements){
    db.exec('SAVEPOINT probation_batch')
    try {const result=statements.map(s=>s.execute());db.exec('RELEASE probation_batch');return result}
    catch(error){db.exec('ROLLBACK TO probation_batch; RELEASE probation_batch');throw error}
  }}
  function begin() {
    const id=nonce()
    run(`INSERT INTO abyss_roulette_matches(id,group_id,day,mode,status,host,host_name,guest_name,expires_at,host_retry_ack)
      VALUES(?,8,(unixepoch()+28800)/86400,'pc','waiting',?,'clock-player','keeper',unixepoch()+600,1)`,id,uid)
    run("UPDATE abyss_roulette_matches SET status='playing' WHERE id=?",id)
    return id
  }
  function finish(id,winner) {run("UPDATE abyss_roulette_matches SET status='finished',winner=?,finished_at=unixepoch() WHERE id=?",winner,id)}
  function lose() {run('UPDATE chat_exile_mutes SET until_at=unixepoch() WHERE user_id=?',uid);run('UPDATE abyss_roulette_rewards SET protected_until=unixepoch() WHERE user_id=?',uid);const id=begin();finish(id,1);return id}
  try {
    run('DELETE FROM abyss_roulette_probation WHERE user_id=?',uid)
    run('UPDATE chat_exile_mutes SET until_at=unixepoch() WHERE user_id=?',uid)
    const id=lose(),deadline=pending().deadline
    clock=deadline-1
    await settleRouletteProbation(d1,uid)
    assert.ok(pending())
    run("INSERT INTO chat_messages(group_id,user_id,body,created_at,updated_at) VALUES(8,?,'179 seconds',unixepoch(),unixepoch())",uid)
    clock=deadline
    assert.throws(()=>run("INSERT INTO chat_messages(group_id,user_id,body,created_at,updated_at) VALUES(8,?,'180 seconds',unixepoch(),unixepoch())",uid),/chat_exile_muted/)
    await settleRouletteProbation(d1,uid)
    await settleRouletteProbation(d1,uid)
    assert.equal(q('SELECT until_at FROM chat_exile_mutes WHERE group_id=8 AND user_id=?',uid).until_at,deadline+600)
    assert.equal(q("SELECT count(*) AS n FROM chat_messages WHERE system_kind='roulette_exile_due' AND system_ref=?",id).n,1)
    clock+=1000
    const held=lose(),limit=pending().deadline
    clock=limit-1
    const challenge=begin()
    clock=limit+1
    await settleRouletteProbation(d1,uid)
    assert.ok(pending(),'in-time keeper challenge may finish after the deadline')
    finish(challenge,0)
    await settleRouletteProbation(d1,uid)
    assert.equal(pending(),undefined)
    assert.equal(q("SELECT count(*) AS n FROM chat_messages WHERE system_kind='roulette_exile_due' AND system_ref=?",held).n,0)
    clock+=1000
    lose()
    clock=pending().deadline-1
    const failed=begin()
    clock+=21
    finish(failed,1)
    await settleRouletteProbation(d1,uid)
    assert.equal(q('SELECT until_at FROM chat_exile_mutes WHERE group_id=8 AND user_id=?',uid).until_at,clock+600,'late defeat serves its full sentence after the held game')
    clock+=1000
    lose()
    const late=pending().deadline
    clock=late+40
    await settleRouletteProbation(d1)
    assert.equal(q('SELECT until_at FROM chat_exile_mutes WHERE group_id=8 AND user_id=?',uid).until_at,late+600,'offline cron latency does not extend punishment')
    const midnight=Math.floor((clock+28800)/86400+2)*86400-28800
    clock=midnight-10
    lose()
    const cross=pending().deadline
    clock=midnight
    run('UPDATE abyss_chat SET day=(unixepoch()+28800)/86400')
    assert.equal(pending().deadline,cross,'pending exile survives daily match cleanup')
    clock=cross
    await settleRouletteProbation(d1,uid)
    assert.equal(q('SELECT until_at FROM chat_exile_mutes WHERE group_id=8 AND user_id=?',uid).until_at,cross+600)
    clock+=1000
    run('UPDATE chat_exile_mutes SET until_at=unixepoch() WHERE user_id=?',uid)
    const timeout=begin()
    run('UPDATE abyss_roulette_matches SET board=? WHERE id=?',JSON.stringify({turn:0,winner:null,log:[]}),timeout)
    const turnEnd=q('SELECT turn_deadline FROM abyss_roulette_matches WHERE id=?',timeout).turn_deadline
    clock=turnEnd-1
    await settleRouletteProbation(d1,uid)
    assert.equal(q('SELECT status FROM abyss_roulette_matches WHERE id=?',timeout).status,'playing')
    clock=turnEnd
    await settleRouletteProbation(d1,uid)
    await settleRouletteProbation(d1,uid)
    assert.equal(q('SELECT winner FROM abyss_roulette_matches WHERE id=?',timeout).winner,1)
    assert.equal(pending().deadline,turnEnd+180)
    assert.equal(q("SELECT count(*) AS n FROM chat_messages WHERE system_kind='roulette_result' AND system_ref=?",timeout).n,1)
    console.log('Passed turn clock: 59 seconds remains active; exactly 60 seconds forfeits once and starts the usual probation.')
    console.log('Passed probation clock: 179/180 seconds, SQL speaking guard, paused keeper challenge, cancellation, offline scheduler, cross-midnight and once-only original-group announcements.')
  } finally {
    db.exec('ROLLBACK TO probation_clock; RELEASE probation_clock')
    db.function('unixepoch',()=>BigInt(now()))
  }
}
