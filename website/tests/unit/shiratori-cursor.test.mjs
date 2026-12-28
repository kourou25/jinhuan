import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { build } from 'esbuild'
import { D1Database } from '../../server/d1.mjs'

const origin = 'https://jh.test'
const db = new D1Database(':memory:')
const env = { DB: db, MINIAPP_DB: db, ADMIN_USER_IDS: '1' }
const sid = (id) => 'cursor-' + id + '-' + 'x'.repeat(40)
let worker

before(async () => {
  const { outputFiles } = await build({
    entryPoints: ['src/worker.ts'], bundle: true, write: false, platform: 'node', format: 'esm', target: 'node24',
    footer: { js: '//# sourceURL=shiratori-worker.mjs' },
    banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(${JSON.stringify(import.meta.url)});` }
  })
  worker = (await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))).default
  db.sqlite.exec(readFileSync('schema.sql', 'utf8'))
  // 个人资料的身份展示中间件会查询临时昵称。
  for (const file of readdirSync('migrations').filter(f => f >= '0261' && f < '0273' && f.endsWith('.sql')).sort()) {
    db.sqlite.exec(readFileSync('migrations/' + file, 'utf8'))
  }
  const now = Math.floor(Date.now() / 1000)
  for (const id of [2, 3]) {
    db.sqlite.prepare('INSERT INTO users(id, username, created_at, updated_at) VALUES(?,?,?,?)').run(id, 'bird' + id, now - 90 * 86400, now)
    const hash = createHash('sha256').update(sid(id)).digest('hex')
    db.sqlite.prepare('INSERT INTO sessions(id, user_id, expires_at, created_at, seen_at) VALUES(?,?,?,?,?)').run(hash, id, now + 3600, now, now)
  }
})
beforeEach(() => db.sqlite.exec('UPDATE users SET deco = NULL'))
after(() => db.close())

async function api(path, id, body, status = 200) {
  const headers = new Headers({ origin, 'content-type': 'application/json' })
  if (id) headers.set('cookie', 'sid=' + sid(id))
  const req = new Request(origin + path, { method: body ? 'PATCH' : 'GET', headers, body: JSON.stringify(body) })
  const pending = []
  const res = await worker.fetch(req, env, { waitUntil: p => pending.push(p), passThroughOnException() {} })
  await Promise.all(pending)
  const text = await res.text()
  assert.equal(res.status, status, text.slice(0, 200))
  return JSON.parse(text)
}
const me = async (id = 2) => (await api('/api/me', id)).user
const patch = (body, status) => api('/api/me/profile', 2, body, status)
const stored = () => JSON.parse(db.sqlite.prepare('SELECT deco FROM users WHERE id=2').get().deco)

test('白鸟鼠标默认开启，关掉后跨请求生效，重新开启移除私有标记', async () => {
  assert.equal((await me()).shiratori_cursor, true)
  assert.equal((await patch({ shiratori_cursor: false })).shiratori_cursor, false)
  assert.equal((await me()).shiratori_cursor, false)
  assert.deepEqual(stored(), { cursor_off: 1 })
  assert.equal((await patch({ shiratori_cursor: true })).shiratori_cursor, true)
  assert.equal((await me()).shiratori_cursor, true)
  assert.deepEqual(stored(), {})
})

test('装扮、随机装扮和鼠标开关可分别保存、重置，也能一次提交', async () => {
  const deco = { t: '白鸟', community: { frame: 'bird-frame' } }
  const random = { daily: true, kinds: { frame: ['bird-frame'] } }
  const saved = await patch({ deco, deco_random: random, shiratori_cursor: false })
  assert.deepEqual(saved.deco, deco)
  assert.deepEqual(saved.deco_random, random)
  assert.equal(saved.shiratori_cursor, false)
  await patch({ shiratori_cursor: true })
  assert.deepEqual(stored(), { ...deco, rnd: random })
  await patch({ shiratori_cursor: false })
  assert.deepEqual(stored(), { ...deco, rnd: random, cursor_off: 1 })
  await patch({ deco: { t: '换装', cursor_off: 0, rnd: null } })
  assert.deepEqual(stored(), { t: '换装', rnd: random, cursor_off: 1 })
  await patch({ deco: null })
  assert.deepEqual(stored(), { rnd: random, cursor_off: 1 })
  await patch({ deco_random: null })
  assert.deepEqual(stored(), { cursor_off: 1 })
  await patch({ deco_random: random })
  assert.deepEqual(stored(), { rnd: random, cursor_off: 1 })
  assert.equal((await me()).shiratori_cursor, false)
  await patch({ deco, deco_random: null, shiratori_cursor: true })
  assert.deepEqual(stored(), deco)
})

test('私有偏好仅本人可见，其他账号和公开装扮互不影响', async () => {
  const deco = { t: '白鸟' }
  await patch({ deco, deco_random: { daily: true }, shiratori_cursor: false })
  assert.equal((await me(3)).shiratori_cursor, true)
  const profile = await api('/api/users/bird2', 3)
  assert.deepEqual(profile.user.deco, deco)
  assert.doesNotMatch(JSON.stringify(profile), /shiratori_cursor|cursor_off|deco_random|"rnd"/)
  await api('/api/me/profile', 3, { deco: { cursor_off: 1 } })
  assert.equal((await me(3)).shiratori_cursor, true)
  assert.equal((await me()).shiratori_cursor, false)
})

test('拒绝未登录和非布尔值，非法修改不会覆盖原有资料', async () => {
  // 私有站的访问中间件对未登录的资料写入统一返回 503。
  await api('/api/me/profile', null, { shiratori_cursor: false }, 503)
  await patch({ shiratori_cursor: false })
  for (const value of [null, 0, 1, 'false', [], {}]) {
    await patch({ shiratori_cursor: value, deco: { t: '错误' } }, 400)
  }
  assert.deepEqual(stored(), { cursor_off: 1 })
})

test('多处同时更新不同设置时保留其他字段', async () => {
  const random = { daily: true, kinds: { badge: [] } }
  await Promise.all([
    patch({ shiratori_cursor: false }),
    patch({ deco_random: random }),
    patch({ deco: { t: '白鸟' } })
  ])
  assert.deepEqual(stored(), { t: '白鸟', rnd: random, cursor_off: 1 })
})

test('旧装扮记录不是有效对象时仍可读写开关', async () => {
  for (const raw of ['旧数据', 'null', '[]']) {
    db.sqlite.prepare('UPDATE users SET deco=? WHERE id=2').run(raw)
    assert.equal((await me()).shiratori_cursor, true)
    assert.equal((await patch({ shiratori_cursor: false })).shiratori_cursor, false)
    assert.deepEqual(stored(), { cursor_off: 1 })
  }
})
