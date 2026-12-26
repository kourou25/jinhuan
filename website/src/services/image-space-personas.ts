import type { C } from '../types.ts'
import { fail } from '../lib/http.ts'
import { now } from '../lib/time.ts'
import { sanitizeDirectImage, type DirectImageMime } from './image-space-image.ts'
import type { CleanImageReference } from './image-space-references.ts'
import { isAnonGroup } from './anon-identity.ts'
import { cleanupAbyssImageSpace, currentImageMember } from './image-space-daily.ts'
import { fetchWebLinkCover } from './web-link-preview.ts'

// 群成员人物画像。每群每人一条，只有本人能编辑，群友生图时都用这一份；本人没填时用默认画像（昵称 + 头像）。
export const PERSONA_MAX_ALIASES = 8
export const PERSONA_MAX_MATCHES = 4
const NAME_MIN = 2, NAME_MAX = 24
const AVATAR_KEY = /^a\/\d{4}\/\d{2}\/[a-f0-9]{24}\.(?:png|jpg|webp)$/
const REFERENCE_KEY = /^d\/image-space\/[a-f0-9-]{36}$/
const TYPES = new Set<DirectImageMime>(['image/png', 'image/jpeg', 'image/webp'])

export type PersonaRow = {
  user_id: number; username: string; display: string; avatar: string | null
  aliases: string; look: string; memory: string; reference_key: string | null; reference_mime: string | null
  updated_at: number
  /** 默认画像：本人还没填写，只用昵称和头像。 */
  is_default?: number
}
export type PublicPersona = {
  user_id: number; name: string; username: string; aliases: string[]; look: string; memory: string
  avatar: string | null; has_reference: boolean; usable_image: boolean; updated_at: number
  is_default: boolean; mine: boolean
}

// 有效成员：未禁用、非机器人、未被本群封禁。
const activeMember = `JOIN chat_members m ON m.group_id=pe.group_id AND m.user_id=pe.user_id
  JOIN users u ON u.id=pe.user_id AND u.disabled=0 AND u.kind='user'`
const notBanned = `NOT EXISTS(SELECT 1 FROM chat_bans b WHERE b.group_id=pe.group_id AND b.user_id=pe.user_id)`
// 每日群按 UTC+8 换日。后台清理还没执行时，昨天的成员和画像同样不可见。
const currentMember = currentImageMember('m')
const currentPersona = `NOT EXISTS(SELECT 1 FROM chat_group_policy gp
  WHERE gp.group_id=pe.group_id AND gp.kind='abyss' AND (pe.updated_at+28800)/86400<>(unixepoch()+28800)/86400)`
const columns = `pe.user_id,u.username,COALESCE(u.nick,u.name,u.username) AS display,u.avatar,pe.aliases,pe.look,pe.memory,
  pe.reference_key,pe.reference_mime,pe.updated_at`

const avatarKey = (avatar: string | null) => {
  const key = avatar?.startsWith('/img/') ? avatar.slice(5).split('#')[0] : ''
  return AVATAR_KEY.test(key) ? key : null
}
// linux.do 等登录方的外链头像。只认 https，具体能否取到由受控抓取决定。
const externalAvatar = (avatar: string | null) => {
  if (!avatar || !/^https:\/\//i.test(avatar)) return null
  try { return new URL(avatar).href } catch { return null }
}
const parseAliases = (raw: string) => { try { const v = JSON.parse(raw); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [] } catch { return [] } }
// 识别用的名字：昵称 + 外号，规范化后去重，太短的不参与识别。
export function personaNames(row: Pick<PersonaRow, 'display' | 'aliases'>) {
  const names = [row.display, ...parseAliases(row.aliases)].map(n => n.normalize('NFKC').trim()).filter(n => Array.from(n).length >= NAME_MIN)
  return [...new Set(names)]
}
export function publicPersona(row: PersonaRow, viewer?: number): PublicPersona {
  return {
    user_id: row.user_id, name: row.display, username: row.username, aliases: parseAliases(row.aliases),
    look: row.look, memory: row.memory, avatar: row.avatar, has_reference: !!row.reference_key,
    usable_image: !!row.reference_key || !!avatarKey(row.avatar) || !!externalAvatar(row.avatar),
    updated_at: row.updated_at, is_default: row.is_default === 1, mine: viewer === row.user_id,
  }
}

export async function personaReference(db: D1Database, groupId: number, userId: number) {
  if (isAnonGroup(groupId)) return null
  return db.prepare(`SELECT pe.reference_key,pe.reference_mime FROM image_member_personas pe ${activeMember}
    WHERE pe.group_id=? AND pe.user_id=? AND ${notBanned} AND ${currentMember} AND ${currentPersona}`)
    .bind(groupId,userId).first<{reference_key: string | null; reference_mime: string | null}>()
}

export async function listPersonas(db: D1Database, groupId: number, { defaults = true }: { defaults?: boolean } = {}) {
  // 提交时也会直接调用这里。即使有人曾经编辑过画像，匿名群也不得传出真实头像、昵称和用户 ID。
  if (isAnonGroup(groupId)) return []
  const { results } = await db.prepare(`SELECT ${columns},0 AS is_default FROM image_member_personas pe ${activeMember}
    WHERE pe.group_id=? AND ${notBanned} AND ${currentMember} AND ${currentPersona}
    ORDER BY pe.updated_at DESC,pe.user_id`).bind(groupId).all<PersonaRow>()
  const edited = results ?? []
  if (!defaults) return edited
  // 默认画像：本群其他有效成员，只带昵称和头像，长相与记忆留空。
  const { results: rest } = await db.prepare(`SELECT u.id AS user_id,u.username,COALESCE(u.nick,u.name,u.username) AS display,u.avatar,
      '[]' AS aliases,'' AS look,'' AS memory,NULL AS reference_key,NULL AS reference_mime,0 AS updated_at,1 AS is_default
    FROM chat_members m JOIN users u ON u.id=m.user_id AND u.disabled=0 AND u.kind='user'
    WHERE m.group_id=?1 AND ${currentMember} AND NOT EXISTS(SELECT 1 FROM chat_bans b WHERE b.group_id=m.group_id AND b.user_id=m.user_id)
      AND NOT EXISTS(SELECT 1 FROM image_member_personas pe WHERE pe.group_id=m.group_id AND pe.user_id=m.user_id AND ${currentPersona})
    ORDER BY u.id LIMIT 2000`).bind(groupId).all<PersonaRow>()
  return [...edited, ...(rest ?? [])]
}

function cleanAliases(value: unknown) {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > PERSONA_MAX_ALIASES) fail(400, `外号最多 ${PERSONA_MAX_ALIASES} 个`)
  const out: string[] = []
  for (const raw of value as unknown[]) {
    if (typeof raw !== 'string') fail(400, '外号格式无效')
    const name = (raw as string).normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, '').trim()
    const length = Array.from(name).length
    if (!length) continue
    if (length < NAME_MIN || length > NAME_MAX) fail(400, `外号需 ${NAME_MIN}–${NAME_MAX} 个字`)
    if (!out.includes(name)) out.push(name)
  }
  return out
}
function cleanText(value: unknown, max: number, label: string) {
  if (value === undefined) return undefined
  if (typeof value !== 'string') fail(400, `${label}格式无效`)
  const text = (value as string).replace(/\r/g, '').replace(/[\p{Cc}\p{Cf}]/gu, ch => ch === '\n' ? ch : '').trim()
  if (Array.from(text).length > max) fail(400, `${label}最多 ${max} 字`)
  return text
}

/** 本人保存自己的画像。必须是本群当前有效成员；外号不能与本群其他人的名字或外号重复。 */
export async function savePersona(c: C, groupId: number, userId: number, body: Record<string, unknown>) {
  const db = c.env.DB
  if (Object.keys(body).some(key => !['aliases', 'look', 'memory'].includes(key))) fail(400, '画像字段无效')
  const member = await db.prepare(`SELECT EXISTS(SELECT 1 FROM image_member_personas pe
      WHERE pe.group_id=m.group_id AND pe.user_id=m.user_id AND NOT (${currentPersona})) AS expired
    FROM chat_members m JOIN users u ON u.id=m.user_id
    WHERE m.group_id=? AND m.user_id=? AND u.disabled=0 AND u.kind='user' AND ${currentMember}
      AND NOT EXISTS(SELECT 1 FROM chat_bans b WHERE b.group_id=m.group_id AND b.user_id=m.user_id)`).bind(groupId, userId).first<{ expired: number }>()
  if (!member) return fail(404, '你不是本群当前成员')
  const aliases = cleanAliases(body.aliases), look = cleanText(body.look, 500, '长相'), memory = cleanText(body.memory, 1000, '记忆')
  if (aliases) {
    // 已编辑画像的外号和其他成员的昵称都不能被占用，否则识别时会撞名。
    const others = (await listPersonas(db, groupId)).filter(row => row.user_id !== userId)
    const taken = new Map<string, string>()
    for (const row of others) for (const name of personaNames(row)) taken.set(name, row.display)
    const clash = aliases.find(name => taken.has(name))
    if (clash) fail(409, `「${clash}」已是 ${taken.get(clash)} 的名字或外号`)
  }
  // 换日后首次保存应创建全新的画像，未填写的字段和参考图都不能沿用昨日内容。
  if (member.expired) await cleanupAbyssImageSpace(c.env)
  const saved = await db.prepare(`INSERT INTO image_member_personas AS pe(group_id,user_id,aliases,look,memory,created_at,updated_at)
    SELECT ?1,?2,?3,?4,?5,?6,?6 FROM chat_members m WHERE m.group_id=?1 AND m.user_id=?2 AND ${currentMember}
    ON CONFLICT(group_id,user_id) DO UPDATE SET
      aliases=CASE WHEN ?7 THEN excluded.aliases ELSE aliases END,
      look=CASE WHEN ?8 THEN excluded.look ELSE look END,
      memory=CASE WHEN ?9 THEN excluded.memory ELSE memory END,
      updated_at=excluded.updated_at WHERE ${currentPersona}`)
    .bind(groupId, userId, JSON.stringify(aliases ?? []), look ?? '', memory ?? '', now(),
      Number(aliases !== undefined), Number(look !== undefined), Number(memory !== undefined)).run()
  if (!saved.meta.changes) fail(409, '群成员或画像信息已更新，请刷新后重试')
}

/** 本人上传或清除专用形象图。清除后回退到头像。 */
export async function setPersonaImage(c: C, groupId: number, userId: number, file: File | null) {
  const db = c.env.DB
  const current = await personaReference(db,groupId,userId)
  if (!current) return fail(404, '请先保存画像')
  let key: string | null = null, mime: DirectImageMime | null = null
  if (file) {
    if (!TYPES.has(file.type as DirectImageMime) || !file.size || file.size > 20 * 1024 * 1024) fail(400, '形象图只支持 PNG、JPEG 或 WebP，不超过 20 MiB')
    const cleaned = await sanitizeDirectImage(new Uint8Array(await file.arrayBuffer()))
    if (!cleaned) fail(400, '形象图无法解码或尺寸超出限制')
    key = `d/image-space/${crypto.randomUUID()}`; mime = cleaned!.mime
    if (!await c.env.BUCKET.put(key, cleaned!.bytes, { httpMetadata: { contentType: mime, cacheControl: 'private, no-store' } })) fail(503, '形象图保存失败')
  }
  const updated = await db.prepare(`UPDATE image_member_personas AS pe SET reference_key=?,reference_mime=?,updated_at=?
    WHERE group_id=? AND user_id=? AND reference_key IS ? AND ${currentPersona}`).bind(key, mime, now(), groupId, userId, current.reference_key).run()
  if (!updated.meta.changes) {
    if (key) await c.env.BUCKET.delete(key).catch(() => {})
    return fail(409, '画像已在别处修改，请刷新后重试')
  }
  if (current.reference_key) await c.env.BUCKET.delete(current.reference_key).catch(() => console.warn('persona_image_cleanup_pending'))
}

export async function deletePersona(c: C, groupId: number, userId: number) {
  const row = await c.env.DB.prepare(`DELETE FROM image_member_personas AS pe WHERE group_id=? AND user_id=? AND ${currentPersona} RETURNING reference_key`)
    .bind(groupId, userId).first<{ reference_key: string | null }>()
  if (!row) return fail(404, '画像不存在')
  if (row.reference_key) await c.env.BUCKET.delete(row.reference_key).catch(() => console.warn('persona_image_cleanup_pending'))
}

/**
 * 在提示词里找人物：长名字优先，命中的区间不重复计；同一人只算一次；最多 PERSONA_MAX_MATCHES 人。
 * exclude 为用户手动取消的成员。
 */
export function matchPersonas(rows: PersonaRow[], prompt: string, exclude: Set<number> = new Set()) {
  const text = prompt.normalize('NFKC')
  // 先列出所有出现位置；长名字优先占位，重叠的短名字作废；每人取最早出现的一处。
  const spans: { row: PersonaRow; name: string; from: number; to: number }[] = []
  for (const row of rows) {
    if (exclude.has(row.user_id)) continue
    for (const name of personaNames(row))
      for (let from = text.indexOf(name); from >= 0; from = text.indexOf(name, from + 1)) spans.push({ row, name, from, to: from + name.length })
  }
  spans.sort((a, b) => (b.to - b.from) - (a.to - a.from) || a.from - b.from)
  const taken: typeof spans = [], hits = new Map<number, { row: PersonaRow; name: string; at: number }>()
  for (const span of spans) {
    if (taken.some(t => span.from < t.to && span.to > t.from)) continue
    taken.push(span)
    const prior = hits.get(span.row.user_id)
    if (!prior || span.from < prior.at) hits.set(span.row.user_id, { row: span.row, name: span.name, at: span.from })
  }
  return [...hits.values()].sort((a, b) => a.at - b.at).slice(0, PERSONA_MAX_MATCHES)
}

/**
 * 把命中的人物整理成附在提示词后面的说明。只写外貌与记忆，不写账号。
 * imageAt 记录每人对应的参考图序号（从 1 起，已计入手动参考图），没有图的人不写序号。
 */
export function personaContext(matches: ReturnType<typeof matchPersonas>, imageAt: Map<number, number> = new Map()) {
  if (!matches.length) return ''
  const lines = matches.map(({ row, name }) => {
    const parts = [`「${name}」`]
    if (row.look) parts.push(`长相：${row.look}`)
    if (row.memory) parts.push(`特点：${row.memory}`)
    const at = imageAt.get(row.user_id)
    if (at) parts.push(`外貌参照第 ${at} 张参考图`)
    return '- ' + parts.join('；')
  })
  return `\n\n【画面中的人物】\n${lines.join('\n')}`
}

/**
 * 读出命中人物的参考图：优先专用形象图，其次站内头像。外链头像不拉取。
 * offset 为已占用的参考图张数，返回的序号据此顺延。
 */
export async function personaImages(c: C, matches: ReturnType<typeof matchPersonas>, limit: number, offset = 0) {
  const images: CleanImageReference[] = [], imageAt = new Map<number, number>()
  for (const { row } of matches) {
    if (images.length >= limit) break
    const bytes = await personaImageBytes(c, row)
    if (!bytes) continue
    const cleaned = await sanitizeDirectImage(bytes)
    if (!cleaned) continue
    images.push(cleaned)
    imageAt.set(row.user_id, offset + images.length)
  }
  return { images, imageAt }
}

async function personaImageBytes(c: C, row: PersonaRow): Promise<Uint8Array | null> {
  return personaImageFrom(c.env.BUCKET, c.env.PUBLIC_LINK_FETCH, new URL(c.req.url).host, row)
}

/** 与 personaImageBytes 相同的取图顺序，只依赖存储与抓取，供机器人回调这类没有请求上下文的场景使用。 */
export async function personaImageFrom(bucket: R2Bucket, linkFetch: C['env']['PUBLIC_LINK_FETCH'], host: string,
  row: Pick<PersonaRow, 'reference_key' | 'avatar'>): Promise<Uint8Array | null> {
  const key = row.reference_key && REFERENCE_KEY.test(row.reference_key) ? row.reference_key : avatarKey(row.avatar)
  if (key) {
    const object = await bucket.get(key)
    // 不同存储实现返回的对象不一定有 arrayBuffer()，统一从流里读。
    return object ? new Uint8Array(await new Response(object.body).arrayBuffer()) : null
  }
  // 外链头像走站内已有的受控抓取：只连公网地址、限时、限大小、校验真实格式。失败就只用文字描述。
  const url = externalAvatar(row.avatar)
  if (!url) return null
  const fetched = await fetchWebLinkCover(url, linkFetch, host).catch(() => null)
  return fetched?.bytes ?? null
}

/** 判断画像是否有可用的图片来源（专用形象图、站内头像或外链头像），不读取图片。 */
export const personaHasImage = (row: Pick<PersonaRow, 'reference_key' | 'avatar'>) =>
  !!(row.reference_key && REFERENCE_KEY.test(row.reference_key)) || !!avatarKey(row.avatar) || !!externalAvatar(row.avatar)
