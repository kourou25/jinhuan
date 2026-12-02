import { WebSocket } from 'ws'
import { chatRpcRoute } from '../public/chat-rpc-routes.js'

export const MAX_RPC_REQUEST_BYTES = 32 * 1024
export const CHAT_RPC_REPLAY_ENDPOINT = '/api/chat-rpc/v1'
const MAX_PATH_BYTES = 4096
const MAX_CONNECTION_REQUESTS = 8
const MAX_ACTIVE_REQUESTS = 64
const COMMAND_ID = /^[a-zA-Z0-9_-]{16,80}$/
const COMMAND_HEADER = 'X-Jinhuan-Chat-Command'
const USER_HEADER = 'X-Jinhuan-Chat-User'
const REPLAY_HEADER = 'X-Jinhuan-Chat-Replay'
const FRAME_KEYS = new Set(['type', 'id', 'method', 'path', 'body', 'command'])
const REQUEST_HEADERS = ['cookie', 'origin', 'host', 'cf-connecting-ip', 'cf-ipcountry',
  'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'user-agent']

const routeFor = (method, path) => typeof path === 'string' && Buffer.byteLength(path) <= MAX_PATH_BYTES && chatRpcRoute(method, path)
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const hasCommand = value => typeof value === 'string' && COMMAND_ID.test(value)
const receiptSchema = db => db.prepare(`SELECT user_id,command_id,group_id,kind,request_hash,message_id,created_at
  FROM chat_realtime_commands LIMIT 0`).first()

function requestFor(source, method, path, headers, body) {
  const request = new Request(new URL('/api' + path, source.url), { method, headers, body, redirect: 'manual' })
  Object.defineProperty(request, 'cf', { value: source.cf })
  return request
}

function requestFromFrame(upgrade, { method, path, command }, body) {
  const headers = new Headers()
  for (const name of REQUEST_HEADERS) {
    const value = upgrade.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  if (body !== undefined) headers.set('content-type', 'application/json')
  if (command !== undefined) headers.set(COMMAND_HEADER, command)
  return requestFor(upgrade, method, path, headers, body)
}

async function readBody(body, maxBytes) {
  if (!body) return Buffer.alloc(0)
  const reader = body.getReader()
  const chunks = []
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks, bytes)
      bytes += value.byteLength
      if (bytes > maxBytes) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
}

export function createChatRpcReplay(env, api, dispatch) {
  const reply = (status, error, code) => Response.json({ error, code }, {
    status, headers: { [REPLAY_HEADER]: '1', 'Cache-Control': 'private, no-store' },
  })
  const invalid = () => reply(400, '群聊重放请求无效', 'chat_rpc_invalid_request')
  const sessionChanged = () => reply(401, '群聊登录状态已变化，请刷新后重试', 'chat_rpc_session_changed')

  return async (original, ctx) => {
    const url = new URL(original.url)
    if (original.headers.get('origin') !== url.origin) return reply(403, '非法来源', 'chat_rpc_invalid_origin')
    const { method } = original
    const paths = url.searchParams.getAll('path')
    const path = paths[0]
    const route = routeFor(method, path)
    const command = original.headers.get(COMMAND_HEADER)
    const expectedUser = original.headers.get(USER_HEADER)
    if (paths.length !== 1 || !route || route.replay === 'safe' || !hasCommand(command) || !expectedUser) return invalid()

    try {
      const bytes = await readBody(original.body, MAX_RPC_REQUEST_BYTES)
      if (!bytes) return reply(413, '群聊请求内容过大', 'chat_rpc_invalid_request')
      let body
      if (bytes.length) {
        if (!/^application\/json(?:;|$)/i.test(original.headers.get('content-type') ?? '')) return invalid()
        try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { return invalid() }
        if (!isRecord(body)) return invalid()
      }
      if (route.replay === 'send' && body?.command_id !== command) return invalid()
      const request = requestFor(original, method, path, original.headers, bytes.length ? bytes : undefined)
      const auth = await api.authenticateChatRealtime(request, env, ctx)
      if (!auth || String(auth.userId) !== expectedUser) return sessionChanged()
      try { await receiptSchema(env.DB) } catch {
        return reply(503, '群聊命令回执暂不可用', 'chat_rpc_receipt_unavailable')
      }

      const response = await dispatch(request, env, ctx)
      const current = await api.authenticateChatRealtime(request, env, ctx)
      if (!current || current.userId !== auth.userId || api.chatRealtimeAuthKey(current) !== api.chatRealtimeAuthKey(auth)) {
        void response.body?.cancel().catch(() => {})
        return sessionChanged()
      }
      const headers = new Headers(response.headers)
      headers.set(REPLAY_HEADER, '1')
      headers.set('Cache-Control', 'private, no-store')
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
    } catch (error) {
      console.error('群聊 HTTP 回放失败', method, error?.name)
      return reply(502, '群聊处理结果暂不可用', 'chat_rpc_result_unavailable')
    }
  }
}

export function createChatRpc(env, api, context, dispatch, maxResponseBytes, send) {
  const { DB, CHAT_REALTIME: realtime } = env
  const tasks = new Set()

  const result = (client, id, status, data) => send(client.ws, JSON.stringify({ type: 'rpc_result', id, status, data }))
  const unavailable = (client, id) => send(client.ws, JSON.stringify({ type: 'rpc_unavailable', id }))

  function oversized(client, { id, method }) {
    if (method === 'GET') result(client, id, 413, { error: '群聊响应过大', code: 'chat_rpc_response_too_large' })
    else client.ws.close(1009, '群聊响应过大')
  }

  async function matchesSession(client, request, ctx) {
    const auth = await api.authenticateChatRealtime(request, env, ctx)
    return auth?.userId === client.auth.userId && api.chatRealtimeAuthKey(auth) === client.authKey
  }

  function rejectSession(client, id) {
    // 旧会话待发送的数据仍在排队时直接丢弃，避免随关闭帧一起发送。
    if (client.ws.bufferedAmount) return client.ws.terminate()
    result(client, id, 401, { error: '请先登录', code: 'chat_rpc_session_changed' })
    client.ws.close(1008, '群聊登录状态已变化')
  }

  async function messageScope(id) {
    return DB.prepare('SELECT group_id,created_at FROM chat_messages WHERE id=?').bind(id).first()
  }

  async function groupListScope(userId) {
    // 群列表同时包含成员群摘要和离群状态。只比较当前账号能影响可见范围的字段。
    const scope = await DB.prepare(`SELECT role,is_admin,
      (SELECT json_group_array(json_array(group_id,joined_at,realtime_epoch)) FROM (
        SELECT group_id,joined_at,realtime_epoch FROM chat_members WHERE user_id=?1 ORDER BY group_id
      )) AS memberships,
      (SELECT json_group_array(json_array(group_id,kind)) FROM (
        SELECT g.id AS group_id,b.kind FROM chat_groups g CROSS JOIN chat_bans b
        ON b.group_id=g.id AND b.user_id=?1 ORDER BY g.id
      )) AS bans
      FROM users WHERE id=?1`).bind(userId).first()
    return scope ? { groupList: JSON.stringify(scope) } : { sessionChanged: true }
  }

  async function authorize(client, request, route, ctx, previous) {
    if (!await matchesSession(client, request, ctx)) return { sessionChanged: true }
    if (route.group === null && route.message === null) return groupListScope(client.auth.userId)
    for (let attempt = 0; attempt < 2; attempt++) {
      // 会话哈希可能等待线程池，只在群范围查询期间观察并发提交。
      const revision = DB.revision()
      const message = route.message === null ? null : await messageScope(route.message)
      const group = route.group ?? message?.group_id
      if (!realtime.groups.has(group) || (previous && previous.group !== group)) return null
      if (!previous) {
        const controls = await DB.prepare('SELECT disabled,shadow FROM chat_realtime_controls WHERE group_id=?').bind(group).first()
        if (controls?.disabled || controls?.shadow) return null
      }
      const access = await api.getChatRealtimeAccess(client.auth, group, env, ctx)
      if (DB.revision() !== revision) continue
      if (!access || (previous && previous.generation !== access.generation) ||
        (message && (message.created_at < access.joinedAt || route.message < access.historyFloor))) return null
      return { group, generation: access.generation }
    }
    return null
  }

  async function run(client, frame, route, request) {
    const { id } = frame
    let dispatched = false
    try {
      const ctx = context()
      const scope = await authorize(client, request, route, ctx)
      if (scope && !scope.sessionChanged && route.replay !== 'safe') await receiptSchema(DB)
      if (client.ws.readyState !== WebSocket.OPEN) return
      if (scope?.sessionChanged) return rejectSession(client, id)
      if (!scope) return unavailable(client, id)
      dispatched = true
      const response = await dispatch(request, env, ctx)
      const bytes = await readBody(response.body, maxResponseBytes)
      if (client.ws.readyState !== WebSocket.OPEN) return
      const current = await authorize(client, request, route, ctx, scope)
      if (current?.sessionChanged) return rejectSession(client, id)
      if (!current) {
        if (client.ws.bufferedAmount) return client.ws.terminate()
        return result(client, id, 403, { error: '群聊访问权限已变化，请刷新后重试' })
      }
      if (scope.groupList !== current.groupList) {
        if (client.ws.bufferedAmount) return client.ws.terminate()
        return result(client, id, 409, { error: '群聊列表权限已变化，请重新读取', code: 'chat_rpc_group_list_changed' })
      }
      if (!bytes) return oversized(client, frame)
      const data = bytes.length ? JSON.parse(bytes.toString('utf8')) : null
      const text = JSON.stringify({ type: 'rpc_result', id, status: response.status, data })
      if (Buffer.byteLength(text) > maxResponseBytes) return oversized(client, frame)
      send(client.ws, text)
    } catch (error) {
      console.error('群聊 WS 请求失败', frame.method, dispatched ? '派发后' : '派发前', error?.name)
      if (dispatched) return result(client, id, 502, { error: '群聊处理结果暂不可用', code: 'chat_rpc_result_unavailable' })
      return unavailable(client, id)
    }
  }

  return {
    start(client) {
      if (dispatch) send(client.ws, JSON.stringify({ type: 'rpc_ready', version: 1, user_id: client.auth.userId }))
    },
    receive(client, frame) {
      const { id, method, path, body, command } = frame
      if (!Number.isSafeInteger(id) || id < 1 || client.rpcInFlight.has(id)) return client.ws.close(1008, '群聊请求编号无效')
      const route = routeFor(method, path)
      const invalid = !route || Object.keys(frame).some(key => !FRAME_KEYS.has(key)) ||
        (body !== undefined && (method === 'GET' || !isRecord(body))) ||
        (route.replay === 'safe' ? command !== undefined : !hasCommand(command)) ||
        (route.replay === 'send' && body?.command_id !== command)
      if (invalid) return result(client, id, 400, { error: '群聊请求无效', code: 'chat_rpc_invalid_request' })
      if (!dispatch || client.rpcInFlight.size >= MAX_CONNECTION_REQUESTS || tasks.size >= MAX_ACTIVE_REQUESTS) return unavailable(client, id)
      let request
      try { request = requestFromFrame(client.request, frame, JSON.stringify(body)) }
      catch { return result(client, id, 400, { error: '群聊请求无效', code: 'chat_rpc_invalid_request' }) }

      client.rpcInFlight.add(id)
      const task = run(client, frame, route, request).finally(() => {
        client.rpcInFlight.delete(id)
        tasks.delete(task)
      })
      tasks.add(task)
    },
    drain: () => Promise.allSettled(tasks),
  }
}
