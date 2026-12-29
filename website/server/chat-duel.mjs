// 群聊牌局的牌桌。规则和单机共用 public/chat-duel-rules.js，结算只在这里跑，网页只提交操作、领取自己能看的那份局面。
// 牌桌放在内存里：每个改动都让 rev 加一，等在 look() 上的请求随即返回。只支持单进程，和正式站现在的部署一致。
// 重启时靠随机种子加操作记录把牌局重放到停下的那一步；规则代码变了就作废，不勉强恢复。
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { createDuel, limitOf, playable, seeded, teamNames } from '../public/chat-duel-rules.js'

const RULES = createHash('sha256').update(createDuel.toString()).digest('hex').slice(0, 16)
const HOLD_MS = 10000
const PACE = { fast: 0.6, normal: 1, slow: 1.8 }
const MAX_PER_GROUP = 8
const CALL_MS = 120000
const ONLINE_MS = 6000 // 上一个请求结束后多久没有新请求算离线
const AWAY_PLAY_MS = 9000 // 对局中离线多久交给电脑
const AWAY_SEAT_MS = 180000 // 没开局时离线多久让出座位
const EMPTY_MS = 180000 // 桌上没有在线真人多久散桌
const IDLE_MS = 1800000 // 等人的桌子多久没动静就散
const ENDED_MS = 600000

const refuse = (message, status = 409) => { throw Object.assign(Error(message), { status }) }
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const settle = () => new Promise((done) => setImmediate(done))

// 玩法：身份场、混战、自由组队、三人斗地主。旧的 identity 开关还认。
const MODES = ['identity', 'melee', 'team', 'landlord']
export const modeOf = (options) => (MODES.includes(options.mode) ? options.mode : options.identity === false ? 'melee' : 'identity')
export function duelOptions(raw = {}) {
  const size = Number(raw.size)
  const mode = modeOf(raw)
  return {
    mode,
    identity: mode === 'identity',
    size: mode === 'landlord' ? 3 : Number.isInteger(size) && size >= 2 && size <= 8 ? size : 5,
    choices: [3, 5, 8].includes(raw.choices) ? raw.choices : 5,
    pace: Object.hasOwn(PACE, raw.pace) ? raw.pace : 'normal',
    strong: raw.strong === true,
  }
}
// 没开强将的桌子不能点名强将。
const cleanWant = (name, options) => (playable.some((info) => info.name === name && (options.strong || !info.strong)) ? name : '')
const cleanSkin = (file) => (typeof file === 'string' && /^[\p{L}\p{N}_-]{1,60}$/u.test(file) ? file : '')
const botNames = ['阿七', '青团', '阿鹿', '云雀', '小满', '木木', '豆包铺', '老猫']

export function createDuelHub({ store, speed = 1 }) {
  const tables = new Map()
  const lobby = new Map() // 群号 -> { rev, waiters }
  const seen = new Map() // 用户 -> { polls, at }
  const lastCalls = new Map() // 群号和邀请人 -> 上次喊人的时间，换桌也保留
  const pendingRemovals = new Set()
  let closed = false

  // ---------- 等待与通知 ----------
  const hall = (gid) => {
    if (!lobby.has(gid)) lobby.set(gid, { rev: 1, waiters: new Set() })
    return lobby.get(gid)
  }
  function wake(place) {
    if (place.waking) return
    // 同一刻的多次改动合成一次。
    place.waking = setImmediate(() => {
      place.waking = null
      const list = [...place.waiters]
      place.waiters.clear()
      for (const done of list) done()
    })
  }
  function touch(table, listed = false) {
    table.rev++
    table.dirty = true
    wake(table)
    if (!listed) return
    const place = hall(table.gid)
    place.rev++
    wake(place)
  }
  async function hold(place, uid) {
    if (closed) return
    const mark = seen.get(uid) || { polls: 0, at: 0 }
    seen.set(uid, mark)
    mark.polls++
    await new Promise((resolve) => {
      const done = () => { clearTimeout(timer); place.waiters.delete(done); resolve() }
      const timer = setTimeout(done, HOLD_MS)
      place.waiters.add(done)
    })
    mark.polls--
    mark.at = Date.now()
  }
  const here = (uid) => { const mark = seen.get(uid) || { polls: 0, at: 0 }; mark.at = Date.now(); seen.set(uid, mark) }
  const offline = (uid) => { const mark = seen.get(uid); return !mark ? Infinity : mark.polls ? 0 : Date.now() - mark.at }
  const online = (uid) => offline(uid) < ONLINE_MS

  // ---------- 牌桌 ----------
  const find = (gid, id) => { const table = tables.get(id); return table && table.gid === gid ? table : refuse('这桌已经散了', 404) }
  const seatOf = (table, uid) => table.seats.findIndex((seat) => seat && seat.uid === uid)
  const humans = (table) => table.seats.filter((seat) => seat?.uid != null && !seat.left)
  const seated = (uid) => [...tables.values()].find((table) => table.state !== 'ended' && table.seats.some((seat) => seat?.uid === uid && !seat.left))
  // 新来的先放进红蓝两队里人少的一队，之后各人自己改。
  const fewer = (table) => Number(table.seats.filter((seat) => seat?.team === 0).length > table.seats.filter((seat) => seat?.team === 1).length)
  function newSeat(table, user, wish = {}) {
    return { uid: user.id, name: user.name, avatar: user.avatar || '', ready: true, want: cleanWant(wish.want, table.options), skin: cleanSkin(wish.skin), missed: 0, team: fewer(table) }
  }
  const newBot = (table) => {
    const used = new Set(table.seats.map((seat) => seat?.name))
    return { bot: true, name: botNames.find((name) => !used.has(name)) || '电脑', ready: true, team: fewer(table) }
  }
  async function removeDropped(id) {
    try {
      await store.remove(id)
      pendingRemovals.delete(id)
    } catch (error) {
      pendingRemovals.add(id)
      console.error('散桌存档清理失败', error?.message)
    }
  }
  function drop(table) {
    clearTimers(table)
    table.gone = true
    if (table.duel) table.duel.inner.stop()
    tables.delete(table.id)
    void removeDropped(table.id)
    touch(table, true)
  }
  function open(gid, user, raw = {}) {
    const old = seated(user.id)
    if (old?.state === 'playing') refuse('你还有一桌没打完')
    if ([...tables.values()].filter((table) => table.gid === gid && table.state !== 'ended').length >= MAX_PER_GROUP) refuse('这个群开的桌太多了，先加入一桌吧')
    if (old) leave(old, user.id)
    const options = duelOptions(raw.options)
    const table = {
      id: randomBytes(16).toString('hex'), gid, host: user.id, state: 'waiting', options, rev: 1, dirty: true, games: 0,
      seats: Array(options.size).fill(null), viewers: new Map(), waiters: new Set(), timers: new Map(), at: Date.now(), alone: 0,
    }
    table.seats[0] = { ...newSeat(table, user, raw), ready: true }
    tables.set(table.id, table)
    here(user.id)
    touch(table, true)
    if (raw.call) call(table, user, true)
    return { id: table.id }
  }
  // 同一桌或同一个人在同一群里，两分钟只喊一次。冷却期内仍可开桌。
  function call(table, user, fresh = false) {
    const now = Date.now(), key = `${table.gid}:${user.id}`
    if (now - Math.max(table.called ?? 0, lastCalls.get(key) ?? 0) < CALL_MS) {
      if (fresh) return
      refuse('刚喊过人，过两分钟再喊')
    }
    lastCalls.set(key, now)
    table.called = now
    table.caller = user.id
    table.dirty = true
    void store.call({ id: table.id, gid: table.gid, uid: user.id, name: user.name, options: table.options, open: table.seats.filter((seat) => !seat).length, fresh })
      .catch((error) => console.error('牌局邀请没发出去', error?.message))
  }
  function sit(table, user, { seat, ...wish } = {}) {
    if (table.state !== 'waiting') refuse(table.state === 'playing' ? '已经开打了，先旁观一会儿吧' : '这局刚打完，等再来一局')
    const from = seatOf(table, user.id)
    // 已经坐着的人再点一次群里的邀请，就当是回来看看。
    if (from >= 0 && !Number.isInteger(seat)) return
    const free = Number.isInteger(seat) && seat >= 0 && seat < table.seats.length && !table.seats[seat] ? seat : from >= 0 ? -1 : table.seats.indexOf(null)
    if (free < 0) refuse(from >= 0 ? '那个位置有人了' : '这桌坐满了')
    const old = from < 0 && seated(user.id)
    if (old) { if (old.state === 'playing') refuse('你还有一桌没打完'); leave(old, user.id) }
    table.seats[free] = from >= 0 ? table.seats[from] : newSeat(table, user, wish)
    if (from >= 0) table.seats[from] = null
    if (table.host === user.id) table.seats[free].ready = true
    changed(table)
  }
  function changed(table) {
    table.at = Date.now()
    touch(table, true)
  }
  function passHost(table) {
    if (humans(table).some((seat) => seat.uid === table.host)) return
    const next = humans(table).find((seat) => online(seat.uid)) || humans(table)[0]
    if (!next) return drop(table)
    table.host = next.uid
    next.ready = true
  }
  function leave(table, uid) {
    const i = seatOf(table, uid)
    if (i < 0) return
    if (table.state === 'playing') {
      // 对局中离开只是交给电脑，牌局没完随时能回来。
      table.seats[i].left = true
      feed(table, { k: 'auto', p: i, on: true })
    } else table.seats[i] = null
    passHost(table)
    if (!table.gone) changed(table)
  }
  function start(table, uid) {
    if (table.host !== uid) refuse('只有房主能开局', 403)
    if (table.state !== 'waiting') refuse('已经开始了')
    if (table.seats.includes(null)) refuse('还有空位，等人坐满或者补上电脑')
    const slow = table.seats.find((seat) => !seat.bot && !seat.ready)
    if (slow) refuse('等 ' + slow.name + ' 准备好')
    const mode = modeOf(table.options)
    if (mode === 'team' && new Set(table.seats.map((seat) => seat.team)).size < 2) refuse('大家都在一队，至少要分成两队')
    // 组队时座位是大家商量好的，只随机谁先手；其余玩法把入座顺序随机换一遍，免得总是同一家坐你上手。
    if (mode === 'team') table.seats.push(...table.seats.splice(0, randomInt(table.seats.length)))
    else for (let i = table.seats.length - 1; i > 0; i--) { const j = randomInt(i + 1); [table.seats[i], table.seats[j]] = [table.seats[j], table.seats[i]] }
    for (const seat of table.seats) Object.assign(seat, { missed: 0, left: false, away: false, idle: false })
    Object.assign(table, { state: 'playing', match: randomBytes(8).toString('hex'), seed: randomInt(2 ** 32), inputs: [], live: true, saved: null, games: table.games + 1, started: Date.now() })
    deal(table)
    changed(table)
  }
  function deal(table, sleep = (ms) => wait(ms / speed)) {
    table.naps = 0
    clearTimers(table)
    table.epoch = randomBytes(4).toString('hex')
    const duel = createDuel({
      identity: modeOf(table.options) === 'identity', mode: { team: 'team', landlord: 'landlord' }[modeOf(table.options)] || '', choices: table.options.choices, strong: table.options.strong, random: seeded(table.seed),
      // 数一数停顿了几回，重放时靠它把每个操作放回原来的时刻。
      sleep: (ms) => sleep(ms).then(() => { table.naps++ }),
      seats: table.seats.map(({ name, bot, want, skin, team }) => ({ name, human: !bot, want, skin, team })),
      onChange: () => { if (table.duel === duel && !table.gone) { if (table.live) clock(table); touch(table) } },
    })
    table.duel = duel
    duel.start().then(() => { if (table.duel === duel && !table.gone && duel.room.result) finish(table) }, (error) => {
      if (table.gone || table.duel !== duel) return
      console.error('群聊牌局出错', error?.stack || error)
      table.state = 'ended'
      table.broken = '这桌出了问题，没法继续了'
      clearTimers(table)
      changed(table)
    })
  }

  // ---------- 倒计时 ----------
  function clearTimers(table) {
    for (const { timer } of table.timers.values()) clearTimeout(timer)
    table.timers.clear()
  }
  function clock(table) {
    const { players } = table.duel.room
    players.forEach((player, i) => {
      const old = table.timers.get(i)
      const id = player.pending?.id
      if (old?.id === id) return
      if (old) { clearTimeout(old.timer); table.timers.delete(i) }
      if (!id) return
      const ms = limitOf(player.pending) * 1000 * (player.pending.quiet ? 1 : PACE[table.options.pace])
      // 多给一点网络来回的时间。
      const timer = setTimeout(() => timeout(table, i, id), (ms + 1200) / speed)
      table.timers.set(i, { id, timer, until: Date.now() + ms / speed })
    })
  }
  function timeout(table, i, id) {
    const player = table.duel.room.players[i]
    if (table.gone || player.pending?.id !== id) return
    const seat = table.seats[i]
    // 没出无懈不算发呆。
    if (!player.pending.quiet && ++seat.missed >= 2) {
      seat.idle = true
      return feed(table, { k: 'auto', p: i, on: true })
    }
    feed(table, { k: 'expire', p: i })
  }

  // ---------- 操作：只有真的生效的才记下来，重放时照着来 ----------
  function apply(duel, input) {
    const player = duel.room.players[input.p]
    if (input.k === 'act') duel.act(input.p, input.m)
    else if (input.k === 'expire') duel.expire(player)
    else if (input.k === 'auto') duel.setAuto(player, input.on)
    else if (input.k === 'quit') duel.quit(player)
    else if (input.k === 'ask') duel.setWary(player, input.on)
    else if (input.k === 'skin') duel.dress(player, input.skin)
  }
  function feed(table, input) {
    if (!table.duel || !table.live || table.duel.room.ended) return
    input.n = table.naps
    // 同一口气里连着来的几个操作，重放时也要连着做，中间不能让牌局往前走。
    if (table.breath) input.b = 1
    apply(table.duel, input)
    table.breath = true
    queueMicrotask(() => { table.breath = false })
    table.inputs.push(input)
    table.dirty = true
  }
  async function replay(table) {
    const { naps, step, asked, inputs } = table.saved
    const held = []
    table.inputs = []
    table.live = false
    deal(table, (ms) => (table.live ? wait(ms / speed) : new Promise((go) => held.push(go))))
    const { duel } = table
    const forward = async (ready) => {
      for (let n = 0; n < 200000; n++) {
        await settle()
        if (ready()) return
        if (!held.length || table.broken) throw Error('重放对不上')
        held.shift()()
      }
      throw Error('重放太久')
    }
    for (const input of inputs) {
      if (!input.b) await forward(() => table.naps === input.n)
      if (input.k === 'act' && duel.room.players[input.p].pending?.id !== input.m.id) throw Error('重放对不上')
      apply(duel, input)
      table.inputs.push(input)
    }
    await forward(() => table.naps === naps)
    if (duel.room.step !== step || duel.room.asked !== asked || duel.room.ended) throw Error('重放对不上')
    table.saved = null
    table.live = true
    for (const go of held.splice(0)) go()
    clock(table)
  }

  // ---------- 终局 ----------
  function finish(table) {
    clearTimers(table)
    table.state = 'ended'
    table.at = Date.now()
    const { result, players, identity } = table.duel.room
    const rows = table.seats.flatMap((seat, i) => seat.bot ? [] : [{ uid: seat.uid, hero: players[i].role, identity: players[i].identity, won: result.winners.includes(i) && !players[i].quitting }])
    void store.result({ table, rows, text: result.text, winners: result.winners.map((i) => players[i]), identity }).catch((error) => console.error('牌局结果没存上', error?.message))
    changed(table)
  }
  // 再来一局：还在的人留在座位上，电脑也留着。
  function again(table, uid) {
    if (table.state === 'playing') refuse('这局还没打完')
    const me = table.seats[seatOf(table, uid)]
    if (!me || me.left) refuse('你不在这桌', 403)
    if (table.state === 'ended') {
      table.duel = null
      table.broken = ''
      table.state = 'waiting'
      table.seats = table.seats.map((seat) => {
        if (!seat) return null
        if (seat.bot) return { bot: true, name: seat.name, ready: true, team: seat.team }
        if (seat.left || (!online(seat.uid) && seat.uid !== uid)) return null
        return { ...seat, ready: false, missed: 0, idle: false, away: false }
      })
      passHost(table)
      if (table.gone) return
    }
    table.seats[seatOf(table, uid)].ready = true
    for (const seat of humans(table)) if (seat.uid === table.host) seat.ready = true
    changed(table)
  }

  // ---------- 给网页看的 ----------
  function list(gid, uid) {
    return [...tables.values()].filter((table) => table.gid === gid && table.state !== 'ended').sort((a, b) => a.at - b.at).map((table) => ({
      id: table.id, state: table.state, options: table.options, round: table.duel?.room.round || 0,
      host: table.seats.find((seat) => seat?.uid === table.host)?.name || '',
      seat: seatOf(table, uid), left: table.seats[seatOf(table, uid)]?.left, watching: watching(table),
      seats: table.seats.map((seat, i) => seat && { name: seat.name, avatar: seat.avatar, bot: seat.bot, team: seat.team, role: table.duel?.room.phase === 'play' ? table.duel.room.players[i].role : '', skin: seat.skin, dead: table.duel?.room.players[i].dead }),
    }))
  }
  function watching(table) {
    let n = 0
    for (const uid of table.viewers.keys()) if (seatOf(table, uid) < 0 && online(uid)) n++
    return n
  }
  function frame(table, uid, after = 0, epoch = '') {
    const seat = seatOf(table, uid)
    const out = {
      id: table.id, rev: table.rev, state: table.state, options: table.options, seat, broken: table.broken || undefined, watching: watching(table),
      host: table.seats.findIndex((s) => s?.uid === table.host), games: table.games,
      seats: table.seats.map((s) => s && { name: s.name, avatar: s.avatar, bot: s.bot, team: s.team, ready: s.ready, want: s.want, skin: s.skin, online: s.bot || online(s.uid), away: s.away || s.left, idle: s.idle }),
    }
    if (!table.duel) return out
    out.epoch = table.epoch
    out.game = table.duel.view(seat < 0 ? null : seat, epoch === table.epoch ? after : 0)
    // 断线太久才补发时，动效早过了，只留文字。
    if (epoch !== table.epoch) out.game.log = out.game.log.filter((entry) => !entry.fx).slice(-60)
    const now = Date.now()
    const mine = table.timers.get(seat)
    if (mine) out.left = Math.max(0, mine.until - now)
    out.clock = [...table.timers].filter(([i]) => !table.duel.room.players[i].pending?.quiet).map(([i, { until }]) => [i, Math.max(0, until - now)])
    return out
  }
  async function lobbyLook(gid, uid, rev) {
    const place = hall(gid)
    if (rev === place.rev) await hold(place, uid)
    else here(uid)
    return { rev: place.rev, tables: list(gid, uid) }
  }
  async function look(gid, id, uid, { rev, after, epoch }) {
    const table = find(gid, id)
    table.viewers.set(uid, Date.now())
    const i = seatOf(table, uid)
    const seat = table.seats[i]
    if (seat && table.state === 'playing' && seat.away && !seat.left && !seat.idle) back(table, i)
    if (rev === table.rev) await hold(table, uid)
    else here(uid)
    if (table.gone) refuse('这桌已经散了', 404)
    return frame(table, uid, after, epoch)
  }
  function back(table, i) {
    Object.assign(table.seats[i], { away: false, left: false, idle: false, missed: 0 })
    feed(table, { k: 'auto', p: i, on: false })
    touch(table)
  }

  function command(gid, id, user, body) {
    const table = find(gid, id)
    const i = seatOf(table, user.id)
    const seat = table.seats[i]
    const host = () => table.host === user.id || refuse('只有房主能这样做', 403)
    const waiting = () => table.state === 'waiting' || refuse('已经开打了')
    const mine = () => seat || refuse('你不在这桌', 403)
    here(user.id)
    switch (body.do) {
      case 'act': {
        mine()
        if (table.state !== 'playing') refuse('这局已经结束')
        const m = body.move
        if (!m || typeof m !== 'object') refuse('操作无效', 400)
        const move = { id: m.id }
        for (const key of ['skip', 'extra', 'pick', 'card', 'name', 'target', 'skill', 'recast', 'top']) if (m[key] !== undefined) move[key] = m[key]
        try { feed(table, { k: 'act', p: i, m: move }) } catch (error) { if (error.refused) refuse(error.message); throw error }
        seat.missed = 0
        if (m.skin !== undefined) feed(table, { k: 'skin', p: i, skin: (seat.skin = cleanSkin(m.skin)) })
        break
      }
      case 'sit': sit(table, user, body); break
      case 'leave': mine(); leave(table, user.id); break
      case 'ready': mine(); waiting(); seat.ready = table.host === user.id || Boolean(body.on); changed(table); break
      case 'want': mine(); waiting(); seat.want = cleanWant(body.want, table.options); seat.skin = cleanSkin(body.skin); changed(table); break
      case 'team': {
        // 自己换队；电脑的队由房主定。
        waiting()
        const at = body.seat === undefined ? i : body.seat
        const who = table.seats[at]
        if (!who || !(at === i || (who.bot && table.host === user.id))) refuse('只能改自己的队，电脑的队由房主定', 403)
        if (!Number.isInteger(body.team) || body.team < 0 || body.team >= teamNames.length) refuse('没有这一队', 400)
        who.team = body.team
        changed(table)
        break
      }
      case 'skin':
        mine()
        seat.skin = cleanSkin(body.skin)
        if (table.state === 'playing') feed(table, { k: 'skin', p: i, skin: seat.skin })
        changed(table)
        break
      case 'ask':
        mine()
        if (table.state !== 'playing') refuse('这局已经结束')
        feed(table, { k: 'ask', p: i, on: Boolean(body.on) })
        break
      case 'bot':
        host(); waiting()
        if (body.seat === 'all') table.seats.forEach((s, n) => { if (!s) table.seats[n] = newBot(table) })
        else if (Number.isInteger(body.seat) && body.seat >= 0 && body.seat < table.seats.length) {
          const old = table.seats[body.seat]
          if (old && !old.bot) refuse('那个位置有人了')
          table.seats[body.seat] = old ? null : newBot(table)
        } else refuse('座位无效', 400)
        changed(table)
        break
      case 'kick': {
        host(); waiting()
        if (!Number.isInteger(body.seat)) refuse('座位无效', 400)
        const other = table.seats[body.seat]
        if (!other || other.bot || other.uid === user.id) refuse('座位无效', 400)
        table.seats[body.seat] = null
        changed(table)
        break
      }
      case 'options': {
        host(); waiting()
        const asked = body.options && typeof body.options === 'object' ? { ...body.options } : {}
        if (asked.mode === undefined && typeof asked.identity === 'boolean') asked.mode = asked.identity ? 'identity' : 'melee'
        const options = duelOptions({ ...table.options, ...asked })
        const people = table.seats.filter((s) => s && !s.bot)
        if (options.size < people.length) refuse('已经坐了 ' + people.length + ' 个人')
        // 人数变少时先撤电脑，再把后面的人往前挪。
        const kept = table.seats.filter((s, n) => s && (!s.bot || n < options.size))
        while (kept.length > options.size) kept.splice(kept.findLastIndex((s) => s.bot), 1)
        if (options.size !== table.seats.length) table.seats = Array.from({ length: options.size }, (_, n) => kept[n] || null)
        table.options = options
        for (const s of humans(table)) s.want = cleanWant(s.want, options)
        for (const s of humans(table)) s.ready = s.uid === table.host
        changed(table)
        break
      }
      case 'start': start(table, user.id); break
      case 'call':
        mine(); waiting()
        call(table, user)
        break
      case 'again': again(table, user.id); break
      case 'auto':
        mine()
        if (table.state !== 'playing') refuse('这局已经结束')
        if (body.on) { seat.idle = true; feed(table, { k: 'auto', p: i, on: true }) } else back(table, i)
        changed(table)
        break
      case 'quit':
        mine()
        if (table.state !== 'playing') refuse('这局已经结束')
        if (table.duel.room.phase === 'hero') refuse('选完将才能投降')
        feed(table, { k: 'quit', p: i })
        changed(table)
        break
      default: refuse('操作无效', 400)
    }
    return { ok: true, id: table.id }
  }

  // ---------- 巡查：掉线、发呆、没人的桌子，顺便存盘 ----------
  async function sweep() {
    await ready
    const now = Date.now()
    for (const [key, at] of lastCalls) if (now - at >= CALL_MS) lastCalls.delete(key)
    for (const id of pendingRemovals) await removeDropped(id)
    for (const table of [...tables.values()]) {
      for (const uid of table.viewers.keys()) if (!online(uid)) table.viewers.delete(uid)
      if (table.state === 'playing') {
        table.seats.forEach((seat, i) => {
          if (seat.bot || seat.away || seat.left || offline(seat.uid) < AWAY_PLAY_MS) return
          seat.away = true
          feed(table, { k: 'auto', p: i, on: true })
          touch(table)
        })
        if (humans(table).some((seat) => online(seat.uid)) || watching(table)) table.alone = 0
        else if (!table.alone) table.alone = now
        else if (now - table.alone > EMPTY_MS) { drop(table); continue }
      } else if (table.state === 'waiting') {
        for (const seat of humans(table)) if (offline(seat.uid) > AWAY_SEAT_MS && !table.gone) leave(table, seat.uid)
        if (!table.gone && now - table.at > IDLE_MS) drop(table)
      } else if (now - table.at > ENDED_MS) drop(table)
      // 在线状态变了也要让同桌的人看到。
      const lights = table.seats.map((seat) => (seat && !seat.bot ? Number(online(seat.uid)) : '')).join() + watching(table)
      if (!table.gone && lights !== table.lights) { table.lights = lights; touch(table) }
      if (!table.gone && table.dirty) await save(table)
    }
  }
  async function save(table) {
    table.dirty = false
    try {
      if (table.state === 'ended') {
        await store.remove(table.id)
        return
      }
      const { id, gid, host, state, options, seats, games, match, seed, inputs, started, called, caller } = table
      const room = table.duel?.room
      await store.save(id, gid, JSON.stringify({
        rules: RULES, id, gid, host, state, options, seats, games, match, seed, started, called, caller,
        ...(state === 'playing' ? { inputs, naps: table.naps, step: room.step, asked: room.asked } : {}),
      }))
    } catch (error) {
      table.dirty = true
      console.error('牌桌没存上', error?.message)
    }
  }
  async function restore() {
    for (const { data } of await store.load()) {
      let table
      try {
        const saved = JSON.parse(data)
        table = { ...saved, rev: 1, dirty: true, viewers: new Map(), waiters: new Set(), timers: new Map(), at: Date.now(), alone: 0, saved, live: true }
        if (saved.caller != null && saved.called) lastCalls.set(`${table.gid}:${saved.caller}`, saved.called)
        for (const seat of table.seats) if (seat?.uid != null) seen.set(seat.uid, { polls: 0, at: Date.now() + 15000 })
        tables.set(table.id, table)
        if (saved.state !== 'playing') continue
        if (saved.rules !== RULES) throw Error('规则更新了')
        await replay(table)
      } catch (error) {
        console.error('牌局没能恢复', error?.message)
        if (!table) continue
        table.duel?.inner.stop()
        Object.assign(table, { duel: null, live: true, state: 'ended', broken: '服务器更新了，这局没法接着打，可以再来一局' })
        clearTimers(table)
      }
      touch(table, true)
    }
  }
  let sweeping = Promise.resolve()
  const timer = setInterval(() => { sweeping = sweeping.then(sweep).catch((error) => console.error('牌桌巡查出错', error?.stack)) }, 2000)
  timer.unref?.()
  const ready = restore().catch((error) => console.error('牌桌没能恢复', error?.message))

  async function stop() {
    clearInterval(timer)
    await ready
    await sweeping
    for (const id of pendingRemovals) await removeDropped(id)
    // 先存盘再停，停下之后的操作都不算。
    for (const table of tables.values()) if (table.live !== false) await save(table)
    closed = true
    for (const table of tables.values()) { clearTimers(table); table.gone = true; table.duel?.inner.stop(); wake(table) }
    for (const place of lobby.values()) wake(place)
  }
  return { ready, open, lobbyLook, look, command, stop, tables, sweep }
}

export const duelMode = (options) => (modeOf(options) === 'landlord' ? '三人斗D主' : options.size + ' 人' + { identity: '身份场', melee: '混战', team: '组队' }[modeOf(options)]) + (options.strong ? '·强将' : '')

export function createDuelStore(db) {
  const now = () => Math.floor(Date.now() / 1000)
  const post = (gid, uid, body, kind, ref) => db.prepare(`INSERT OR IGNORE INTO chat_messages(group_id,user_id,body,created_at,updated_at,system_kind,system_ref)
    SELECT ?1,?2,?3,?4,?4,?5,?6 WHERE EXISTS(SELECT 1 FROM chat_members WHERE group_id=?1 AND user_id=?2)`).bind(gid, uid, body, now(), kind, ref)
  return {
    load: async () => (await db.prepare('SELECT data FROM chat_duel_tables').all()).results,
    save: (id, gid, data) => db.prepare(`INSERT INTO chat_duel_tables(id,group_id,data,updated_at) VALUES(?1,?2,?3,?4)
      ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at`).bind(id, gid, data, now()).run(),
    remove: (id) => db.prepare('DELETE FROM chat_duel_tables WHERE id=?').bind(id).run(),
    call: ({ id, gid, uid, name, options, open, fresh }) => post(gid, uid, fresh ? `${name} 开了一桌「闺me 杀」，玩法和三国杀一样，来坐` : `${name} 邀请群友来玩「闺me 杀」，${duelMode(options)}，${open ? '还差 ' + open + ' 人' : '人齐了，可以来旁观'}`, 'duel_open', fresh ? id : `${id}:${Date.now()}`).run(),
    async result({ table, rows, text, winners }) {
      const at = now()
      const list = rows.map((r) => db.prepare(`INSERT OR IGNORE INTO chat_duel_results(match_id,group_id,user_id,hero,identity,players,humans,won,finished_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).bind(table.match, table.gid, r.uid, r.hero, r.identity, table.seats.length, rows.length, r.won ? 1 : 0, at))
      // 只和电脑打的局不往群里报。
      if (rows.length > 1) list.push(post(table.gid, table.host, `「闺me 杀」打完了：${duelMode(table.options)}，${text}${winners.length ? '（' + winners.map((p) => p.name + '·' + p.role).join('、') + '）' : ''}`, 'duel_result', table.match))
      await db.batch(list)
    },
  }
}
