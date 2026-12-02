import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChatRealtime } from '../public/chat-realtime.js'

function fixture(t) {
  const sockets = [], requests = [], stops = []
  let userId = 1
  class Socket extends EventTarget {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSED = 3
    readyState = Socket.CONNECTING
    sent = []
    constructor() { super(); sockets.push(this) }
    send(data) { this.sent.push(JSON.parse(data)) }
    open() { this.readyState = Socket.OPEN; this.dispatchEvent(new Event('open')) }
    close() { this.readyState = Socket.CLOSED; this.dispatchEvent(new Event('close')) }
    receive(data) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) })) }
    subscribed(group) { return this.sent.findLast(frame => frame.type === 'subscribe' && frame.group === group).subscription }
  }
  const globals = { WebSocket: Socket, location: { href: 'https://example.test/chat/1' }, navigator: { onLine: true } }
  const descriptors = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true })
  t.after(() => {
    for (const stop of stops.reverse()) stop()
    realtime.pause()
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  })
  const realtime = createChatRealtime(() => userId, (group, ids, generation, signal) => {
    const { promise, resolve, reject } = Promise.withResolvers()
    requests.push({ group, ids, generation, signal, resolve, reject })
    return promise
  })
  return {
    requests, sockets, realtime,
    setUser(id) { userId = id },
    watch(group, cursor = 0, mode = 'live', generation = `generation-${group}`) {
      const events = []
      const stop = realtime.watch(group, cursor, mode, generation, {
        batch: frame => events.push(['batch', frame]),
        ready: now => events.push(['ready', now]),
        fallback: detached => events.push(['fallback', detached]),
        revoked: () => events.push(['revoked']),
        reset: () => events.push(['reset']),
        disabled: () => events.push(['disabled']),
      })
      if (stop) stops.push(stop)
      return { events, stop }
    },
  }
}

const notify = (from, cursor, item_ids = [], changed_ids = []) => ({
  type: 'notify', from, cursor, state_cursor: cursor, item_ids, changed_ids,
})
const message = (id, group_id = 1) => ({ id, group_id, body: '合成消息', user: { name: '合成角色' } })
const rpcReady = (user_id = 1) => ({ type: 'rpc_ready', version: 1, user_id })
const rpcPath = '/chat/groups/1/messages'
const canFallback = error => error.chatRpcFallback === true && error.chatRpcDispatched === false
const canFallbackAfterDispatch = error => error.chatRpcFallback === true && error.chatRpcDispatched === true
const isAbort = error => error.name === 'AbortError' && error.chatRpcFallback !== true

function receiveRpcResult(socket, id, status = 200, data = {}) {
  socket.receive({ type: 'rpc_result', id, status, data })
}

function receive(socket, group, frame, subscription = socket.subscribed(group)) {
  socket.receive({ ...frame, group, subscription })
}
async function complete(request, items) {
  request.resolve({ items })
  await Promise.resolve()
}

test('首屏 RPC 在订阅前建立连接并等待能力声明，同一套接字保留业务响应', async t => {
  const f = fixture(t)
  const first = f.realtime.request({ method: 'GET', path: rpcPath })
  const [ws] = f.sockets
  ws.open()
  assert.deepEqual(ws.sent, [])
  ws.receive(rpcReady())
  const [{ id }] = ws.sent
  assert.ok(Number.isSafeInteger(id) && id > 0)
  assert.deepEqual(ws.sent[0], { type: 'rpc_request', id, method: 'GET', path: rpcPath })
  const data = { items: [message(1)], realtime_cursor: 1 }
  receiveRpcResult(ws, id, 200, data)
  assert.deepEqual(await first, { status: 200, data })

  const pane = f.watch(1, 1)
  assert.deepEqual(f.sockets, [ws])
  receive(ws, 1, { type: 'ready', cursor: 1, now: 20 })
  assert.deepEqual(pane.events, [['ready', 20]])

  const body = { body: '发送消息' }, command = 'synthetic-command-1'
  const rejectedSend = f.realtime.request({ method: 'POST', path: rpcPath, body, command })
  const send = ws.sent.at(-1)
  assert.deepEqual(send, { type: 'rpc_request', id: send.id, method: 'POST', path: rpcPath, body, command })
  const conflict = { code: 'chat_command_conflict' }
  receiveRpcResult(ws, send.id, 409, conflict)
  assert.deepEqual(await rejectedSend, { status: 409, data: conflict })

  const tooLarge = { code: 'chat_rpc_response_too_large' }
  const read = f.realtime.request({ method: 'GET', path: rpcPath })
  receiveRpcResult(ws, ws.sent.at(-1).id, 413, tooLarge)
  await assert.rejects(read, canFallbackAfterDispatch)
  const mutation = f.realtime.request({ method: 'POST', path: rpcPath, body, command })
  receiveRpcResult(ws, ws.sent.at(-1).id, 413, tooLarge)
  assert.deepEqual(await mutation, { status: 413, data: tooLarge })
  const groupList = f.realtime.request({ method: 'GET', path: '/chat/groups' })
  receiveRpcResult(ws, ws.sent.at(-1).id, 409, { code: 'chat_rpc_group_list_changed' })
  await assert.rejects(groupList, canFallbackAfterDispatch)
  const unavailable = f.realtime.request({ method: 'GET', path: rpcPath })
  ws.receive({ type: 'rpc_unavailable', id: ws.sent.at(-1).id })
  await assert.rejects(unavailable, canFallback)
})

test('旧版或不同版本网关只在首次握手等待，重连后重新协商', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(t)
  const get = () => f.realtime.request({ method: 'GET', path: rpcPath })
  const legacy = assert.rejects(get(), canFallback)
  const [ws] = f.sockets
  ws.open()
  t.mock.timers.tick(1000)
  await legacy
  ws.receive(rpcReady())
  await assert.rejects(get(), canFallback)
  assert.deepEqual(ws.sent, [])

  ws.close()
  const unsupported = assert.rejects(get(), canFallback)
  const replacement = f.sockets.at(-1)
  replacement.open()
  replacement.receive({ type: 'rpc_ready', version: 2 })
  await unsupported
  await assert.rejects(get(), canFallback)
  assert.deepEqual(replacement.sent, [])

  replacement.close()
  const result = get()
  const current = f.sockets.at(-1)
  current.open()
  current.receive(rpcReady())
  receiveRpcResult(current, current.sent[0].id)
  assert.deepEqual(await result, { status: 200, data: {} })
})

test('建连和业务响应分别计时，超时、断线与在途上限可以回落 HTTP', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(t)
  const get = () => f.realtime.request({ method: 'GET', path: rpcPath })
  const waiting = assert.rejects(get(), canFallback)
  const [ws] = f.sockets
  t.mock.timers.tick(1000)
  await waiting
  ws.open()
  ws.receive(rpcReady())
  assert.deepEqual(ws.sent, [])

  const delayed = assert.rejects(get(), canFallbackAfterDispatch)
  const delayedId = ws.sent.at(-1).id
  t.mock.timers.tick(1000)
  assert.equal(ws.sent.length, 1)
  const next = get()
  const nextId = ws.sent.at(-1).id
  receiveRpcResult(ws, nextId, 201, { id: 1 })
  assert.deepEqual(await next, { status: 201, data: { id: 1 } })
  t.mock.timers.tick(3000)
  await delayed
  receiveRpcResult(ws, delayedId)

  const pending = Array.from({ length: 8 }, () => assert.rejects(get(), canFallbackAfterDispatch))
  const sent = ws.sent.length
  await assert.rejects(get(), canFallback)
  assert.equal(ws.sent.length, sent)
  ws.close()
  await Promise.all(pending)
})

test('取消等待和在途 RPC，切换账号关闭旧连接且不提示 HTTP 回落', async t => {
  const f = fixture(t)
  const waiting = new AbortController()
  const first = assert.rejects(f.realtime.request({ method: 'GET', path: rpcPath, signal: waiting.signal }), isAbort)
  const [ws] = f.sockets
  waiting.abort(new Error('调用方取消'))
  await first
  ws.open()
  ws.receive(rpcReady())
  assert.deepEqual(ws.sent, [])

  const inFlight = new AbortController()
  const second = assert.rejects(f.realtime.request({ method: 'GET', path: rpcPath, signal: inFlight.signal }), isAbort)
  const canceledId = ws.sent.at(-1).id
  inFlight.abort()
  const previous = assert.rejects(f.realtime.request({ method: 'GET', path: rpcPath }), isAbort)
  const previousId = ws.sent.at(-1).id
  receiveRpcResult(ws, canceledId)
  await second
  f.setUser(2)
  f.realtime.syncUser()
  assert.equal(ws.readyState, ws.constructor.CLOSED)
  await previous

  const next = f.realtime.request({ method: 'GET', path: rpcPath })
  const replacement = f.sockets.at(-1)
  replacement.open()
  replacement.receive(rpcReady(2))
  const currentId = replacement.sent.at(-1).id
  receiveRpcResult(ws, previousId, 200, { account: 1 })
  receiveRpcResult(ws, currentId, 200, { account: 1 })
  receiveRpcResult(replacement, currentId, 200, { account: 2 })
  assert.deepEqual(await next, { status: 200, data: { account: 2 } })
})

for (const [label, userId] of [['缺少账号', undefined], ['账号不符', 2]]) {
  test(`v1 能力声明${label}时取消请求和订阅，切换账号后恢复`, async t => {
    const f = fixture(t)
    const get = () => f.realtime.request({ method: 'GET', path: rpcPath })
    const pane = f.watch(1)
    const result = assert.rejects(get(), isAbort)
    const [ws] = f.sockets
    ws.open()
    ws.receive({ ...rpcReady(), user_id: userId })
    await result
    assert.equal(f.realtime.isSessionBlocked(), true)
    assert.equal(ws.readyState, ws.constructor.CLOSED)
    assert.deepEqual(ws.sent.map(frame => frame.type), ['subscribe'])
    receive(ws, 1, { type: 'ready', cursor: 0, now: 20 })
    f.realtime.pause()
    f.realtime.resume({ reconnect: true })
    assert.deepEqual(pane.events, [])
    assert.equal(f.watch(2).stop, undefined)
    assert.deepEqual(f.sockets, [ws])
    await assert.rejects(get(), isAbort)

    f.setUser(-2)
    f.realtime.syncUser()
    assert.equal(f.realtime.isSessionBlocked(), false)
    const next = get()
    const replacement = f.sockets.at(-1)
    replacement.open()
    replacement.receive(rpcReady(-2))
    receiveRpcResult(replacement, replacement.sent[0].id)
    assert.deepEqual(await next, { status: 200, data: {} })
  })
}

test('服务端会话变更回执会取消在途请求及通知补取，不触发群轮询', async t => {
  const f = fixture(t)
  const pane = f.watch(1)
  const [ws] = f.sockets
  ws.open()
  ws.receive(rpcReady())
  receive(ws, 1, notify(0, 1, [1]))
  const get = () => f.realtime.request({ method: 'GET', path: rpcPath })
  const ordinary = get()
  receiveRpcResult(ws, ws.sent.at(-1).id, 401, { code: 'other_business_error' })
  assert.deepEqual(await ordinary, { status: 401, data: { code: 'other_business_error' } })

  const request = assert.rejects(get(), isAbort)
  const concurrent = assert.rejects(get(), isAbort)
  receiveRpcResult(ws, ws.sent.at(-1).id, 401, { code: 'chat_rpc_session_changed' })
  await Promise.all([request, concurrent])
  assert.equal(f.requests[0].signal.aborted, true)
  assert.equal(f.realtime.isSessionBlocked(), true)
  assert.equal(ws.readyState, ws.constructor.CLOSED)
  await complete(f.requests[0], [message(1)])
  assert.deepEqual(pane.events, [])
  await assert.rejects(get(), isAbort)
})

test('站长通知按群串行补取，按通知编号重组，共享订阅只拉一次，普通批次同步交付', async t => {
  const f = fixture(t)
  const owner = f.watch(1, 0, 'shadow'), popped = f.watch(1, 0, 'shadow'), normal = f.watch(2)
  const [ws] = f.sockets
  ws.open()
  receive(ws, 1, notify(0, 3, [3, 1], [2]))
  receive(ws, 1, notify(0, 3, [3, 1], [2]))
  receive(ws, 1, notify(3, 4, [], [2]))
  receive(ws, 1, { type: 'ready', cursor: 4, now: 20 })
  receive(ws, 1, { type: 'ready', cursor: 4, now: 20 })
  receive(ws, 1, notify(4, 5))
  receive(ws, 2, { type: 'batch', from: 0, cursor: 9, items: [message(9, 2)], changed: [] })
  assert.deepEqual(normal.events[0][1].items, [message(9, 2)])
  assert.deepEqual(owner.events, [])
  assert.equal(f.requests.length, 1)
  assert.deepEqual(f.requests[0].ids, [3, 1, 2])
  assert.equal(f.requests[0].generation, 'generation-1')
  await complete(f.requests[0], [message(1), message(2), message(3)])
  assert.equal(f.requests.length, 2)
  assert.deepEqual(f.requests[1].ids, [2])
  const first = owner.events[0][1]
  assert.equal(first.type, 'batch')
  assert.deepEqual(first.items.map(m => m.id), [3, 1])
  assert.deepEqual(first.changed.map(m => m.id), [2])
  first.items[0].user.name = '修改小窗外的副本'
  assert.equal(popped.events[0][1].items[0].user.name, '合成角色')
  await complete(f.requests[1], [message(2)])
  assert.equal(f.requests.length, 2)
  assert.deepEqual(owner.events.map(([type, data]) => [type, data?.cursor ?? data]),
    [['batch', 3], ['batch', 4], ['ready', 20], ['batch', 5]])
  assert.deepEqual(owner.events.at(-1)[1].items, [])
})

for (const type of ['revoked', 'disabled', 'reset']) {
  test(`${type} 立即生效，丢弃在途响应及群内等待通知`, async t => {
    const f = fixture(t)
    const pane = f.watch(1)
    const [ws] = f.sockets
    ws.open()
    receive(ws, 1, notify(0, 1, [1]))
    receive(ws, 1, notify(1, 2, [2]))
    receive(ws, 1, { type, cursor: 2 })
    assert.equal(f.requests[0].signal.aborted, true)
    assert.deepEqual(pane.events, [[type]])
    await complete(f.requests[0], [message(1)])
    assert.equal(f.requests.length, 1)
    assert.deepEqual(pane.events, [[type]])
  })
}

test('同群回绕重订取消旧请求和旧帧，离开后取消新的在途请求', async t => {
  const f = fixture(t)
  const first = f.watch(1, 5)
  const [ws] = f.sockets
  ws.open()
  const subscription = ws.subscribed(1)
  receive(ws, 1, notify(5, 6, [6]))
  const second = f.watch(1, 4)
  assert.notEqual(ws.subscribed(1), subscription)
  assert.equal(f.requests[0].signal.aborted, true)
  receive(ws, 1, notify(5, 6, [6]), subscription)
  receive(ws, 1, notify(4, 5, [5]))
  assert.equal(f.requests.length, 2)
  await complete(f.requests[0], [message(6)])
  assert.deepEqual(first.events, [])
  assert.deepEqual(second.events, [])
  first.stop()
  second.stop()
  assert.equal(f.requests[1].signal.aborted, true)
  await complete(f.requests[1], [message(5)])
  assert.deepEqual(second.events, [])
})

test('旧连接、切换账号的回包均不得交付给任何面板', async t => {
  const f = fixture(t)
  const previous = f.watch(1)
  const [ws] = f.sockets
  ws.open()
  receive(ws, 1, notify(0, 1, [1]))
  f.realtime.pause()
  assert.equal(f.requests[0].signal.aborted, true)
  f.setUser(2)
  const next = f.watch(1)
  f.realtime.resume()
  const replacement = f.sockets.at(-1)
  replacement.open()
  receive(ws, 1, notify(0, 1, [1]))
  await complete(f.requests[0], [message(1)])
  assert.equal(f.requests.length, 1)
  receive(replacement, 1, notify(0, 1, [1]))
  f.setUser(3)
  await complete(f.requests[1], [message(1)])
  assert.deepEqual(previous.events, [['fallback', undefined]])
  assert.deepEqual(next.events, [])
})

test('强制恢复同步切回 HTTP，从各群已交付游标重订阅并丢弃旧连接回包', async t => {
  const f = fixture(t)
  const first = f.watch(1, 5), second = f.watch(2, 10)
  const [ws] = f.sockets
  ws.open()
  receive(ws, 1, { type: 'ready', cursor: 5, now: 10 })
  receive(ws, 2, { type: 'ready', cursor: 10, now: 10 })
  receive(ws, 1, notify(5, 6))
  receive(ws, 2, notify(10, 11))
  receive(ws, 1, notify(6, 7, [7]))
  receive(ws, 1, notify(7, 8))
  const [pending] = f.requests

  f.realtime.resume()
  assert.deepEqual(f.sockets, [ws])
  assert.equal(pending.signal.aborted, false)
  assert.deepEqual(first.events.map(([type]) => type), ['ready', 'batch'])
  assert.deepEqual(second.events.map(([type]) => type), ['ready', 'batch'])

  f.realtime.resume({ reconnect: true })
  assert.deepEqual(first.events.at(-1), ['fallback', undefined], '恢复调用返回前通知第一个群切回 HTTP')
  assert.deepEqual(second.events.at(-1), ['fallback', undefined], '恢复调用返回前通知第二个群切回 HTTP')
  assert.equal(ws.readyState, ws.constructor.CLOSED)
  assert.equal(pending.signal.aborted, true)
  assert.equal(f.sockets.length, 2)
  const replacement = f.sockets[1]
  f.realtime.resume({ reconnect: true })
  assert.equal(f.sockets.length, 2)
  replacement.open()
  assert.deepEqual(replacement.sent.map(({ group, cursor }) => [group, cursor]), [[1, 6], [2, 11]])

  receive(ws, 1, notify(8, 9, [9]))
  await complete(pending, [message(7)])
  assert.equal(f.requests.length, 1)
  assert.deepEqual(first.events.map(([type]) => type), ['ready', 'batch', 'fallback'])
  assert.deepEqual(second.events.map(([type]) => type), ['ready', 'batch', 'fallback'])

  receive(replacement, 1, notify(6, 7))
  receive(replacement, 1, { type: 'ready', cursor: 7, now: 20 })
  receive(replacement, 2, { type: 'ready', cursor: 11, now: 20 })
  assert.deepEqual(first.events.slice(-2).map(([type, data]) => [type, data?.cursor ?? data]), [['batch', 7], ['ready', 20]])
  assert.deepEqual(second.events.at(-1), ['ready', 20])
})

for (const [status, action, code] of [
  [400, 'reset'], [401, 'revoked'], [403, 'revoked'], [409, 'reset'], [503, 'fallback'],
  [404, 'reset', 'chat_realtime_message_unavailable'], [404, 'fallback', 'chat_realtime_unavailable'],
]) {
  test(`补取返回 ${code ?? status} 时只处理该群`, async t => {
    const f = fixture(t)
    const pane = f.watch(1), other = f.watch(2)
    const [ws] = f.sockets
    ws.open()
    receive(ws, 1, notify(0, 1, [1]))
    f.requests[0].reject(Object.assign(new Error('合成错误'), { status, code }))
    await Promise.resolve()
    assert.deepEqual(pane.events, [action === 'fallback' ? [action, true] : [action]])
    receive(ws, 2, { type: 'ready', cursor: 0, now: 10 })
    assert.deepEqual(other.events, [['ready', 10]])
  })
}

for (const [label, items] of [['缺少消息', []], ['消息属于其他群', [message(1, 2)]], ['消息编号不符', [message(2)]]]) {
  test(`补取结果${label}时触发重载`, async t => {
    const f = fixture(t)
    const pane = f.watch(1)
    const [ws] = f.sockets
    ws.open()
    receive(ws, 1, notify(0, 1, [1]))
    await complete(f.requests[0], items)
    assert.deepEqual(pane.events, [['reset']])
  })
}

test('等待队列超过上限时释放该群请求，其他群保持连接', t => {
  const f = fixture(t)
  const pane = f.watch(1), other = f.watch(2)
  const [ws] = f.sockets
  ws.open()
  receive(ws, 1, notify(0, 1, [1]))
  for (let cursor = 2; cursor <= 34; cursor++) receive(ws, 1, notify(cursor - 1, cursor, [cursor]))
  assert.equal(f.requests.length, 1)
  assert.equal(f.requests[0].signal.aborted, true)
  assert.deepEqual(pane.events, [['fallback', true]])
  receive(ws, 2, { type: 'ready', cursor: 0, now: 10 })
  assert.deepEqual(other.events, [['ready', 10]])
})

test('站长补取超时只将该群切回轮询', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(t)
  const pane = f.watch(1), other = f.watch(2)
  const [ws] = f.sockets
  ws.open()
  receive(ws, 2, { type: 'ready', cursor: 0, now: 10 })
  receive(ws, 1, notify(0, 1, [1]))
  t.mock.timers.tick(10000)
  assert.equal(f.requests[0].signal.aborted, true)
  assert.deepEqual(pane.events, [['fallback', true]])
  receive(ws, 2, { type: 'batch', from: 0, cursor: 1, items: [], changed: [] })
  assert.equal(other.events[1][0], 'batch')
})
