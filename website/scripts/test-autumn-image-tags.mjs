// Run after npm run build:server. Uses an isolated SQLite database and object store.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const site = fileURLToPath(new URL('../', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'autumn-tags-'))
const listener = createServer().listen(0, '127.0.0.1')
await once(listener, 'listening')
const port = listener.address().port, origin = `http://127.0.0.1:${port}`
await new Promise(resolve => listener.close(resolve))
mkdirSync(join(root, 'data/db'), { recursive: true })
mkdirSync(join(root, 'config'))
writeFileSync(join(root, 'config/.env'), 'RATE_LIMIT=off\nMAIN_ACTIVATION=off\n', { mode: 0o600 })
const db = new DatabaseSync(join(root, 'data/db/meme-hall.sqlite'))
const autumn = '死如秋叶', summer = '生如夏花'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZioAAAAASUVORK5CYII=', 'base64')
let child, logs = ''

function session(id, created = 'unixepoch()-86400*90') {
  const sid = `autumn-tags-fixture-${id}`
  db.prepare(`INSERT INTO users(id,username,trust_level,created_at,updated_at) VALUES (?,?,2,${created},unixepoch())`).run(id, `fixture-${id}`)
  db.prepare('INSERT INTO sessions(id,user_id,expires_at) VALUES (?,?,unixepoch()+3600)').run(createHash('sha256').update(sid).digest('hex'), id)
  return `sid=${sid}`
}
async function api(path, cookie, { status = 200, method = 'GET', body } = {}) {
  const headers = { origin, ...(cookie ? { cookie } : {}) }
  if (body && !(body instanceof FormData)) { headers['content-type'] = 'application/json'; body = JSON.stringify(body) }
  const res = await fetch(origin + '/api' + path, { method, headers, body })
  const data = await res.json()
  assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(data)}`)
  if (path.startsWith('/autumn/') && status === 200) assert.match(res.headers.get('cache-control'), /private.*no-store/)
  return data
}
function seed(tags, { hidden = 0, kind = 'image', image = '/img/sample.png', gallery = null, series = null } = {}) {
  const id = Number(db.prepare(`INSERT INTO memes(title,kind,hidden,image_url,gallery,series,author_id,created_at)
    VALUES ('fixture',?,?,?,?,?,101,unixepoch())`).run(kind, hidden, image, gallery && JSON.stringify(gallery), series).lastInsertRowid)
  for (const tag of tags) db.prepare('INSERT INTO meme_tags(meme_id,tag) VALUES (?,?)').run(id, tag)
  return id
}

try {
  db.exec(readFileSync(join(site, 'schema.sql'), 'utf8'))
  const user = session(101), member = session(102), newbie = session(103, 'unixepoch()-60')
  db.exec("INSERT INTO chat_groups(id,name,created_at) VALUES (8,'fixture',unixepoch()); INSERT INTO chat_members(group_id,user_id,joined_at) VALUES (8,102,unixepoch());")
  child = spawn(process.execPath, ['server/main.mjs'], { cwd: site, stdio: ['ignore','pipe','pipe'],
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), MEME_ROOT: root, CLIENT_DIR: join(site, 'public'), DISABLE_CRON: '1' } })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', part => { logs = (logs + part).slice(-8000) })
  let ready = false
  for (let i = 0; i < 100 && child.exitCode === null; i++) {
    if (await fetch(origin + '/api/me').then(r => r.ok).catch(() => false)) { ready = true; break }
    await delay(50)
  }
  assert.ok(ready, 'local server did not start')
  assert.ok((await api('/autumn/home', user)).boards.some(([key]) => key === 'tagged'))
  await api('/autumn/tagged', null, { status: 401 })
  await api('/autumn/tagged', newbie, { status: 403 })
  await api('/autumn/tagged?tag=bogus', user, { status: 400 })

  const ordinary = seed(['梗图'])
  const clip = seed([summer], { image: '/img/video-poster.png', gallery: [{ u: '/img/video-poster.png', k: 'v', v: '/img/video.mp4' }] })
  const text = seed([autumn], { kind: 'text', image: null })
  const hidden = seed([summer], { hidden: 1 })
  const restricted = seed([autumn, '！xx'])
  const mixed = seed([autumn, summer], { gallery: [{ u: '/img/video-poster.png', k: 'v' }, { u: '/img/still.png' }], series: '测试图集' })
  const form = new FormData()
  form.set('file', new Blob([png], { type: 'image/png' }), 'fixture.png')
  form.set('tags', autumn)
  form.set('title', '实际通过发帖接口发布')
  const { id: posted } = await api('/memes', user, { method: 'POST', body: form })
  const { meme } = await api(`/memes/${posted}`, user)
  assert.equal(meme.autumn_mask, true)
  assert.equal(meme.sensitive, false)
  assert.equal((await api(`/memes/${ordinary}`, user)).meme.autumn_mask, false)
  assert.ok((await api('/memes?nsfw=0&tag='+encodeURIComponent(autumn), user)).items.some(p => p.id === posted && p.autumn_mask))
  assert.equal((await api('/series', user)).series.find(s => s.name === '测试图集').covers[0].autumn_mask, true)
  const page = await fetch(origin + `/m/${posted}`, { headers: { cookie: user } }).then(r => r.text())
  assert.match(page, /og-card-1200x630\.png/)
  const all = (await api('/autumn/tagged', user)).items
  assert.deepEqual(all.map(p => p.id), [posted, mixed])
  assert.equal(all[1].image, '/img/still.png')
  assert.deepEqual(new Set(all[1].tags), new Set([autumn, summer]))
  assert.ok((await api('/autumn/tagged', member)).items.some(p => p.id === restricted))
  assert.ok(all.every(p => ![ordinary, clip, text, hidden, restricted].includes(p.id)))
  assert.deepEqual((await api('/autumn/tagged?tag='+encodeURIComponent(summer), user)).items.map(p => p.id), [mixed])
  await api(`/memes/${posted}`, user, { method: 'PATCH', body: { tags: '梗图' } })
  assert.equal((await api(`/memes/${posted}`, user)).meme.autumn_mask, false)
  assert.deepEqual((await api('/autumn/tagged', user)).items.map(p => p.id), [mixed])

  const ids = Array.from({ length: 27 }, () => seed([summer])).reverse()
  const first = await api('/autumn/tagged', user)
  assert.deepEqual(first.items.map(p => p.id), ids.slice(0, 24))
  const second = await api('/autumn/tagged?before=' + first.next, user)
  assert.deepEqual(second.items.map(p => p.id), [...ids.slice(24), mixed])
  assert.equal(second.next, null)
  console.log('Autumn image tags: posting, masking, cover selection, tag edits, pagination and access checks passed.')
} catch (error) {
  console.error(logs)
  throw error
} finally {
  if (child && child.exitCode === null && child.signalCode === null) { const done = once(child, 'exit'); child.kill('SIGTERM'); await done }
  db.close()
  rmSync(root, { recursive: true, force: true })
}
