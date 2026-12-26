// BOT 空间：机器人消息移到侧栏、成员标记 / 移回、权限、主消息流与实时投递的过滤。
// 先执行 npm run build:server。使用独立的本地 SQLite 和对象存储。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'
import { initializeChatRealtimeTestDb } from './chat-realtime-test-db.mjs'

const website = fileURLToPath(new URL('../', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'chat-bot-space-'))
const key = 'chat-bot-space-local-fixture'
const GID = 8
mkdirSync(join(root, 'data/db'), { recursive: true })
mkdirSync(join(root, 'config'))
const imageSpaceOff = process.env.TEST_IMAGE_SPACE_OFF === '1'
const botPersonas = process.env.TEST_BOT_PERSONAS
const override = botPersonas === '1' || botPersonas === '0' ? `CHAT_BOT_PERSONAS_ENABLED=${botPersonas}\n` : ''
writeFileSync(join(root, 'config/.env'), `DEV_LOGIN_KEY=${key}\nRATE_LIMIT=off\nMAIN_ACTIVATION=off\nCHAT_BOT_WEBHOOK_KEY=bot-space-webhook-fixture\nCHAT_REALTIME_GROUPS=${GID}\nIMAGE_SPACE_ENABLED=${imageSpaceOff ? 0 : 1}\n${override}`, { mode: 0o600 })
const db = new DatabaseSync(join(root, 'data/db/meme-hall.sqlite'))
const freePort = async () => {
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  await new Promise(resolve => listener.close(resolve))
  return port
}
const port = await freePort()
const origin = `http://127.0.0.1:${port}`
// 记录收到的命令；回复仍走原有推送接口。
const callbacks = new Map()
const hook = createHttpServer(async (req, res) => {
  req.setEncoding('utf8')
  let body = ''
  for await (const chunk of req) body += chunk
  const payload = JSON.parse(body)
  callbacks.set(payload.message_id, payload)
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end('{}')
})
async function callbackFor(id) {
  for (let i = 0; i < 100 && !callbacks.has(id); i++) await delay(50)
  assert.ok(callbacks.has(id), `expected a webhook for message ${id}`)
  return callbacks.get(id)
}
hook.on('connection', socket => socket.on('error', () => {}))
hook.listen(0, '127.0.0.1')
await once(hook, 'listening')
let child, logs = ''
const sockets = new Set()

async function login(username, admin = false) {
  const result = await fetch(origin + '/auth/dev', { method: 'POST', redirect: 'manual',
    body: new URLSearchParams({ key, username, admin: admin ? '1' : '0', tl: '2' }) })
  assert.equal(result.status, 302)
  const id = db.prepare('SELECT id FROM users WHERE username=?').get(username).id
  db.prepare('INSERT INTO chat_members(group_id,user_id,joined_at) VALUES(?,?,unixepoch()-60)').run(GID, id)
  return { id, username, cookie: result.headers.getSetCookie().find(cookie => cookie.startsWith('sid=')).split(';')[0] }
}

async function api(path, expected, { who, token, method = 'GET', body, from = origin } = {}) {
  const headers = { origin: from }
  if (who) headers.cookie = who.cookie
  if (token) headers.authorization = 'Bearer ' + token
  if (body) { headers['content-type'] = 'application/json'; body = JSON.stringify(body) }
  const result = await fetch(origin + (path.startsWith('/api') ? path : '/api' + path), { method, headers, body })
  const data = await result.json()
  assert.equal(result.status, expected, `${method} ${path}: ${data.error || 'unexpected status ' + result.status}`)
  return data
}

const main = async who => (await api(`/chat/groups/${GID}/messages`, 200, { who })).items
const space = async who => api(`/chat/groups/${GID}/bot-space`, 200, { who })
const bodies = list => list.map(m => m.body)
const send = (who, body, extra = {}) => api(`/chat/groups/${GID}/messages`, 200, { who, method: 'POST', body: { body, ...extra } }).then(d => d.message)
const groupRow = async who => (await api('/chat/groups', 200, { who })).groups.find(g => g.id === GID)

try {
  initializeChatRealtimeTestDb(db)
  db.exec(`INSERT INTO chat_groups(id,name,created_at) VALUES (${GID},'BOT 空间测试',unixepoch()-60)`)
  child = spawn(process.execPath, ['server/main.mjs'], { cwd: website, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), MEME_ROOT: root, ENV_FILE: join(root, 'config/.env'), CLIENT_DIR: join(website, 'public'), DISABLE_CRON: '1', CHAT_REALTIME_GROUPS: String(GID) } })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { logs = (logs + chunk).slice(-12000) })
  let ready = false
  for (let i = 0; i < 150 && child.exitCode === null; i++) {
    if (await fetch(origin + '/api/me').then(result => result.ok).catch(() => false)) { ready = true; break }
    await delay(50)
  }
  assert.ok(ready, 'local server did not start')

  const admin = await login('space-admin', true)
  const member = await login('space-member')
  const helper = await login('space-helper')
  const other = await login('space-other')

  // 管理员登记一个带指令的回调机器人
  const install = await api(`/chat/groups/${GID}/bots`, 201, { who: admin, method: 'POST',
    body: { name: '值班机器人', callback_url: `http://127.0.0.1:${hook.address().port}/hook`, commands: ['ping'], descriptions: { ping: '测试' }, chat_name: '值班' } })
  const pushPath = new URL(install.push_url).pathname
  const botPush = body => api(pushPath, 201, { token: install.push_token, method: 'POST', body })

  // 实时订阅：从当前水位开始
  const head = await api(`/chat/groups/${GID}/messages`, 200, { who: other })
  assert.ok(Number.isInteger(head.realtime_cursor), 'test group should be realtime')
  const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api/chat/ws', { origin, headers: { cookie: other.cookie } })
  sockets.add(ws)
  const frames = []
  ws.on('message', raw => frames.push(JSON.parse(raw)))
  ws.on('error', () => {})
  await once(ws, 'open', { signal: AbortSignal.timeout(5000) })
  ws.send(JSON.stringify({ type: 'subscribe', group: GID, cursor: head.realtime_cursor, generation: head.realtime_generation }))

  // 1. 普通消息在主消息流，机器人推送只在 BOT 空间
  const plain = await send(member, '大家好')
  assert.equal(plain.bot_space, undefined)
  const pushed = await botPush({ text: '机器人整点播报' })
  let list = await main(other)
  assert.ok(bodies(list).includes('大家好'))
  assert.ok(!list.some(m => m.id === pushed.message_id), 'bot push must not be in the main stream')
  let view = await space(other)
  assert.ok(view.items.some(m => m.id === pushed.message_id && m.body === '机器人整点播报'))
  assert.ok(!view.items.some(m => m.id === plain.id))
  assert.equal(view.can_manage, false)
  assert.equal((await space(admin)).can_manage, true)

  // 最新消息预览和未读数不算机器人消息
  let row = await groupRow(other)
  assert.equal(row.latest.id, plain.id, 'latest preview skips bot messages')
  const unreadBefore = row.unread

  // 2. 触发机器人指令的消息和机器人的回复都进 BOT 空间；回复不产生「回复我」通知
  const ping = await send(member, '/ping 在吗')
  assert.equal(ping.bot_space, true, 'command message is routed to bot space')
  assert.ok(db.prepare('SELECT 1 FROM chat_bot_events WHERE message_id=?').get(ping.id))
  const pingPayload = await callbackFor(ping.id)
  assert.deepEqual(Object.keys(pingPayload).sort(), [
    'args', 'bot_username', 'command', 'created_at', 'event_id', 'group_id',
    'installation_id', 'message_id', 'sender_id', 'sender_username', 'type',
  ])
  assert.equal(pingPayload.args, '在吗')

  const multiline = await send(member, '/ping a\nb')
  const multilinePayload = await callbackFor(multiline.id)
  assert.equal(multilinePayload.command, 'ping')
  assert.equal(multilinePayload.args, 'a\nb')

  const form = new FormData()
  form.set('for', 'chat')
  form.set('file', new File([readFileSync(join(website, 'public/chat-abyss/badge.webp'))], 'fixture.webp', { type: 'image/webp' }))
  const uploaded = await fetch(origin + '/api/uploads', { method: 'POST', headers: { origin, cookie: member.cookie }, body: form })
  assert.equal(uploaded.status, 200, await uploaded.clone().text())
  const { key: imageKey } = await uploaded.json()
  await api(`/chat/groups/${GID}/messages`, 400, { who: other, method: 'POST', body: { body: '/ping x', media: [{ key: imageKey }] } })
  const withImage = await send(member, '/ping x', { media: [{ key: imageKey, w: 144, h: 129 }] })
  const imagePayload = await callbackFor(withImage.id)
  assert.equal(imagePayload.args, 'x')
  assert.deepEqual(imagePayload.media, [{ url: `${origin}/img/${imageKey}`, kind: 'image', w: 144, h: 129 }])
  const imageURL = new URL(imagePayload.media[0].url)
  assert.equal(imageURL.origin, origin)

  // 机器人用凭证取指令附件；/img 对机器人不可用，所以必须走这个接口。
  const nativeBase = pushPath.replace(/\/messages$/, '')
  const botGet = (path, token = install.push_token) => fetch(origin + nativeBase + path, { headers: { authorization: 'Bearer ' + token } })
  const fixtureBytes = readFileSync(join(website, 'public/chat-abyss/badge.webp'))
  const attachment = await botGet(`/events/${imagePayload.event_id}/media/0`)
  assert.equal(attachment.status, 200, await attachment.clone().text())
  assert.equal(attachment.headers.get('content-type'), 'image/webp')
  assert.ok(Buffer.from(await attachment.arrayBuffer()).equals(fixtureBytes), 'bot receives the command attachment bytes')
  assert.equal((await botGet(`/events/${imagePayload.event_id}/media/1`)).status, 404, 'index past the attachments')
  assert.equal((await botGet(`/events/${pingPayload.event_id}/media/0`)).status, 404, 'command without attachments')
  assert.equal((await botGet(`/events/${imagePayload.event_id}/media/0`, 'jhb_' + '0'.repeat(64))).status, 401, 'wrong token')
  assert.equal((await botGet(`/events/00000000-0000-4000-8000-000000000000/media/0`)).status, 404, 'unknown event')

  const mediaPath = `/events/${imagePayload.event_id}/media/`
  const initialMedia = db.prepare('SELECT media FROM chat_messages WHERE id=?').get(withImage.id).media
  const setMedia = db.prepare('UPDATE chat_messages SET media=? WHERE id=?')
  try {
    const items = ['f', 'l', 'v', 'g'].map(kind => ({ kind, k: imageKey }))
    setMedia.run(JSON.stringify([...items, { k: imageKey }]), withImage.id)
    for (let i = 0; i < items.length; i++) assert.equal((await botGet(mediaPath + i)).status, 415)
    const last = await botGet(mediaPath + items.length)
    assert.equal(last.status, 200, 'skipping non-images must not change callback indexes')
    await last.body?.cancel()
  } finally { setMedia.run(initialMedia, withImage.id) }
  db.prepare('UPDATE chat_messages SET edited_at=unixepoch() WHERE id=?').run(withImage.id)
  assert.equal((await botGet(mediaPath + 0)).status, 404, 'same text after editing is still an edit')

  // 指令提到群成员时，回调带上站点画像；机器人只能取这条指令提到的人的图。
  // 人物画像随群生图空间开关开放：TEST_IMAGE_SPACE_OFF=1 时验证关闭状态。
  db.prepare(`INSERT INTO image_member_personas(group_id,user_id,aliases,look,memory,created_at,updated_at)
    VALUES(?,?,?,?,?,unixepoch(),unixepoch())`).run(GID, helper.id, JSON.stringify(['小助手']), '圆脸，戴黑框眼镜', '爱喝奶茶')
  const avatarKey = 'a/2026/12/' + 'ab'.repeat(12) + '.webp'
  mkdirSync(join(root, 'data/storage/a/2026/12'), { recursive: true })
  writeFileSync(join(root, 'data/storage', avatarKey), fixtureBytes)
  db.prepare('UPDATE users SET avatar=? WHERE id=?').run('/img/' + avatarKey, helper.id)
  const beforeSpace = await send(member, '/ping 画小助手')
  assert.equal(!!(await callbackFor(beforeSpace.id)).personas, botPersonas === '1', 'no group image space')
  db.prepare(`INSERT INTO image_spaces(group_id,policy,enabled,updated_by,created_at,updated_at)
    VALUES(?,'members_only',1,?,unixepoch(),unixepoch())`).run(GID, admin.id)
  const named = await send(member, '/ping 画小助手在摸鱼')
  const namedPayload = await callbackFor(named.id)
  const portraitPath = `/events/${namedPayload.event_id}/personas/${helper.id}/image`
  assert.equal(pingPayload.personas, undefined, 'no personas when nobody is named')
  if (botPersonas === '0' || (imageSpaceOff && botPersonas !== '1')) {
    assert.equal(namedPayload.personas, undefined, 'personas stay hidden while the image space is paused')
    assert.equal((await botGet(portraitPath)).status, 404, 'persona image is unavailable while paused')
  } else {
    const helperDisplay = db.prepare('SELECT COALESCE(nick,name,username) AS display FROM users WHERE id=?').get(helper.id).display
    assert.deepEqual(namedPayload.personas, [{ user_id: helper.id, name: '小助手', display: helperDisplay,
      look: '圆脸，戴黑框眼镜', memory: '爱喝奶茶', has_image: true }])
    const portrait = await botGet(portraitPath)
    assert.equal(portrait.status, 200, await portrait.clone().text())
    assert.equal(portrait.headers.get('content-type'), 'image/webp')
    assert.ok((await portrait.arrayBuffer()).byteLength > 0, 'avatar falls back as the persona image')
    assert.equal((await botGet(`/events/${namedPayload.event_id}/personas/${other.id}/image`)).status, 404, 'member not named in this command')
    assert.equal((await botGet(`/events/${pingPayload.event_id}/personas/${helper.id}/image`)).status, 404, 'member named in another command')
    // 没填过画像的群友按昵称识别，使用站内头像。
    const otherAvatarKey = 'a/2026/12/' + 'cd'.repeat(12) + '.webp'
    writeFileSync(join(root, 'data/storage', otherAvatarKey), fixtureBytes)
    db.prepare("UPDATE users SET nick='阿呆',avatar=? WHERE id=?").run('/img/' + otherAvatarKey, other.id)
    const byNick = await callbackFor((await send(member, '/ping 把阿呆画成猫')).id)
    assert.deepEqual(byNick.personas, [{ user_id: other.id, name: '阿呆', display: '阿呆', look: '', memory: '', has_image: true }])
    const plainAvatar = await botGet(`/events/${byNick.event_id}/personas/${other.id}/image`)
    assert.equal(plainAvatar.status, 200)
    assert.equal(plainAvatar.headers.get('content-type'), 'image/webp')
    await plainAvatar.body?.cancel()
    db.prepare('UPDATE image_spaces SET enabled=0 WHERE group_id=?').run(GID)
    assert.equal((await botGet(portraitPath)).status, botPersonas === '1' ? 200 : 404, 'group disabled after callback')
    const paused = await send(member, '/ping 小助手暂停')
    assert.equal(!!(await callbackFor(paused.id)).personas, botPersonas === '1', 'independent permission only')
  }

  const reply = await botPush({ text: 'pong', reply_to: ping.id })
  list = await main(other)
  assert.ok(!list.some(m => m.id === ping.id || m.id === reply.message_id))
  view = await space(member)
  assert.ok(view.items.some(m => m.id === ping.id))
  assert.ok(view.items.some(m => m.id === reply.message_id))
  const humanReply = await send(other, '收到', { reply_to: plain.id })
  const notifs = await api('/notifs', 200, { who: member })
  assert.ok(notifs.items.some(n => n.kind === 'chat_reply' && n.meme_id === humanReply.id), 'a normal reply still notifies')
  assert.ok(!notifs.items.some(n => n.kind === 'chat_reply' && n.meme_id === reply.message_id), 'bot reply must not notify')

  // /help 由群机器人直接回答，提问和回答都留在侧栏
  const help = await send(member, '/help')
  assert.equal(help.bot_space, true)

  // 3. 在侧栏里发的消息留在侧栏
  const panel = await send(member, '侧栏里聊一句', { bot_space: true })
  assert.equal(panel.bot_space, true)
  assert.ok(!(await main(other)).some(m => m.id === panel.id))
  assert.ok((await space(other)).items.some(m => m.id === panel.id))
  row = await groupRow(other)
  assert.equal(row.unread, unreadBefore, 'bot-space messages do not count as unread')
  assert.equal(row.latest.id, humanReply.id, "latest preview skips bot-space messages")

  // 4. 成员标记：普通成员不能标记，跨站请求被拒
  const helperOld = await send(helper, `早上好 @${other.username}`)
  const mention = (await groupRow(other)).at_me
  assert.equal(mention, 1)
  await api(`/chat/groups/${GID}/bot-space/members/${helper.id}`, 403, { who: member, method: 'PUT' })
  await api(`/chat/groups/${GID}/bot-space/members`, 403, { who: member })
  await api(`/chat/groups/${GID}/bot-space/members/${helper.id}`, 403, { who: admin, method: 'PUT', from: 'https://example.net' })
  assert.equal((await api(`/chat/groups/${GID}/bot-space/members/${helper.id}`, 200, { who: admin, method: 'PUT' })).changed, true)
  assert.equal((await api(`/chat/groups/${GID}/bot-space/members/${helper.id}`, 200, { who: admin, method: 'PUT' })).changed, false)
  // 历史消息随标记一起移动；@ 计数也不再算
  assert.ok(!(await main(other)).some(m => m.id === helperOld.id), 'marked member history leaves the main stream')
  assert.ok((await space(other)).items.some(m => m.id === helperOld.id))
  assert.equal((await groupRow(other)).at_me, 0)
  const helperNew = await send(helper, '我现在是机器人了')
  assert.equal(helperNew.bot_space, true)
  let roster = await api(`/chat/groups/${GID}/bot-space/members`, 200, { who: admin })
  assert.deepEqual(roster.members.map(m => [m.username, m.marked_by_username]), [[helper.username, admin.username]])
  assert.ok(Number.isInteger(roster.members[0].marked_at))
  assert.deepEqual(roster.log.map(l => [l.action, l.username, l.actor_username]), [['mark', helper.username, admin.username]])

  // 5. 实时投递：主消息流的帧里没有 BOT 空间消息，只带数量提示
  const visibleIds = new Set([plain.id, helperOld.id, humanReply.id])
  const botIds = new Set([pushed.message_id, ping.id, multiline.id, withImage.id, reply.message_id, panel.id, help.id])
  for (let i = 0; i < 100 && !frames.some(f => f.type === 'batch' && f.items.some(m => m.id === helperNew.id) || f.bot_space); i++) await delay(50)
  await delay(500)
  const batches = frames.filter(f => f.type === 'batch')
  assert.ok(batches.length, 'expected realtime batches, got ' + frames.map(f => f.type).join(','))
  const delivered = batches.flatMap(f => [...f.items, ...f.changed])
  assert.ok(delivered.some(m => visibleIds.has(m.id)), 'plain messages are delivered')
  assert.ok(!delivered.some(m => botIds.has(m.id) || m.id === helperNew.id), 'bot-space messages are not delivered to the main stream')
  assert.ok(batches.some(f => f.bot_space > 0), 'bot-space count is signalled')

  // 6. 移回群聊：历史消息回到主消息流，审计记录保留
  assert.equal((await api(`/chat/groups/${GID}/bot-space/members/${helper.id}`, 200, { who: admin, method: 'DELETE' })).changed, true)
  list = await main(other)
  assert.ok(list.some(m => m.id === helperOld.id) && list.some(m => m.id === helperNew.id), 'unmarked member history returns')
  assert.ok(!(await space(other)).items.some(m => m.id === helperNew.id))
  roster = await api(`/chat/groups/${GID}/bot-space/members`, 200, { who: admin })
  assert.equal(roster.members.length, 0)
  assert.deepEqual(roster.log.map(l => l.action), ['unmark', 'mark'])
  // 侧栏里发的、触发指令的消息不受标记影响，仍在侧栏
  view = await space(other)
  for (const id of [panel.id, ping.id, reply.message_id, pushed.message_id]) assert.ok(view.items.some(m => m.id === id))
  // 指令不能向机器人发送入库时会被截掉的参数；回车按入库口径处理。
  const storedBody = db.prepare('SELECT body FROM chat_messages WHERE id=?')
  const botEvent = db.prepare('SELECT 1 FROM chat_bot_events WHERE message_id=?')
  const prefix = '/ping\n'
  const limitArgs = 'a'.repeat(2000 - prefix.length)
  const atLimit = await send(member, '/ping\r\n' + limitArgs)
  assert.equal(storedBody.get(atLimit.id).body, prefix + limitArgs)
  assert.equal((await callbackFor(atLimit.id)).args, limitArgs)
  const tooLong = await send(member, prefix + 'b'.repeat(limitArgs.length + 1))
  assert.equal(storedBody.get(tooLong.id).body, prefix + 'b'.repeat(limitArgs.length))
  assert.equal(botEvent.get(tooLong.id), undefined)
  const loneCr = await send(member, '/ping\rx')
  assert.equal(storedBody.get(loneCr.id).body, '/pingx')
  assert.equal(botEvent.get(loneCr.id), undefined)

  const address = `@${install.username} `
  const addressed = await send(member, address + '/PiNg\n第一行\n第二行')
  assert.equal((await callbackFor(addressed.id)).args, '第一行\n第二行')
  const turn = await send(member, address + '你好\n今天谁值班')
  assert.equal((await callbackFor(turn.id)).command, 'chat')
  assert.equal((await callbackFor(turn.id)).args, '你好\n今天谁值班')
  const overflow = await send(member, address + 'c'.repeat(2001 - address.length))
  assert.equal(botEvent.get(overflow.id), undefined)

  // 不在群里的人不能被标记
  db.prepare('DELETE FROM chat_members WHERE group_id=? AND user_id=?').run(GID, other.id)
  await api(`/chat/groups/${GID}/bot-space/members/${other.id}`, 404, { who: admin, method: 'PUT' })

  console.log('BOT 空间：机器人推送、指令与回复、多行参数与附件回调、凭证取附件与人物画像、指令长度与回车边界、侧栏发言、成员标记 / 移回（含历史）、权限、未读 / @ / 预览 / 通知、实时投递过滤均通过')
} catch (error) {
  if (logs) console.error(logs)
  throw error
} finally {
  for (const socket of sockets) socket.terminate()
  if (child && child.exitCode === null && !child.signalCode) {
    const stopped = once(child, 'exit')
    child.kill('SIGTERM')
    await stopped
  }
  hook.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
}
