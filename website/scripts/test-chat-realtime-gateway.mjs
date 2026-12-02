import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { attachChatRealtime, createChatRealtime } from '../server/chat-realtime.mjs'
import { CHAT_RPC_REPLAY_ENDPOINT, createChatRpcReplay } from '../server/chat-rpc.mjs'
import { D1Database } from '../server/d1.mjs'

const settings = { timeout: 15000 }
const sleepWord = new Int32Array(new SharedArrayBuffer(4))

async function gateway(t, dispatch) {
  const temp = resolve(process.env.TMPDIR || '../.tmp')
  mkdirSync(temp, { recursive: true })
  const dir = mkdtempSync(resolve(temp, 'chat-gateway-'))
  const path = resolve(dir, 'db.sqlite')
  const db = new D1Database(path)
  const external = new D1Database(path)
  await db.exec(`
    CREATE TABLE chat_realtime_pruned(group_id INTEGER PRIMARY KEY,seq INTEGER);
    CREATE TABLE chat_realtime_controls(group_id INTEGER PRIMARY KEY,disabled INTEGER,shadow INTEGER);
    CREATE TABLE chat_realtime_events(
      seq INTEGER PRIMARY KEY,group_id INTEGER NOT NULL,message_id INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('create','update','delete')),
      audience_user_id INTEGER CHECK(audience_user_id IS NULL OR kind='update')
    );
    CREATE TABLE revoked(user_id INTEGER PRIMARY KEY);
    CREATE TABLE revoked_sessions(user_id INTEGER PRIMARY KEY);
    CREATE TABLE users(id INTEGER PRIMARY KEY,role TEXT NOT NULL,is_admin INTEGER NOT NULL);
    INSERT INTO users VALUES(1,'gadmin',1),(2,'user',0);
    CREATE TABLE chat_groups(id INTEGER PRIMARY KEY);
    INSERT INTO chat_groups VALUES(7),(9);
    CREATE TABLE chat_members(group_id INTEGER,user_id INTEGER,joined_at INTEGER,realtime_epoch TEXT,PRIMARY KEY(group_id,user_id));
    INSERT INTO chat_members VALUES(7,1,100,'aaa');
    CREATE TABLE chat_bans(group_id INTEGER,user_id INTEGER,kind TEXT,PRIMARY KEY(group_id,user_id));
    CREATE TABLE chat_messages(id INTEGER PRIMARY KEY,group_id INTEGER NOT NULL,created_at INTEGER NOT NULL);
    CREATE TABLE chat_realtime_commands(user_id INTEGER,command_id TEXT,group_id INTEGER,kind TEXT,
      request_hash TEXT,message_id INTEGER,created_at INTEGER);
    CREATE TABLE unrelated_updates(t INTEGER NOT NULL);
  `)
  const trace = { auth: [], pages: [], projected: [], messages: [] }
  const hook = { project() {}, auth() {} }
  const api = {
    async authenticateChatRealtime(request) {
      const userId = Number(request.headers.get('cookie'))
      await hook.auth(userId)
      const revoked = userId && await db.prepare('SELECT 1 FROM revoked_sessions WHERE user_id=?').bind(userId).first()
      return userId && !revoked ? { userId } : null
    },
    chatRealtimeAuthKey: auth => auth.userId,
    async getChatRealtimeAccessBatch(auths, group, { DB }) {
      trace.auth.push({ group, uids: auths.map(auth => auth.userId) })
      const banned = new Set((await DB.prepare('SELECT user_id FROM revoked').all()).results.map(row => row.user_id))
      return new Map(auths.filter(auth => !banned.has(auth.userId)).map(auth => [auth.userId, { generation: String(auth.userId) }]))
    },
    async getChatRealtimeAccess(auth, group, env) {
      const access = (await api.getChatRealtimeAccessBatch([auth], group, env)).get(auth.userId)
      return access && { ...access, joinedAt: 100, historyFloor: 1 }
    },
    async hydrateChatRealtimeBatch(_env, group, ids) {
      trace.pages.push({ group, ids })
      return ids
    },
    async projectChatRealtimeBatch({ userId }, _access, group, ids, events) {
      trace.projected.push({ userId, group, seqs: events.map(e => e.seq) })
      assert.ok(events.every(e => ids.includes(e.message_id)))
      await hook.project(userId, events)
      const visible = events.filter(e => e.audience_user_id == null || e.audience_user_id === userId)
      return {
        items: visible.filter(e => e.kind === 'create').map(e => ({ id: e.message_id })),
        changed: visible.filter(e => e.kind !== 'create').map(e => ({ id: e.message_id })),
      }
    },
  }
  const server = createServer()
  const clients = new Set()
  const stop = attachChatRealtime(server, { DB: db, CHAT_REALTIME: createChatRealtime('7,9', () => new D1Database(path, { readonly: true })) },
    api, () => ({}), req => {
      const request = new Request('http://' + req.headers.host + req.url, { headers: req.headers })
      Object.defineProperty(request, 'cf', { value: { country: 'CN' } })
      return request
    }, dispatch)
  t.after(async () => {
    for (const ws of clients) ws.terminate()
    await stop()
    if (server.listening) await new Promise(resolve => server.close(resolve))
    external.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const host = '127.0.0.1:' + server.address().port
  async function connectRaw(userId) {
    const ws = new WebSocket('ws://' + host + '/api/chat/ws', { origin: 'http://' + host,
      headers: { cookie: String(userId), 'CF-Connecting-IP': '192.0.2.1', authorization: 'Bearer ignored' },
    })
    clients.add(ws)
    ws.on('close', () => clients.delete(ws))
    const inbox = []
    ws.on('message', raw => {
      const frame = JSON.parse(raw)
      inbox.push(frame)
      trace.messages.push({ userId, ...frame })
    })
    await once(ws, 'open')
    return { ws, inbox, async next(find) {
      for (let i = 0; i < 600; i++) {
        const frame = inbox.find(find)
        if (frame) return frame
        await delay(10)
      }
      throw Error('未收到预期群聊帧')
    } }
  }
  async function connect(userId, group, cursor) {
    const { ws, next } = await connectRaw(userId)
    ws.send(JSON.stringify({ type: 'subscribe', group, cursor, generation: String(userId) }))
    return (type, atLeast = 0) => next(frame => frame.type === type && (frame.cursor ?? 0) >= atLeast)
  }
  const append = (seq, group = 7, audience = null, message = seq) => db.prepare('INSERT INTO chat_realtime_events VALUES(?,?,?,?,?)')
    .bind(seq, group, message, audience === null ? 'create' : 'update', audience).run()
  return { db, external, api, trace, hook, connect, connectRaw, append }
}

test('持续提交时轮转同群订阅，切片间复用公共页', settings, async t => {
  const { trace, hook, connect, append } = await gateway(t)
  const clients = await Promise.all(Array.from({ length: 72 }, (_, i) => connect(i + 1, 7, 0)))
  await Promise.all(clients.map(next => next('ready')))
  trace.auth.length = 0
  let first
  hook.project = (userId, events) => {
    // 给每位订阅者一个稳定的投影成本，确保时间预算会在帧数上限之前触发。
    Atomics.wait(sleepWord, 0, 0, 1)
    if (first !== undefined || events[0].seq !== 1) return
    first = userId
    setTimeout(() => { void append(2) }, 0)
  }
  await append(1)
  await Promise.all(clients.map(next => next('batch', 2)))
  const firstNew = trace.projected.find(call => call.seqs.includes(2))
  assert.notEqual(firstNew.userId, first)
  assert.equal(new Set(trace.projected.filter(call => call.seqs.includes(2)).map(call => call.userId)).size, clients.length)
  assert.ok(trace.auth.every(call => call.uids.length <= 8))
  assert.equal(trace.pages.length, 2)
})

test('断线补拉期间，已追平订阅和其他群可以先收到新消息', settings, async t => {
  const { db, trace, hook, connect, append } = await gateway(t)
  await db.exec(`WITH RECURSIVE history(seq) AS (VALUES(1) UNION ALL SELECT seq+1 FROM history WHERE seq<192)
    INSERT INTO chat_realtime_events SELECT seq,7,seq,'create',NULL FROM history`)
  const live = await connect(1, 7, 192)
  const other = await connect(2, 9, 0)
  await Promise.all([live('ready'), other('ready')])
  let posted = false
  hook.project = userId => {
    if (userId !== 3 || posted) return
    posted = true
    setTimeout(async () => {
      await append(193, 7, 1, 192)
      await append(194, 9)
    }, 0)
  }
  const replay = await connect(3, 7, 0)
  const [liveFrame] = await Promise.all([live('batch', 193), other('batch', 194), replay('ready', 193)])
  const replayFrame = await replay('batch', 193)
  assert.deepEqual(liveFrame.changed.map(m => m.id), [192])
  assert.deepEqual(replayFrame.changed, [], '其他订阅者推进序号而不收到个人事件')
  const replayFinished = trace.projected.findIndex(call => call.userId === 3 && call.seqs.includes(193))
  assert.ok(trace.projected.findIndex(call => call.userId === 1) < replayFinished)
  assert.ok(trace.projected.findIndex(call => call.userId === 2) < replayFinished)
})

test('投影过程中撤权时丢弃旧帧', settings, async t => {
  const { external, trace, hook, connect, append } = await gateway(t)
  const next = await connect(7, 7, 0)
  await next('ready')
  hook.project = async () => { await external.exec('INSERT INTO revoked VALUES(7)') }
  await append(1)
  await next('revoked')
  assert.ok(!trace.messages.some(frame => frame.type === 'batch'))
})

test('群聊 RPC 复用升级会话和受限请求头，保留业务状态及 JSON', settings, async t => {
  const requests = []
  const { connectRaw } = await gateway(t, async request => {
    requests.push(request)
    if (request.method === 'GET') return Response.json({ error: '业务拒绝', code: 'original_error' }, { status: 409 })
    return Response.json({ body: await request.json() }, { status: 201 })
  })
  const { ws, next } = await connectRaw(1)
  assert.deepEqual(await next(frame => frame.type === 'rpc_ready'), { type: 'rpc_ready', version: 1, user_id: 1 })
  const other = await connectRaw(2)
  assert.deepEqual(await other.next(frame => frame.type === 'rpc_ready'), { type: 'rpc_ready', version: 1, user_id: 2 })
  const send = async frame => {
    ws.send(JSON.stringify({ type: 'rpc_request', ...frame }))
    return next(response => response.id === frame.id)
  }
  const query = '?q=' + encodeURIComponent('鱼+鱼')
  assert.deepEqual(await send({ id: 1, method: 'GET', path: '/chat/groups/7/search' + query }), {
    type: 'rpc_result', id: 1, status: 409, data: { error: '业务拒绝', code: 'original_error' },
  })
  const command = 'known_message_nonce_1'
  const body = { body: '群聊🙂'.repeat(480), command_id: command }
  assert.deepEqual(await send({ id: 2, method: 'POST', path: '/chat/groups/7/messages', command, body }), {
    type: 'rpc_result', id: 2, status: 201, data: { body },
  })
  assert.equal(new URL(requests[0].url).pathname + new URL(requests[0].url).search, '/api/chat/groups/7/search' + query)
  assert.equal(requests[1].headers.get('cookie'), '1')
  assert.equal(requests[1].headers.get('origin'), new URL(requests[1].url).origin)
  assert.equal(requests[1].headers.get('cf-connecting-ip'), '192.0.2.1')
  assert.equal(requests[1].cf.country, 'CN')
  assert.equal(requests[1].headers.get('authorization'), null)
  assert.equal(requests[1].headers.get('X-Jinhuan-Chat-Command'), command)
  for (const frame of [
    { id: 3, method: 'POST', path: '/chat-bots/any/messages', command, body },
    { id: 4, method: 'POST', path: '/chat/groups/7/messages', command: 'different_command', body },
    { id: 5, method: 'GET', path: '/chat/groups', headers: { cookie: '2' } },
    { id: 6, method: 'GET', path: '/chat/groups/7/messages?q=' + '鱼'.repeat(1500) },
  ]) assert.equal((await send(frame)).status, 400)
  assert.equal(requests.length, 2)
})

test('群聊 RPC 在派发前执行灰度范围及消息历史检查', settings, async t => {
  const requests = []
  const { db, connectRaw } = await gateway(t, request => {
    requests.push(new URL(request.url).pathname)
    return Response.json({ ok: true })
  })
  await db.exec(`INSERT INTO chat_messages VALUES(1,7,101),(2,9,101),(3,8,101),(4,7,99);
    INSERT INTO chat_realtime_controls VALUES(9,0,1);`)
  const { ws, next } = await connectRaw(1)
  const paths = ['/chat/messages/1/replies', '/chat/messages/2/replies', '/chat/messages/3/replies',
    '/chat/messages/4/replies', '/chat/messages/5/replies', '/chat/groups/9/messages']
  for (const [i, path] of paths.entries()) {
    ws.send(JSON.stringify({ type: 'rpc_request', id: i + 1, method: 'GET', path }))
  }
  assert.equal((await next(frame => frame.id === 1)).status, 200)
  for (let id = 2; id <= paths.length; id++) {
    assert.deepEqual(await next(frame => frame.id === id), { type: 'rpc_unavailable', id })
  }
  await db.exec('UPDATE chat_realtime_controls SET shadow=0,disabled=1 WHERE group_id=9')
  ws.send(JSON.stringify({ type: 'rpc_request', id: 7, method: 'GET', path: '/chat/groups/9/messages' }))
  assert.deepEqual(await next(frame => frame.id === 7), { type: 'rpc_unavailable', id: 7 })
  assert.deepEqual(requests, ['/api/chat/messages/1/replies'])
})

test('群聊 RPC 在响应前丢弃已撤销会话或已撤权的群数据', settings, async t => {
  const entered = Promise.withResolvers(), resume = Promise.withResolvers()
  t.after(resume.resolve)
  const { external, connectRaw } = await gateway(t, async request => {
    if (new URL(request.url).pathname.endsWith('/messages')) {
      entered.resolve()
      await resume.promise
    } else {
      await external.exec('INSERT INTO revoked_sessions VALUES(2)')
    }
    return Response.json({ private: true })
  })
  const first = await connectRaw(1), second = await connectRaw(2)
  first.ws.send(JSON.stringify({ type: 'rpc_request', id: 1, method: 'GET', path: '/chat/groups/7/messages' }))
  await entered.promise
  await external.exec('INSERT INTO revoked VALUES(1)')
  resume.resolve()
  const revoked = await first.next(frame => frame.id === 1)
  assert.equal(revoked.status, 403)
  assert.equal(revoked.data.private, undefined)
  const disconnected = once(second.ws, 'close')
  second.ws.send(JSON.stringify({ type: 'rpc_request', id: 2, method: 'GET', path: '/chat/groups' }))
  assert.equal((await second.next(frame => frame.id === 2)).status, 401)
  assert.equal((await disconnected)[0], 1008)
  assert.ok(!second.inbox.some(frame => frame.data?.private))
})

test('群聊 RPC 仅在派发前拒绝过量请求，已派发的大响应有独立错误', settings, async t => {
  const resume = Promise.withResolvers()
  t.after(resume.resolve)
  let dispatched = 0
  const { connectRaw } = await gateway(t, async () => {
    dispatched++
    await resume.promise
    return Response.json({ value: '鱼'.repeat(180000) })
  })
  const { ws, next } = await connectRaw(1)
  for (let id = 1; id <= 9; id++) {
    ws.send(JSON.stringify({ type: 'rpc_request', id, method: 'GET', path: '/chat/groups' }))
  }
  assert.deepEqual(await next(frame => frame.id === 9), { type: 'rpc_unavailable', id: 9 })
  resume.resolve()
  for (let id = 1; id <= 8; id++) {
    const frame = await next(frame => frame.id === id)
    assert.equal(frame.type, 'rpc_result')
    assert.equal(frame.status, 413)
    assert.equal(frame.data.code, 'chat_rpc_response_too_large')
  }
  assert.equal(dispatched, 8)
})

test('群聊 RPC 不受会话查询等待期间的其他写入影响', settings, async t => {
  const { external, hook, connectRaw } = await gateway(t, () => Response.json({ ok: true }))
  const { ws, next } = await connectRaw(1)
  hook.auth = async () => {
    await external.exec('INSERT INTO unrelated_updates VALUES(unixepoch())')
  }
  for (const [index, path] of ['/chat/groups', '/chat/groups/7/messages'].entries()) {
    const id = index + 1
    ws.send(JSON.stringify({ type: 'rpc_request', id, method: 'GET', path }))
    assert.deepEqual(await next(frame => frame.id === id), { type: 'rpc_result', id, status: 200, data: { ok: true } })
  }
})

test('群聊列表仅在当前账号的成员、封禁或管理身份变化时要求重取', settings, async t => {
  let entered, resume
  t.after(() => resume?.resolve())
  const { external, connectRaw } = await gateway(t, async () => {
    entered.resolve()
    await resume.promise
    return Response.json({ groups: [{ id: 7, latest: '旧摘要' }] })
  })
  const { ws, next } = await connectRaw(1)
  const request = async (id, change) => {
    entered = Promise.withResolvers()
    resume = Promise.withResolvers()
    ws.send(JSON.stringify({ type: 'rpc_request', id, method: 'GET', path: '/chat/groups' }))
    await entered.promise
    await external.exec(change)
    resume.resolve()
    return next(frame => frame.id === id)
  }
  const unrelated = await request(1, `INSERT INTO chat_members VALUES(7,2,100,'bbb');
    INSERT INTO chat_bans VALUES(9,2,'kick'); UPDATE users SET role='gadmin' WHERE id=2;`)
  assert.equal(unrelated.status, 200)
  assert.equal(unrelated.data.groups[0].latest, '旧摘要')
  for (const [index, change] of [
    "UPDATE chat_members SET realtime_epoch='ccc' WHERE group_id=7 AND user_id=1",
    "INSERT INTO chat_bans VALUES(9,1,'kick')",
    "UPDATE users SET role='user',is_admin=0 WHERE id=1",
    'DELETE FROM chat_members WHERE group_id=7 AND user_id=1',
  ].entries()) {
    const changed = await request(index + 2, change)
    assert.equal(changed.status, 409)
    assert.equal(changed.data.code, 'chat_rpc_group_list_changed')
    assert.equal(changed.data.groups, undefined)
  }
})

test('版本化群聊回放校验会话、来源、命令和回执表，独立于群实时开关', settings, async t => {
  const { db, api } = await gateway(t)
  const origin = 'https://52dmeme.test'
  const command = 'known_message_nonce_1'
  const body = '{ "body": "小鱼", "command_id": "' + command + '" }'
  const requests = []
  const replay = createChatRpcReplay({ DB: db }, api, async request => {
    requests.push(request)
    assert.equal(await request.text(), body)
    return Response.json({ error: '原业务冲突', code: 'chat_command_conflict' }, { status: 409 })
  })
  const attempt = async ({ method = 'POST', path = '/chat/groups/7/messages', user = '1', sid = '1',
    requestOrigin = origin, token = command, requestBody = body } = {}) => {
    const request = new Request(origin + CHAT_RPC_REPLAY_ENDPOINT + '?path=' + encodeURIComponent(path), {
      method, headers: { origin: requestOrigin, cookie: sid, 'X-Jinhuan-Chat-User': user,
        'X-Jinhuan-Chat-Command': token, 'Content-Type': 'application/json' }, body: requestBody,
    })
    Object.defineProperty(request, 'cf', { value: { country: 'CN' } })
    const response = await replay(request, {})
    assert.equal(response.headers.get('X-Jinhuan-Chat-Replay'), '1')
    return [response.status, await response.json()]
  }
  assert.deepEqual(await attempt(), [409, { error: '原业务冲突', code: 'chat_command_conflict' }])
  assert.equal(requests[0].url, origin + '/api/chat/groups/7/messages')
  assert.equal(requests[0].headers.get('cookie'), '1')
  assert.equal(requests[0].cf.country, 'CN')
  assert.equal((await attempt({ user: '2' }))[0], 401)
  assert.equal((await attempt({ sid: '2' }))[0], 401)
  assert.equal((await attempt({ requestOrigin: 'https://other.test' }))[0], 403)
  assert.equal((await attempt({ token: 'different_command' }))[0], 400)
  assert.equal((await attempt({ path: '/chat-bots/any/messages' }))[0], 400)
  assert.equal((await attempt({ path: '/chat/groups/7/read' }))[0], 400)
  await db.exec('DROP TABLE chat_realtime_commands')
  const [status, error] = await attempt()
  assert.equal(status, 503)
  assert.equal(error.code, 'chat_rpc_receipt_unavailable')
  assert.equal(requests.length, 1)
})
