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
  const migration = readFileSync(join(site,'migrations/0223_autumn_access.sql'),'utf8').trim()
  const schema = readFileSync(join(site,'schema.sql'),'utf8').trimEnd()
  assert.ok(schema.endsWith(migration))
  db.exec(schema.slice(0,-migration.length))
  const user = session(101), member = session(102), newbie = session(103, 'unixepoch()-60'), outsider = session(104)
  db.exec('UPDATE users SET is_admin=1 WHERE id=104')
  db.exec("INSERT INTO chat_groups(id,name,created_at) VALUES (7,'天上人间',unixepoch()),(8,'其他群',unixepoch()); INSERT INTO chat_members(group_id,user_id,joined_at) VALUES (7,101,unixepoch()),(7,102,unixepoch()),(8,102,unixepoch()),(8,104,unixepoch());")
  const old = seed([summer], {image:'/img/old-preview.png', gallery:[{u:'/img/old-preview.png',o:'/img/old-original.png'}]})
  db.exec(migration)
  assert.deepEqual(db.prepare('SELECT asset,original_only FROM autumn_private_assets WHERE meme_id=? ORDER BY asset').all(old).map(x=>[x.asset,x.original_only]),[
    ['/img/old-original.png',1],['/img/old-preview.png',0]
  ])
  db.prepare('DELETE FROM memes WHERE id=?').run(old)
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
  const preview = { 'sec-fetch-dest': 'image', 'sec-fetch-site': 'same-origin' }
  const request = (path, cookie, headers = {}, method = 'GET') => fetch(origin + path, {
    method, headers: { ...(cookie ? { cookie } : {}), ...headers }
  })
  const afterGuard = async (path, cookie, expected, headers = {}) => {
    const res = await request(path, cookie, headers)
    assert.equal(res.status, expected, path)
    assert.match(res.headers.get('cache-control'), /private.*no-store/)
    return res
  }
  assert.equal(meme.autumn_view_only, true)
  for (const cookie of [null, outsider]) {
    for (const path of [`/memes/${posted}`, `/memes/${posted}/comments`, `/memes/${text}`]) await api(path, cookie, {status:404})
    assert.ok(!(await api('/memes?nsfw=show', cookie)).items.some(p => [posted, mixed, clip, text].includes(p.id)))
    assert.ok(!(await api('/days?first=1', cookie)).days.some(d=>d.latest.id===posted))
    if(cookie) assert.ok(!(await api('/series', cookie)).series.some(x=>x.name==='测试图集'))
    assert.ok(!(await api('/tags', cookie)).tags.some(t=>[autumn,summer].includes(t.tag)))
    await afterGuard(meme.image, cookie, 404, preview)
    assert.doesNotMatch(await request(`/m/${posted}`, cookie).then(r=>r.text()), /实际通过发帖接口发布/)
  }
  await api('/autumn/home', outsider, {status:403})
  await api('/autumn/leap/posts', outsider, {status:403})
  assert.equal((await api('/me', outsider)).user.autumn_access,false)
  assert.equal((await api('/me', user)).user.autumn_access,true)
  const img = await afterGuard(meme.image, user, 200, preview)
  assert.match(img.headers.get('content-type'), /image\/png/)
  assert.equal(img.headers.get('content-disposition'), 'inline')
  assert.ok((await img.arrayBuffer()).byteLength)
  await afterGuard(meme.image, user, 404, {'sec-fetch-dest':'document','sec-fetch-site':'same-origin'})
  await afterGuard(meme.image, user, 404, {...preview,'sec-fetch-site':'cross-site'})
  await afterGuard(meme.image+'?download=1', user, 404, preview)
  const original = meme.image.replace(/\.png$/, '-original.png')
  const originalGallery = JSON.stringify([{u:meme.image,o:original}])
  db.prepare('UPDATE memes SET gallery=? WHERE id=?').run(originalGallery, posted)
  assert.equal(db.prepare('SELECT original_only FROM autumn_private_assets WHERE asset=?').get(original).original_only,1)
  assert.equal((await api(`/memes/${posted}`,user)).meme.images[0].o,undefined)
  await afterGuard(original, user, 404, preview)
  const boardFile = new FormData()
  boardFile.set('file',new Blob([png],{type:'image/png'}),'board.png')
  const boardAsset = await api('/autumn/leap/uploads',user,{method:'POST',body:boardFile})
  const board = await api('/autumn/leap/posts',user,{method:'POST',body:{request_id:'e3a7840e-f8d2-4742-ae5d-7ec195946501',title:'仅群内',body:'板块测试', category:'life',media:[{key:boardAsset.key}],autumn_tag_ids:['4i']}})
  const boardImage = (await api('/autumn/leap/posts/'+board.pid,user)).post.media[0].u
  await afterGuard(boardImage, user, 200, preview)
  await afterGuard(boardImage, user, 404)
  await afterGuard(boardImage, user, 404, {...preview,'sec-fetch-dest':'empty'})
  await api('/autumn/leap/posts/'+board.pid,outsider,{status:403})
  assert.equal((await request(boardImage,outsider,preview)).status,403)
  db.exec('INSERT INTO chat_bans(group_id,user_id,created_at) VALUES(7,101,unixepoch())')
  await api(`/memes/${posted}`,user,{status:404})
  await afterGuard(meme.image,user,404,preview)
  db.exec('DELETE FROM chat_bans WHERE group_id=7 AND user_id=101; DELETE FROM chat_members WHERE group_id=7 AND user_id=101')
  await api(`/memes/${posted}`,user,{status:404})
  await afterGuard(meme.image,user,404,preview)
  db.exec('INSERT INTO chat_members(group_id,user_id,joined_at) VALUES(7,101,unixepoch())')
  await afterGuard(meme.image,user,200,preview)
  assert.equal((await request(meme.image,null,{},'HEAD')).status,404)
  assert.equal((await request(`/api/memes/%30${posted}/comments`,outsider)).status,404)
  const all = (await api('/autumn/tagged', user)).items
  assert.deepEqual(all.map(p => p.id), [posted, mixed])
  assert.equal(all[1].image, '/img/still.png')
  assert.deepEqual(new Set(all[1].tags), new Set([autumn, summer]))
  assert.ok((await api('/autumn/tagged', member)).items.some(p => p.id === restricted))
  assert.ok(all.every(p => ![ordinary, clip, text, hidden, restricted].includes(p.id)))
  assert.deepEqual((await api('/autumn/tagged?tag='+encodeURIComponent(summer), user)).items.map(p => p.id), [mixed])
  await api(`/memes/${posted}`, user, { method: 'PATCH', body: { tags: '梗图' } })
  assert.equal((await api(`/memes/${posted}`, user)).meme.autumn_mask, false)
  assert.equal((await request(meme.image, null)).status,200)
  assert.equal((await api(`/memes/${posted}`,outsider)).meme.autumn_view_only,false)
  db.prepare('INSERT INTO meme_tags(meme_id,tag) VALUES (?,?),(?,?)').run(posted,autumn,posted,summer)
  await afterGuard(meme.image,null,404,preview)
  db.prepare('DELETE FROM meme_tags WHERE meme_id=? AND tag=?').run(posted,autumn)
  await afterGuard(meme.image,null,404,preview)
  db.prepare('DELETE FROM meme_tags WHERE meme_id=? AND tag=?').run(posted,summer)
  assert.deepEqual((await api('/autumn/tagged', user)).items.map(p => p.id), [mixed])

  const ids = Array.from({ length: 27 }, () => seed([summer])).reverse()
  const first = await api('/autumn/tagged', user)
  assert.deepEqual(first.items.map(p => p.id), ids.slice(0, 24))
  const second = await api('/autumn/tagged?before=' + first.next, user)
  assert.deepEqual(second.items.map(p => p.id), [...ids.slice(24), mixed])
  assert.equal(second.next, null)
  console.log('Autumn image tags: posting, masking, cover selection, tag edits, pagination, live membership, media and download controls passed.')
} catch (error) {
  console.error(logs)
  throw error
} finally {
  if (child && child.exitCode === null && child.signalCode === null) { const done = once(child, 'exit'); child.kill('SIGTERM'); await done }
  db.close()
  rmSync(root, { recursive: true, force: true })
}
