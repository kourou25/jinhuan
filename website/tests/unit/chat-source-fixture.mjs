import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { D1Database } from '../../server/d1.mjs'
import { initializeChatRealtimeTestDb } from '../../scripts/chat-realtime-test-db.mjs'

// 走实际 Worker（包括旧入口、登录和消息投影），所有账号和消息只存在于内存。
const { outputFiles } = await build({
  stdin: { resolveDir: fileURLToPath(new URL('../../', import.meta.url)), contents: `
    export { default } from './src/worker'
    export { getChatRealtimeAccess } from './src/services/chat-realtime-access'
    export { hydrateChatRealtimeBatch, projectChatRealtimeBatch } from './src/services/chat-realtime-projection'
  ` },
  bundle: true, write: false, platform: 'node', format: 'esm', target: 'node24',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(" + JSON.stringify(import.meta.url) + ');' },
  footer: { js: '//# sourceURL=chat-source-test-worker.mjs' },
})
const { default: worker, getChatRealtimeAccess, hydrateChatRealtimeBatch, projectChatRealtimeBatch } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

export function chatFixture(t, through) {
  const DB = new D1Database(':memory:'), db = DB.sqlite
  t.after(() => DB.close())
  initializeChatRealtimeTestDb(db, through)
  const now = Math.floor(Date.now() / 1000), origin = 'https://community.test'
  const env = { DB, MINIAPP_DB: DB, ADMIN_USER_IDS: '10' }, sessions = new Map()
  for (const id of [10, 20, 30, 40]) {
    const sid = randomUUID() + randomUUID()
    sessions.set(id, sid)
    db.prepare('INSERT INTO users(id,username,name,created_at,updated_at,main_activated_at) VALUES(?,?,?,?,?,?)')
      .run(id, 'user' + id, 'Fixture' + id, now - 90 * 86400, now, now - 20 * 86400)
    db.prepare('INSERT INTO sessions(id,user_id,expires_at,created_at,seen_at) VALUES(?,?,?,?,?)')
      .run(createHash('sha256').update(sid).digest('hex'), id, now + 3600, now, now)
  }
  for (const gid of [1, 8]) {
    db.prepare('INSERT OR IGNORE INTO chat_groups(id,name,created_at) VALUES(?,?,?)').run(gid, 'Test ' + gid, now - 30 * 86400)
    for (const uid of [10, 20, 30]) db.prepare('INSERT INTO chat_members(group_id,user_id,joined_at) VALUES(?,?,?)')
      .run(gid, uid, now - 10 * 86400)
  }
  db.prepare('INSERT INTO anon_members(group_id,user_id,anon,changed_at) VALUES(1,20,1,?)').run(now - 5 * 86400)
  function message(group, body, age = 60, image = null) {
    return Number(db.prepare('INSERT INTO chat_messages(group_id,user_id,body,image_key,created_at,updated_at) VALUES(?,20,?,?,?,?)')
      .run(group, body, image, now - age, now - age).lastInsertRowid)
  }
  async function request(path, uid = 30, body, method = body === undefined ? 'GET' : 'POST') {
    const form = body instanceof FormData
    const headers = new Headers({ origin })
    if (!form) headers.set('content-type', 'application/json')
    if (uid) headers.set('cookie', 'sid=' + sessions.get(uid))
    const tasks = []
    const res = await worker.fetch(new Request(origin + '/api/chat/' + path, {
      method, headers, body: form ? body : JSON.stringify(body),
    }), env, { waitUntil: p => tasks.push(p), passThroughOnException() {} })
    await Promise.all(tasks)
    const data = res.headers.get('content-type')?.includes('application/json') ? await res.json() : { error: await res.text() }
    return { status: res.status, data, headers: res.headers }
  }
  async function projected(group, id, uid = 30, kind = 'create') {
    const auth = { userId: uid, sessionId: createHash('sha256').update(sessions.get(uid)).digest('hex'), host: new URL(origin).host }
    const live = { ...env, CHAT_REALTIME: { groups: new Set([group]) } }
    const access = await getChatRealtimeAccess(auth, group, live)
    if (!access) return null
    const batch = await hydrateChatRealtimeBatch(live, group, [id])
    const event = { group_id: group, message_id: id, kind, seq: 1 }
    const view = await projectChatRealtimeBatch(auth, access, group, batch, [event], live)
    return (kind === 'create' ? view.items : view.changed)?.[0]
  }
  return { db, env, message, request, projected, now, origin }
}
