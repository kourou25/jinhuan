import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {testRouletteNicknames} from './test-abyss-roulette-nicknames.mjs'
import {testRouletteProbation} from './test-abyss-roulette-probation.mjs'
import {testRouletteInvitations} from './test-abyss-roulette-invitations.mjs'

const nonce=()=>randomUUID().replaceAll('-','')
const now=()=>Math.floor(Date.now()/1000)

// Runs against the isolated site and session fixtures started by test-abyss-chat.mjs.
export async function testAbyssRoulette({db,fixture,qualify,tickets,address,group,admin,api,post}) {
  const hero=1001
  const rivals=Array.from({length:9},(_,i)=>1002+i)
  const watcher=1011, outsider=1012, offline=1013, feeder=1014
  const ordinary='/api/chat/groups/8', abyss='/api/chat/groups/'+group
  const lobby=gid=>'/api/chat/groups/'+gid+'/roulette'
  const get=async(path,uid,status=200)=>(await api(path,uid,status)).body
  const send=async(path,uid,body={},status=200)=>(await post(path,uid,status,body)).body
  const one=(sql,...args)=>db.prepare(sql).get(...args)
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  const receipt=uid=>one('SELECT * FROM abyss_roulette_rewards WHERE user_id=?',uid)
  const member=db.prepare('INSERT INTO chat_members(group_id,user_id,joined_at) VALUES(?,?,?)')
  for(const uid of [hero,...rivals,watcher,outsider,offline,feeder]) {
    fixture(uid)
    member.run(1,uid,now()-30*86400)
    if(uid!==outsider) member.run(8,uid,now()-30*86400)
    if(rivals.includes(uid)||uid===watcher) {
      qualify(uid,252)
      await send(abyss+'/join-req',uid,{adult_content_ack:true})
    }
  }

  async function open(gid,uid,mode,options={}) {
    const id=nonce()
    await send(lobby(gid)+'/tables',uid,{id,mode,accept_risk:true,accept_retry:true,...options})
    return lobby(gid)+'/tables/'+id
  }
  async function move(path,uid,action) {
    const {version}=await get(path,uid)
    return send(path+'/move',uid,{version,move:action})
  }
  async function duel(gid,winner,loser,guestWins=false) {
    const path=await open(gid,guestWins?loser:winner,'pvp')
    await send(path+'/join',guestWins?winner:loser,{accept_risk:true,accept_retry:true})
    await move(path,loser,'resign')
    return path
  }
  async function beatKeeper(path,uid) {
    // Fix the final decision, then settle through the same versioned route as a real browser.
    const id=path.split('/').at(-1), raw=one('SELECT board FROM abyss_roulette_matches WHERE id=?',id)
    const board=JSON.parse(raw.board)
    Object.assign(board,{turn:0,hp:[3,1],traps:[null,null],contract:0,deck:[true,false],reading:[null,null],distorted:[false,false],invertNext:false})
    Object.assign(board.series,{duel:2,wins:[1,0]})
    run('UPDATE abyss_roulette_matches SET board=? WHERE id=?',JSON.stringify(board),id)
    await move(path,uid,'opponent')
    return path
  }
  async function reenter() {
    // Let the previous protection expire before a new ordinary-group defeat.
    run('UPDATE abyss_roulette_rewards SET protected_until=unixepoch() WHERE user_id=?',hero)
    await duel(8,rivals[0],hero,true)
    run('UPDATE abyss_roulette_probation SET deadline=unixepoch()-1 WHERE user_id=?',hero)
    await get(lobby(8),hero)
    assert.ok(one('SELECT until_at FROM chat_exile_mutes WHERE group_id=8 AND user_id=?',hero).until_at>now())
  }
  async function race(path,uid,body) {
    const request=()=>fetch(address+path,{method:'POST',headers:{origin:address,cookie:tickets.get(uid),
      'content-type':'application/json'},body:JSON.stringify(body)}).then(async r=>{await r.arrayBuffer();return r.status})
    return (await Promise.all([request(),request()])).sort()
  }

  assert.equal((await get(lobby(8),hero)).enabled,false)
  await send(lobby(8)+'/tables',hero,{mode:'pvp',id:nonce(),accept_risk:true},409)
  await send(lobby(8)+'/settings',hero,{enabled:true},403)
  await send(lobby(8)+'/settings',admin,{enabled:true})
  await send(lobby(8)+'/tables',hero,{mode:'pc',id:nonce()},400)
  await get(lobby(8),outsider,403)

  const waiting=await open(8,hero,'pvp'),id=waiting.split('/').at(-1)
  await send(lobby(8)+'/tables',hero,{mode:'pvp',id,accept_risk:true})
  assert.equal((await get(waiting,rivals[0])).seat,null)
  await send(waiting+'/join',rivals[0],{},400)
  assert.deepEqual(await race(waiting+'/join',rivals[0],{accept_risk:true}),[200,200])
  await send(waiting+'/join',rivals[1],{accept_risk:true},409)
  const spectator=await get(waiting,watcher)
  assert.deepEqual(spectator.board.hand,[])
  assert.equal(spectator.board.next,null)
  assert.ok(!('deck' in spectator.board))
  assert.equal((await get(waiting,rivals[0])).seat,1)
  const comment={nonce:nonce(),kind:'text',body:'围观席能听见吗？'}
  assert.deepEqual(await race(waiting+'/chat',watcher,comment),[200,200])
  await send(waiting+'/chat',rivals[0],{...comment,nonce:nonce()},403)
  await send(waiting+'/chat',hero,{kind:'emoji',nonce:nonce(),body:'写字'},400)
  await send(waiting+'/chat',hero,{kind:'emoji',nonce:nonce(),body:'👏'})
  assert.deepEqual((await get(waiting,hero)).messages.map(x=>x.body),[comment.body,'👏'])
  await send(waiting+'/move',watcher,{move:'resign',version:spectator.version},403)
  const firstDuel=JSON.parse(one('SELECT board FROM abyss_roulette_matches WHERE id=?',id).board)
  const cap=firstDuel.series.maxHp
  Object.assign(firstDuel,{turn:1,hp:[1,cap],deck:[true],invertNext:false})
  run('UPDATE abyss_roulette_matches SET board=? WHERE id=?',JSON.stringify(firstDuel),id)
  await move(waiting,rivals[0],'opponent')
  const between=await get(waiting,hero)
  assert.equal(between.status,'playing')
  assert.equal(between.winner,null)
  assert.deepEqual(between.board.series.wins,[0,1])
  assert.deepEqual(between.board.hp,[cap,cap])
  assert.equal(between.board.series.duel,2)
  assert.equal(between.board.round,1)
  assert.deepEqual(between.board.visibleHands.map(hand=>hand.length),[cap,cap])
  assert.equal(one("SELECT count(*) AS n FROM chat_messages WHERE system_ref=? AND system_kind='roulette_result'",id).n,0)
  assert.deepEqual(await race(waiting+'/move',hero,{move:'resign',version:between.version}),[200,409])
  const notices=db.prepare("SELECT system_kind,body FROM chat_messages WHERE system_ref=? AND system_kind<>'roulette_probation' ORDER BY id").all(id)
  assert.deepEqual(notices.map(x=>x.system_kind),['roulette_open','roulette_join','roulette_result'])
  assert.equal(notices[2].body,'abyss-fixture-1001 在与 abyss-fixture-1002 的恶魔轮盘对赌中失败了，失去了自己的唧唧，让我们用欢笑声庆祝又一个乌鸡的诞生！同时，让我们为 abyss-fixture-1002 喝彩，他赢得了 abyss-fixture-1001 的唧唧！')
  const ranks=await get(lobby(8)+'/ranks',hero)
  assert.deepEqual([ranks.wins[0].wins,ranks.losses[0].losses,ranks.losses[0].games],[1,1,1])
  const probation=(await get(waiting,hero)).probation[0]
  assert.equal(probation.deadline,one('SELECT finished_at FROM abyss_roulette_matches WHERE id=?',id).finished_at+180)
  await send(ordinary+'/messages',hero,{body:'三分钟内可以发言找人翻盘'})
  assert.match(one("SELECT body FROM chat_messages WHERE system_ref=? AND system_kind='roulette_probation'",id).body,/真人或地狱守门人/)
  run('UPDATE abyss_roulette_probation SET deadline=unixepoch()-1 WHERE user_id=?',hero)
  assert.equal((await get(waiting,hero)).abyss_id,group)
  assert.match(one("SELECT body FROM chat_messages WHERE system_ref=? AND system_kind='roulette_exile_due'",id).body,/abyss-fixture-1001.*地狱修罗.*10 分钟/)
  await send(ordinary+'/messages',hero,{body:'在原群禁言中'},403)
  await get(abyss+'/messages',hero,403)
  assert.equal((await get(lobby(group),hero)).origin,8)
  const protectedLoss=await duel(8,rivals[1],rivals[0])
  assert.equal(one('SELECT 1 FROM chat_exile_mutes WHERE group_id=8 AND user_id=? AND until_at>unixepoch()',rivals[0]),undefined)
  assert.ok((await get(protectedLoss,rivals[0])).reward.protected_until>now())

  const first=await open(group,hero,'pc',{origin:1})
  run('INSERT INTO chat_exile_mutes VALUES(1,?,unixepoch()+45)',hero)
  await beatKeeper(first,hero)
  const won=await get(first,hero)
  assert.deepEqual([won.winner,won.reward.streak,won.reward.origin,won.reward.in_hell],[0,1,8,1])
  assert.equal(won.reward.protected_until,one('SELECT finished_at FROM abyss_roulette_matches WHERE id=?',won.id).finished_at+300)
  assert.equal(one('SELECT count(*) AS n FROM chat_exile_mutes WHERE user_id=? AND until_at>unixepoch()',hero).n,0)
  await send(ordinary+'/messages',hero,{body:'首胜立即解禁'})
  await get(abyss+'/messages',hero,403)
  await send(first+'/choice',watcher,{choice:'leave'},403)
  await send(first+'/choice',hero,{choice:'stay'})
  assert.equal(one("SELECT count(*) AS n FROM chat_messages WHERE system_kind LIKE 'roulette_leave_%'").n,0)

  run('UPDATE abyss_roulette_opponents SET credited_at=credited_at-60 WHERE user_id=?',hero)
  run('UPDATE abyss_roulette_rewards SET streak_until=streak_until-60 WHERE user_id=?',hero)
  const deadline=receipt(hero).streak_until
  const twice=await beatKeeper(await open(group,hero,'pc'),hero)
  assert.equal(receipt(hero).streak,1)
  assert.equal(receipt(hero).streak_until,deadline)
  assert.equal(receipt(hero).protected_until,one('SELECT finished_at FROM abyss_roulette_matches WHERE id=?',twice.split('/').at(-1)).finished_at+300)
  await beatKeeper(await open(group,hero,'pc',{ai_level:'death'}),hero)
  assert.equal(receipt(hero).streak,1,'all AI difficulties share one credited opponent')
  assert.equal(receipt(hero).streak_until,deadline)
  const win=await duel(group,hero,rivals[0],true)
  assert.equal(receipt(hero).streak,2)
  await duel(group,hero,rivals[0])
  assert.equal(receipt(hero).streak,2)
  await send(win+'/choice',hero,{choice:'leave'},403)
  await move(await open(group,hero,'pc'),hero,'resign')
  assert.equal(receipt(hero).streak,0)
  await beatKeeper(await open(group,hero,'pc'),hero)
  assert.equal(receipt(hero).streak,1)
  await duel(group,rivals[0],hero)
  assert.equal(receipt(hero).streak,0)

  // An abandoned active table breaks a run; cancelling an unaccepted invitation does not.
  await beatKeeper(await open(group,hero,'pc'),hero)
  const invite=await open(group,hero,'pvp')
  await send(invite+'/cancel',hero)
  assert.equal(receipt(hero).streak,1)
  const abandoned=await open(group,hero,'pc')
  run('UPDATE abyss_roulette_matches SET expires_at=unixepoch() WHERE id=?',abandoned.split('/').at(-1))
  assert.equal((await get(abandoned,hero)).status,'closed')
  await duel(group,hero,rivals[0])
  assert.equal(receipt(hero).streak,1)
  await duel(group,rivals[0],hero)

  let crownPath
  for(const tier of [1,3,4,5]) {
    if(tier!==1) await reenter()
    let last=await beatKeeper(await open(group,hero,'pc'),hero)
    for(let i=1;i<tier;i++) {
      await send(last+'/choice',hero,{choice:'stay'})
      last=await duel(group,hero,rivals[i-1],i%2===1)
      assert.deepEqual([receipt(hero).streak,receipt(hero).origin],[i+1,8])
    }
    const lastId=last.split('/').at(-1)
    assert.equal(one('SELECT 1 FROM chat_messages WHERE system_ref=? AND system_kind LIKE \'roulette_leave_%\'',lastId),undefined)
    if(tier===5) {crownPath=last;break}
    assert.deepEqual(await race(last+'/choice',hero,{choice:'leave'}),[200,200])
    const departures=db.prepare("SELECT group_id,system_kind,body FROM chat_messages WHERE system_ref=? AND system_kind LIKE 'roulette_leave_%'").all(lastId)
    assert.equal(departures.length,tier===1?0:1)
    if(departures.length) {
      assert.equal(departures[0].group_id,8)
      assert.equal(departures[0].system_kind,'roulette_leave_'+tier)
      assert.match(departures[0].body,tier===3?/三响归钟/:/四关破阵/)
    }
    assert.equal(receipt(hero).streak,0)
    await get(lobby(group),hero,403)
  }
  const lastId=crownPath.split('/').at(-1),victim=rivals[0]
  await beatKeeper(await open(group,victim,'pc'),victim)
  const targetMid=(await send(ordinary+'/messages',victim,{body:'带保护的群友'})).message.id
  const myMid=(await send(ordinary+'/messages',hero,{body:'五胜待出狱'})).message.id
  const direct={command_id:nonce(),message_id:targetMid,grant:lastId,direct:true}
  await send(ordinary+'/exile',hero,direct,403)
  await send(ordinary+'/exile',admin,{message_id:targetMid},409)
  await get('/api/me',watcher)
  await get('/api/me',outsider)
  run('UPDATE users SET last_seen=unixepoch()-601 WHERE id=?',offline)
  const input={db,address,tickets,hero,rivals,watcher,outsider,admin,feeder,ordinary,group,crownPath}
  let browser
  try {
    if(process.env.ROULETTE_BROWSER==='1' && process.env.ROULETTE_NICKNAME_BROWSER_ONLY!=='1') {
      const {rouletteBrowser}=await import('./test-abyss-roulette-browser.mjs')
      browser=await rouletteBrowser(input)
      await browser.depart()
    }
    assert.deepEqual(await race(crownPath+'/choice',hero,{choice:'leave'}),[200,200])
    await browser?.checkCrown()
    const crown=one("SELECT id,body,created_at,group_id FROM chat_messages WHERE system_ref=? AND system_kind='roulette_leave_5'",lastId)
    assert.match(crown.body,/十殿易主/)
    assert.equal(crown.group_id,8)
    const grant=one('SELECT * FROM abyss_roulette_grants WHERE user_id=? AND group_id=8',hero)
    assert.equal(grant.match_id,lastId)
    assert.equal(grant.expires_at,crown.created_at+600)
    const groups=await get('/api/chat/groups',hero)
    assert.deepEqual(groups.groups.find(x=>x.id===8).roulette_grant,{id:lastId,expires_at:grant.expires_at})
    assert.equal(groups.groups.find(x=>x.id===1).roulette_grant,undefined)
    for(const uid of [offline,outsider]) assert.deepEqual((await get('/api/chat/roulette/crowns',uid)).items,[])
    const recipient=rivals[8]
    const pending=await get('/api/chat/roulette/crowns',recipient)
    assert.deepEqual(pending.items.map(x=>x.id),[crown.id])
    assert.deepEqual((await get('/api/chat/groups',recipient)).roulette_crowns,pending.items)
    await send('/api/chat/roulette/crowns/'+crown.id+'/seen',recipient)
    assert.deepEqual((await get('/api/chat/roulette/crowns',recipient)).items,[])
    await send('/api/chat/groups/1/exile',hero,direct,403)
    await send(ordinary+'/exile',hero,{...direct,message_id:myMid},400)
    await send(ordinary+'/exile',rivals[1],direct,403)
    assert.deepEqual(await race(ordinary+'/exile',hero,direct),[200,200])
    const penalty=one('SELECT created_at FROM abyss_roulette_exiles WHERE id=?',direct.command_id)
    assert.equal(one('SELECT until_at FROM chat_exile_mutes WHERE group_id=8 AND user_id=?',victim).until_at,penalty.created_at+600)
    assert.ok(receipt(victim).protected_until>penalty.created_at)
    await send(ordinary+'/messages',victim,{body:'直接放逐生效'},403)
    await send('/api/chat/groups/1/messages',victim,{body:'其他群发言正常'})
    assert.equal((await get(lobby(group),victim)).origin,8)
    const roster={direct:true,grant:lastId,command_id:nonce(),member_id:offline}
    assert.equal(one('SELECT 1 FROM chat_messages WHERE group_id=8 AND user_id=? AND system_kind IS NULL',offline),undefined)
    await send(ordinary+'/exile',hero,{...roster,member_id:outsider},404)
    await send(ordinary+'/exile',hero,{...roster,member_id:hero},400)
    if(browser) await browser.exileMember(offline)
    else assert.deepEqual(await race(ordinary+'/exile',hero,roster),[200,200])
    assert.ok(one('SELECT 1 FROM chat_exile_mutes WHERE group_id=8 AND user_id=? AND until_at>unixepoch()',offline))
    assert.equal(one('SELECT count(*) AS n FROM abyss_roulette_exiles WHERE actor_id=? AND member_ref=?',hero,offline).n,1)
    run('UPDATE abyss_roulette_grants SET expires_at=unixepoch() WHERE user_id=?',hero)
    await send(ordinary+'/exile',hero,{...direct,command_id:nonce()},403)
    await send(ordinary+'/exile',hero,direct)
    assert.equal(one('SELECT count(*) AS n FROM abyss_roulette_exiles WHERE id=?',direct.command_id).n,1)
    assert.equal(one("SELECT count(*) AS n FROM chat_messages WHERE system_ref=? AND system_kind='roulette_exile'",direct.command_id).n,1)
  } finally {await browser?.close()}

  const totals=one(`SELECT sum(winner_id=?) AS wins,sum(loser_id=?) AS losses FROM abyss_roulette_matches
    WHERE group_id=? AND status='finished' AND (host=? OR guest=?)`,hero,hero,group,hero,hero)
  const board=await get(lobby(group)+'/ranks',watcher)
  for(const list of [board.wins,board.losses]) {
    const player=list.find(x=>x.label==='abyss-fixture-'+hero)
    assert.deepEqual([player.wins,player.losses,player.games],[totals.wins,totals.losses,totals.wins+totals.losses])
  }
  testStreakClock(db,group,hero,rivals)
  await testRouletteNicknames({db,fixture,qualify,api,post,address,tickets,group,duel,open,move,beatKeeper,watcher})
  await testRouletteProbation({db,fixture,qualify,api,post,address,tickets,group,duel,open,move,beatKeeper})
  await testRouletteInvitations({db,fixture,api,post,address,tickets,admin})
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  console.log('Passed roulette HTTP acceptance: admin opt-in, seats and spectators, replayed and stale actions, group-only exile, immediate unmute, nonstacking protection, streaks, tier announcements, crown audience and direct-exile scope/expiry.')
}

// The same migration triggers use this connection's fixed SQLite clock. No real-time sleeps or clock races.
function testStreakClock(db,group,hero,rivals) {
  const day=Math.floor((now()+28800)/86400), midnight=day*86400-28800
  let clock=midnight+3600
  db.exec('SAVEPOINT roulette_clock')
  db.function('unixepoch',()=>BigInt(clock))
  const streak=()=>db.prepare('SELECT streak FROM abyss_roulette_rewards WHERE user_id=?').get(hero).streak
  const playAt=(at,guest)=>{
    clock=at-10
    const id=nonce()
    db.prepare(`INSERT INTO abyss_roulette_matches(id,group_id,day,mode,status,host,guest,host_name,guest_name,host_origin,expires_at)
      VALUES(?,?,(unixepoch()+28800)/86400,'pvp','waiting',?,?,'hero','foe',8,unixepoch()+600)`).run(id,group,hero,guest)
    db.prepare("UPDATE abyss_roulette_matches SET status='playing' WHERE id=?").run(id)
    clock=at
    db.prepare("UPDATE abyss_roulette_matches SET status='finished',winner=0,finished_at=unixepoch() WHERE id=?").run(id)
    return streak()
  }
  try {
    const start=clock
    assert.equal(playAt(start,rivals[0]),1)
    assert.equal(playAt(start+7199,rivals[1]),2)
    assert.equal(playAt(start+7199+7199,rivals[2]),3)
    // This match began before expiry, but its settlement is precisely 7200 seconds after the previous one.
    assert.equal(playAt(start+7199+7199+7200,rivals[3]),1)
    assert.equal(playAt(start+7199+7199+7200+7201,rivals[4]),1)
    const tomorrow=midnight+86400
    assert.equal(playAt(tomorrow-30,rivals[0]),1)
    clock=tomorrow
    db.prepare('UPDATE abyss_chat SET day=?').run(day+1)
    assert.equal(streak(),1)
    assert.equal(db.prepare('SELECT count(*) AS n FROM abyss_roulette_matches WHERE day<?').get(day+1).n,0)
    assert.equal(playAt(tomorrow+20,rivals[1]),2)
    console.log('Passed streak clock: 7199s, exactly 7200s, 7201s, more than two hours in total, and consecutive wins across midnight.')
  } finally {
    db.exec('ROLLBACK TO roulette_clock; RELEASE roulette_clock')
    db.function('unixepoch',()=>BigInt(now()))
  }
}
