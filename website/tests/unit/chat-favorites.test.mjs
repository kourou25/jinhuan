import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chatFixture } from './chat-source-fixture.mjs'

test('收藏全文按需读取，不发送消息，不准备附件，保留账号和匿名群历史边界', async t => {
  const { db, message, request, now } = chatFixture(t)
  const body = '开头\n' + '一行文字'.repeat(250) + '\n结尾'
  const id = message(1, body)
  const media = 'favorites/' + id + '/media'
  const save = 'messages/' + id + '/favorite'
  const counts = () => db.prepare('SELECT (SELECT count(*) FROM chat_messages) AS msgs, (SELECT count(*) FROM uploads) AS uploads').get()
  const before = counts()
  assert.equal((await request(save, 30, {})).status, 200)
  assert.equal((await request(media, 10)).status, 404)
  assert.equal((await request(save, 10, {})).status, 200)
  assert.equal((await request('favorites')).data.items[0].body.length, 500)
  const detail = await request(media)
  assert.equal(detail.data.body, body)
  assert.deepEqual(detail.data.media, [])
  assert.match(detail.headers.get('cache-control'), /no-store/)
  assert.deepEqual(counts(), before)

  db.exec('UPDATE chat_members SET full_history_read=1 WHERE user_id=30')
  db.prepare('UPDATE chat_messages SET created_at=? WHERE id=?').run(now - 90000, id)
  assert.deepEqual((await request('favorites')).data.items, [{ id, unavailable: true }])
  assert.equal((await request(media)).status, 404)
  assert.equal((await request(save, 30, {})).status, 404)
  assert.equal((await request('favorites/' + id + '/prepare', 30, { nonce: randomUUID() })).status, 404)
  assert.equal((await request(media, 10)).data.body, body)
  const older = message(8, body, 90000)
  assert.equal((await request('messages/' + older + '/favorite', 30, {})).status, 200)
  assert.equal((await request('favorites/' + older + '/media')).data.body, body)
  db.prepare('INSERT INTO chat_bans(group_id,user_id,created_at) VALUES(8,30,?)').run(now)
  assert.equal((await request('favorites/' + older + '/media')).status, 404)
})

test('修改收藏附件配文仍重写匿名引用，发送前重新检查来源和可见期限', async t => {
  const { db, env, message, request, now } = chatFixture(t)
  let copies = 0
  env.BUCKET = {
    async get() { return { body: new Blob(['test']).stream(), etag: 'test', size: 4, httpMetadata: { contentType: 'image/png' } } },
    async head() { return null },
    async put(_key, stream) { await new Response(stream).arrayBuffer(); copies++ },
  }
  const id = message(1, '原配文', 60, 'c/fixture.png')
  const body = '[quote="Fixture20, msg:' + id + '"]\n引用\n[/quote]\n新配文'
  async function prepare(uid) {
    const nonce = randomUUID()
    const result = await request('favorites/' + id + '/prepare', uid, { nonce })
    assert.equal(result.status, 200)
    return { body, command_id: nonce, media: result.data.media, favorite: { ...result.data.favorite, editedCaption: true } }
  }
  for (const uid of [10, 30]) assert.equal((await request('messages/' + id + '/favorite', uid, {})).status, 200)
  assert.equal((await request('favorites/' + id + '/media', 10)).data.media.length, 1)
  assert.equal(copies, 0)
  const plain = await request('groups/1/messages', 10, { body, command_id: randomUUID() })
  const edited = await request('groups/1/messages', 10, await prepare(10))
  assert.equal(plain.status, 200)
  assert.equal(edited.status, 200)
  assert.equal(copies, 1)
  const stored = db.prepare('SELECT body,image_key FROM chat_messages WHERE id=?').get(edited.data.message.id)
  assert.ok(stored.image_key)
  assert.match(stored.body, /新配文$/)
  assert.doesNotMatch(stored.body, /Fixture20/)
  assert.equal(stored.body, plain.data.message.body)
  const reader = (await request('groups/1/messages')).data.items.find(m => m.id === edited.data.message.id)
  assert.equal(reader.body, stored.body)

  const pending = await prepare(30)
  db.prepare('UPDATE chat_messages SET created_at=? WHERE id=?').run(now - 90000, id)
  assert.equal((await request('groups/8/messages', 30, pending)).status, 404)
  db.prepare('UPDATE chat_messages SET created_at=?, body=? WHERE id=?').run(now - 60, '已编辑', id)
  assert.equal((await request('groups/8/messages', 30, pending)).status, 409)
  db.prepare('UPDATE chat_messages SET deleted=1 WHERE id=?').run(id)
  assert.equal((await request('groups/8/messages', 30, pending)).status, 404)
})
