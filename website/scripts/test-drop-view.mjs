// `node scripts/test-drop-view.mjs`：寄存柜链接识别、查看凭证的签发和权限。
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Hono } from 'hono'
import { dropLink, dropLinks, webPreviewLinks } from '../public/social-links.js'

const A = 'abcd2345wxyz', B = 'mnpq6789efgh', f = id => 'https://drop.lafi.sh/f/' + id
assert.deepEqual(dropLink(f(A) + '?x=1#y'), { provider: 'drop', id: A, url: f(A), embedUrl: 'https://drop.lafi.sh/embed/' + A })
for (const bad of ['http://drop.lafi.sh/f/' + A, 'https://drop.lafi.sh/s/' + A, 'https://drop.lafi.sh/f/', 'https://drop.lafi.sh/f/' + A + '/x', 'https://drop.lafi.sh.evil.example/f/' + A, 'https://u:p@drop.lafi.sh/f/' + A, 'https://drop.lafi.sh:8443/f/' + A, 'x'])
  assert.equal(dropLink(bad), null, bad)
assert.deepEqual(dropLinks(`看这个 ${f(A)}，再看 ${f(A)} 和（${f(B)}）`).map(x => x.id), [A, B])
// 有了专门的卡片，就不再出普通链接摘要；公开链接照旧
assert.deepEqual(webPreviewLinks(`${f(A)} https://drop.lafi.sh/s/${B}`).map(x => x.url), ['https://drop.lafi.sh/s/' + B])

const root = fileURLToPath(new URL('../', import.meta.url))
const { outputFiles: [bundle] } = await build({ stdin: { contents: `
  export { default as worker } from './src/worker'
  export { socialPreview } from './src/routes/social-preview'
  export { jwks, verifyJwt } from './src/services/oauth-keys'
`, resolveDir: root }, bundle: true, platform: 'node', format: 'esm', write: false,
  banner: { js: `import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);` } })
const dir = await mkdtemp(join(tmpdir(), 'drop-view-test-')), file = join(dir, 'm.mjs')
await writeFile(file, bundle.contents)
const { socialPreview, jwks, verifyJwt } = await import(pathToFileURL(file).href).finally(() => rm(dir, { recursive: true, force: true }))

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
let user = { id: 101 }, message = `${f(A)} ${f(B)}`, visible = true
const env = {
  OAUTH_ISSUER: 'https://own.example/', OAUTH_SIGNING_KEY: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)),
  DB: { prepare(sql) { assert.match(sql, /JOIN chat_members[\s\S]*deleted=0[\s\S]*chat_bans/); return { bind(uid) { assert.equal(uid, user.id); return this }, async first() { return visible ? { body: message } : null } } } },
}
const app = new Hono()
app.onError((err, c) => c.json({ error: err.message }, err.status || 500))
app.use('*', async (c, next) => { if (user) c.set('user', user); await next() })
app.route('/', socialPreview)
const call = (query = '', e = env, file = A) => {
  const params = new URLSearchParams(query)
  params.set('file', file)
  return app.request('https://own.example/api/chat/messages/9/preview/drop?' + params, {}, e)
}

let res = await call(), json = await res.json()
assert.equal(res.status, 200)
assert.equal(res.headers.get('cache-control'), 'no-store')
const claims = await verifyJwt(json.token, (await jwks(env)).keys), now = Date.now() / 1000
assert.equal(claims.iss, 'https://own.example')
assert.equal(claims.aud, 'https://drop.lafi.sh/embed')
assert.equal(claims.use, 'drop_view')
assert.equal(claims.file, A)
assert.equal(claims.exp - claims.iat, 300)
assert.ok(Math.abs(claims.iat - now) < 5)
assert.match(claims.sub, /^[\w-]{24}$/)
const read = async r => verifyJwt((await r.json()).token, (await jwks(env)).keys)
assert.deepEqual(await (await call('?check=1')).json(), { file: A })
assert.equal((await call('?index=1')).status, 409)
const second = await read(await call('?index=1', env, B))
assert.equal(second.file, B)
assert.equal(second.sub, claims.sub)
user = { id: 102 }
assert.notEqual((await read(await call())).sub, claims.sub)

message = '没有链接'
assert.equal((await call()).status, 400)
message = f(A)
assert.equal((await call('?index=1')).status, 400)
visible = false
assert.equal((await call()).status, 404)
visible = true
assert.equal((await call('', { ...env, OAUTH_SIGNING_KEY: '' })).status, 503)
let last
for (let i = 0; i < 45; i++) last = await call()
assert.equal(last.status, 429)
user = null
assert.equal((await call()).status, 401)
console.log('Drop view passed: link parsing, claims, subject, message permission, quota and login checks.')
