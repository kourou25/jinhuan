import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { applyChatRealtimeTestMigrations } from '../../scripts/chat-realtime-test-db.mjs'
import { chatFixture } from './chat-source-fixture.mjs'

function metadata(message, source, style) {
  assert.ok(message)
  assert.equal(Object.hasOwn(message, 'client_source'), source !== undefined)
  assert.equal(message.client_source, source)
  assert.equal(Object.hasOwn(message, 'cli_style'), style !== undefined)
  assert.equal(message.cli_style, style)
  assert.equal(Object.hasOwn(message, 'client_tag'), false)
}

const path = group => 'groups/' + group + '/messages'
const retract = (request, id, uid = 20) => request('messages/' + id, uid, undefined, 'DELETE')
const stored = (db, id) => db.prepare('SELECT client_tag FROM chat_messages WHERE id=?').get(id).client_tag

test('旧库升级前仍能发送、撤回，0282 只迁移一次且不回填来源', async t => {
  const { db, request } = chatFixture(t, 281)
  const before = await request(path(8), 20, { body: '未标来源' })
  assert.equal(before.status, 200)
  const pending = await request(path(8), 20, { body: '尚未升级', client_source: 'cli', cli_style: 'rainbow' })
  assert.equal(pending.status, 200)
  metadata(pending.data.message)
  assert.equal((await retract(request, before.data.message.id)).status, 200)
  assert.deepEqual(applyChatRealtimeTestMigrations(db, 282), ['0282_chat_client_tag.sql'])
  assert.deepEqual(applyChatRealtimeTestMigrations(db, 282), [])
  assert.equal(stored(db, pending.data.message.id), null)
  assert.throws(() => db.prepare("UPDATE chat_messages SET client_tag='admin' WHERE id=?").run(pending.data.message.id), /CHECK/)
  const after = await request(path(8), 20, { body: '完成升级', client_source: 'web' })
  assert.equal(after.status, 200)
  metadata(after.data.message, 'web')
  assert.equal(stored(db, after.data.message.id), 'web')
  metadata((await request(path(8))).data.items.find(m => m.id === pending.data.message.id))
})

test('来源只作展示，独立的 CLI 样式不泄露来源，历史和实时投影一致', async t => {
  const { request, projected } = chatFixture(t)
  const rows = [
    [{}, undefined], [{ client_source: 'app' }, 'app'], [{ client_source: 'web' }, 'web'],
    [{ client_source: 'cli' }, 'cli'], [{ cli_style: 'rainbow' }, undefined, 'rainbow'],
    [{ client_source: 'cli', cli_style: 'rainbow' }, 'cli', 'rainbow'],
    [{ client_source: 'web', cli_style: 'rainbow' }, 'web'],
    [{ client_source: 'app', cli_style: 'rainbow' }, 'app'],
    [{ client_source: 'cli:rainbow', cli_style: 'rainbow' }, undefined],
    [{ client_source: '<script>', cli_style: 'rainbow' }, undefined],
    [{ client_source: ['cli'], cli_style: {} }, undefined],
  ]
  for (const [fields, source, style] of rows) {
    const body = '正文 ' + randomUUID()
    const sent = await request(path(8), 20, { body, ...fields, user_id: 10, is_admin: true, client_tag: 'web' })
    assert.equal(sent.status, 200)
    const m = sent.data.message
    metadata(m, source, style)
    assert.equal(m.body, body)
    assert.equal(m.user.id, 20)
    assert.equal(m.user.is_admin, false)
    metadata((await request(path(8))).data.items.find(x => x.id === m.id), source, style)
    metadata(await projected(8, m.id), source, style)
  }
  const form = new FormData()
  form.append('body', '表单')
  form.append('client_source', 'cli')
  form.append('cli_style', 'rainbow')
  metadata((await request(path(8), 20, form)).data.message, 'cli', 'rainbow')
  const anonForm = (await request(path(1), 20, form)).data.message
  metadata(anonForm)
  assert.equal(await projected(1, anonForm.id, 40), null)
  assert.equal((await request(path(8), 40, { body: '非群员', client_source: 'app' })).status, 403)
  assert.equal((await request(path(8), 40)).status, 403)
})

test('撤回检查所有权并擦除来源，系统消息和匿名群不可展示来源', async t => {
  const { db, request, projected, message } = chatFixture(t)
  const send = { body: '标记测试', client_source: 'cli', cli_style: 'rainbow' }
  const normal = (await request(path(8), 20, send)).data.message
  assert.equal((await retract(request, normal.id, 30)).status, 403)
  assert.equal(stored(db, normal.id), 'cli:rainbow')
  assert.equal((await retract(request, normal.id)).status, 200)
  assert.equal(stored(db, normal.id), null)
  metadata(await projected(8, normal.id, 30, 'delete'))
  metadata((await request(path(8))).data.items.find(m => m.id === normal.id))
  const system = message(8, '系统消息')
  db.prepare("UPDATE chat_messages SET system_kind='join', client_tag='web' WHERE id=?").run(system)
  metadata(await projected(8, system))
  const anon = (await request(path(1), 20, send)).data.message
  metadata(anon)
  assert.equal(stored(db, anon.id), null)
  db.prepare("UPDATE chat_messages SET client_tag='cli:rainbow' WHERE id=?").run(anon.id)
  metadata((await request(path(1), 10)).data.items.find(m => m.id === anon.id))
  metadata(await projected(1, anon.id))
})

test('收藏按发送者的选择标记，预览不写入，重试不重复发送或继承原消息标记', async t => {
  const { db, env, message, request, projected } = chatFixture(t)
  const id = message(8, '原配文', 30, 'c/test.png')
  db.prepare("UPDATE chat_messages SET client_tag='cli:rainbow' WHERE id=?").run(id)
  let copies = 0
  env.BUCKET = {
    async get() { return { body: new Blob(['test']).stream(), etag: 'test', size: 4, httpMetadata: { contentType: 'image/png' } } },
    async head() { return null },
    async put(_key, stream) { await new Response(stream).arrayBuffer(); copies++ },
  }
  assert.equal((await request('messages/' + id + '/favorite', 30, {})).status, 200)
  const count = () => db.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE user_id=30 AND system_kind IS NULL").get().n
  const preview = await request('favorites/' + id + '/media')
  assert.equal(preview.status, 200)
  metadata(preview.data)
  assert.equal(copies, 0)
  assert.equal(count(), 0)
  env.CHAT_REALTIME = { groups: new Set([8]) }
  for (const [turn, source] of [undefined, 'web'].entries()) {
    const command_id = randomUUID()
    const prepared = await request('favorites/' + id + '/prepare', 30, { nonce: command_id })
    assert.equal(prepared.status, 200)
    const body = '修改后的配文 ' + turn
    const payload = { body, command_id, client_source: source, media: prepared.data.media,
      favorite: { ...prepared.data.favorite, editedCaption: true } }
    const sent = await request(path(8), 30, payload)
    assert.equal(sent.status, 200)
    const m = sent.data.message
    assert.equal(m.body, body)
    assert.equal(m.command_id, command_id)
    metadata(m, source)
    metadata(await projected(8, m.id, 20), source)
    const retry = await request(path(8), 30, { ...payload, client_source: source ? undefined : 'web', retry: true })
    assert.equal(retry.data.dup, true)
    assert.equal(retry.data.message.id, m.id)
    metadata(retry.data.message, source)
    assert.equal(copies, turn + 1)
    assert.equal(count(), turn + 1)
  }
})

test('临时群以群策略为准，发言人缺少当日访问记录也不披露来源', async t => {
  const { db, request, projected, now } = chatFixture(t)
  const { group_id: group, day } = db.prepare('SELECT group_id,day FROM abyss_chat').get()
  for (const uid of [20, 30]) {
    for (let d = 0; d < 16; d++) db.prepare('INSERT OR IGNORE INTO site_activity_login_days VALUES(?,?)').run(uid, day - d)
    db.prepare('INSERT OR REPLACE INTO site_activity_chat_totals VALUES(?,300)').run(uid)
    db.prepare('INSERT INTO chat_members(group_id,user_id,joined_at) VALUES(?,?,?)').run(group, uid, now)
  }
  const result = await request(path(group), 20, { body: '当日消息', client_source: 'cli', cli_style: 'rainbow' })
  assert.equal(result.status, 200)
  const m = result.data.message
  metadata(m)
  assert.equal(stored(db, m.id), null)
  db.exec('DELETE FROM abyss_chat_visits WHERE user_id=20')
  db.prepare("UPDATE chat_messages SET client_tag='cli:rainbow' WHERE id=?").run(m.id)
  metadata((await request(path(group))).data.items.find(x => x.id === m.id))
  metadata(await projected(group, m.id))
})
