const groupRoute = /^\/chat\/groups\/([1-9]\d*)\/(messages|search|reads|read|mentions|realtime-messages|bot-space|members|files)(?:\/([1-9]\d*))?$/
const messageRoute = /^\/chat\/messages\/([1-9]\d*)(?:\/(replies|reactions|boosts))?$/
const isId = value => Number.isSafeInteger(value) && value > 0

export function chatRpcRoute(method, path) {
  // 路径只允许命中已知群聊接口。查询参数仍由对应 HTTP 处理器解析。
  if (typeof path !== 'string' || path.length > 4096 || /[\\#\x00-\x20\x7f]/.test(path)) return null
  const queryAt = path.indexOf('?')
  const endpoint = queryAt < 0 ? path : path.slice(0, queryAt)
  if (method === 'GET' && endpoint === '/chat/groups') return { group: null, message: null, replay: 'safe' }
  const groupMatch = groupRoute.exec(endpoint)
  if (groupMatch) {
    const [, rawId, route, message] = groupMatch
    const group = Number(rawId)
    if (!isId(group) || (message && (route !== 'messages' || !isId(Number(message))))) return null
    if (method === 'GET' && route !== 'read') {
      if (route === 'members' && (queryAt < 0 || new URLSearchParams(path.slice(queryAt + 1)).get('view') !== 'mention')) return null
      return { group, message: null, replay: 'safe' }
    }
    if (method === 'POST' && !message && (route === 'messages' || route === 'read')) {
      return { group, message: null, replay: route === 'messages' ? 'send' : 'safe' }
    }
    return null
  }
  const messageMatch = messageRoute.exec(endpoint)
  if (!messageMatch || !isId(Number(messageMatch[1]))) return null
  const [, rawId, route] = messageMatch
  const message = Number(rawId)
  if (method === 'GET' && (route === 'replies' || route === 'reactions')) {
    return { group: null, message, replay: 'safe' }
  }
  if ((!route && (method === 'PATCH' || method === 'DELETE')) ||
      (method === 'POST' && (route === 'reactions' || route === 'boosts'))) {
    return { group: null, message, replay: 'command' }
  }
  return null
}
