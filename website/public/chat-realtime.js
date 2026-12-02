export const isChatCursor = (value) => Number.isSafeInteger(value) && value >= 0

function orderedJson(_key, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
}

function shadowMessageHash(message) {
  // 已读进度可独立变化，回执里的用户名仍参与身份遮罩比对。
  const projection = { ...message, at_read: Object.keys(message.at_read ?? {}).sort() }
  // HTTP 更新批次可能省略 floor，command_id 用于发送命令对账。
  delete projection.floor
  delete projection.command_id
  const value = JSON.stringify(projection, orderedJson)
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619)
  return hash
}

export function createChatShadowSampler() {
  const samples = new Map()
  const stats = { batches: 0, compared: 0, mismatch: 0 }
  return {
    sample(data, cursor, source) {
      if (!isChatCursor(cursor)) return
      if (source === 'socket') stats.batches++
      // 只比对同一群快照下的同一条消息，待配对的数据在内存中只存摘要。
      for (const m of [...data.items, ...data.changed]) {
        const key = cursor + ':' + m.id
        const previous = samples.get(key)
        if (previous?.source === source || previous?.compared) continue
        const hash = shadowMessageHash(m)
        if (previous) {
          stats.compared++
          if (previous.hash !== hash) stats.mismatch++
          samples.set(key, { compared: true })
        } else {
          samples.set(key, { source, hash })
          if (samples.size > 1200) samples.delete(samples.keys().next().value)
        }
      }
      return { ...stats }
    },
    clear() { samples.clear() },
  }
}

export function createChatReadQueue({ getUser, send, onConfirmed, delay = 800, retryDelay = 1000 }) {
  const groups = new Map()
  let userId

  function syncUser() {
    const current = getUser()
    if (current === userId) return
    for (const group of groups.values()) clearTimeout(group.timer)
    groups.clear()
    userId = current
  }

  function state(id) {
    syncUser()
    if (!userId) return null
    let group = groups.get(id)
    if (!group) {
      group = { id, userId, pending: 0, confirmed: 0, failures: 0, order: 0, authority: 0, flights: new Set() }
      groups.set(id, group)
    }
    return group
  }

  function schedule(group) {
    if (group.timer || group.flights.size || group.blocked || group.pending <= group.confirmed) return
    const wait = group.failures ? Math.min(30000, retryDelay * 2 ** (group.failures - 1)) : delay
    // 以第一次推进作为发送期限，持续收消息也会定期提交。
    group.timer = setTimeout(() => {
      group.timer = null
      syncUser()
      if (groups.get(group.id) === group) submit(group)
    }, wait)
  }

  function finish(group, flight, ok, error) {
    syncUser()
    if (groups.get(group.id) !== group) return
    group.flights.delete(flight)
    const denied = !ok && [401, 403, 404].includes(error?.status)
    // 退出时请求可能重叠。按发出顺序处理授权结果，保留已读到但尚未提交的游标。
    if ((ok || denied) && flight.order > group.authority) {
      group.authority = flight.order
      group.blocked = denied
      group.failures = 0
    }
    if (ok && flight.upto > group.confirmed) {
      group.confirmed = flight.upto
      if (group.confirmed >= group.pending) group.failures = 0
      onConfirmed?.(group.id, group.confirmed, group.userId)
    } else if (!ok && !denied && flight.upto > group.confirmed) group.failures++
    schedule(group)
  }

  function submit(group, departing = false) {
    if (group.blocked || group.pending <= group.confirmed) return
    clearTimeout(group.timer)
    group.timer = null
    const flight = { upto: group.pending, order: ++group.order, departing }
    group.flights.add(flight)
    let request
    try { request = send(group.id, flight.upto, { userId: group.userId, keepalive: true, departing }) }
    catch (error) { request = Promise.reject(error) }
    flight.promise = Promise.resolve(request).then(
      () => finish(group, flight, true), error => finish(group, flight, false, error),
    )
    return flight.promise
  }

  return {
    queue(id, upto) {
      if (!isChatCursor(upto) || !upto) return
      const group = state(id)
      if (!group || upto <= Math.max(group.pending, group.confirmed)) return
      group.pending = upto
      schedule(group)
    },
    observe(id, upto) {
      if (!isChatCursor(upto)) return
      const group = state(id)
      if (!group) return
      group.confirmed = Math.max(group.confirmed, upto)
      group.authority = group.order
      if (group.blocked) group.failures = 0
      group.blocked = false
      if (group.confirmed >= group.pending) {
        clearTimeout(group.timer)
        group.timer = null
        group.failures = 0
      }
      schedule(group)
    },
    confirmed(id) {
      syncUser()
      return groups.get(id)?.confirmed || 0
    },
    flush(id, { departing = false } = {}) {
      syncUser()
      const waits = []
      for (const group of groups.values()) {
        if (id !== undefined && group.id !== id) continue
        // 离页时用 HTTP 补交最新游标。只有已发出的离页请求可供重复退出事件共用。
        const covered = [...group.flights].some(flight => flight.upto >= group.pending && (!departing || flight.departing))
        if (!covered && (departing || group.flights.size < 2)) submit(group, departing)
        waits.push(...[...group.flights].map(flight => flight.promise))
      }
      return Promise.all(waits)
    },
    reset(id) {
      syncUser()
      clearTimeout(groups.get(id)?.timer)
      groups.delete(id)
    },
  }
}

const MAX_PENDING_FRAMES = 32
// 服务端单页最多读取 32 个事件。
const MAX_NOTIFY_IDS = 32
const MAX_PENDING_RPCS = 8
const RPC_READY_TIMEOUT = 1000
const RPC_RESULT_TIMEOUT = 4000
const RPC_IDLE_TIMEOUT = 30000
const RPC_MAX_REQUEST_BYTES = 32 * 1024
const RPC_MAX_PATH_BYTES = 4096
const rpcEncoder = new TextEncoder()

const rpcFallback = (dispatched = false) => Object.assign(new Error('群聊实时请求不可用'), {
  chatRpcFallback: true, chatRpcDispatched: dispatched,
})
const rpcAbort = () => new DOMException('群聊实时请求已取消', 'AbortError')

export function createChatRealtime(getUser, loadMessages) {
  const groups = new Map()
  const rpcs = new Map()
  let socket, user, retryTimer, openTimer, attempts = 0, subscription = 0, paused = false, sessionBlocked = false
  let rpcSupported = null, rpcReadyTimer, idleTimer, rpcUsed = false, rpcId = 0

  function closeWhenIdle() {
    if (socket && !groups.size && !rpcs.size && !idleTimer) {
      idleTimer = setTimeout(() => {
        idleTimer = null
        if (!groups.size && !rpcs.size) close()
      }, RPC_IDLE_TIMEOUT)
    }
  }

  function finishRpc(rpc, error, result) {
    if (!rpcs.delete(rpc.frame.id)) return
    clearTimeout(rpc.timer)
    rpc.signal?.removeEventListener('abort', rpc.abort)
    if (error) rpc.reject(error)
    else rpc.resolve(result)
    closeWhenIdle()
  }

  function expireRpc(rpc) {
    if (user !== getUser()) syncUser()
    else finishRpc(rpc, rpcFallback(rpc.sent))
  }

  function dispatchRpc(rpc) {
    clearTimeout(rpc.timer)
    if (!send(rpc.frame, rpc.payload)) return
    rpc.sent = true
    rpc.timer = setTimeout(() => expireRpc(rpc), RPC_RESULT_TIMEOUT)
  }

  function setRpcSupport(supported) {
    if (rpcSupported !== null) return
    clearTimeout(rpcReadyTimer)
    rpcSupported = supported
    for (const rpc of rpcs.values()) {
      if (supported) dispatchRpc(rpc)
      else finishRpc(rpc, rpcFallback())
    }
  }

  function receiveRpc(frame) {
    if (frame.type === 'rpc_ready') {
      if (frame.version === 1 && (!Number.isSafeInteger(frame.user_id) || frame.user_id !== user)) blockSession()
      else setRpcSupport(frame.version === 1)
      return
    }
    if (frame.type === 'rpc_result' && frame.status === 401 && frame.data?.code === 'chat_rpc_session_changed') {
      blockSession()
      return
    }
    const rpc = rpcs.get(frame.id)
    if (!rpc?.sent) return
    if (frame.type === 'rpc_unavailable') finishRpc(rpc, rpcFallback())
    else if (rpc.frame.method === 'GET' && (
      (frame.status === 413 && frame.data?.code === 'chat_rpc_response_too_large') ||
      (frame.status === 409 && frame.data?.code === 'chat_rpc_group_list_changed')
    )) {
      finishRpc(rpc, rpcFallback(true))
    } else if (Number.isInteger(frame.status) && frame.status >= 200 && frame.status <= 599 && Object.hasOwn(frame, 'data')) {
      if (frame.status === 502 && frame.data?.code === 'chat_rpc_result_unavailable') finishRpc(rpc, rpcFallback(true))
      else finishRpc(rpc, null, { status: frame.status, data: frame.data })
    }
  }

  function request({ method, path, body, command, signal }) {
    if (isSessionBlocked() || signal?.aborted) return Promise.reject(rpcAbort())
    if (!user || paused || retryTimer || navigator.onLine === false || typeof WebSocket !== 'function' ||
      rpcSupported === false || rpcs.size >= MAX_PENDING_RPCS) return Promise.reject(rpcFallback())
    const frame = { type: 'rpc_request', id: ++rpcId, method, path, body, command }
    let payload
    try { payload = JSON.stringify(frame) }
    catch (error) { return Promise.reject(error) }
    if (rpcEncoder.encode(path).length > RPC_MAX_PATH_BYTES || rpcEncoder.encode(payload).length > RPC_MAX_REQUEST_BYTES) {
      return Promise.reject(rpcFallback())
    }

    clearTimeout(idleTimer)
    idleTimer = null
    rpcUsed = true
    return new Promise((resolve, reject) => {
      const rpc = { frame, payload, signal, resolve, reject, abort: () => finishRpc(rpc, rpcAbort()) }
      rpcs.set(frame.id, rpc)
      signal?.addEventListener('abort', rpc.abort, { once: true })
      if (rpcSupported) dispatchRpc(rpc)
      else {
        // 建连和等待能力声明均计入请求的握手时限，发出后再单独等待业务结果。
        rpc.timer = setTimeout(() => expireRpc(rpc), RPC_READY_TIMEOUT)
        connect()
      }
    })
  }

  function cancelFrames(group) {
    const pending = group.pending
    group.pending = null
    group.frames.length = 0
    if (pending) {
      clearTimeout(pending.timer)
      pending.controller.abort()
    }
  }

  function close() {
    const old = socket
    socket = null
    clearTimeout(openTimer)
    clearTimeout(rpcReadyTimer)
    clearTimeout(idleTimer)
    idleTimer = null
    rpcSupported = null
    rpcUsed = false
    old?.close()
    for (const group of groups.values()) {
      clearTimeout(group.timer)
      cancelFrames(group)
      group.subscription = 0
      group.ready = false
    }
    const sameUser = !sessionBlocked && user === getUser()
    for (const rpc of rpcs.values()) finishRpc(rpc, sameUser ? rpcFallback(rpc.sent) : rpcAbort())
  }

  function blockSession() {
    // 握手账号不符时静默关闭，避免旧面板收到轮询回落通知。
    sessionBlocked = true
    close()
    groups.clear()
    clearTimeout(retryTimer)
    retryTimer = null
  }

  function remove(group, notify) {
    clearTimeout(group.timer)
    cancelFrames(group)
    groups.delete(group.id)
    if (socket?.readyState === WebSocket.OPEN && group.subscription) {
      send({ type: 'unsubscribe', group: group.id, subscription: group.subscription })
    }
    if (!groups.size) {
      if (rpcUsed) closeWhenIdle()
      else close()
      clearTimeout(retryTimer)
      retryTimer = null
      attempts = 0
    }
    if (notify) {
      for (const { listener } of group.members) {
        if (notify === 'fallback') listener.fallback?.(true)
        else listener[notify]?.()
      }
    }
    group.members.clear()
  }

  function retry() {
    if (!groups.size || socket || paused || navigator.onLine === false || retryTimer) return
    const delay = Math.min(30000, 1000 * 2 ** attempts) * (0.8 + Math.random() * 0.2)
    attempts++
    retryTimer = setTimeout(() => { retryTimer = null; connect() }, delay)
  }

  function disconnected(retryConnection = true) {
    if (user !== getUser()) { syncUser(); return }
    if (sessionBlocked) return
    close()
    if (retryConnection) retry()
    for (const group of groups.values()) {
      for (const { listener } of group.members) listener.fallback?.()
    }
  }

  function send(frame, payload = JSON.stringify(frame)) {
    try { socket.send(payload); return true }
    catch { disconnected(); return false }
  }

  function waitForProgress(group) {
    clearTimeout(group.timer)
    group.timer = setTimeout(disconnected, 10000)
  }

  function subscribe(group) {
    cancelFrames(group)
    group.ready = false
    group.readyCursor = null
    group.receivedCursor = group.cursor
    group.subscription = ++subscription
    waitForProgress(group)
    send({ type: 'subscribe', group: group.id, cursor: group.cursor, subscription: group.subscription, mode: group.mode, generation: group.generation })
  }

  const currentFrame = (group, frame) => groups.get(group.id) === group && group.subscription === frame.subscription

  function deliver(group, frame) {
    if (frame.type === 'ready') {
      clearTimeout(group.timer)
      group.ready = true
      group.now = frame.now
      attempts = 0
      for (const { listener } of group.members) {
        if (!currentFrame(group, frame)) return
        listener.ready(frame.now)
      }
      return
    }
    if (frame.type === 'notify') {
      const { item_ids, changed_ids, ...batch } = frame
      batch.type = 'batch'
      const ids = [...item_ids, ...changed_ids]
      if (ids.length) void hydrate(group, frame, batch, ids)
      else deliver(group, { ...batch, items: [], changed: [] })
      return
    }
    try {
      for (const member of group.members) {
        if (!currentFrame(group, frame)) return
        if (member.cursor >= frame.cursor) continue
        member.listener.batch(structuredClone(frame))
        member.cursor = frame.cursor
      }
    } catch {
      if (currentFrame(group, frame)) remove(group, 'reset')
      return
    }
    if (!currentFrame(group, frame)) return
    group.cursor = frame.cursor
    if (!group.ready) waitForProgress(group)
  }

  async function hydrate(group, frame, batch, ids) {
    // 每群同时只补取一批，断开或失效时取消请求并清空该订阅的待处理帧。
    clearTimeout(group.timer)
    const controller = new AbortController()
    const pending = group.pending = { controller, timer: null }
    const current = () => group.pending === pending && currentFrame(group, frame)
    pending.timer = setTimeout(() => {
      if (!current()) return
      if (user !== getUser()) syncUser()
      else remove(group, 'fallback')
    }, 10000)
    let data
    try {
      data = await loadMessages(group.id, ids, group.generation, controller.signal)
    } catch (error) {
      if (!current()) return
      if (user !== getUser()) { syncUser(); return }
      const status = error?.status
      if (status === 401 || status === 403) remove(group, 'revoked')
      else if (status === 400 || status === 409 || error?.code === 'chat_realtime_message_unavailable') remove(group, 'reset')
      else remove(group, 'fallback')
      return
    }
    if (!current()) return
    if (user !== getUser()) { syncUser(); return }
    const items = data?.items
    const expected = new Set(ids)
    if (!Array.isArray(items) || items.length !== expected.size ||
      items.some(m => m?.group_id !== group.id || !expected.delete(m.id))) {
      remove(group, 'reset')
      return
    }
    const messages = new Map(items.map(m => [m.id, m]))
    clearTimeout(pending.timer)
    group.pending = null
    deliver(group, { ...batch, items: frame.item_ids.map(id => messages.get(id)), changed: frame.changed_ids.map(id => messages.get(id)) })
    while (currentFrame(group, frame) && !group.pending && group.frames.length) deliver(group, group.frames.shift())
  }

  function validNotify(frame, group) {
    if (typeof loadMessages !== 'function' || typeof group.generation !== 'string' || !group.generation || !isChatCursor(frame.state_cursor) || frame.state_cursor < frame.cursor ||
      !Array.isArray(frame.item_ids) || !Array.isArray(frame.changed_ids) || frame.item_ids.length + frame.changed_ids.length > MAX_NOTIFY_IDS) return false
    const ids = [...frame.item_ids, ...frame.changed_ids]
    return ids.every(id => isChatCursor(id) && id > 0) && new Set(ids).size === ids.length
  }

  function receive(event) {
    let frame
    try { frame = JSON.parse(event.data) } catch { return }
    if (frame?.type === 'rpc_ready' || frame?.type === 'rpc_result' || frame?.type === 'rpc_unavailable') {
      receiveRpc(frame)
      return
    }
    const group = groups.get(frame?.group)
    if (!group || !currentFrame(group, frame)) return
    if (frame.type === 'reset' || frame.type === 'disabled' || frame.type === 'revoked') {
      remove(group, frame.type)
      return
    }
    if (frame.type === 'ready') {
      if (isChatCursor(frame.cursor) && frame.cursor === group.readyCursor) return
      if (frame.cursor !== group.receivedCursor) { remove(group, 'reset'); return }
      group.readyCursor = frame.cursor
    } else if (frame.type === 'batch' || frame.type === 'notify') {
      if (isChatCursor(frame.cursor) && frame.cursor <= group.receivedCursor) return
      const payload = frame.type === 'notify' ? validNotify(frame, group) : Array.isArray(frame.items) && Array.isArray(frame.changed)
      if (frame.from !== group.receivedCursor || !isChatCursor(frame.cursor) || !payload) { remove(group, 'reset'); return }
      group.receivedCursor = frame.cursor
    } else return
    if (group.pending) {
      if (group.frames.length >= MAX_PENDING_FRAMES) remove(group, 'fallback')
      else group.frames.push(frame)
    } else {
      deliver(group, frame)
    }
  }

  function connect() {
    syncUser()
    if ((!groups.size && !rpcs.size) || socket || retryTimer || paused || sessionBlocked || navigator.onLine === false || typeof WebSocket !== 'function') return
    const url = new URL('/api/chat/ws', location.href)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    let connection
    try { connection = new WebSocket(url) } catch { close(); retry(); return }
    socket = connection
    openTimer = setTimeout(disconnected, 10000)
    connection.addEventListener('open', () => {
      if (socket !== connection) return
      if (user !== getUser()) { syncUser(); return }
      clearTimeout(openTimer)
      rpcReadyTimer = setTimeout(() => {
        if (user !== getUser()) syncUser()
        else setRpcSupport(false)
      }, RPC_READY_TIMEOUT)
      for (const group of groups.values()) {
        if (socket !== connection) break
        subscribe(group)
      }
    })
    connection.addEventListener('message', (event) => {
      if (socket !== connection) return
      if (user !== getUser()) { syncUser(); return }
      receive(event)
    })
    connection.addEventListener('close', () => { if (socket === connection) disconnected() })
  }

  function syncUser() {
    const current = getUser()
    if (user === current) return
    close()
    groups.clear()
    clearTimeout(retryTimer)
    retryTimer = null
    attempts = 0
    user = current
    sessionBlocked = false
  }

  function isSessionBlocked() {
    syncUser()
    return sessionBlocked
  }

  function watch(id, cursor, mode, generation, listener) {
    if (typeof WebSocket !== 'function' || !isChatCursor(cursor)) return
    if (isSessionBlocked() || !user) return
    clearTimeout(idleTimer)
    idleTimer = null
    let group = groups.get(id)
    if (group && (group.mode !== mode || group.generation !== generation)) {
      remove(group, 'reset')
      group = null
    }
    if (!group) {
      group = { id, cursor, mode, generation, members: new Set(), frames: [], subscription: 0, ready: false }
      groups.set(id, group)
    }
    const member = { cursor, listener }
    group.members.add(member)
    const rewind = cursor < group.cursor
    if (rewind) group.cursor = cursor
    if (socket?.readyState === WebSocket.OPEN) {
      // 新面板的首屏可能较早。共享订阅从它的游标补拉，其他面板跳过已消费的帧。
      if (rewind || !group.subscription) subscribe(group)
      else if (group.ready) queueMicrotask(() => { if (group.ready && group.members.has(member)) listener.ready(group.now) })
    } else connect()
    return () => {
      if (groups.get(id) !== group) return
      group.members.delete(member)
      if (!group.members.size) remove(group)
    }
  }

  return {
    watch,
    request,
    syncUser,
    isSessionBlocked,
    pause() { paused = true; disconnected() },
    resume({ reconnect = false } = {}) {
      syncUser()
      // 回到前台后重订阅。旧连接即使仍显示在线，也先让面板恢复 HTTP 补拉。
      if (reconnect && socket && socket.readyState !== WebSocket.CONNECTING) disconnected(false)
      paused = false
      clearTimeout(retryTimer)
      retryTimer = null
      connect()
    },
  }
}
