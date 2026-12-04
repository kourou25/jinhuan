// 「抽一下」核心业务逻辑：原子开包结算、定时免费包恢复、等级与掉率、外群实名群像（全员 N~UR 五阶）、社区共创卡包/卡牌、图鉴、成就与全站榜单。
import { ensureCoinWallet } from '../farm/coin-packets'
import { randHex } from '../lib/crypto'
import {
  ACHIEVEMENTS, FREE_REFILL_CAP, FREE_REFILL_SECONDS, GENERIC_TALENTS, JINHUAN_FORMS, JINHUAN_USER_EXTRAS,
  MAX_LEVEL, MILESTONES, OWNER_TALENTS, PACK_MAP, PITY_SSR_LIMIT, RARITIES, RARITY_EXP,
  GIFT_CODE_MAP, RARITY_RANK, STARTER_FREE_PACKS, STATIC_CHARS, STATIC_CHAR_MAP, THEMES, THEME_MAP,
  expToNext, rarityRates, type Motif, type PackDef, type Rarity, type ThemeKey,
} from './draw-data'
import {
  getCustomPackById, getPackInventory, listCustomCardsByPack, loadCustomCardsByIds,
  loadCustomPackVerbs, prepareLegendLevelClaim, verifyAndPrepareMarketSlot,
  type CustomCardView, type CustomPackView, type DrawExtraGate,
} from './draw-ugc'

export type DrawErrorStatus = 400 | 401 | 403 | 404 | 409 | 429 | 503

export class DrawGameError extends Error {
  status: DrawErrorStatus
  constructor(message: string, status: DrawErrorStatus = 409) {
    super(message)
    this.status = status
  }
}

export interface DrawPlayerRow {
  user_id: number
  level: number
  exp: number
  free_packs: number
  free_refill_at: number
  total_draws: number
  total_ur: number
  total_ssr: number
  jinhuan_draws: number
  owner_hits: number
  best_score: number
  best_card_id: string | null
  claimed_milestones: string
  pity_ssr: number
  revision: number
  created_at: number
  updated_at: number
}

export interface DrawCardRow {
  id: string
  user_id: number
  batch_id: string
  batch_idx: number
  pack_id: string
  theme: ThemeKey
  char_key: string
  target_user_id: number | null
  rarity: Rarity
  form_label: string
  serial: number
  score: number
  stats: string
  talents: string
  is_new: number
  favorite: number
  created_at: number
}

export interface SiteMemberRow {
  id: number
  username: string
  name: string | null
  nick: string | null
  avatar: string | null
  created_at: number
}

export interface CardTalent {
  rarity: Rarity
  name: string
  desc: string
  odds: string
}

export interface HydratedCard {
  id: string
  batch_id: string
  pack_id: string
  theme: ThemeKey
  theme_name: string
  char_key: string
  target_user_id: number | null
  rarity: Rarity
  form_label: string
  name: string
  title: string
  era: string
  blurb: string
  quote: string | null
  avatar: string | null
  username: string | null
  is_owner_card: boolean
  motif: Motif
  bg_theme?: ThemeKey
  custom_bg?: string | null
  palette: [string, string, string]
  serial: number
  score: number
  stats: number[]
  talents: CardTalent[]
  is_new: boolean
  favorite: boolean
  action_verb: string | null
  created_at: number
}

const UGC_STAT_BASE: Record<Rarity, number> = { N: 54, R: 66, SR: 76, SSR: 86, UR: 94 }

// 外群（默认大群「迷友」，对应 identity-mask.ts 中的 ANON_GROUP_IDS = Set([1])）
export const OUTER_GROUP_ID = 1

export function parseOwnerIds(raw: string | undefined): number[] {
  return (raw ?? '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isSafeInteger(n) && n !== 0)
}

export function primaryOwnerId(raw: string | undefined): number {
  return parseOwnerIds(raw)[0] ?? 0
}

// 站长 / 外群群主自动识别：合并环境变量 ADMIN_USER_IDS 与外群 chat_groups.created_by
export async function resolveDrawOwnerIds(db: D1Database, base?: string | number[]): Promise<number[]> {
  const ids = Array.isArray(base)
    ? base.filter((n) => Number.isSafeInteger(n) && n !== 0)
    : parseOwnerIds(base)
  const set = new Set<number>(ids)
  try {
    const grp = await db.prepare('SELECT created_by FROM chat_groups WHERE id=?').bind(OUTER_GROUP_ID).first<{ created_by: number | null }>()
    const creator = Number(grp?.created_by)
    if (Number.isSafeInteger(creator) && creator !== 0) set.add(creator)
  } catch {
    // 兼容极简测试库（无 chat_groups 表时不阻断）
  }
  return [...set]
}

// 尽欢群像卡池：外群（group_id=1）成员与站长/群主默认加入（不强制关闭 1 群匿名聊天），随时可一键退出（draw_opt_out）。
// 主动退出、被 1 群封禁、停用、已合并退休的不进池。
const POOL_USER_WHERE = `u.kind='user' AND u.disabled=0
  AND NOT EXISTS(SELECT 1 FROM draw_opt_out o WHERE o.user_id=u.id)
  AND NOT EXISTS(SELECT 1 FROM chat_bans cb WHERE cb.group_id=${OUTER_GROUP_ID} AND cb.user_id=u.id)
  AND NOT EXISTS(SELECT 1 FROM account_retirements ar WHERE ar.source_id=u.id)`

// ?1 = 站长 id 列表 JSON
const POOL_WHERE = `${POOL_USER_WHERE}
  AND (EXISTS(SELECT 1 FROM chat_members cm WHERE cm.group_id=${OUTER_GROUP_ID} AND cm.user_id=u.id) OR u.id IN (SELECT value FROM json_each(?1)))`

export async function loadOuterGroupPool(db: D1Database, ownerIds: number[]): Promise<SiteMemberRow[]> {
  return (await db.prepare(
    `SELECT id,username,name,nick,avatar,created_at FROM (
       SELECT u.id,u.username,u.name,u.nick,u.avatar,u.created_at,u.last_seen
       FROM chat_members cm JOIN users u ON u.id=cm.user_id
       WHERE cm.group_id=${OUTER_GROUP_ID} AND ${POOL_USER_WHERE}
       UNION
       SELECT u.id,u.username,u.name,u.nick,u.avatar,u.created_at,u.last_seen
       FROM users u
       WHERE u.id IN (SELECT value FROM json_each(?1)) AND ${POOL_USER_WHERE}
     ) ORDER BY last_seen DESC, id ASC LIMIT 5000`,
  ).bind(JSON.stringify(ownerIds)).all<SiteMemberRow>()).results
}

export async function countOuterGroupPool(db: D1Database, ownerIds: number[]): Promise<number> {
  const row = await db.prepare(
    `SELECT COUNT(*) AS n FROM (
       SELECT u.id FROM chat_members cm JOIN users u ON u.id=cm.user_id
       WHERE cm.group_id=${OUTER_GROUP_ID} AND ${POOL_USER_WHERE}
       UNION
       SELECT u.id FROM users u
       WHERE u.id IN (SELECT value FROM json_each(?1)) AND ${POOL_USER_WHERE}
     )`,
  ).bind(JSON.stringify(ownerIds)).first<{ n: number }>()
  return Number(row?.n ?? 0)
}

// 这些人现在还能以实名出现在卡面上吗：已抽出的旧卡在展示时也要重新判断（退出、被封、停用后旧卡不再显示真名和头像）
export async function eligiblePoolIds(db: D1Database, ids: number[], ownerIds: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set()
  const rows = (await db.prepare(
    `SELECT u.id FROM users u WHERE u.id IN (SELECT value FROM json_each(?2)) AND ${POOL_WHERE}`,
  ).bind(JSON.stringify(ownerIds), JSON.stringify(ids)).all<{ id: number }>()).results
  return new Set(rows.map((r) => Number(r.id)))
}

// 默认在池；仅主动写入 draw_opt_out 时才表示已退出卡池
export const OPTED_OUT_SQL = 'SELECT 1 FROM draw_opt_out WHERE user_id=?1'

export async function isDrawOptedIn(db: D1Database, uid: number): Promise<boolean> {
  return !(await db.prepare('SELECT 1 FROM draw_opt_out WHERE user_id=?').bind(uid).first())
}

function secureRandInt(max: number): number {
  if (max <= 1) return 0
  const limit = Math.floor(4294967296 / max) * max
  let n: number
  do {
    n = crypto.getRandomValues(new Uint32Array(1))[0]
  } while (n >= limit)
  return n % max
}

function secureRandFloat(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)))

function memberDisplayName(u: { nick?: string | null; name?: string | null; username: string }) {
  return (u.nick || u.name || u.username || '群友').trim()
}

function hashSeed(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

// 计算当前可用免费包数量与下一次恢复倒计时
export function computeFreeRefill(row: DrawPlayerRow, t: number): { free_packs: number; free_refill_at: number; next_refill_in: number } {
  if (row.free_packs >= FREE_REFILL_CAP) {
    return { free_packs: row.free_packs, free_refill_at: t, next_refill_in: 0 }
  }
  const elapsed = Math.max(0, t - row.free_refill_at)
  const gained = Math.floor(elapsed / FREE_REFILL_SECONDS)
  if (gained <= 0) {
    return { free_packs: row.free_packs, free_refill_at: row.free_refill_at, next_refill_in: FREE_REFILL_SECONDS - elapsed }
  }
  const nextPacks = Math.min(FREE_REFILL_CAP, row.free_packs + gained)
  if (nextPacks >= FREE_REFILL_CAP) {
    return { free_packs: nextPacks, free_refill_at: t, next_refill_in: 0 }
  }
  const nextRefillAt = row.free_refill_at + gained * FREE_REFILL_SECONDS
  return {
    free_packs: nextPacks,
    free_refill_at: nextRefillAt,
    next_refill_in: Math.max(1, FREE_REFILL_SECONDS - (t - nextRefillAt)),
  }
}

export async function ensureDrawPlayer(db: D1Database, uid: number, t: number): Promise<DrawPlayerRow> {
  await db.prepare(
    `INSERT OR IGNORE INTO draw_players(user_id,level,exp,free_packs,free_refill_at,created_at,updated_at)
     SELECT id,1,0,?2,?3,?3,?3 FROM users WHERE id=?1 AND kind='user' AND disabled=0 AND NOT EXISTS(SELECT 1 FROM account_retirements WHERE source_id=?1)`,
  ).bind(uid, STARTER_FREE_PACKS, t).run()
  const row = await db.prepare('SELECT * FROM draw_players WHERE user_id=?').bind(uid).first<DrawPlayerRow>()
  if (!row) throw new DrawGameError('当前账号不可使用「抽一下」', 403)
  return row
}

export function formatPlayerView(row: DrawPlayerRow, t: number, balance: number, optOut: boolean) {
  const refill = computeFreeRefill(row, t)
  let claimed: number[] = []
  try { claimed = JSON.parse(row.claimed_milestones || '[]') } catch { claimed = [] }
  const claimable = MILESTONES.filter((m) => row.level >= m.level && !claimed.includes(m.level)).map((m) => m.level)
  return {
    level: row.level,
    exp: row.exp,
    next_exp: row.level >= MAX_LEVEL ? 0 : expToNext(row.level),
    free_packs: refill.free_packs,
    free_cap: FREE_REFILL_CAP,
    refill_seconds: FREE_REFILL_SECONDS,
    next_refill_in: refill.next_refill_in,
    total_draws: row.total_draws,
    total_ur: row.total_ur,
    total_ssr: row.total_ssr,
    jinhuan_draws: row.jinhuan_draws,
    owner_hits: row.owner_hits,
    best_score: row.best_score,
    best_card_id: row.best_card_id,
    pity_ssr: row.pity_ssr,
    pity_ssr_limit: PITY_SSR_LIMIT,
    claimed_milestones: claimed,
    claimable_milestones: claimable,
    balance,
    opt_out: optOut,
    rates: rarityRates('normal', row.level),
  }
}

function rollRarityAllowed(
  preset: PackDef['ratePreset'],
  level: number,
  allowed?: readonly Rarity[],
  minRarity?: Rarity,
  rand = secureRandFloat,
): Rarity {
  const rates = rarityRates(preset, level)
  const minRank = minRarity ? RARITY_RANK[minRarity] : 0
  const allowedSet = allowed && allowed.length ? new Set(allowed) : null
  let pool = RARITIES.filter((r) => RARITY_RANK[r] >= minRank && (!allowedSet || allowedSet.has(r)) && rates[r] > 0)
  if (!pool.length) {
    pool = RARITIES.filter((r) => RARITY_RANK[r] >= minRank && (!allowedSet || allowedSet.has(r)))
  }
  if (!pool.length && allowed && allowed.length) {
    pool = [...allowed]
  }
  if (!pool.length) return minRarity ?? 'N'
  const total = pool.reduce((s, r) => s + (rates[r] || 1), 0)
  let roll = rand() * total
  for (const r of pool) {
    roll -= (rates[r] || 1)
    if (roll <= 0) return r
  }
  return pool[pool.length - 1]
}

function pickTalents(rarity: Rarity, sig: { rarity: Rarity; name: string; desc: string; odds: string }, extraPool?: readonly CardTalent[], randInt = secureRandInt): CardTalent[] {
  const out: CardTalent[] = [sig]
  const used = new Set([sig.name])
  if (extraPool && extraPool.length) {
    const candidates = extraPool.filter((t) => !used.has(t.name))
    if (candidates.length) {
      const picked = candidates[randInt(candidates.length)]
      out.push(picked)
      used.add(picked.name)
    }
  }
  const tierOrder: Rarity[] = rarity === 'UR' ? ['UR', 'SSR', 'SR'] : rarity === 'SSR' ? ['SSR', 'SR', 'R'] : rarity === 'SR' ? ['SR', 'R', 'N'] : rarity === 'R' ? ['R', 'N'] : ['N', 'R']
  let guard = 0
  while (out.length < 3 && guard++ < 20) {
    const pickTier = tierOrder[Math.min(tierOrder.length - 1, out.length === 1 ? 0 : randInt(tierOrder.length))]
    const list = GENERIC_TALENTS[pickTier].filter((t) => !used.has(t.name))
    if (!list.length) continue
    const chosen = list[randInt(list.length)]
    out.push({ rarity: pickTier, name: chosen.name, desc: chosen.desc, odds: chosen.odds })
    used.add(chosen.name)
  }
  return out
}

function makeStatsForMember(uid: number, rarity: Rarity, randInt = secureRandInt): number[] {
  const base = JINHUAN_FORMS[rarity].statBase
  const seed = hashSeed(`jinhuan-member:${uid}`)
  return [0, 1, 2, 3, 4, 5].map((axis) => {
    const personalBias = ((seed >> (axis * 5)) & 31) - 15 // -15..+16 每位群友自带不同六维倾向
    const variance = randInt(13) - 6 // -6..+6 每次抽卡小幅波动
    return clamp(base + Math.round(personalBias * 0.55) + variance, 18, 100)
  })
}

function makeStatsForStatic(baseStats: [number, number, number, number, number, number], randInt = secureRandInt): number[] {
  return baseStats.map((v) => clamp(v + randInt(11) - 5, 15, 100))
}

function calcOverallScore(stats: number[], rarity: Rarity): number {
  const avg = stats.reduce((a, b) => a + b, 0) / stats.length
  const bonus = rarity === 'UR' ? 7 : rarity === 'SSR' ? 4 : rarity === 'SR' ? 2 : rarity === 'R' ? 0 : -2
  return clamp(avg + bonus, 20, 100)
}

function applyExp(level: number, exp: number, gained: number): { level: number; exp: number } {
  let lv = level
  let cur = exp + gained
  while (lv < MAX_LEVEL) {
    const need = expToNext(lv)
    if (cur < need) break
    cur -= need
    lv++
  }
  if (lv >= MAX_LEVEL) cur = 0
  return { level: lv, exp: cur }
}

export const JINHUAN_USER_PALETTES: readonly [string, string, string][] = [
  ['#133b30', '#256b56', '#f2cf78'],
  ['#1d2e4a', '#355685', '#9ee6ff'],
  ['#3c2142', '#6e3d78', '#ffb8e2'],
  ['#3d2b18', '#75532f', '#ffd782'],
  ['#19363d', '#2f6573', '#80f5df'],
  ['#4a192c', '#8c3152', '#ffd180'],
]

const VALID_BG_THEMES = new Set<ThemeKey>(['jinhuan', 'china', 'world', 'tech', 'anime', 'game', 'myth'])
const VALID_RARITIES = new Set<Rarity>(['N', 'R', 'SR', 'SSR', 'UR'])

export interface MemberCustomTalent {
  name: string
  desc: string
  rarity: Rarity
  by_uid?: number
  by_name?: string
}

export interface MemberFormConfig {
  title: string
  blurb: string
  quote: string
  bg_theme: ThemeKey
  custom_bg: string
  custom_avatar: string
  palette_idx: number // -1 = 默认
  talents: MemberCustomTalent[]
}

export interface MemberProfile {
  title: string
  quote: string
  talents: MemberCustomTalent[]
  forms: Record<Rarity, MemberFormConfig>
  updated_at: number
}

export type SubmissionKind = 'talent' | 'quote' | 'title' | 'blurb'

const cleanInlineText = (raw: unknown, maxLen: number) =>
  String(raw ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen)

const cleanRarity = (raw: unknown, fallback: Rarity = 'R'): Rarity => {
  const s = String(raw ?? '').trim().toUpperCase() as Rarity
  return VALID_RARITIES.has(s) ? s : fallback
}

const cleanBgTheme = (raw: unknown): ThemeKey => {
  const s = String(raw ?? '').trim().toLowerCase() as ThemeKey
  return VALID_BG_THEMES.has(s) ? s : 'jinhuan'
}

// 卡面图片只收站内图片（审查修复）：原版放行任意 https 地址，等于让任何人往所有抽到这张卡的人页面里塞外链图片（追踪像素 / 不良图片），
// 站内路径的正则还允许 ../ 跳到别的接口。
// 兼容用户复制同站完整地址（如 https://52dmeme.com/img/...）以及带 #av=... 裁剪参数的站内头像地址。
export const cleanSafeImgUrl = (raw: unknown, allowedOrigin?: string): string => {
  let s = String(raw ?? '').trim().slice(0, 400)
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s)
      if (!allowedOrigin || u.origin !== allowedOrigin || u.search) return ''
      s = u.pathname + u.hash
    } catch {
      return ''
    }
  }
  s = s.slice(0, 300)
  if (!s || s.includes('..') || s.includes('//')) return ''
  if (/^\/img\/a\/\d{4}\/\d{2}\/[a-f0-9]{24}\.(?:gif|webp|png|jpg)(?:#av=\d{1,4},\d{1,4},(?:0|90|180|270),[\d.]{1,8},[\d.]{1,8},[\d.]{1,8})?$/.test(s)) return s
  if (/^\/img\/[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(s) && !/^\/img\/[dqx]\//.test(s)) return s
  if (/^\/draw-bg\/[a-z]+\.webp$/.test(s)) return s
  return ''
}

export function validateSafeImgUrl(raw: unknown, label: string, allowedOrigin?: string): string {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) return ''
  const cleaned = cleanSafeImgUrl(trimmed, allowedOrigin)
  if (!cleaned) {
    throw new DrawGameError(`${label}仅支持本站图片地址（/img/... 或同站链接），也可以直接点击「上传图片」本地上传`, 400)
  }
  return cleaned
}

export async function claimDrawImageUploads(db: D1Database, uid: number, urls: string[]): Promise<void> {
  const keys = [...new Set(
    urls
      .filter((u) => typeof u === 'string' && u.startsWith('/img/'))
      .map((u) => u.slice(5).split('#')[0])
      .filter((k) => k && !/^[dqx]\//.test(k)),
  )]
  if (!keys.length) return
  try {
    await db.prepare(
      `UPDATE uploads SET used=1 WHERE user_id=? AND used=0 AND key IN (SELECT value FROM json_each(?))`,
    ).bind(uid, JSON.stringify(keys)).run()
  } catch {
    // 兼容未建 uploads 表的轻量单测库
  }
}

export function emptyFormConfig(): MemberFormConfig {
  return { title: '', blurb: '', quote: '', bg_theme: 'jinhuan', custom_bg: '', custom_avatar: '', palette_idx: -1, talents: [] }
}

export function emptyFormsMap(): Record<Rarity, MemberFormConfig> {
  return {
    N: emptyFormConfig(),
    R: emptyFormConfig(),
    SR: emptyFormConfig(),
    SSR: emptyFormConfig(),
    UR: emptyFormConfig(),
  }
}

export function parseCustomTalents(raw: unknown, defaultRarity: Rarity = 'R'): MemberCustomTalent[] {
  let arr: unknown[] = []
  if (typeof raw === 'string') {
    try { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) arr = parsed } catch { arr = [] }
  } else if (Array.isArray(raw)) {
    arr = raw
  }
  const out: MemberCustomTalent[] = []
  const seen = new Set<string>()
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const name = cleanInlineText(rec.name, 16)
    if (!name || seen.has(name)) continue
    seen.add(name)
    const desc = cleanInlineText(rec.desc, 80)
    const rarity = cleanRarity(rec.rarity, defaultRarity)
    const entry: MemberCustomTalent = { name, desc, rarity }
    if (Number.isSafeInteger(Number(rec.by_uid)) && Number(rec.by_uid) !== 0) entry.by_uid = Number(rec.by_uid)
    const byName = cleanInlineText(rec.by_name, 32)
    if (byName) entry.by_name = byName
    out.push(entry)
    // 不限普通使用条数，仅设极宽防护阈值防止恶意超大报文
    if (out.length >= 200) break
  }
  return out
}

export function parseMemberForms(
  rawForms: unknown,
  legacy?: { title?: string; quote?: string; talents?: MemberCustomTalent[] },
  opts?: { allowedOrigin?: string; strictImg?: boolean },
): Record<Rarity, MemberFormConfig> {
  const forms = emptyFormsMap()
  let obj: Record<string, unknown> = {}
  if (typeof rawForms === 'string') {
    try { const parsed = JSON.parse(rawForms); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) obj = parsed as Record<string, unknown> } catch { obj = {} }
  } else if (rawForms && typeof rawForms === 'object' && !Array.isArray(rawForms)) {
    obj = rawForms as Record<string, unknown>
  }

  let hasAnyForm = false
  for (const r of RARITIES) {
    const raw = obj[r]
    if (!raw || typeof raw !== 'object') continue
    hasAnyForm = true
    const rec = raw as Record<string, unknown>
    const pIdx = Number(rec.palette_idx)
    const customBg = opts?.strictImg
      ? validateSafeImgUrl(rec.custom_bg, `${r} 形态自定义背景`, opts.allowedOrigin)
      : cleanSafeImgUrl(rec.custom_bg, opts?.allowedOrigin)
    const customAv = opts?.strictImg
      ? validateSafeImgUrl(rec.custom_avatar, `${r} 形态自定义头像`, opts.allowedOrigin)
      : cleanSafeImgUrl(rec.custom_avatar, opts?.allowedOrigin)
    forms[r] = {
      title: cleanInlineText(rec.title, 18),
      blurb: cleanInlineText(rec.blurb, 80),
      quote: cleanInlineText(rec.quote, 80),
      bg_theme: cleanBgTheme(rec.bg_theme),
      custom_bg: customBg,
      custom_avatar: customAv,
      palette_idx: Number.isInteger(pIdx) && pIdx >= 0 && pIdx < JINHUAN_USER_PALETTES.length ? pIdx : -1,
      talents: parseCustomTalents(rec.talents, r),
    }
  }

  // 兼容旧单层配置（若 forms_json 为空且旧字段有值）
  if (!hasAnyForm && legacy && (legacy.title || legacy.quote || legacy.talents?.length)) {
    for (const r of RARITIES) {
      forms[r].title = legacy.title || ''
      forms[r].quote = legacy.quote || ''
      forms[r].talents = (legacy.talents || []).map((t) => ({ ...t }))
    }
  }
  return forms
}

function buildCustomTalentsForRoll(
  displayName: string,
  cardRarity: Rarity,
  formTalents: MemberCustomTalent[],
  fallbackPrimary: CardTalent,
  fallbackExtras: readonly CardTalent[] | undefined,
  randInt: (max: number) => number,
): CardTalent[] {
  if (!formTalents.length) return pickTalents(cardRarity, fallbackPrimary, fallbackExtras, randInt)
  // 洗牌后抽取最多 3 条用户自定义天赋（保留每条天赋自己设定的稀有度！）
  const pool = [...formTalents]
  for (let i = pool.length - 1; i > 0; i--) {
    const j = randInt(i + 1)
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  const picked: CardTalent[] = pool.slice(0, 3).map((ct) => ({
    rarity: ct.rarity,
    name: ct.name,
    desc: ct.desc || `${displayName} 的专属梗印记。`,
    odds: ct.by_name ? `由 ${ct.by_name} 投稿` : '卡面定制',
  }))
  if (picked.length >= 3) return picked
  const fillers = pickTalents(cardRarity, picked[0], fallbackExtras, randInt)
  const used = new Set(picked.map((x) => x.name))
  for (const f of fillers) {
    if (picked.length >= 3) break
    if (!used.has(f.name)) { used.add(f.name); picked.push(f) }
  }
  return picked
}

async function loadMemberProfilesMap(db: D1Database, userIds: number[]): Promise<Map<number, MemberProfile>> {
  const map = new Map<number, MemberProfile>()
  if (!userIds.length) return map
  try {
    const rows = (await db.prepare(
      `SELECT user_id,custom_title,custom_quote,custom_talents,forms_json,updated_at
       FROM draw_member_profiles WHERE user_id IN (SELECT value FROM json_each(?))`,
    ).bind(JSON.stringify(userIds)).all<{
      user_id: number; custom_title: string; custom_quote: string; custom_talents: string; forms_json?: string; updated_at: number
    }>()).results
    for (const r of rows) {
      const legacyTitle = cleanInlineText(r.custom_title, 18)
      const legacyQuote = cleanInlineText(r.custom_quote, 80)
      const legacyTalents = parseCustomTalents(r.custom_talents, 'R')
      const forms = parseMemberForms(r.forms_json, { title: legacyTitle, quote: legacyQuote, talents: legacyTalents })
      map.set(r.user_id, {
        title: legacyTitle || forms.N.title || forms.R.title || '',
        quote: legacyQuote || forms.N.quote || forms.R.quote || '',
        talents: legacyTalents,
        forms,
        updated_at: Number(r.updated_at || 0),
      })
    }
  } catch {
    // 兼容未建表的旧单测库
  }
  return map
}

export async function hydrateCards(db: D1Database, rows: DrawCardRow[], ownerIds: number[]): Promise<HydratedCard[]> {
  if (!rows.length) return []
  const ownerSet = new Set(ownerIds)
  const targetIds = [...new Set(rows.map((r) => r.target_user_id).filter((id): id is number => Number.isSafeInteger(id) && id !== 0))]
  const customCardIds = [...new Set(rows.filter((r) => r.char_key.startsWith('custom:')).map((r) => r.char_key.slice(7)))]
  const customPackIds = [...new Set(rows.filter((r) => r.pack_id.startsWith('cp_')).map((r) => r.pack_id))]
  const memberMap = new Map<number, SiteMemberRow>()
  let profileMap = new Map<number, MemberProfile>()

  const [membersRes, profiles, customCardMap, customPackVerbs, eligible] = await Promise.all([
    targetIds.length
      ? db.prepare(
          `SELECT id,username,name,nick,avatar,created_at FROM users WHERE id IN (SELECT value FROM json_each(?))`,
        ).bind(JSON.stringify(targetIds)).all<SiteMemberRow>()
      : Promise.resolve({ results: [] as SiteMemberRow[] }),
    targetIds.length ? loadMemberProfilesMap(db, targetIds) : Promise.resolve(new Map<number, MemberProfile>()),
    loadCustomCardsByIds(db, customCardIds),
    loadCustomPackVerbs(db, customPackIds),
    eligiblePoolIds(db, targetIds, ownerIds),
  ])
  for (const m of membersRes.results) if (eligible.has(m.id)) memberMap.set(m.id, m)
  profileMap = profiles

  return rows.map((r) => {
    const theme = THEME_MAP.get(r.theme)
    const stats = (() => { try { return JSON.parse(r.stats) as number[] } catch { return [60, 60, 60, 60, 60, 60] } })()
    const talents = (() => { try { return JSON.parse(r.talents) as CardTalent[] } catch { return [] } })()
    const pack = PACK_MAP.get(r.pack_id)
    const actionVerb = pack?.actionVerb ?? customPackVerbs.get(r.pack_id) ?? (r.theme === 'jinhuan' ? '草饲' : null)

    if (r.char_key.startsWith('custom:')) {
      const cc = customCardMap.get(r.char_key.slice(7))
      const palette: [string, string, string] =
        cc && cc.palette_idx >= 0 && cc.palette_idx < JINHUAN_USER_PALETTES.length
          ? [...JINHUAN_USER_PALETTES[cc.palette_idx]] as [string, string, string]
          : [...JINHUAN_USER_PALETTES[hashSeed(r.char_key) % JINHUAN_USER_PALETTES.length]] as [string, string, string]
      return {
        id: r.id, batch_id: r.batch_id, pack_id: r.pack_id, theme: cc?.bg_theme || r.theme,
        theme_name: '社区共创',
        char_key: r.char_key, target_user_id: null,
        rarity: r.rarity, form_label: r.form_label || cc?.title || `${r.rarity} 阶共创`,
        name: cc?.name || '社区共创角色',
        title: cc?.title || r.form_label || `${r.rarity} 阶共创`,
        era: cc ? `${cc.era || '社区共创'} · by ${cc.creator_name}` : '社区共创',
        blurb: cc?.blurb || '由尽欢群友在卡包工坊中亲手共创的角色。',
        quote: cc?.quote || null,
        avatar: cc?.custom_avatar || null,
        username: null,
        is_owner_card: false,
        motif: 'jinhuan',
        bg_theme: cc?.bg_theme || r.theme,
        custom_bg: cc?.custom_bg || null,
        palette,
        serial: r.serial, score: r.score, stats, talents,
        is_new: !!r.is_new, favorite: !!r.favorite,
        action_verb: actionVerb,
        created_at: r.created_at,
      }
    }

    if (r.theme === 'jinhuan' && !(r.target_user_id && memberMap.has(r.target_user_id))) {
      // 本人已退出卡池 / 开了 1 群匿名 / 被封禁或停用：旧卡只留稀有度和分数，不再显示名字、头像、用户名和写给 TA 的语录与天赋
      const formDef = JINHUAN_FORMS[r.rarity]
      return {
        id: r.id, batch_id: r.batch_id, pack_id: r.pack_id, theme: r.theme,
        theme_name: theme?.name ?? '尽欢群像',
        char_key: 'user:hidden', target_user_id: null,
        rarity: r.rarity, form_label: formDef.label,
        name: '尽欢群友', title: formDef.label, era: '尽欢群像',
        blurb: '这位群友已不在群像卡池中，卡面已隐藏。',
        quote: null, avatar: null, username: null, is_owner_card: false,
        motif: 'jinhuan', bg_theme: 'jinhuan', custom_bg: null,
        palette: [...JINHUAN_USER_PALETTES[0]] as [string, string, string],
        serial: r.serial, score: r.score, stats,
        talents: talents.map((t) => ({ rarity: t.rarity, name: '群像印记', desc: '卡面已隐藏', odds: '' })),
        is_new: !!r.is_new, favorite: !!r.favorite,
        action_verb: actionVerb,
        created_at: r.created_at,
      }
    }

    if (r.theme === 'jinhuan') {
      const m = r.target_user_id ? memberMap.get(r.target_user_id) : undefined
      const prof = r.target_user_id ? profileMap.get(r.target_user_id) : undefined
      const fcfg = prof?.forms?.[r.rarity]
      const isOwnerCard = !!(r.target_user_id && ownerSet.has(r.target_user_id))
      const displayName = m ? memberDisplayName(m) : '尽欢群友'
      const extra = (m && (JINHUAN_USER_EXTRAS[m.username] || JINHUAN_USER_EXTRAS[String(m.id)])) || undefined
      const joinedYear = m?.created_at ? new Date((m.created_at + 28800) * 1000).toISOString().slice(0, 7) : '尽欢社区'
      const formDef = JINHUAN_FORMS[r.rarity]
      const palette: [string, string, string] =
        fcfg && fcfg.palette_idx >= 0 && fcfg.palette_idx < JINHUAN_USER_PALETTES.length
          ? [...JINHUAN_USER_PALETTES[fcfg.palette_idx]] as [string, string, string]
          : isOwnerCard
            ? ['#233b2e', '#3a664e', '#f2cf78']
            : [...JINHUAN_USER_PALETTES[hashSeed(r.char_key) % JINHUAN_USER_PALETTES.length]] as [string, string, string]
      const quote = fcfg?.quote || prof?.quote || (extra?.quotes?.length ? extra.quotes[r.serial % extra.quotes.length] : null)
      const customTitle = fcfg?.title || prof?.title || extra?.title
      const customBlurb = fcfg?.blurb || formDef.blurb
      return {
        id: r.id, batch_id: r.batch_id, pack_id: r.pack_id, theme: r.theme,
        theme_name: theme?.name ?? '尽欢群像',
        char_key: r.char_key, target_user_id: r.target_user_id,
        rarity: r.rarity, form_label: customTitle || r.form_label || formDef.label,
        name: displayName,
        title: customTitle || (isOwnerCard ? `站长 · ${formDef.label}` : formDef.label),
        era: `入站 ${joinedYear} · @${m?.username ?? 'jinhuan'}`,
        blurb: customBlurb,
        quote,
        avatar: fcfg?.custom_avatar || m?.avatar || null,
        username: m?.username ?? null,
        is_owner_card: isOwnerCard,
        motif: 'jinhuan',
        bg_theme: fcfg?.bg_theme || 'jinhuan',
        custom_bg: fcfg?.custom_bg || null,
        palette,
        serial: r.serial, score: r.score, stats, talents,
        is_new: !!r.is_new, favorite: !!r.favorite,
        action_verb: actionVerb,
        created_at: r.created_at,
      }
    }

    const ch = STATIC_CHAR_MAP.get(r.char_key)
    return {
      id: r.id, batch_id: r.batch_id, pack_id: r.pack_id, theme: r.theme,
      theme_name: theme?.name ?? r.theme,
      char_key: r.char_key, target_user_id: null,
      rarity: r.rarity, form_label: r.form_label || ch?.title || '',
      name: ch?.name ?? r.char_key,
      title: ch?.title ?? '',
      era: ch?.era ?? '',
      blurb: ch?.blurb ?? '',
      quote: null,
      avatar: null,
      username: null,
      is_owner_card: false,
      motif: ch?.motif ?? 'moon',
      palette: ch?.palette ?? ['#1f3644', '#385f75', '#e2c07a'],
      serial: r.serial, score: r.score, stats, talents,
      is_new: !!r.is_new, favorite: !!r.favorite,
      action_verb: actionVerb,
      created_at: r.created_at,
    }
  })
}

// 礼物码：预制的彩蛋码直接发一张指定角色/群友的卡；每个用户每个码只能领一次。
export async function redeemDrawGift(
  db: D1Database,
  uid: number,
  rawCode: string,
  ownerIds: number[],
  now: number,
): Promise<{ card: HydratedCard; already: boolean; code: string }> {
  const code = String(rawCode || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
  if (!code || code.length > 32) throw new DrawGameError('礼物码无效', 404)
  const def = GIFT_CODE_MAP.get(code)
  if (!def) throw new DrawGameError('礼物码无效', 404)

  const claim = await db.prepare('SELECT card_id FROM draw_gift_claims WHERE user_id=? AND code=?').bind(uid, code).first<{ card_id: string }>()
  if (claim) {
    const rows = (await db.prepare('SELECT * FROM draw_cards WHERE id=? AND user_id=?').bind(claim.card_id, uid).all<DrawCardRow>()).results
    if (rows.length) return { card: (await hydrateCards(db, rows, ownerIds))[0], already: true, code }
    throw new DrawGameError('这个礼物码已经领取过了', 409)
  }

  let theme: ThemeKey
  let charKey: string
  let targetUserId: number | null = null
  let rarity: Rarity
  let formLabel: string
  let stats: number[]
  let talents: CardTalent[]

  if (def.kind === 'static') {
    const ch = def.key ? STATIC_CHAR_MAP.get(def.key) : undefined
    if (!ch) throw new DrawGameError('礼物码对应的角色不存在', 404)
    rarity = def.rarity || ch.rarity
    theme = ch.theme
    charKey = ch.key
    formLabel = ch.title
    stats = makeStatsForStatic(ch.stats)
    talents = pickTalents(rarity, { rarity, name: ch.sigTalent.name, desc: ch.sigTalent.desc, odds: '礼物码限定' })
  } else {
    const resolvedOwnerIds = await resolveDrawOwnerIds(db, ownerIds)
    const members = await loadOuterGroupPool(db, resolvedOwnerIds)
    if (!members.length) throw new DrawGameError('尽欢群像池暂时没有可用成员', 409)
    const ownerSet = new Set(resolvedOwnerIds)
    let member: SiteMemberRow | undefined
    if (def.kind === 'owner') member = members.find((m) => ownerSet.has(m.id))
    else if (def.kind === 'member') {
      const want = String(def.username || '').toLowerCase()
      member = members.find((m) => m.username.toLowerCase() === want)
    } else {
      const normal = members.filter((m) => !ownerSet.has(m.id))
      if (normal.length) member = normal[secureRandInt(normal.length)]
    }
    if (!member) throw new DrawGameError('礼物码对应的群友不在池子里', 404)
    const isOwner = def.kind === 'owner' || ownerSet.has(member.id)
    rarity = def.rarity || 'SSR'
    theme = 'jinhuan'
    charKey = `user:${member.id}`
    targetUserId = member.id
    formLabel = JINHUAN_FORMS[rarity].label
    stats = makeStatsForMember(member.id, rarity)
    const profMap = await loadMemberProfilesMap(db, [member.id])
    const prof = profMap.get(member.id)
    const formCfg = prof?.forms?.[rarity]
    if (formCfg?.title) formLabel = formCfg.title
    const formTalents = formCfg?.talents?.length ? formCfg.talents : (prof?.talents || [])
    const extra = JINHUAN_USER_EXTRAS[member.username] || JINHUAN_USER_EXTRAS[String(member.id)]
    const extraMeme = extra?.memes?.length ? extra.memes[secureRandInt(extra.memes.length)] : null
    const fallbackSig: CardTalent = extraMeme
      ? { rarity, name: extraMeme, desc: `${memberDisplayName(member)} 在尽欢的专属名场面印记。`, odds: '群友专属' }
      : { rarity, name: `${JINHUAN_FORMS[rarity].label} · 印记`, desc: `${memberDisplayName(member)} 的 ${rarity} 阶群像形态，由礼物码直接点亮。`, odds: '礼物码限定' }
    talents = buildCustomTalentsForRoll(memberDisplayName(member), rarity, formTalents, fallbackSig, isOwner ? OWNER_TALENTS : undefined, secureRandInt)
  }

  const score = calcOverallScore(stats, rarity)
  const owned = await db.prepare('SELECT 1 FROM draw_collection WHERE user_id=? AND char_key=? AND rarity=?').bind(uid, charKey, rarity).first()
  const isNew = owned ? 0 : 1
  const id = randHex(8)
  const serial = 1 + secureRandInt(99999999) + RARITY_RANK[rarity] * 100000000
  const row: DrawCardRow = {
    id, user_id: uid, batch_id: 'gift', batch_idx: 0, pack_id: 'gift', theme, char_key: charKey,
    target_user_id: targetUserId, rarity, form_label: formLabel, serial, score,
    stats: JSON.stringify(stats), talents: JSON.stringify(talents), is_new: isNew, favorite: 0, created_at: now,
  }

  await db.batch([
    db.prepare('INSERT OR IGNORE INTO draw_gift_claims(user_id,code,card_id,claimed_at) VALUES(?,?,?,?)')
      .bind(uid, code, id, now),
    db.prepare(
      `INSERT INTO draw_cards(id,user_id,batch_id,batch_idx,pack_id,theme,char_key,target_user_id,rarity,form_label,serial,score,stats,talents,is_new,favorite,created_at)
       SELECT ?,?,'gift',0,'gift',?,?,?,?,?,?,?,?,?,?,0,?
       WHERE EXISTS(SELECT 1 FROM draw_gift_claims WHERE user_id=? AND code=? AND card_id=?)`,
    ).bind(id, uid, theme, charKey, targetUserId, rarity, formLabel, serial, score, row.stats, row.talents, isNew, now, uid, code, id),
    db.prepare(
      `INSERT INTO draw_collection(user_id,theme,char_key,rarity,count,best_score,best_card_id,first_at,last_at)
       SELECT ?,?,?,?,1,?,?,?,?
       WHERE EXISTS(SELECT 1 FROM draw_gift_claims WHERE user_id=? AND code=? AND card_id=?)
       ON CONFLICT(user_id,char_key,rarity) DO UPDATE SET
         count=count+1, last_at=excluded.last_at,
         best_score=CASE WHEN excluded.best_score>best_score THEN excluded.best_score ELSE best_score END,
         best_card_id=CASE WHEN excluded.best_score>best_score THEN excluded.best_card_id ELSE best_card_id END`,
    ).bind(uid, theme, charKey, rarity, score, id, now, now, uid, code, id),
  ])

  const rows = (await db.prepare('SELECT * FROM draw_cards WHERE id=? AND user_id=?').bind(id, uid).all<DrawCardRow>()).results
  if (!rows.length) throw new DrawGameError('这个礼物码已经领取过了', 409)
  return { card: (await hydrateCards(db, rows, ownerIds))[0], already: false, code }
}

export async function openDrawPack(
  db: D1Database,
  p: {
    uid: number
    requestId: string
    packId: string
    useFree?: boolean
    useInventory?: boolean
    marketSlotIdx?: number
    freeLegendLevel?: number
    ownerIds: number[]
    t: number
  },
  randFloat = secureRandFloat,
  randInt = secureRandInt,
) {
  if (!/^[0-9a-f-]{36}$/i.test(p.requestId)) throw new DrawGameError('请求编号无效', 400)
  const pack: PackDef | CustomPackView | null = PACK_MAP.get(p.packId) ?? (await getCustomPackById(db, p.packId))
  if (!pack) throw new DrawGameError('卡包不存在或已下架', 404)
  const customPack: CustomPackView | null = 'is_custom' in pack && pack.is_custom ? pack : null
  const isCustomPack = !!customPack

  // 幂等检查：同 request_id 直接返回原批次结果
  const existingRows = (await db.prepare(
    'SELECT * FROM draw_cards WHERE user_id=? AND batch_id=? ORDER BY batch_idx ASC',
  ).bind(p.uid, p.requestId).all<DrawCardRow>()).results
  if (existingRows.length) {
    if (existingRows[0].pack_id !== pack.id) throw new DrawGameError('请求编号已用于其他卡包', 409)
    const player = await ensureDrawPlayer(db, p.uid, p.t)
    const w = await db.prepare('SELECT balance FROM coin52_wallets WHERE user_id=?').bind(p.uid).first<{ balance: number }>()
    const opt = await db.prepare(OPTED_OUT_SQL).bind(p.uid).first()
    const inventory = await getPackInventory(db, p.uid)
    return {
      cards: await hydrateCards(db, existingRows, p.ownerIds),
      player: formatPlayerView(player, p.t, Number(w?.balance ?? 0), !!opt),
      inventory,
      new_achievements: [] as string[],
      used_free: false,
      used_inventory: false,
      paid: 0,
      duplicate_request: true,
    }
  }

  const player = await ensureDrawPlayer(db, p.uid, p.t)
  const refill = computeFreeRefill(player, p.t)
  let canUseFree = false
  let canUseInv = false
  let cost = pack.price
  let extraGate: DrawExtraGate | null = null

  if (p.freeLegendLevel != null) {
    if (pack.id !== 'legend-pack') throw new DrawGameError('升级免费领取仅限传说棱镜包', 400)
    extraGate = await prepareLegendLevelClaim(db, p.uid, player.level, p.freeLegendLevel, p.t)
    cost = 0
  } else if (p.marketSlotIdx != null) {
    extraGate = await verifyAndPrepareMarketSlot(db, p.uid, p.marketSlotIdx, pack.id, p.t)
    cost = pack.price
  } else if (pack.id === 'mix-basic' && p.useFree !== false && refill.free_packs > 0) {
    canUseFree = true
    cost = 0
  } else {
    let invQty = 0
    try {
      const invRow = await db.prepare('SELECT qty FROM draw_pack_inventory WHERE user_id=? AND pack_id=?').bind(p.uid, pack.id).first<{ qty: number }>()
      invQty = Number(invRow?.qty ?? 0)
    } catch { invQty = 0 }
    if (invQty > 0 && p.useInventory !== false) {
      canUseInv = true
      cost = 0
    } else {
      throw new DrawGameError(`背包里没有「${pack.name}」了，请先去「市场」购买或领取后再回来撕开`, 409)
    }
  }

  const resolvedOwnerIds = await resolveDrawOwnerIds(db, p.ownerIds)
  // 没配置站长时原版退回 ownerId=买家本人：先扣再原样打回，等于免费开付费包（审查修复：没有收款人就直接扣掉）
  const hasOwner = resolvedOwnerIds.length > 0
  const ownerId = resolvedOwnerIds[0] || p.uid
  const ownerSet = new Set(resolvedOwnerIds)

  await ensureCoinWallet(db, p.uid, p.t)
  if (cost > 0 && ownerId !== p.uid) await ensureCoinWallet(db, ownerId, p.t)

  // 加载已拥有图鉴，用于精确计算 NEW 与双倍经验
  const colRows = (await db.prepare('SELECT char_key,rarity,theme FROM draw_collection WHERE user_id=?').bind(p.uid).all<{ char_key: string; rarity: Rarity; theme: ThemeKey }>()).results
  const ownedSet = new Set(colRows.map((c) => `${c.char_key}|${c.rarity}`))
  const ownedThemes = new Set<string>(colRows.map((c) => c.theme))
  const existingAch = new Set((await db.prepare('SELECT ach_id FROM draw_achievements WHERE user_id=?').bind(p.uid).all<{ ach_id: string }>()).results.map((a) => a.ach_id))

  // 解析本包包含的三类卡池：1) 外群实名群友池  2) 社区共创卡池  3) 预制主题静态池
  const needJinhuan = customPack ? customPack.include_jinhuan : (pack.theme === 'jinhuan' || pack.theme === 'all')
  const staticThemes: ThemeKey[] = customPack
    ? customPack.base_themes
    : pack.theme === 'all'
      ? ['china', 'world', 'tech', 'anime', 'game', 'myth']
      : pack.theme === 'jinhuan' ? [] : [pack.theme as ThemeKey]

  let siteMembers: SiteMemberRow[] = []
  let siteProfileMap = new Map<number, MemberProfile>()
  if (needJinhuan) {
    siteMembers = await loadOuterGroupPool(db, resolvedOwnerIds)
    if (siteMembers.length) {
      siteProfileMap = await loadMemberProfilesMap(db, siteMembers.map((m) => m.id))
    }
  }

  // 社区共创卡只从挂载它的卡包里抽（审查修复）：原版基础包 / 全主题混池会吸纳全站所有未经审核的共创卡，
  // 任何人写的卡（可以写真人）都会直接进所有人的免费包。官方预制包只有管理员能往里挂卡（见 saveCustomCard）。
  const customCards: CustomCardView[] = await listCustomCardsByPack(db, pack.id)

  if (!siteMembers.length && !staticThemes.length && !customCards.length) {
    throw new DrawGameError(
      isCustomPack ? '这个自定义卡包里还没有卡牌，请先往里面添加卡牌或勾选基础主题 / 群友池' : '该卡包暂时没有可用角色',
      409,
    )
  }

  // 逐张模拟抽取
  const planned: DrawCardRow[] = []
  let pitySsr = player.pity_ssr
  let gainedExp = 0
  let gainedUr = 0
  let gainedSsr = 0
  let gainedJinhuan = 0
  let gainedOwnerHits = 0
  let bestScore = player.best_score
  let bestCardId = player.best_card_id
  let gotJinhuanUr = false
  let gotSrOrAbove = false
  let gotScore95 = false

  // 保底：如果前 count-1 张都没达到 guarantee，最后一张强制保底
  let hitGuarantee = !pack.guarantee
  const baseAllowedRarities: Rarity[] | undefined = customPack ? customPack.allowed_rarities : undefined
  // 稀有度只由服务端掷骰决定（审查修复）：原版只有共创卡的包会把可出稀有度收窄到卡池里有的稀有度，
  // 自建一个最低价的包、里面只放 UR 卡就能按 N 包价格每张出 UR，刷经验和榜单。
  const effectiveAllowedRarities: Rarity[] | undefined = baseAllowedRarities
  const allowsHighRarity = !effectiveAllowedRarities || effectiveAllowedRarities.some((r) => RARITY_RANK[r] >= RARITY_RANK.SSR)

  // 防重抽机制：同稀有度优先必定抽出尚未拥有的新卡（多主题包会优先挑还有未拥有卡的主题）；
  // 若该稀有度已全部集齐，则优先保证同一包内不重复；仅当池子总量小于出卡张数时才兜底允许重复。
  const batchKeys = new Set<string>()
  const pickFresh = <T>(list: T[], keyOf: (item: T) => string): T => {
    const unowned = list.filter((x) => {
      const k = keyOf(x)
      return !ownedSet.has(k) && !batchKeys.has(k)
    })
    if (unowned.length) return unowned[randInt(unowned.length)]
    const notInBatch = list.filter((x) => !batchKeys.has(keyOf(x)))
    if (notInBatch.length) return notInBatch[randInt(notInBatch.length)]
    return list[randInt(list.length)]
  }
  const customPoolFor = (rar: Rarity): CustomCardView[] => {
    const rank = RARITY_RANK[rar]
    const exact = customCards.filter((c) => c.rarity === rar)
    if (exact.length) return exact
    const nearest = (list: CustomCardView[], pickMax: boolean) => {
      const target = list.reduce((acc, c) => (pickMax ? Math.max(acc, RARITY_RANK[c.rarity]) : Math.min(acc, RARITY_RANK[c.rarity])), pickMax ? -1 : 99)
      return list.filter((c) => RARITY_RANK[c.rarity] === target)
    }
    const lower = customCards.filter((c) => RARITY_RANK[c.rarity] < rank)
    if (lower.length) return nearest(lower, true)
    const higher = customCards.filter((c) => RARITY_RANK[c.rarity] > rank)
    return higher.length ? nearest(higher, false) : customCards
  }
  const staticPoolFor = (th: ThemeKey, rar: Rarity, minRar?: Rarity) => {
    const exact = STATIC_CHARS.filter((c) => c.theme === th && c.rarity === rar)
    if (exact.length) return exact
    const minRank = minRar ? RARITY_RANK[minRar] : 0
    const atLeast = minRank > 0 ? STATIC_CHARS.filter((c) => c.theme === th && RARITY_RANK[c.rarity] >= minRank) : []
    return atLeast.length ? atLeast : STATIC_CHARS.filter((c) => c.theme === th)
  }
  const hasFreshIn = (src: 'custom' | ThemeKey, rar: Rarity, minRar?: Rarity, checkOwned = true): boolean => {
    const ok = (k: string) => (!checkOwned || !ownedSet.has(k)) && !batchKeys.has(k)
    if (src === 'custom') return customCards.length > 0 && customPoolFor(rar).some((c) => ok(`custom:${c.id}|${rar}`))
    if (src === 'jinhuan') return siteMembers.some((m) => ok(`user:${m.id}|${rar}`))
    return staticPoolFor(src, rar, minRar).some((c) => ok(`${c.key}|${c.rarity}`))
  }

  for (let i = 0; i < pack.count; i++) {
    const isLast = i === pack.count - 1
    let minRarity: Rarity | undefined = customPack ? customPack.min_rarity : undefined
    if (allowsHighRarity && pitySsr >= PITY_SSR_LIMIT - 1) {
      minRarity = !minRarity || RARITY_RANK.SSR > RARITY_RANK[minRarity] ? 'SSR' : minRarity
    } else if (pack.guarantee && (pack.count === 1 || (isLast && !hitGuarantee))) {
      minRarity = !minRarity || RARITY_RANK[pack.guarantee] > RARITY_RANK[minRarity] ? pack.guarantee : minRarity
    }

    let rarity = rollRarityAllowed(pack.ratePreset, player.level, effectiveAllowedRarities, minRarity, randFloat)

    // 选择本次出卡来源：custom | jinhuan | static theme（优先从仍有未拥有新卡的来源里抽）
    const nonCustomSources: ThemeKey[] = [...(siteMembers.length ? (['jinhuan'] as ThemeKey[]) : []), ...staticThemes]
    const customChance = isCustomPack
      ? 0.58
      : (!isCustomPack && pack.theme === 'all')
        ? Math.min(0.28, 0.08 + customCards.length * 0.02)
        : Math.min(0.35, 0.12 + customCards.length * 0.04)

    const pickSource = (useCustom: boolean, nonList: ThemeKey[]): 'custom' | ThemeKey => {
      if (useCustom && !nonList.length) return 'custom'
      if (!useCustom) return nonList[randInt(nonList.length)]
      return randFloat() < customChance ? 'custom' : nonList[randInt(nonList.length)]
    }

    const unownedCustom = hasFreshIn('custom', rarity, minRarity, true)
    const unownedNon = nonCustomSources.filter((s) => hasFreshIn(s, rarity, minRarity, true))
    let source: 'custom' | ThemeKey
    if (unownedCustom || unownedNon.length) {
      source = pickSource(unownedCustom, unownedNon)
    } else {
      const batchCustom = hasFreshIn('custom', rarity, minRarity, false)
      const batchNon = nonCustomSources.filter((s) => hasFreshIn(s, rarity, minRarity, false))
      if (batchCustom || batchNon.length) {
        source = pickSource(batchCustom, batchNon)
      } else {
        source = pickSource(customCards.length > 0, nonCustomSources)
      }
    }

    let theme: ThemeKey = 'jinhuan'
    let charKey = ''
    let targetUserId: number | null = null
    let formLabel = ''
    let stats: number[] = []
    let talents: CardTalent[] = []

    if (source === 'custom') {
      const pool = customPoolFor(rarity)
      const cc = pickFresh(pool, (c) => `custom:${c.id}|${rarity}`)
      theme = cc.bg_theme
      charKey = `custom:${cc.id}`
      formLabel = cc.title || `${cc.rarity} 阶共创`
      // 共创卡六维由作者自填（20~100），按本次稀有度夹到对应区间，避免自制满分卡刷最佳卡牌榜
      const band = UGC_STAT_BASE[rarity]
      const st = (i: number) => Math.max(band - 14, Math.min(band + 6, Number(cc.stats[i] ?? band)))
      const base6: [number, number, number, number, number, number] = [st(0), st(1), st(2), st(3), st(4), st(5)]
      stats = makeStatsForStatic(base6, randInt)
      const fallbackSig: CardTalent = {
        rarity,
        name: cc.title || cc.name,
        desc: cc.blurb || `由 ${cc.creator_name} 在卡包工坊共创的角色。`,
        odds: '社区共创',
      }
      talents = buildCustomTalentsForRoll(cc.name, rarity, cc.talents, fallbackSig, undefined, randInt)
    } else if (source === 'jinhuan') {
      theme = 'jinhuan'
      gainedJinhuan++
      const member = pickFresh(siteMembers, (m) => `user:${m.id}|${rarity}`)
      const isOwnerCard = ownerSet.has(member.id)
      if (isOwnerCard) gainedOwnerHits++

      // 站长与所有外群实名群友一致，均拥有完整 N~UR 五阶形态！
      formLabel = JINHUAN_FORMS[rarity].label
      charKey = `user:${member.id}`
      targetUserId = member.id
      stats = makeStatsForMember(member.id, rarity, randInt)

      const extra = JINHUAN_USER_EXTRAS[member.username] || JINHUAN_USER_EXTRAS[String(member.id)]
      const prof = siteProfileMap.get(member.id)
      const formCfg = prof?.forms?.[rarity]
      if (formCfg?.title) formLabel = formCfg.title
      const formTalents = formCfg?.talents?.length ? formCfg.talents : (prof?.talents || [])
      const extraMeme = extra?.memes?.length ? extra.memes[randInt(extra.memes.length)] : null
      const fallbackSig: CardTalent = extraMeme
        ? { rarity, name: extraMeme, desc: `${memberDisplayName(member)} 在尽欢的专属名场面印记。`, odds: '群友专属' }
        : {
            rarity,
            name: `${JINHUAN_FORMS[rarity].label} · 印记`,
            desc: `${memberDisplayName(member)} 的 ${rarity} 阶群像形态，可在图鉴点亮全部五阶。`,
            odds: rarity === 'UR' ? '1 / 300' : rarity === 'SSR' ? '1 / 50' : rarity === 'SR' ? '1 / 12' : '群像印记',
          }
      talents = buildCustomTalentsForRoll(memberDisplayName(member), rarity, formTalents, fallbackSig, isOwnerCard ? OWNER_TALENTS : undefined, randInt)
      if (rarity === 'UR') gotJinhuanUr = true
    } else {
      theme = source
      const fallback = staticPoolFor(theme, rarity, minRarity)
      const ch = pickFresh(fallback, (c) => `${c.key}|${c.rarity}`)
      rarity = ch.rarity
      charKey = ch.key
      formLabel = ch.title
      stats = makeStatsForStatic(ch.stats, randInt)
      const sigOdds = rarity === 'UR' ? '1 / 10000' : rarity === 'SSR' ? '1 / 1000' : rarity === 'SR' ? '1 / 100' : rarity === 'R' ? '1 / 20' : '1 / 5'
      talents = pickTalents(rarity, { rarity, name: ch.sigTalent.name, desc: ch.sigTalent.desc, odds: sigOdds }, undefined, randInt)
    }

    if (pack.guarantee && RARITY_RANK[rarity] >= RARITY_RANK[pack.guarantee]) hitGuarantee = true

    if (rarity === 'UR') { gainedUr++; pitySsr = 0 }
    else if (rarity === 'SSR') { gainedSsr++; pitySsr = 0 }
    else { pitySsr++ }
    if (RARITY_RANK[rarity] >= RARITY_RANK.SR) gotSrOrAbove = true

    const score = calcOverallScore(stats, rarity)
    if (score >= 95) gotScore95 = true

    const colKey = `${charKey}|${rarity}`
    const isNew = !ownedSet.has(colKey)
    ownedSet.add(colKey)
    batchKeys.add(colKey)
    ownedThemes.add(theme)

    gainedExp += RARITY_EXP[rarity] * (isNew ? 2 : 1)
    const id = randHex(8)
    if (score > bestScore || !bestCardId) {
      bestScore = score
      bestCardId = id
    }
    const serial = 1 + randInt(99999999) + (RARITY_RANK[rarity] * 100000000)

    planned.push({
      id, user_id: p.uid, batch_id: p.requestId, batch_idx: i, pack_id: pack.id,
      theme, char_key: charKey, target_user_id: targetUserId, rarity, form_label: formLabel,
      serial, score, stats: JSON.stringify(stats), talents: JSON.stringify(talents),
      is_new: isNew ? 1 : 0, favorite: 0, created_at: p.t,
    })
  }

  const nextTotalDraws = player.total_draws + planned.length
  const nextTotalUr = player.total_ur + gainedUr
  const nextTotalSsr = player.total_ssr + gainedSsr
  const nextJinhuanDraws = player.jinhuan_draws + gainedJinhuan
  const nextOwnerHits = player.owner_hits + gainedOwnerHits
  const nextFreePacks = canUseFree ? refill.free_packs - 1 : refill.free_packs
  const nextFreeRefillAt = canUseFree && refill.free_packs >= FREE_REFILL_CAP ? p.t : refill.free_refill_at
  const prog = applyExp(player.level, player.exp, gainedExp)

  // 计算本次新解锁的成就
  const unlockChecks: [string, boolean][] = [
    ['first_draw', nextTotalDraws >= 1],
    ['draw_10', nextTotalDraws >= 10],
    ['draw_50', nextTotalDraws >= 50],
    ['draw_200', nextTotalDraws >= 200],
    ['first_sr', gotSrOrAbove],
    ['first_ssr', nextTotalSsr >= 1 || nextTotalUr >= 1],
    ['first_ur', nextTotalUr >= 1],
    ['ur_5', nextTotalUr >= 5],
    ['score_95', bestScore >= 95 || gotScore95],
    ['met_owner', nextOwnerHits >= 1],
    ['owner_5', nextOwnerHits >= 5],
    ['jinhuan_10', nextJinhuanDraws >= 10],
    ['jinhuan_ur', gotJinhuanUr],
    ['col_15', ownedSet.size >= 15],
    ['col_40', ownedSet.size >= 40],
    ['col_80', ownedSet.size >= 80],
    ['all_themes', THEMES.every((th) => ownedThemes.has(th.key))],
    ['lv_5', prog.level >= 5],
    ['lv_15', prog.level >= 15],
    ['lv_30', prog.level >= 30],
  ]
  const newAch = unlockChecks.filter(([id, ok]) => ok && !existingAch.has(id)).map(([id]) => id)

  // 聚合图鉴 upsert 数据
  const colAggMap = new Map<string, { theme: ThemeKey; char_key: string; rarity: Rarity; count: number; best_score: number; best_card_id: string }>()
  for (const c of planned) {
    const k = `${c.char_key}|${c.rarity}`
    const prev = colAggMap.get(k)
    if (!prev) {
      colAggMap.set(k, { theme: c.theme, char_key: c.char_key, rarity: c.rarity, count: 1, best_score: c.score, best_card_id: c.id })
    } else {
      prev.count++
      if (c.score > prev.best_score) { prev.best_score = c.score; prev.best_card_id = c.id }
    }
  }
  const colAgg = [...colAggMap.values()]

  // 原子事务：首条插入第一张卡作为唯一 attempt/gate（防止并发重复扣款或状态竞态）
  const attempt = crypto.randomUUID()
  const first = planned[0]
  const gate = 'EXISTS(SELECT 1 FROM draw_cards WHERE id=?1 AND user_id=?2)'

  const invGateClause = canUseInv
    ? ' AND EXISTS(SELECT 1 FROM draw_pack_inventory WHERE user_id=?2 AND pack_id=?4 AND qty>=1)'
    : ''

  const sql: D1PreparedStatement[] = [
    db.prepare(
      `INSERT OR IGNORE INTO draw_cards(id,user_id,batch_id,batch_idx,pack_id,theme,char_key,target_user_id,rarity,form_label,serial,score,stats,talents,is_new,favorite,created_at)
       SELECT ?1,?2,?3,0,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,0,?15
       FROM draw_players pl
       JOIN coin52_wallets w ON w.user_id=?2
       JOIN coin52_wallets bank ON bank.user_id=?16
       WHERE pl.user_id=?2 AND pl.revision=?17
       AND NOT EXISTS(SELECT 1 FROM draw_cards WHERE user_id=?2 AND batch_id=?3)
       AND (?18=0 OR w.balance>=?18)
       AND (?18=0 OR bank.user_id=?2 OR bank.balance<=9007199254740991-?18)
       AND EXISTS(SELECT 1 FROM users WHERE id=?2 AND kind='user' AND disabled=0)
       AND NOT EXISTS(SELECT 1 FROM account_retirements WHERE source_id IN (?2,?16))${invGateClause}${extraGate ? ' AND ' + extraGate.gateSql : ''}`,
    ).bind(
      first.id, p.uid, p.requestId, first.pack_id, first.theme, first.char_key, first.target_user_id,
      first.rarity, first.form_label, first.serial, first.score, first.stats, first.talents, first.is_new, p.t,
      ownerId, player.revision, cost, ...(extraGate ? extraGate.gateArgs : []),
    ),
  ]

  if (planned.length > 1) {
    sql.push(
      db.prepare(
        `INSERT INTO draw_cards(id,user_id,batch_id,batch_idx,pack_id,theme,char_key,target_user_id,rarity,form_label,serial,score,stats,talents,is_new,favorite,created_at)
         SELECT json_extract(value,'$.id'),?2,?3,json_extract(value,'$.batch_idx'),?4,json_extract(value,'$.theme'),json_extract(value,'$.char_key'),json_extract(value,'$.target_user_id'),
           json_extract(value,'$.rarity'),json_extract(value,'$.form_label'),json_extract(value,'$.serial'),json_extract(value,'$.score'),json_extract(value,'$.stats'),json_extract(value,'$.talents'),json_extract(value,'$.is_new'),0,?5
         FROM json_each(?6) WHERE ${gate}`,
      ).bind(first.id, p.uid, p.requestId, pack.id, p.t, JSON.stringify(planned.slice(1))),
    )
  }

  if (cost > 0) {
    const money = (uid: number, kind: string, delta: number, suffix: string) => {
      sql.push(
        db.prepare(
          `INSERT INTO coin52_ledger(user_id,kind,ref,attempt,delta,balance_after,created_at)
           SELECT ?3,?4,?5,?6,?7,balance+?7,?8 FROM coin52_wallets WHERE user_id=?3 AND ${gate}`,
        ).bind(first.id, p.uid, uid, kind, p.requestId, attempt + suffix, delta, p.t),
      )
      sql.push(
        db.prepare(
          `UPDATE coin52_wallets SET balance=balance+?4,revision=revision+1,updated_at=?5 WHERE user_id=?3 AND ${gate}`,
        ).bind(first.id, p.uid, uid, delta, p.t),
      )
    }
    money(p.uid, 'draw-pack-pay', -cost, ':pay')
    if (hasOwner) money(ownerId, 'draw-pack-income', cost, ':income')
  }

  sql.push(
    db.prepare(
      `INSERT INTO draw_collection(user_id,theme,char_key,rarity,count,best_score,best_card_id,first_at,last_at)
       SELECT ?2,json_extract(value,'$.theme'),json_extract(value,'$.char_key'),json_extract(value,'$.rarity'),
         json_extract(value,'$.count'),json_extract(value,'$.best_score'),json_extract(value,'$.best_card_id'),?3,?3
       FROM json_each(?4) WHERE ${gate}
       ON CONFLICT(user_id,char_key,rarity) DO UPDATE SET
         count=draw_collection.count+excluded.count,
         best_card_id=CASE WHEN excluded.best_score>draw_collection.best_score THEN excluded.best_card_id ELSE draw_collection.best_card_id END,
         best_score=MAX(draw_collection.best_score,excluded.best_score),
         last_at=excluded.last_at`,
    ).bind(first.id, p.uid, p.t, JSON.stringify(colAgg)),
  )

  if (newAch.length) {
    sql.push(
      db.prepare(
        `INSERT OR IGNORE INTO draw_achievements(user_id,ach_id,got_at)
         SELECT ?2,value,?3 FROM json_each(?4) WHERE ${gate}`,
      ).bind(first.id, p.uid, p.t, JSON.stringify(newAch)),
    )
  }

  sql.push(
    db.prepare(
      `UPDATE draw_players
       SET level=?3,exp=?4,free_packs=?5,free_refill_at=?6,total_draws=?7,total_ur=?8,total_ssr=?9,
           jinhuan_draws=?10,owner_hits=?11,best_score=?12,best_card_id=?13,pity_ssr=?14,revision=revision+1,updated_at=?15
       WHERE user_id=?2 AND ${gate}`,
    ).bind(
      first.id, p.uid, prog.level, prog.exp, nextFreePacks, nextFreeRefillAt,
      nextTotalDraws, nextTotalUr, nextTotalSsr, nextJinhuanDraws, nextOwnerHits,
      bestScore, bestCardId, pitySsr, p.t,
    ),
  )

  if (canUseInv) {
    sql.push(
      db.prepare(
        `UPDATE draw_pack_inventory SET qty=qty-1,updated_at=?3
         WHERE user_id=?2 AND pack_id=?4 AND qty>=1 AND ${gate}`,
      ).bind(first.id, p.uid, p.t, pack.id),
    )
  }

  if (extraGate) {
    sql.push(extraGate.after(first.id))
  }

  if (isCustomPack) {
    sql.push(
      db.prepare(`UPDATE draw_custom_packs SET open_count=open_count+1 WHERE id=?3 AND ${gate}`)
        .bind(first.id, p.uid, pack.id),
    )
  }

  await db.batch(sql)

  const committed = (await db.prepare(
    'SELECT * FROM draw_cards WHERE user_id=? AND batch_id=? ORDER BY batch_idx ASC',
  ).bind(p.uid, p.requestId).all<DrawCardRow>()).results

  if (!committed.length) {
    const w = await db.prepare('SELECT balance FROM coin52_wallets WHERE user_id=?').bind(p.uid).first<{ balance: number }>()
    if (cost > 0 && Number(w?.balance ?? 0) < cost) {
      throw new DrawGameError(`D币不足：该卡包需要 ${cost} D币，你当前有 ${Number(w?.balance ?? 0)} D币`, 409)
    }
    throw new DrawGameError('卡包状态刚刚变化，请重试（未扣款）', 409)
  }

  const [freshPlayer, freshWallet, opt, inventory] = await Promise.all([
    ensureDrawPlayer(db, p.uid, p.t),
    db.prepare('SELECT balance FROM coin52_wallets WHERE user_id=?').bind(p.uid).first<{ balance: number }>(),
    db.prepare(OPTED_OUT_SQL).bind(p.uid).first(),
    getPackInventory(db, p.uid),
  ])

  return {
    cards: await hydrateCards(db, committed, p.ownerIds),
    player: formatPlayerView(freshPlayer, p.t, Number(freshWallet?.balance ?? 0), !!opt),
    inventory,
    new_achievements: newAch,
    used_free: canUseFree,
    used_inventory: canUseInv,
    paid: cost,
    duplicate_request: false,
  }
}

export async function claimDrawMilestone(db: D1Database, uid: number, level: number, t: number) {
  const milestone = MILESTONES.find((m) => m.level === level)
  if (!milestone) throw new DrawGameError('宝箱档位无效', 400)
  const player = await ensureDrawPlayer(db, uid, t)
  if (player.level < level) throw new DrawGameError(`需达到 Lv ${level} 才能领取该宝箱`, 409)
  let claimed: number[] = []
  try { claimed = JSON.parse(player.claimed_milestones || '[]') } catch { claimed = [] }
  if (claimed.includes(level)) throw new DrawGameError('该等级宝箱已经领过啦', 409)
  const nextClaimed = [...claimed, level].sort((a, b) => a - b)
  const refill = computeFreeRefill(player, t)
  const nextFree = refill.free_packs + milestone.packs
  const res = await db.prepare(
    `UPDATE draw_players SET free_packs=?3,free_refill_at=?4,claimed_milestones=?5,revision=revision+1,updated_at=?6
     WHERE user_id=?1 AND revision=?2`,
  ).bind(uid, player.revision, nextFree, nextFree >= FREE_REFILL_CAP ? t : refill.free_refill_at, JSON.stringify(nextClaimed), t).run()
  if (!res.meta.changes) throw new DrawGameError('状态已更新，请稍后重试', 409)
  const fresh = await ensureDrawPlayer(db, uid, t)
  const w = await db.prepare('SELECT balance FROM coin52_wallets WHERE user_id=?').bind(uid).first<{ balance: number }>()
  const opt = await db.prepare(OPTED_OUT_SQL).bind(uid).first()
  return {
    milestone,
    player: formatPlayerView(fresh, t, Number(w?.balance ?? 0), !!opt),
  }
}

export async function getDrawLeaderboard(db: D1Database, ownerIds: number[]) {
  const [bestCardsRaw, collectors, levels, luck] = await Promise.all([
    db.prepare(
      `SELECT c.*,u.username AS holder_username,u.name AS holder_name,u.nick AS holder_nick,u.avatar AS holder_avatar
       FROM draw_cards c JOIN users u ON u.id=c.user_id
       WHERE u.disabled=0 AND u.kind='user'
       ORDER BY c.score DESC, CASE c.rarity WHEN 'UR' THEN 4 WHEN 'SSR' THEN 3 WHEN 'SR' THEN 2 WHEN 'R' THEN 1 ELSE 0 END DESC, c.created_at ASC
       LIMIT 30`,
    ).all<DrawCardRow & { holder_username: string; holder_name: string | null; holder_nick: string | null; holder_avatar: string | null }>(),
    db.prepare(
      `SELECT col.user_id,COUNT(*) AS unique_count,SUM(col.count) AS total_cards,u.username,u.name,u.nick,u.avatar,p.level
       FROM draw_collection col JOIN users u ON u.id=col.user_id LEFT JOIN draw_players p ON p.user_id=col.user_id
       WHERE u.disabled=0 AND u.kind='user'
       GROUP BY col.user_id ORDER BY unique_count DESC, total_cards DESC LIMIT 30`,
    ).all<{ user_id: number; unique_count: number; total_cards: number; username: string; name: string | null; nick: string | null; avatar: string | null; level: number | null }>(),
    db.prepare(
      `SELECT p.user_id,p.level,p.exp,p.total_draws,p.best_score,u.username,u.name,u.nick,u.avatar
       FROM draw_players p JOIN users u ON u.id=p.user_id
       WHERE u.disabled=0 AND u.kind='user' AND p.total_draws>0
       ORDER BY p.level DESC, p.exp DESC, p.total_draws DESC LIMIT 30`,
    ).all<{ user_id: number; level: number; exp: number; total_draws: number; best_score: number; username: string; name: string | null; nick: string | null; avatar: string | null }>(),
    db.prepare(
      `SELECT p.user_id,p.total_ur,p.total_ssr,p.total_draws,p.owner_hits,u.username,u.name,u.nick,u.avatar
       FROM draw_players p JOIN users u ON u.id=p.user_id
       WHERE u.disabled=0 AND u.kind='user' AND (p.total_ur>0 OR p.total_ssr>0 OR p.owner_hits>0)
       ORDER BY p.total_ur DESC, p.total_ssr DESC, p.owner_hits DESC, p.total_draws ASC LIMIT 30`,
    ).all<{ user_id: number; total_ur: number; total_ssr: number; total_draws: number; owner_hits: number; username: string; name: string | null; nick: string | null; avatar: string | null }>(),
  ])

  const hydratedBest = await hydrateCards(db, bestCardsRaw.results, ownerIds)
  return {
    // 审查修复：榜单不带卡牌编号 / 批次号。编号会出现在群聊晒卡里，榜单把编号和持有者配在一起，等于给匿名晒卡的人开盒
    best_cards: hydratedBest.map((card, i) => ({
      card: { ...card, id: '', batch_id: '' },
      holder: {
        id: bestCardsRaw.results[i].user_id,
        username: bestCardsRaw.results[i].holder_username,
        name: memberDisplayName({ username: bestCardsRaw.results[i].holder_username, name: bestCardsRaw.results[i].holder_name, nick: bestCardsRaw.results[i].holder_nick }),
        avatar: bestCardsRaw.results[i].holder_avatar,
      },
    })),
    collectors: collectors.results.map((r) => ({
      user_id: r.user_id, username: r.username, name: memberDisplayName(r), avatar: r.avatar,
      unique_count: r.unique_count, total_cards: r.total_cards, level: r.level ?? 1,
    })),
    levels: levels.results.map((r) => ({
      user_id: r.user_id, username: r.username, name: memberDisplayName(r), avatar: r.avatar,
      level: r.level, exp: r.exp, total_draws: r.total_draws, best_score: r.best_score,
    })),
    luck: luck.results.map((r) => ({
      user_id: r.user_id, username: r.username, name: memberDisplayName(r), avatar: r.avatar,
      total_ur: r.total_ur, total_ssr: r.total_ssr, total_draws: r.total_draws, owner_hits: r.owner_hits,
    })),
  }
}

// ========== 「我的」群像卡面配置 & 群友投稿审核 ==========

export async function countPendingSubmissions(db: D1Database, uid: number): Promise<number> {
  try {
    const r = await db.prepare("SELECT COUNT(*) AS n FROM draw_member_submissions WHERE target_user_id=? AND status='pending'").bind(uid).first<{ n: number }>()
    return Number(r?.n ?? 0)
  } catch {
    return 0
  }
}

export async function getMyDrawProfile(db: D1Database, uid: number, isAdmin: boolean, ownerIds: number[]) {
  const ownerSet = new Set(ownerIds)
  const canModerate = isAdmin || ownerSet.has(uid)
  const [meRow, optRow, pool, profMap, inboxRows, sentRows, adminInboxRows] = await Promise.all([
    db.prepare('SELECT id,username,name,nick,avatar,created_at FROM users WHERE id=?').bind(uid).first<SiteMemberRow>(),
    db.prepare(OPTED_OUT_SQL).bind(uid).first(),
    eligiblePoolIds(db, [uid], ownerIds),
    loadMemberProfilesMap(db, [uid]),
    db.prepare(
      `SELECT s.*, u.username AS author_username, u.name AS author_name, u.nick AS author_nick, u.avatar AS author_avatar
       FROM draw_member_submissions s
       JOIN users u ON u.id=s.author_user_id
       WHERE s.target_user_id=? AND s.status='pending'
       ORDER BY s.created_at DESC LIMIT 50`,
    ).bind(uid).all<{
      id: string; target_user_id: number; author_user_id: number; kind: SubmissionKind; content: string; detail: string; status: string; created_at: number;
      author_username: string; author_name: string | null; author_nick: string | null; author_avatar: string | null;
    }>(),
    db.prepare(
      `SELECT s.*, u.username AS target_username, u.name AS target_name, u.nick AS target_nick, u.avatar AS target_avatar
       FROM draw_member_submissions s
       JOIN users u ON u.id=s.target_user_id
       WHERE s.author_user_id=?
       ORDER BY s.created_at DESC LIMIT 40`,
    ).bind(uid).all<{
      id: string; target_user_id: number; author_user_id: number; kind: SubmissionKind; content: string; detail: string; status: string; created_at: number; reviewed_at: number | null;
      target_username: string; target_name: string | null; target_nick: string | null; target_avatar: string | null;
    }>(),
    canModerate
      ? db.prepare(
          `SELECT s.*,
                  tu.username AS target_username, tu.name AS target_name, tu.nick AS target_nick, tu.avatar AS target_avatar,
                  au.username AS author_username, au.name AS author_name, au.nick AS author_nick, au.avatar AS author_avatar
           FROM draw_member_submissions s
           JOIN users tu ON tu.id=s.target_user_id
           JOIN users au ON au.id=s.author_user_id
           WHERE s.status='pending' AND s.target_user_id!=?
           ORDER BY s.created_at DESC LIMIT 30`,
        ).bind(uid).all<{
          id: string; target_user_id: number; author_user_id: number; kind: SubmissionKind; content: string; detail: string; status: string; created_at: number;
          target_username: string; target_name: string | null; target_nick: string | null; target_avatar: string | null;
          author_username: string; author_name: string | null; author_nick: string | null; author_avatar: string | null;
        }>()
      : Promise.resolve({ results: [] }),
  ])

  const prof = profMap.get(uid) || { title: '', quote: '', talents: [], forms: emptyFormsMap(), updated_at: 0 }
  const inOuterPool = pool.has(uid)

  return {
    me: {
      id: uid,
      username: meRow?.username ?? '',
      name: meRow ? memberDisplayName(meRow) : '尽欢群友',
      avatar: meRow?.avatar ?? null,
      created_at: meRow?.created_at ?? 0,
      is_owner: ownerSet.has(uid),
      is_admin: canModerate,
      in_outer_pool: inOuterPool,
      opt_out: !!optRow,
    },
    palettes: JINHUAN_USER_PALETTES,
    profile: prof,
    inbox: inboxRows.results.map((r) => ({
      id: r.id,
      target_rarity: cleanRarity((r as Record<string, unknown>).target_rarity, 'R'),
      kind: r.kind,
      talent_rarity: cleanRarity((r as Record<string, unknown>).talent_rarity, 'R'),
      content: r.content,
      detail: r.detail,
      created_at: r.created_at,
      author: {
        id: r.author_user_id,
        username: r.author_username,
        name: memberDisplayName({ username: r.author_username, name: r.author_name, nick: r.author_nick }),
        avatar: r.author_avatar,
      },
    })),
    sent: sentRows.results.map((r) => ({
      id: r.id,
      target_rarity: cleanRarity((r as Record<string, unknown>).target_rarity, 'R'),
      kind: r.kind,
      talent_rarity: cleanRarity((r as Record<string, unknown>).talent_rarity, 'R'),
      content: r.content,
      detail: r.detail,
      status: r.status,
      created_at: r.created_at,
      reviewed_at: r.reviewed_at,
      target: {
        id: r.target_user_id,
        username: r.target_username,
        name: memberDisplayName({ username: r.target_username, name: r.target_name, nick: r.target_nick }),
        avatar: r.target_avatar,
      },
    })),
    admin_inbox: adminInboxRows.results.map((r) => ({
      id: r.id,
      target_rarity: cleanRarity((r as Record<string, unknown>).target_rarity, 'R'),
      kind: r.kind,
      talent_rarity: cleanRarity((r as Record<string, unknown>).talent_rarity, 'R'),
      content: r.content,
      detail: r.detail,
      created_at: r.created_at,
      target: {
        id: r.target_user_id,
        username: r.target_username,
        name: memberDisplayName({ username: r.target_username, name: r.target_name, nick: r.target_nick }),
        avatar: r.target_avatar,
      },
      author: {
        id: r.author_user_id,
        username: r.author_username,
        name: memberDisplayName({ username: r.author_username, name: r.author_name, nick: r.author_nick }),
        avatar: r.author_avatar,
      },
    })),
  }
}

export async function saveDrawMemberProfile(
  db: D1Database,
  actorUid: number,
  targetUid: number,
  isAdmin: boolean,
  ownerIds: number[],
  input: { title?: unknown; quote?: unknown; talents?: unknown; forms?: unknown },
  t: number,
  allowedOrigin?: string,
): Promise<MemberProfile> {
  const canEdit = actorUid === targetUid || isAdmin || ownerIds.includes(actorUid)
  if (!canEdit) throw new DrawGameError('只能编辑自己的卡面；想给群友写梗请走投稿', 403)
  // 审查修复：天赋的「由 X 投稿」署名只能来自已采纳的投稿；原版自己编辑卡面时可以随便填 by_uid/by_name 冒充别人署名
  const prev = (await loadMemberProfilesMap(db, [targetUid])).get(targetUid)
  const signed = new Set<string>()
  if (prev) for (const list of [prev.talents, ...RARITIES.map((r) => prev.forms[r]?.talents || [])]) {
    for (const x of list) if (x.by_uid || x.by_name) signed.add(`${x.name}|${x.by_uid ?? ''}|${x.by_name ?? ''}`)
  }
  const keepSigned = (list: MemberCustomTalent[]) => list.map((x) => {
    if (!x.by_uid && !x.by_name) return x
    if (signed.has(`${x.name}|${x.by_uid ?? ''}|${x.by_name ?? ''}`)) return x
    return { name: x.name, desc: x.desc, rarity: x.rarity }
  })
  const legacyTitle = cleanInlineText(input.title, 18)
  const legacyQuote = cleanInlineText(input.quote, 80)
  const legacyTalents = parseCustomTalents(input.talents, 'R')
  const forms = input.forms
    ? parseMemberForms(input.forms, undefined, { allowedOrigin, strictImg: true })
    : parseMemberForms(null, { title: legacyTitle, quote: legacyQuote, talents: legacyTalents })
  for (const r of RARITIES) forms[r].talents = keepSigned(forms[r].talents)
  const legacyTalentsSafe = keepSigned(legacyTalents)
  const summaryTitle = legacyTitle || forms.N.title || forms.R.title || forms.UR.title || ''
  const summaryQuote = legacyQuote || forms.N.quote || forms.R.quote || forms.UR.quote || ''
  await claimDrawImageUploads(
    db,
    actorUid,
    RARITIES.flatMap((r) => [forms[r].custom_bg, forms[r].custom_avatar]),
  )
  await db.prepare(
    `INSERT INTO draw_member_profiles(user_id,custom_title,custom_quote,custom_talents,forms_json,updated_at,updated_by)
     VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET
       custom_title=excluded.custom_title,
       custom_quote=excluded.custom_quote,
       custom_talents=excluded.custom_talents,
       forms_json=excluded.forms_json,
       updated_at=excluded.updated_at,
       updated_by=excluded.updated_by`,
  ).bind(targetUid, summaryTitle, summaryQuote, JSON.stringify(legacyTalentsSafe), JSON.stringify(forms), t, actorUid).run()
  return { title: summaryTitle, quote: summaryQuote, talents: legacyTalentsSafe, forms, updated_at: t }
}

// 仅搜索外群（group_id=1）非匿名在池群友 + 站长/群主（绝不返回匿名群友）
export async function searchOuterPoolMembers(db: D1Database, q: string, ownerIds: number[], excludeUid?: number) {
  const pool = await loadOuterGroupPool(db, ownerIds)
  const ownerSet = new Set(ownerIds)
  const kw = cleanInlineText(q, 32).toLowerCase()
  const filtered = pool.filter((m) => {
    if (excludeUid && m.id === excludeUid) return false
    if (!kw) return true
    const hay = `${m.nick ?? ''} ${m.name ?? ''} ${m.username}`.toLowerCase()
    return hay.includes(kw)
  }).slice(0, 30)

  const profMap = await loadMemberProfilesMap(db, filtered.map((m) => m.id))
  return filtered.map((m) => {
    const p = profMap.get(m.id)
    const totalTalents = p ? RARITIES.reduce((sum, r) => sum + (p.forms[r]?.talents.length || 0), 0) : 0
    return {
      id: m.id,
      username: m.username,
      name: memberDisplayName(m),
      avatar: m.avatar,
      is_owner: ownerSet.has(m.id),
      custom_title: p?.title || '',
      custom_quote: p?.quote || '',
      talent_count: totalTalents,
    }
  })
}

export async function createDrawSubmission(
  db: D1Database,
  authorUid: number,
  ownerIds: number[],
  input: { target_user_id?: unknown; target_rarity?: unknown; kind?: unknown; talent_rarity?: unknown; content?: unknown; detail?: unknown },
  t: number,
) {
  const targetUid = Number(input.target_user_id)
  if (!Number.isSafeInteger(targetUid) || targetUid === 0) throw new DrawGameError('请先选择要投稿的群友', 400)
  if (targetUid === authorUid) throw new DrawGameError('给自己写梗直接在「我的卡面」里编辑即可', 400)

  const kind = String(input.kind || '') as SubmissionKind
  if (kind !== 'talent' && kind !== 'quote' && kind !== 'title' && kind !== 'blurb') throw new DrawGameError('投稿类型无效', 400)

  const eligible = await eligiblePoolIds(db, [targetUid], ownerIds)
  const target = eligible.has(targetUid)
    ? await db.prepare('SELECT id,username,name,nick,avatar,created_at FROM users WHERE id=?').bind(targetUid).first<SiteMemberRow>()
    : null
  if (!target) throw new DrawGameError('该群友当前不在群像卡池中，暂不能投稿', 404)

  const targetRarity: Rarity = cleanRarity(input.target_rarity, 'R')
  const talentRarity: Rarity = cleanRarity(input.talent_rarity, targetRarity)

  const maxContent = kind === 'title' ? 18 : kind === 'talent' ? 16 : 80
  const content = cleanInlineText(input.content, maxContent)
  const detail = kind === 'talent' ? cleanInlineText(input.detail, 80) : ''
  if (!content) throw new DrawGameError('投稿内容不能为空', 400)

  const [samePair, totalPending, today] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS n FROM draw_member_submissions WHERE author_user_id=? AND target_user_id=? AND status='pending'").bind(authorUid, targetUid).first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) AS n FROM draw_member_submissions WHERE author_user_id=? AND status='pending'").bind(authorUid).first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) AS n FROM draw_member_submissions WHERE author_user_id=? AND created_at>?').bind(authorUid, t - 86400).first<{ n: number }>(),
  ])
  // 审查修复：撤回会删掉记录，原版可以撤回再投无限刷对方的收件箱；加每日上限
  if (Number(today?.n ?? 0) >= 30) throw new DrawGameError('今天的投稿已达 30 条，明天再来吧', 429)
  if (Number(samePair?.n ?? 0) >= 5) throw new DrawGameError('你给这位群友还有 5 条待确认投稿，等对方处理后再投吧', 429)
  if (Number(totalPending?.n ?? 0) >= 20) throw new DrawGameError('待确认投稿已达上限，请等待群友确认或撤回旧投稿', 429)

  const id = randHex(8)
  await db.prepare(
    `INSERT INTO draw_member_submissions(id,target_user_id,author_user_id,target_rarity,kind,talent_rarity,content,detail,status,created_at)
     VALUES(?,?,?,?,?,?,?,?,'pending',?)`,
  ).bind(id, targetUid, authorUid, targetRarity, kind, talentRarity, content, detail, t).run()

  return {
    id,
    target_user_id: targetUid,
    target_name: memberDisplayName(target),
    target_rarity: targetRarity,
    kind,
    talent_rarity: talentRarity,
    content,
    detail,
    status: 'pending' as const,
    created_at: t,
  }
}

export async function reviewDrawSubmission(
  db: D1Database,
  actorUid: number,
  isAdmin: boolean,
  ownerIds: number[],
  subId: string,
  action: 'approve' | 'reject',
  t: number,
) {
  if (!/^[a-f0-9]{16}$/.test(subId)) throw new DrawGameError('投稿编号无效', 400)
  if (action !== 'approve' && action !== 'reject') throw new DrawGameError('审核操作无效', 400)

  const sub = await db.prepare(
    `SELECT s.*, au.username AS author_username, au.name AS author_name, au.nick AS author_nick
     FROM draw_member_submissions s
     LEFT JOIN users au ON au.id=s.author_user_id
     WHERE s.id=?`,
  ).bind(subId).first<{
    id: string; target_user_id: number; author_user_id: number; target_rarity?: string; kind: SubmissionKind; talent_rarity?: string; content: string; detail: string; status: string;
    author_username: string | null; author_name: string | null; author_nick: string | null;
  }>()
  if (!sub) throw new DrawGameError('投稿不存在', 404)
  if (sub.status !== 'pending') throw new DrawGameError('这条投稿已经处理过了', 409)

  const isTarget = sub.target_user_id === actorUid
  const canModerate = isAdmin || ownerIds.includes(actorUid)
  // 审查修复：写别人的内容只有本人能采纳上卡；管理员/站长只能婉拒（原版管理员可以替本人采纳）
  if (action === 'approve' && !isTarget) throw new DrawGameError('只有被投稿的本人能采纳这条投稿', 403)
  if (!isTarget && !canModerate) throw new DrawGameError('只有本人或管理员能处理这条投稿', 403)

  const nextStatus = action === 'approve' ? 'approved' : 'rejected'
  const stmts: D1PreparedStatement[] = [
    db.prepare("UPDATE draw_member_submissions SET status=?,reviewed_at=?,reviewed_by=? WHERE id=? AND status='pending'")
      .bind(nextStatus, t, actorUid, subId),
  ]

  let updatedProfile: MemberProfile | null = null
  if (action === 'approve') {
    const curMap = await loadMemberProfilesMap(db, [sub.target_user_id])
    const cur = curMap.get(sub.target_user_id) || { title: '', quote: '', talents: [], forms: emptyFormsMap(), updated_at: 0 }
    const forms: Record<Rarity, MemberFormConfig> = parseMemberForms(cur.forms)
    const tr = cleanRarity(sub.target_rarity, 'R')
    const slot = forms[tr]

    if (sub.kind === 'title') {
      slot.title = cleanInlineText(sub.content, 18)
    } else if (sub.kind === 'quote') {
      slot.quote = cleanInlineText(sub.content, 80)
    } else if (sub.kind === 'blurb') {
      slot.blurb = cleanInlineText(sub.content, 80)
    } else if (sub.kind === 'talent') {
      const byName = sub.author_username
        ? memberDisplayName({ username: sub.author_username, name: sub.author_name, nick: sub.author_nick })
        : '群友'
      const fresh: MemberCustomTalent = {
        name: cleanInlineText(sub.content, 16),
        desc: cleanInlineText(sub.detail, 80),
        rarity: cleanRarity(sub.talent_rarity, tr),
        by_uid: sub.author_user_id,
        by_name: byName,
      }
      // 天赋不限条数：同名覆盖更新，否则直接追加
      slot.talents = [fresh, ...slot.talents.filter((x) => x.name !== fresh.name)].slice(0, 200)
    }

    const summaryTitle = cur.title || slot.title
    const summaryQuote = cur.quote || slot.quote
    updatedProfile = { title: summaryTitle, quote: summaryQuote, talents: cur.talents, forms, updated_at: t }
    stmts.push(
      db.prepare(
        `INSERT INTO draw_member_profiles(user_id,custom_title,custom_quote,custom_talents,forms_json,updated_at,updated_by)
         VALUES(?,?,?,?,?,?,?)
         ON CONFLICT(user_id) DO UPDATE SET
           custom_title=excluded.custom_title,
           custom_quote=excluded.custom_quote,
           custom_talents=excluded.custom_talents,
           forms_json=excluded.forms_json,
           updated_at=excluded.updated_at,
           updated_by=excluded.updated_by`,
      ).bind(sub.target_user_id, summaryTitle, summaryQuote, JSON.stringify(cur.talents), JSON.stringify(forms), t, actorUid),
    )
  }

  await db.batch(stmts)
  return { id: subId, status: nextStatus, profile: updatedProfile }
}

export async function withdrawDrawSubmission(db: D1Database, authorUid: number, subId: string) {
  if (!/^[a-f0-9]{16}$/.test(subId)) throw new DrawGameError('投稿编号无效', 400)
  const r = await db.prepare("DELETE FROM draw_member_submissions WHERE id=? AND author_user_id=? AND status='pending'").bind(subId, authorUid).run()
  if (!r.meta.changes) throw new DrawGameError('投稿不存在或已被处理', 404)
  return { ok: true }
}

export const STATIC_TOTAL_BY_THEME: Record<ThemeKey, number> = {
  jinhuan: 0, // 动态按活跃站内人数计算
  china: STATIC_CHARS.filter((c) => c.theme === 'china').length,
  world: STATIC_CHARS.filter((c) => c.theme === 'world').length,
  tech: STATIC_CHARS.filter((c) => c.theme === 'tech').length,
  anime: STATIC_CHARS.filter((c) => c.theme === 'anime').length,
  game: STATIC_CHARS.filter((c) => c.theme === 'game').length,
  myth: STATIC_CHARS.filter((c) => c.theme === 'myth').length,
}

export { ACHIEVEMENTS }
