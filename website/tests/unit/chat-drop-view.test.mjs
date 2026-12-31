import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatFixture } from './chat-source-fixture.mjs'
import { dropLinks, isDropFilePath, webPreviewLink, webPreviewLinks } from '../../public/social-links.js'

const A = 'fixtureOne', B = 'fixtureTwo'
const link = file => 'https://drop.lafi.sh/f/' + file
const route = (id, file, index = 0) => 'messages/' + id + '/preview/drop?index=' + index + '&file=' + file

test('寄存柜文件只在主动点击时预览，标点和异常路径不会触发网页摘要', () => {
  for (const suffix of ['', ';', '。', '?name=note.pdf', '#page=2']) {
    const body = link(A) + suffix
    assert.deepEqual(dropLinks(body).map(s => s.id), [A])
    assert.deepEqual(webPreviewLinks(body), [])
  }
  for (const input of [link(A) + '/extra', link(A) + '.png', 'http://drop.lafi.sh/f/' + A, 'https://drop.lafi.sh./f/' + A]) {
    assert.equal(isDropFilePath(new URL(input)), true)
    assert.equal(webPreviewLink(input), null)
    assert.deepEqual(dropLinks(input), [])
  }
  assert.equal(isDropFilePath(new URL('https://images.example/f/' + A + '.png')), false)
  const shared = 'https://drop.lafi.sh/s/' + B
  assert.deepEqual(webPreviewLinks(link(A) + ' ' + shared).map(s => s.url), [shared])
})

async function setup(t) {
  const fixture = chatFixture(t)
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  fixture.env.OAUTH_SIGNING_KEY = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey))
  return { ...fixture, publicKey: pair.publicKey }
}

test('寄存柜只为当前消息中选定的文件签发凭证，预检不签发', async t => {
  const { db, request, message, publicKey, origin } = await setup(t)
  const id = message(8, link(A) + ' ' + link(B))
  const check = await request(route(id, B, 1) + '&check=1')
  assert.equal(check.status, 200)
  assert.deepEqual(Object.keys(check.data), ['file'])
  assert.equal(check.data.file, B)
  assert.match(check.headers.get('cache-control'), /no-store/)
  assert.equal((await request('messages/' + id + '/preview/drop?index=0')).status, 400)
  assert.equal((await request(route(id, B, 0))).status, 409)
  assert.equal((await request(route(id, B, 2))).status, 400)
  const ticket = await request(route(id, B, 1))
  assert.equal(ticket.status, 200)
  assert.equal(ticket.data.file, B)
  assert.match(ticket.headers.get('cache-control'), /no-store/)
  const [head, payload, signature] = ticket.data.token.split('.')
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey,
    Buffer.from(signature, 'base64url'), new TextEncoder().encode(head + '.' + payload)))
  const claims = JSON.parse(Buffer.from(payload, 'base64url'))
  assert.equal(claims.iss, origin)
  assert.equal(claims.aud, 'https://drop.lafi.sh/embed')
  assert.equal(claims.use, 'drop_view')
  assert.equal(claims.file, B)
  assert.equal(claims.exp - claims.iat, 300)
  db.prepare('UPDATE chat_messages SET body=? WHERE id=?').run(link(B), id)
  const stale = await request(route(id, A))
  assert.equal(stale.status, 409)
  assert.equal(stale.data.token, undefined)
  assert.equal((await request(route(id, B))).status, 200)
})

test('寄存柜每次核对匿名期限、成员资格、封禁、消息撤回和群预览范围', async t => {
  const { db, env, request, message, now } = await setup(t)
  const id = message(1, link(A))
  const url = route(id, A)
  assert.equal((await request(url, 40)).status, 404)
  assert.equal((await request(url, 0)).data.token, undefined)
  assert.equal((await request(url + '&check=1')).status, 200)
  db.exec('UPDATE chat_members SET full_history_read=1 WHERE group_id=1 AND user_id=30')
  db.prepare('UPDATE chat_messages SET created_at=? WHERE id=?').run(now - 90000, id)
  assert.equal((await request(url)).status, 404)
  assert.equal((await request(url + '&check=1')).status, 404)
  assert.equal((await request(url, 10)).status, 200)
  const normal = message(8, link(A), 90000)
  const source = route(normal, A)
  assert.equal((await request(source)).status, 200)
  db.prepare('INSERT INTO chat_bans(group_id,user_id,created_at) VALUES(8,30,?)').run(now)
  assert.equal((await request(source)).status, 404)
  db.exec('DELETE FROM chat_bans WHERE group_id=8 AND user_id=30')
  db.prepare('UPDATE chat_messages SET deleted=1 WHERE id=?').run(normal)
  assert.equal((await request(source)).status, 404)
  const active = route(message(8, link(A)), A)
  env.OAUTH_SIGNING_KEY = ''
  assert.equal((await request(active)).status, 503)
  db.prepare("INSERT INTO chat_group_policy(group_id,kind,updated_at) VALUES(8,'abyss',?)").run(now)
  assert.equal((await request(active + '&check=1')).status, 404)
})
