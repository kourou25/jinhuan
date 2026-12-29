// 联机牌桌检查：几个人各自领自己的局面、各自提交操作，把整局打完。运行：node --test tests/unit/chat-duel-hub.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createDuelHub, createDuelStore } from '../../server/chat-duel.mjs'
import { atlas } from '../../public/chat-duel-rules.js'
import { D1Database } from '../../server/d1.mjs'
import { initializeChatRealtimeTestDb } from '../../scripts/chat-realtime-test-db.mjs'

const people = Array.from({ length: 8 }, (_, i) => ({ id: 101 + i, name: '群友' + i, avatar: '' }))
const pick = (list) => list[Math.floor(Math.random() * list.length)]
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
function memory() {
  const rows = new Map(), results = [], calls = []
  return { rows, results, calls, load: async () => [...rows.values()].map((data) => ({ data })), save: async (id, gid, data) => void rows.set(id, data), remove: async (id) => void rows.delete(id), result: async (r) => void results.push(r), call: async (r) => void calls.push(r) }
}
const status = (code) => (error) => error.status === code

// 一个自动点牌的群友：只看服务器发给他的那一份。
function guest(hub, gid, id, user, { until = () => false } = {}) {
  const me = { frames: 0, refused: 0, leaks: [], last: null, stop: false }
  let after = 0, epoch = '', rev = 0
  me.run = (async () => {
    while (!me.stop) {
      const f = await hub.look(gid, id, user.id, { rev, after, epoch }).catch((error) => { if (error.status === 404) return null; throw error })
      if (!f) return
      rev = f.rev
      me.last = f
      me.frames++
      const g = f.game
      if (!g) { if (f.state === 'ended') return; continue }
      if (epoch === f.epoch) for (const e of g.log) assert.ok(e.seq > after, '记录重复')
      after = g.seq
      epoch = f.epoch
      if (!g.ended) g.players.forEach((p, i) => {
        if (i === f.seat) return
        if ([p.hand, p.cargo, p.masks].some((x) => x !== undefined && typeof x !== 'number')) me.leaks.push('手牌')
        if (!g.mode && p.identity && p.identity !== '主公' && !p.dead) me.leaks.push('身份')
      })
      if (f.state === 'ended' || until(f)) return
      const p = g.pending
      if (!p) continue
      const act = (move) => { try { hub.command(gid, id, user, { do: 'act', move: { id: p.id, ...move } }); return true } catch (error) { if (error.status !== 409) throw error; me.refused++; return false } }
      // 单号座位关掉自动发动，每个能选的技能都要自己答。
      if (g.phase === 'play' && f.seat % 2 && !g.players[f.seat].wary) hub.command(gid, id, user, { do: 'ask', on: true })
      if (p.kind === 'play') {
        let done = false
        for (let n = 0; n < 6 && !done; n++) { const card = pick(g.players[f.seat].hand || [{}]); done = act({ card: card.no, name: card.name, target: pick(g.players.map((_, i) => i)) }) }
        if (!done) act({ skip: true })
      } else if (p.skip && Math.random() < 0.3) act({ skip: true })
      else if (p.kind === 'cards') act({ pick: p.choices.map((_, i) => i).slice(0, Math.max(1, p.min)) })
      else if (p.kind === 'players') act({ pick: pick(p.choices) })
      else if (p.kind === 'pick') act({ pick: 0 })
      else act({ pick: Math.floor(Math.random() * p.choices.length) })
    }
  })()
  return me
}
function room(hub, count, options, wants = []) {
  const { id } = hub.open(2, people[0], { options, want: wants[0] })
  for (let i = 1; i < count; i++) hub.command(2, id, people[i], { do: 'sit', want: wants[i] })
  for (let i = 1; i < count; i++) hub.command(2, id, people[i], { do: 'ready', on: true })
  if (hub.tables.get(id).seats.includes(null)) hub.command(2, id, people[0], { do: 'bot', seat: 'all' })
  return id
}

test('邀请写入真实消息表，重复邀请带桌号且以实际邀请人署名', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const db = new D1Database(':memory:')
  t.after(() => db.close())
  initializeChatRealtimeTestDb(db.sqlite)
  db.sqlite.exec(`INSERT INTO users(id,username,created_at,updated_at) VALUES(101,'host',1,1),(102,'guest',1,1);
    INSERT INTO chat_groups(id,name,created_at) VALUES(8,'牌桌群',1);
    INSERT INTO chat_members(group_id,user_id,joined_at) VALUES(8,101,1),(8,102,1)`)
  const hub = createDuelHub({ store: createDuelStore(db) })
  await hub.ready
  const { id } = hub.open(8, people[0], { call: true })
  hub.command(8, id, people[1], { do: 'sit' })
  assert.throws(() => hub.command(8, id, people[1], { do: 'call' }), /两分钟/)
  now += 120001
  assert.throws(() => hub.command(8, id, people[2], { do: 'call' }), status(403))
  hub.command(8, id, people[1], { do: 'call' })
  const rows = db.sqlite.prepare("SELECT user_id,body,system_ref FROM chat_messages WHERE system_kind='duel_open' ORDER BY id").all()
  assert.deepEqual(rows.map((r) => r.user_id), [101, 102])
  assert.deepEqual(rows.map((r) => r.system_ref), [id, `${id}:${now}`])
  assert.ok(rows[1].body.startsWith(people[1].name))
  await hub.stop()
})
test('喊人冷却跨重启和换桌生效，同一人到别的群不受影响', async () => {
  const store = memory(), first = createDuelHub({ store })
  const { id } = first.open(2, people[0], { call: true })
  await first.stop()
  const next = createDuelHub({ store })
  await next.ready
  assert.throws(() => next.command(2, id, people[0], { do: 'call' }), /两分钟/)
  const other = next.open(2, people[0], { call: true })
  assert.equal(store.calls.length, 1)
  assert.throws(() => next.command(2, other.id, people[0], { do: 'call' }), /两分钟/)
  next.open(3, people[0], { call: true })
  assert.deepEqual(store.calls.map((r) => r.gid), [2, 3])
  await next.stop()
})
test('终局后有人离桌，原空位和离桌者的位置仍空着，其他人可以再来一局', async () => {
  const hub = createDuelHub({ store: memory() })
  const id = room(hub, 3, { size: 4 })
  const table = hub.tables.get(id)
  table.state = 'ended'
  table.seats[1].left = true
  hub.command(2, id, people[2], { do: 'leave' })
  assert.throws(() => hub.command(2, id, people[1], { do: 'again' }), status(403))
  hub.command(2, id, people[0], { do: 'again' })
  assert.equal(table.state, 'waiting')
  assert.deepEqual(table.seats.map((seat) => seat?.bot ? 'bot' : seat?.uid ?? null), [101, null, null, 'bot'])
  await hub.stop()
})
test('巡查等待存档读取，写入或散桌清理失败后下次巡查重试', async (t) => {
  const store = memory(), load = Promise.withResolvers()
  store.load = () => load.promise
  const hub = createDuelHub({ store })
  const wait = hub.sweep()
  let done = false
  wait.then(() => { done = true })
  await sleep(0)
  assert.equal(done, false)
  load.resolve([])
  await wait
  const errors = t.mock.method(console, 'error', () => {})
  const failOnce = async () => { throw Error('暂时写入失败') }
  t.mock.method(store, 'save').mock.mockImplementationOnce(failOnce)
  t.mock.method(store, 'remove').mock.mockImplementationOnce(failOnce)
  const { id } = hub.open(2, people[0])
  await hub.sweep()
  assert.equal(hub.tables.get(id).dirty, true)
  await hub.sweep()
  assert.ok(store.rows.has(id))
  hub.command(2, id, people[0], { do: 'leave' })
  await hub.sweep()
  assert.ok(!store.rows.has(id))
  assert.equal(errors.mock.callCount(), 2)
  await hub.stop()
})
test('开桌规矩：坐满、准备、房主权限、踢人、换房主', async () => {
  const store = memory(), hub = createDuelHub({ store, speed: 100 })
  const { id } = hub.open(2, people[0], { options: { size: 3, identity: false }, call: true })
  assert.equal(store.calls.length, 1)
  assert.throws(() => hub.command(2, id, people[1], { do: 'start' }), status(403))
  assert.throws(() => hub.command(2, id, people[0], { do: 'start' }), /空位/)
  assert.throws(() => hub.command(3, id, people[1], { do: 'sit' }), status(404), '别的群进不来')
  hub.command(2, id, people[1], { do: 'sit' })
  hub.command(2, id, people[2], { do: 'sit' })
  assert.throws(() => hub.command(2, id, people[3], { do: 'sit' }), /坐满/)
  assert.equal(hub.tables.get(id).seats.every((seat) => seat.ready), true, '坐下就算准备好')
  hub.command(2, id, people[1], { do: 'sit' })
  assert.equal(hub.tables.get(id).seats[1].uid, people[1].id, '再点一次邀请不换位置')
  hub.command(2, id, people[1], { do: 'ready', on: false })
  assert.throws(() => hub.command(2, id, people[0], { do: 'start' }), /准备|空位/)
  assert.throws(() => hub.command(2, id, people[1], { do: 'kick', seat: 2 }), status(403))
  hub.command(2, id, people[0], { do: 'kick', seat: 2 })
  assert.equal(hub.tables.get(id).seats[2], null, '请出后空出座位')
  hub.command(2, id, people[2], { do: 'sit', seat: 2 })
  assert.equal(hub.tables.get(id).seats[2].uid, people[2].id, '误踢后可以重新入座')
  hub.command(2, id, people[2], { do: 'leave' })
  hub.command(2, id, people[0], { do: 'bot', seat: 2 })
  assert.throws(() => hub.command(2, id, people[0], { do: 'options', options: { size: 1 } }) && hub.command(2, id, people[0], { do: 'start' }), /准备|空位/)
  hub.command(2, id, people[0], { do: 'leave' })
  assert.equal(hub.tables.get(id).host, people[1].id)
  hub.command(2, id, people[1], { do: 'leave' })
  assert.equal(hub.tables.size, 0, '没人了就散桌')
  await hub.stop()
})
for (const [count, options] of [[2, { size: 2, identity: false }], [3, { size: 5 }], [5, { size: 5 }], [4, { size: 4 }], [8, { size: 8 }], [3, { size: 3, identity: false }]])
  test(`${count} 个真人打完 ${options.size} 人${options.identity === false ? '混战' : '身份场'}，谁都看不到别人的手牌和身份`, { timeout: 120000 }, async () => {
    const store = memory(), hub = createDuelHub({ store, speed: 200 })
    const id = room(hub, count, options)
    hub.command(2, id, people[0], { do: 'start' })
    const all = people.slice(0, count).map((user) => guest(hub, 2, id, user))
    const watcher = count < 8 && guest(hub, 2, id, people[7])
    await Promise.all([...all, watcher].filter(Boolean).map((g) => g.run))
    for (const g of [...all, watcher].filter(Boolean)) assert.deepEqual(g.leaks, [])
    assert.equal(all[0].last.state, 'ended')
    if (watcher) assert.equal(watcher.last.seat, -1)
    assert.equal(store.results[0].rows.length, count)
    // 再来一局
    hub.command(2, id, people[0], { do: 'again' })
    assert.equal(hub.tables.get(id).state, 'waiting')
    await hub.stop()
  })
test('玩法选项：斗地主固定三人，旧的开关还认', async () => {
  const hub = createDuelHub({ store: memory(), speed: 100 })
  const { id } = hub.open(2, people[0], { options: { size: 6, identity: false } })
  const table = hub.tables.get(id)
  assert.deepEqual([table.options.mode, table.options.identity, table.options.size], ['melee', false, 6])
  hub.command(2, id, people[0], { do: 'options', options: { identity: true } })
  assert.equal(table.options.mode, 'identity')
  for (let i = 1; i < 4; i++) hub.command(2, id, people[i], { do: 'sit' })
  assert.throws(() => hub.command(2, id, people[0], { do: 'options', options: { mode: 'landlord' } }), /已经坐了 4 个人/)
  hub.command(2, id, people[3], { do: 'leave' })
  hub.command(2, id, people[0], { do: 'options', options: { mode: 'landlord' } })
  assert.deepEqual([table.options.mode, table.options.identity, table.options.size, table.seats.length], ['landlord', false, 3, 3])
  hub.command(2, id, people[0], { do: 'options', options: { size: 7 } })
  assert.equal(table.options.size, 3, '斗地主改不了人数')
  hub.command(2, id, people[0], { do: 'options', options: { mode: 'team', size: 7 } })
  assert.deepEqual([table.options.mode, table.seats.length], ['team', 7])
  await hub.stop()
})
test('强将开关：默认关，关着不能点名，打开后每人候选里都有', async () => {
  const strong = (name) => atlas.find((info) => info.name === name)?.strong
  const hub = createDuelHub({ store: memory(), speed: 100 })
  const { id } = hub.open(2, people[0], { options: { size: 2, identity: false }, want: '神吕布' })
  const table = hub.tables.get(id)
  assert.deepEqual([table.options.strong, table.seats[0].want], [false, ''])
  hub.command(2, id, people[0], { do: 'options', options: { strong: 'yes' } })
  assert.equal(table.options.strong, false)
  hub.command(2, id, people[1], { do: 'sit' })
  assert.throws(() => hub.command(2, id, people[1], { do: 'options', options: { strong: true } }), /只有房主/)
  hub.command(2, id, people[0], { do: 'options', options: { strong: true } })
  hub.command(2, id, people[1], { do: 'want', want: '神赵云' })
  assert.equal(table.seats[1].want, '神赵云')
  hub.command(2, id, people[0], { do: 'options', options: { strong: false } })
  assert.equal(table.seats[1].want, '', '关掉后点名作废')
  hub.command(2, id, people[0], { do: 'options', options: { strong: true } })
  hub.command(2, id, people[1], { do: 'ready', on: true })
  hub.command(2, id, people[0], { do: 'start' })
  await new Promise((done) => setTimeout(done, 50))
  for (const player of table.duel.room.players) assert.ok(player.pending.choices.some(strong), '候选里有强将')
  await hub.stop()
})
test('三个真人打完斗地主：一个地主两个农民，身份公开，手牌不漏', { timeout: 120000 }, async () => {
  const store = memory(), hub = createDuelHub({ store, speed: 200 })
  const id = room(hub, 3, { mode: 'landlord' })
  hub.command(2, id, people[0], { do: 'start' })
  const all = people.slice(0, 3).map((user) => guest(hub, 2, id, user))
  const watcher = guest(hub, 2, id, people[7])
  await Promise.all([...all, watcher].map((g) => g.run))
  for (const g of [...all, watcher]) assert.deepEqual(g.leaks, [])
  const { rows, text } = store.results[0]
  assert.deepEqual(rows.map((r) => r.identity).sort(), ['农民', '农民', '地主'])
  assert.match(text, /^(地主|农民)获胜$/)
  for (const r of rows) assert.equal(r.won, text.startsWith(r.identity) && !hub.tables.get(id).duel.room.players.find((p) => p.name === people.find((u) => u.id === r.uid).name).quitting)
  await hub.stop()
})
test('组队：自己换队、房主管电脑、不能全在一队，三打二打完同队一起赢', { timeout: 120000 }, async () => {
  const store = memory(), hub = createDuelHub({ store, speed: 200 })
  const { id } = hub.open(2, people[0], { options: { mode: 'team', size: 5 } })
  const table = hub.tables.get(id)
  for (let i = 1; i < 3; i++) hub.command(2, id, people[i], { do: 'sit' })
  hub.command(2, id, people[0], { do: 'kick', seat: 2 })
  hub.command(2, id, people[2], { do: 'sit' })
  assert.equal(table.seats[2].uid, people[2].id, '组队时被请出也能通过邀请重新加入')
  hub.command(2, id, people[0], { do: 'bot', seat: 'all' })
  assert.deepEqual(table.seats.map((seat) => seat.team), [0, 1, 0, 1, 0], '默认红蓝轮着分')
  assert.throws(() => hub.command(2, id, people[1], { do: 'team', seat: 0, team: 1 }), status(403), '不能改别人的队')
  assert.throws(() => hub.command(2, id, people[1], { do: 'team', seat: 3, team: 0 }), status(403), '电脑的队只有房主能改')
  assert.throws(() => hub.command(2, id, people[1], { do: 'team', team: 9 }), status(400))
  assert.throws(() => hub.command(2, id, people[7], { do: 'team', team: 1 }), status(403), '旁观的人没有队')
  // 全挤进一队开不了。
  hub.command(2, id, people[1], { do: 'team', team: 0 })
  hub.command(2, id, people[0], { do: 'team', seat: 3, team: 0 })
  assert.throws(() => hub.command(2, id, people[0], { do: 'start' }), /两队/)
  // 三个真人一队，打两个电脑。
  for (const seat of [3, 4]) hub.command(2, id, people[0], { do: 'team', seat, team: 2 })
  const order = table.seats.map((seat) => seat.name)
  hub.command(2, id, people[0], { do: 'start' })
  const at = table.seats.findIndex((seat) => seat.name === order[0])
  assert.deepEqual(table.seats.map((seat) => seat.name), [...order.slice(-at || 5), ...order.slice(0, -at || 5)].slice(0, 5), '只换先手，不打乱座次')
  assert.deepEqual(table.duel.room.players.map((p) => p.identity).sort(), ['红队', '红队', '红队', '绿队', '绿队'])
  const all = people.slice(0, 3).map((user) => guest(hub, 2, id, user))
  await Promise.all(all.map((g) => g.run))
  for (const g of all) assert.deepEqual(g.leaks, [])
  const { rows, text } = store.results[0]
  assert.match(text, /^(红队|绿队)获胜$/)
  assert.ok(rows.every((r) => r.identity === '红队'))
  if (text === '绿队获胜') assert.ok(rows.every((r) => !r.won))
  // 再来一局，队伍还在。
  hub.command(2, id, people[0], { do: 'again' })
  assert.deepEqual(table.seats.filter(Boolean).map((seat) => seat.team).sort(), [0, 0, 0, 2, 2])
  await hub.stop()
})
test('不该你动、过期、伪造的操作都被拒绝，局面不变', { timeout: 60000 }, async () => {
  const hub = createDuelHub({ store: memory(), speed: 200 })
  const id = room(hub, 2, { size: 2, identity: false }, ['张飞', '貂蝉'])
  hub.command(2, id, people[0], { do: 'start' })
  const table = hub.tables.get(id)
  const { room: r } = table.duel
  while (r.phase === 'hero') { for (const p of r.players) if (p.pending) table.duel.expire(p); await sleep(1) }
  while (!r.players.some((p) => p.pending?.kind === 'play')) { for (const p of r.players) if (p.pending) table.duel.expire(p); await sleep(1) }
  const at = r.players.findIndex((p) => p.pending)
  const user = people.find((u) => u.id === table.seats[at].uid), other = people.find((u) => u.id === table.seats[1 - at].uid)
  const { pending } = r.players[at], before = JSON.stringify([r.players.map((p) => [p.hp, p.hand.length]), r.seq])
  const bad = (who, move) => assert.throws(() => hub.command(2, id, who, { do: 'act', move }), (e) => [400, 403, 409].includes(e.status))
  bad(other, { id: pending.id, skip: true })
  bad(people[5], { id: pending.id, skip: true })
  bad(user, { id: pending.id + 1, skip: true })
  bad(user, { id: pending.id, card: r.players[1 - at].hand[0].no, name: 'sha', target: 1 - at })
  bad(user, { id: pending.id, card: 9999, name: 'sha', target: 1 - at })
  bad(user, { id: pending.id, card: r.players[at].hand[0].no, name: 'wuzhong__', target: '__proto__' })
  bad(user, { id: pending.id, skill: 'constructor' })
  bad(user, null)
  assert.equal(JSON.stringify([r.players.map((p) => [p.hp, p.hand.length]), r.seq]), before)
  await hub.stop()
})
test('发呆两次交给电脑，说一声就能接回来', { timeout: 60000 }, async () => {
  const hub = createDuelHub({ store: memory(), speed: 100 })
  const id = room(hub, 2, { size: 2, identity: false, pace: 'fast' })
  hub.command(2, id, people[0], { do: 'start' })
  const table = hub.tables.get(id)
  for (let n = 0; n < 400 && !table.seats.some((s) => s.idle); n++) await sleep(20)
  const at = table.seats.findIndex((s) => s.idle)
  assert.ok(at >= 0 && table.duel.room.players[at].auto)
  if (table.state === 'playing') {
    hub.command(2, id, people.find((u) => u.id === table.seats[at].uid), { do: 'auto', on: false })
    assert.equal(table.duel.room.players[at].auto, false)
  }
  await hub.stop()
})
test('掉线十几秒交给电脑，重新连上自动接回来', { timeout: 60000 }, async () => {
  const hub = createDuelHub({ store: memory() })
  const id = room(hub, 2, { size: 2, identity: false, pace: 'slow' })
  hub.command(2, id, people[0], { do: 'start' })
  const table = hub.tables.get(id)
  const seat = table.seats.find((s) => s.uid === people[1].id), at = table.seats.indexOf(seat)
  const stay = setInterval(() => void hub.look(2, id, people[0].id, { rev: 0 }), 1000)
  for (let n = 0; n < 150 && !seat.away; n++) await sleep(100)
  assert.ok(seat.away && table.duel.room.players[at].auto)
  assert.ok(!table.seats[1 - at].away)
  await hub.look(2, id, people[1].id, { rev: 0 })
  assert.ok(!seat.away && !table.duel.room.players[at].auto)
  clearInterval(stay)
  await hub.stop()
})
test('服务器重启后接着打，手牌、体力、记录都对得上', { timeout: 120000 }, async () => {
  for (let round = 0; round < 6; round++) {
    const store = memory(), hub = createDuelHub({ store, speed: 200 })
    const id = room(hub, 3, { size: 5 })
    hub.command(2, id, people[0], { do: 'start' })
    const turns = 1 + round
    const all = people.slice(0, 3).map((user) => guest(hub, 2, id, user, { until: (f) => f.game.round >= turns }))
    await Promise.all(all.map((g) => g.run))
    if (hub.tables.get(id).state !== 'playing') { await hub.stop(); continue }
    const look = (h) => h.tables.get(id).duel.room.players.map((p) => [p.role, p.hp, p.identity, p.hand.map((c) => c.no)])
    await hub.stop()
    const saved = JSON.parse(store.rows.get(id)), before = look(hub)
    const next = createDuelHub({ store, speed: 200 })
    await next.ready
    const table = next.tables.get(id)
    assert.equal(table.broken, undefined)
    assert.equal(table.state, 'playing')
    assert.ok(saved.inputs.length > 0)
    if (table.duel.room.step === saved.step) assert.deepEqual(look(next), before)
    const rest = people.slice(0, 3).map((user) => guest(next, 2, id, user))
    await Promise.all(rest.map((g) => g.run))
    assert.equal(table.state, 'ended')
    assert.equal(store.results.length, 1)
    await next.stop()
  }
})
