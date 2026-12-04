// 「抽一下」社区共创卡包工坊 + 5 分钟随机 6 包集市货架 + 升级免费领传说棱镜包
import { ensureCoinWallet } from '../farm/coin-packets'
import { randHex } from '../lib/crypto'
import {
  LEGEND_CLAIM_LEVELS, MARKET_REFRESH_COST, MARKET_REFRESH_SECONDS, MARKET_SHELF_SIZE,
  PACKS, PACK_COLOR_PRESETS, PACK_MAP, RARITIES, RARITY_RANK, THEMES,
  computePackFloorPrice, type PackDef, type Rarity, type ThemeKey,
} from './draw-data'
import {
  DrawGameError, JINHUAN_USER_PALETTES, claimDrawImageUploads, parseCustomTalents, validateSafeImgUrl,
  type MemberCustomTalent,
} from './draw'

// openDrawPack 的附加门槛：gateSql 拼进第一张卡的 INSERT（参数从 ?19 起），after 在同一批里随后执行
export interface DrawExtraGate {
  gateSql: string
  gateArgs: unknown[]
  after: (firstCardId: string) => D1PreparedStatement
}

const VALID_THEMES = new Set<ThemeKey>(THEMES.map((t) => t.key))
const VALID_RARITIES = new Set<Rarity>(RARITIES)

const cleanText = (raw: unknown, max: number) =>
  String(raw ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

const cleanRarity = (raw: unknown, fb: Rarity = 'N'): Rarity => {
  const s = String(raw ?? '').trim().toUpperCase() as Rarity
  return VALID_RARITIES.has(s) ? s : fb
}

// draw.ts 和本文件互相引用，取值要等到调用时
const validateImgUrl = (raw: unknown, label: string, allowedOrigin?: string) => validateSafeImgUrl(raw, label, allowedOrigin)

const cleanHex = (raw: unknown, fb: string) => {
  const s = String(raw ?? '').trim()
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s : fb
}

const secureInt = (max: number) => {
  if (max <= 1) return 0
  const lim = Math.floor(4294967296 / max) * max
  let v: number
  do { v = crypto.getRandomValues(new Uint32Array(1))[0] } while (v >= lim)
  return v % max
}

export interface CustomPackRow {
  id: string
  creator_user_id: number
  forked_from: string
  name: string
  badge: string
  desc: string
  action_verb: string
  card_count: number
  min_rarity: Rarity
  allowed_rarities: string
  include_jinhuan: number
  base_themes: string
  colors: string
  price: number
  status: 'active' | 'archived'
  open_count: number
  created_at: number
  updated_at: number
  creator_username?: string | null
  creator_name?: string | null
  creator_nick?: string | null
  card_pool_count?: number
}

export interface CustomPackView {
  id: string
  is_custom: true
  creator_user_id: number
  creator_name: string
  forked_from: string
  name: string
  badge: string
  desc: string
  actionVerb?: string
  count: number
  min_rarity: Rarity
  guarantee?: Rarity
  allowed_rarities: Rarity[]
  include_jinhuan: boolean
  base_themes: ThemeKey[]
  theme: ThemeKey | 'all' | 'custom'
  tier: 'basic' | 'theme' | 'gold' | 'legend'
  ratePreset: 'normal' | 'gold' | 'legend'
  colors: [string, string, string]
  price: number
  floor_price: number
  card_pool_count: number
  open_count: number
  created_at: number
}

export interface CustomCardRow {
  id: string
  pack_id: string
  creator_user_id: number
  name: string
  rarity: Rarity
  title: string
  era: string
  blurb: string
  quote: string
  bg_theme: ThemeKey
  custom_bg: string
  custom_avatar: string
  palette_idx: number
  stats: string
  talents: string
  status: 'active' | 'archived'
  created_at: number
  updated_at: number
  creator_username?: string | null
  creator_name?: string | null
  creator_nick?: string | null
}

export interface CustomCardView {
  id: string
  pack_id: string
  creator_user_id: number
  creator_name: string
  name: string
  rarity: Rarity
  title: string
  era: string
  blurb: string
  quote: string
  bg_theme: ThemeKey
  custom_bg: string
  custom_avatar: string
  palette_idx: number
  stats: number[]
  talents: MemberCustomTalent[]
  created_at: number
}

function creatorName(r: { creator_nick?: string | null; creator_name?: string | null; creator_username?: string | null }) {
  return (r.creator_nick || r.creator_name || r.creator_username || '群友').trim()
}

export function hydrateCustomPackRow(r: CustomPackRow): CustomPackView {
  let allowed: Rarity[] = [...RARITIES]
  try {
    const arr = JSON.parse(r.allowed_rarities)
    if (Array.isArray(arr)) {
      const clean = arr.map((x) => cleanRarity(x, 'N')).filter((x, i, a) => a.indexOf(x) === i)
      if (clean.length) allowed = clean
    }
  } catch { /* fallback */ }
  let baseThemes: ThemeKey[] = []
  try {
    const arr = JSON.parse(r.base_themes)
    if (Array.isArray(arr)) baseThemes = arr.filter((x): x is ThemeKey => VALID_THEMES.has(x))
  } catch { /* fallback */ }
  let colors: [string, string, string] = [...PACK_COLOR_PRESETS[0].colors]
  try {
    const arr = JSON.parse(r.colors)
    if (Array.isArray(arr) && arr.length === 3) {
      colors = [cleanHex(arr[0], colors[0]), cleanHex(arr[1], colors[1]), cleanHex(arr[2], colors[2])]
    }
  } catch { /* fallback */ }
  const minR = cleanRarity(r.min_rarity, 'N')
  const floor = computePackFloorPrice(minR, r.card_count)
  const ratePreset: 'normal' | 'gold' | 'legend' =
    RARITY_RANK[minR] >= RARITY_RANK.SSR ? 'legend' : RARITY_RANK[minR] >= RARITY_RANK.SR ? 'gold' : 'normal'
  const tier: CustomPackView['tier'] =
    ratePreset === 'legend' ? 'legend' : ratePreset === 'gold' ? 'gold' : 'theme'
  const theme: CustomPackView['theme'] =
    baseThemes.length === 1 && !r.include_jinhuan ? baseThemes[0] : (r.include_jinhuan && !baseThemes.length ? 'jinhuan' : 'all')

  return {
    id: r.id,
    is_custom: true,
    creator_user_id: r.creator_user_id,
    creator_name: creatorName(r),
    forked_from: r.forked_from || '',
    name: r.name,
    badge: r.badge || '社区共创',
    desc: r.desc || '',
    actionVerb: r.action_verb || undefined,
    count: Math.max(1, Math.min(10, Number(r.card_count) || 1)),
    min_rarity: minR,
    guarantee: minR !== 'N' ? minR : undefined,
    allowed_rarities: allowed,
    include_jinhuan: !!r.include_jinhuan,
    base_themes: baseThemes,
    theme,
    tier,
    ratePreset,
    colors,
    price: Math.max(floor, Number(r.price) || floor),
    floor_price: floor,
    card_pool_count: Number(r.card_pool_count ?? 0),
    open_count: Number(r.open_count ?? 0),
    created_at: r.created_at,
  }
}

export function hydrateCustomCardRow(r: CustomCardRow): CustomCardView {
  const rarity = cleanRarity(r.rarity, 'R')
  const baseStat = { N: 54, R: 66, SR: 76, SSR: 86, UR: 94 }[rarity]
  let stats = [baseStat, baseStat, baseStat, baseStat, baseStat, baseStat]
  try {
    const arr = JSON.parse(r.stats)
    if (Array.isArray(arr) && arr.length === 6) {
      stats = arr.map((n) => Math.max(20, Math.min(100, Math.round(Number(n) || baseStat))))
    }
  } catch { /* fallback */ }
  return {
    id: r.id,
    pack_id: r.pack_id,
    creator_user_id: r.creator_user_id,
    creator_name: creatorName(r),
    name: r.name,
    rarity,
    title: r.title || '',
    era: r.era || '',
    blurb: r.blurb || '',
    quote: r.quote || '',
    bg_theme: VALID_THEMES.has(r.bg_theme) ? r.bg_theme : 'world',
    custom_bg: r.custom_bg || '',
    custom_avatar: r.custom_avatar || '',
    palette_idx: Number.isInteger(r.palette_idx) ? r.palette_idx : -1,
    stats,
    talents: parseCustomTalents(r.talents, rarity),
    created_at: r.created_at,
  }
}

export async function listActiveCustomPacks(db: D1Database): Promise<CustomPackView[]> {
  try {
    const rows = (await db.prepare(
      `SELECT p.*, u.username AS creator_username, u.name AS creator_name, u.nick AS creator_nick,
              (SELECT COUNT(*) FROM draw_custom_cards c WHERE c.pack_id=p.id AND c.status='active') AS card_pool_count
       FROM draw_custom_packs p
       LEFT JOIN users u ON u.id=p.creator_user_id
       WHERE p.status='active'
       ORDER BY p.open_count DESC, p.updated_at DESC LIMIT 200`,
    ).all<CustomPackRow>()).results
    return rows.map(hydrateCustomPackRow)
  } catch {
    return []
  }
}

export async function getCustomPackById(db: D1Database, packId: string): Promise<CustomPackView | null> {
  if (!packId.startsWith('cp_')) return null
  try {
    const row = await db.prepare(
      `SELECT p.*, u.username AS creator_username, u.name AS creator_name, u.nick AS creator_nick,
              (SELECT COUNT(*) FROM draw_custom_cards c WHERE c.pack_id=p.id AND c.status='active') AS card_pool_count
       FROM draw_custom_packs p
       LEFT JOIN users u ON u.id=p.creator_user_id
       WHERE p.id=? AND p.status='active'`,
    ).bind(packId).first<CustomPackRow>()
    return row ? hydrateCustomPackRow(row) : null
  } catch {
    return null
  }
}

export async function listCustomCardsByPack(db: D1Database, packId: string): Promise<CustomCardView[]> {
  try {
    const rows = (await db.prepare(
      `SELECT c.*, u.username AS creator_username, u.name AS creator_name, u.nick AS creator_nick
       FROM draw_custom_cards c
       LEFT JOIN users u ON u.id=c.creator_user_id
       WHERE c.pack_id=? AND c.status='active'
       ORDER BY c.updated_at DESC LIMIT 500`,
    ).bind(packId).all<CustomCardRow>()).results
    return rows.map(hydrateCustomCardRow)
  } catch {
    return []
  }
}

export async function listAllActiveCustomCards(db: D1Database): Promise<CustomCardView[]> {
  try {
    const rows = (await db.prepare(
      `SELECT c.*, u.username AS creator_username, u.name AS creator_name, u.nick AS creator_nick
       FROM draw_custom_cards c
       LEFT JOIN users u ON u.id=c.creator_user_id
       WHERE c.status='active'
       ORDER BY c.updated_at DESC LIMIT 2000`,
    ).all<CustomCardRow>()).results
    return rows.map(hydrateCustomCardRow)
  } catch {
    return []
  }
}

export async function loadCustomCardsByIds(db: D1Database, ids: string[]): Promise<Map<string, CustomCardView>> {
  const map = new Map<string, CustomCardView>()
  if (!ids.length) return map
  try {
    const rows = (await db.prepare(
      `SELECT c.*, u.username AS creator_username, u.name AS creator_name, u.nick AS creator_nick
       FROM draw_custom_cards c
       LEFT JOIN users u ON u.id=c.creator_user_id
       WHERE c.id IN (SELECT value FROM json_each(?))`,
    ).bind(JSON.stringify(ids)).all<CustomCardRow>()).results
    for (const r of rows) map.set(r.id, hydrateCustomCardRow(r))
  } catch { /* fallback */ }
  return map
}

export async function loadCustomPackVerbs(db: D1Database, packIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  const cpIds = packIds.filter((id) => id.startsWith('cp_'))
  if (!cpIds.length) return map
  try {
    const rows = (await db.prepare(
      `SELECT id, action_verb FROM draw_custom_packs WHERE id IN (SELECT value FROM json_each(?))`,
    ).bind(JSON.stringify(cpIds)).all<{ id: string; action_verb: string }>()).results
    for (const r of rows) {
      if (r.action_verb) map.set(r.id, r.action_verb)
    }
  } catch { /* fallback */ }
  return map
}

export async function saveCustomPack(
  db: D1Database,
  uid: number,
  isAdmin: boolean,
  input: Record<string, unknown>,
  t: number,
): Promise<CustomPackView> {
  const editId = typeof input.id === 'string' && input.id.startsWith('cp_') ? input.id.trim() : ''
  let existing: CustomPackRow | null = null
  if (editId) {
    existing = await db.prepare('SELECT * FROM draw_custom_packs WHERE id=?').bind(editId).first<CustomPackRow>()
    if (!existing) throw new DrawGameError('卡包不存在', 404)
    if (existing.creator_user_id !== uid && !isAdmin) throw new DrawGameError('只能编辑自己创建的卡包', 403)
  } else {
    const myCount = await db.prepare("SELECT COUNT(*) AS n FROM draw_custom_packs WHERE creator_user_id=? AND status='active'").bind(uid).first<{ n: number }>()
    if (Number(myCount?.n ?? 0) >= 30 && !isAdmin) throw new DrawGameError('每人最多同时上架 30 个自定义卡包，可先下架旧包再新建', 429)
  }

  const name = cleanText(input.name, 18)
  if (!name) throw new DrawGameError('卡包名称不能为空', 400)
  const badge = cleanText(input.badge, 14) || '社区共创'
  const desc = cleanText(input.desc, 80) || '由尽欢群友共创的特色卡包。'
  const actionVerb = cleanText(input.action_verb, 8)
  const cardCount = Math.max(1, Math.min(10, Math.round(Number(input.card_count) || 1)))
  const minRarity = cleanRarity(input.min_rarity, 'N')

  let allowed: Rarity[] = Array.isArray(input.allowed_rarities)
    ? input.allowed_rarities.map((x) => cleanRarity(x, minRarity)).filter((x, i, a) => RARITY_RANK[x] >= RARITY_RANK[minRarity] && a.indexOf(x) === i)
    : RARITIES.filter((r) => RARITY_RANK[r] >= RARITY_RANK[minRarity])
  if (!allowed.length) allowed = [minRarity]
  if (!allowed.includes(minRarity)) allowed = [minRarity, ...allowed]
  allowed.sort((a, b) => RARITY_RANK[a] - RARITY_RANK[b])

  const includeJinhuan = input.include_jinhuan ? 1 : 0
  const baseThemes: ThemeKey[] = Array.isArray(input.base_themes)
    ? input.base_themes.filter((x): x is ThemeKey => VALID_THEMES.has(x as ThemeKey) && x !== 'jinhuan')
    : []

  let colors: [string, string, string] = [...PACK_COLOR_PRESETS[0].colors]
  if (Array.isArray(input.colors) && input.colors.length === 3) {
    colors = [cleanHex(input.colors[0], colors[0]), cleanHex(input.colors[1], colors[1]), cleanHex(input.colors[2], colors[2])]
  }

  const floor = computePackFloorPrice(minRarity, cardCount)
  const wantPrice = Number(input.price)
  const price = Number.isFinite(wantPrice) && wantPrice >= floor
    ? Math.min(floor * 3, Math.round(wantPrice / 10) * 10)
    : floor

  const id = editId || ('cp_' + randHex(6))
  const forkedFrom = cleanText(input.forked_from ?? existing?.forked_from, 40)

  if (editId) {
    await db.prepare(
      `UPDATE draw_custom_packs SET name=?,badge=?,desc=?,action_verb=?,card_count=?,min_rarity=?,allowed_rarities=?,include_jinhuan=?,base_themes=?,colors=?,price=?,status='active',updated_at=?
       WHERE id=?`,
    ).bind(name, badge, desc, actionVerb, cardCount, minRarity, JSON.stringify(allowed), includeJinhuan, JSON.stringify(baseThemes), JSON.stringify(colors), price, t, id).run()
  } else {
    await db.prepare(
      `INSERT INTO draw_custom_packs(id,creator_user_id,forked_from,name,badge,desc,action_verb,card_count,min_rarity,allowed_rarities,include_jinhuan,base_themes,colors,price,status,open_count,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active',0,?,?)`,
    ).bind(id, uid, forkedFrom, name, badge, desc, actionVerb, cardCount, minRarity, JSON.stringify(allowed), includeJinhuan, JSON.stringify(baseThemes), JSON.stringify(colors), price, t, t).run()
  }

  const out = await getCustomPackById(db, id)
  if (!out) throw new DrawGameError('保存卡包失败', 503)
  return out
}

export async function forkPackToCustom(db: D1Database, uid: number, isAdmin: boolean, sourcePackId: string, t: number): Promise<CustomPackView> {
  const preset = PACK_MAP.get(sourcePackId)
  if (preset) {
    const minR: Rarity = preset.ratePreset === 'legend' ? 'SSR' : preset.ratePreset === 'gold' ? 'SR' : (preset.guarantee || 'N')
    const allowed = RARITIES.filter((r) => RARITY_RANK[r] >= RARITY_RANK[minR])
    const includeJinhuan = preset.theme === 'jinhuan' || preset.theme === 'all'
    const baseThemes: ThemeKey[] = preset.theme === 'all'
      ? ['china', 'world', 'tech', 'anime', 'game', 'myth']
      : preset.theme === 'jinhuan' ? [] : [preset.theme]
    const created = await saveCustomPack(db, uid, isAdmin, {
      forked_from: preset.id,
      name: `${preset.name.slice(0, 13)}·二创`,
      badge: '二创共创',
      desc: preset.desc,
      action_verb: preset.actionVerb || '',
      card_count: preset.count,
      min_rarity: minR,
      allowed_rarities: allowed,
      include_jinhuan: includeJinhuan,
      base_themes: baseThemes,
      colors: preset.colors,
      price: Math.max(computePackFloorPrice(minR, preset.count), preset.price),
    }, t)
    // 把挂在原预制包下的社区自定义卡也顺手拷贝一份到二创包，方便继续编辑
    const srcCards = await listCustomCardsByPack(db, preset.id)
    if (srcCards.length) {
      await db.batch(srcCards.slice(0, 50).map((c) =>
        db.prepare(
          `INSERT INTO draw_custom_cards(id,pack_id,creator_user_id,name,rarity,title,era,blurb,quote,bg_theme,custom_bg,custom_avatar,palette_idx,stats,talents,status,created_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active',?,?)`,
        ).bind('cc_' + randHex(6), created.id, uid, c.name, c.rarity, c.title, c.era, c.blurb, c.quote, c.bg_theme, c.custom_bg, c.custom_avatar, c.palette_idx, JSON.stringify(c.stats), JSON.stringify(c.talents), t, t),
      ))
    }
    return (await getCustomPackById(db, created.id)) || created
  }

  const custom = await getCustomPackById(db, sourcePackId)
  if (!custom) throw new DrawGameError('要复制的卡包不存在', 404)
  const created = await saveCustomPack(db, uid, isAdmin, {
    forked_from: custom.id,
    name: `${custom.name.slice(0, 13)}·二创`,
    badge: custom.badge,
    desc: custom.desc,
    action_verb: custom.actionVerb || '',
    card_count: custom.count,
    min_rarity: custom.min_rarity,
    allowed_rarities: custom.allowed_rarities,
    include_jinhuan: custom.include_jinhuan,
    base_themes: custom.base_themes,
    colors: custom.colors,
    price: custom.price,
  }, t)
  const srcCards = await listCustomCardsByPack(db, custom.id)
  if (srcCards.length) {
    await db.batch(srcCards.slice(0, 100).map((c) =>
      db.prepare(
        `INSERT INTO draw_custom_cards(id,pack_id,creator_user_id,name,rarity,title,era,blurb,quote,bg_theme,custom_bg,custom_avatar,palette_idx,stats,talents,status,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active',?,?)`,
      ).bind('cc_' + randHex(6), created.id, uid, c.name, c.rarity, c.title, c.era, c.blurb, c.quote, c.bg_theme, c.custom_bg, c.custom_avatar, c.palette_idx, JSON.stringify(c.stats), JSON.stringify(c.talents), t, t),
    ))
  }
  return (await getCustomPackById(db, created.id)) || created
}

export async function archiveCustomPack(db: D1Database, uid: number, isAdmin: boolean, packId: string, t: number) {
  const row = await db.prepare('SELECT creator_user_id FROM draw_custom_packs WHERE id=?').bind(packId).first<{ creator_user_id: number }>()
  if (!row) throw new DrawGameError('卡包不存在', 404)
  if (row.creator_user_id !== uid && !isAdmin) throw new DrawGameError('只能下架自己创建的卡包', 403)
  await db.prepare("UPDATE draw_custom_packs SET status='archived',updated_at=? WHERE id=?").bind(t, packId).run()
  return { ok: true }
}

export async function saveCustomCard(
  db: D1Database,
  uid: number,
  isAdmin: boolean,
  input: Record<string, unknown>,
  t: number,
  allowedOrigin?: string,
): Promise<CustomCardView> {
  const editId = typeof input.id === 'string' && input.id.startsWith('cc_') ? input.id.trim() : ''
  let existing: CustomCardRow | null = null
  if (editId) {
    existing = await db.prepare('SELECT * FROM draw_custom_cards WHERE id=?').bind(editId).first<CustomCardRow>()
    if (!existing) throw new DrawGameError('自定义卡牌不存在', 404)
    if (existing.creator_user_id !== uid && !isAdmin) throw new DrawGameError('只能编辑自己投稿的卡牌', 403)
  }

  const packId = cleanText(input.pack_id ?? existing?.pack_id, 40)
  if (!packId) throw new DrawGameError('请选择卡牌所属的卡包', 400)
  // 审查修复：原版任何人都能往官方预制包（含所有人的免费基础包）和别人的卡包里挂卡，且即时生效、无需审核
  if (PACK_MAP.has(packId)) {
    if (!isAdmin) throw new DrawGameError('官方卡包只能由管理员添加卡牌；请先建一个自己的卡包或「复制二创」', 403)
  } else {
    const target = await getCustomPackById(db, packId)
    if (!target) throw new DrawGameError('目标卡包不存在或已下架', 404)
    if (target.creator_user_id !== uid && !isAdmin) throw new DrawGameError('只能往自己创建的卡包里添加卡牌', 403)
  }
  if (!editId && !isAdmin) {
    const lim = await db.prepare(
      "SELECT SUM(status='active') AS active, SUM(created_at>?2) AS today FROM draw_custom_cards WHERE creator_user_id=?1",
    ).bind(uid, t - 86400).first<{ active: number | null; today: number | null }>()
    if (Number(lim?.active ?? 0) >= 300) throw new DrawGameError('每人最多同时上架 300 张共创卡，可先删掉旧卡', 429)
    if (Number(lim?.today ?? 0) >= 60) throw new DrawGameError('今天新建的共创卡已达 60 张，明天再来吧', 429)
  }

  const name = cleanText(input.name, 20)
  if (!name) throw new DrawGameError('卡牌名称不能为空', 400)
  const rarity = cleanRarity(input.rarity, 'R')
  const title = cleanText(input.title, 18) || `${rarity} 阶人物`
  const era = cleanText(input.era, 28) || '社区共创'
  const blurb = cleanText(input.blurb, 80)
  const quote = cleanText(input.quote, 80)
  const bgTheme = VALID_THEMES.has(input.bg_theme as ThemeKey) ? (input.bg_theme as ThemeKey) : 'world'
  const customBg = validateImgUrl(input.custom_bg, '自定义背景图', allowedOrigin)
  const customAvatar = validateImgUrl(input.custom_avatar, '自定义头像 / 立绘', allowedOrigin)
  await claimDrawImageUploads(db, uid, [customBg, customAvatar])
  const pIdxRaw = Number(input.palette_idx)
  const paletteIdx = Number.isInteger(pIdxRaw) && pIdxRaw >= 0 && pIdxRaw < JINHUAN_USER_PALETTES.length ? pIdxRaw : -1

  const defStat = { N: 54, R: 66, SR: 76, SSR: 86, UR: 94 }[rarity]
  let stats = [defStat, defStat, defStat, defStat, defStat, defStat]
  if (Array.isArray(input.stats) && input.stats.length === 6) {
    stats = input.stats.map((n) => Math.max(20, Math.min(100, Math.round(Number(n) || defStat))))
  }
  const talents = parseCustomTalents(input.talents, rarity)

  const id = editId || ('cc_' + randHex(6))
  if (editId) {
    await db.prepare(
      `UPDATE draw_custom_cards SET pack_id=?,name=?,rarity=?,title=?,era=?,blurb=?,quote=?,bg_theme=?,custom_bg=?,custom_avatar=?,palette_idx=?,stats=?,talents=?,status='active',updated_at=?
       WHERE id=?`,
    ).bind(packId, name, rarity, title, era, blurb, quote, bgTheme, customBg, customAvatar, paletteIdx, JSON.stringify(stats), JSON.stringify(talents), t, id).run()
  } else {
    await db.prepare(
      `INSERT INTO draw_custom_cards(id,pack_id,creator_user_id,name,rarity,title,era,blurb,quote,bg_theme,custom_bg,custom_avatar,palette_idx,stats,talents,status,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active',?,?)`,
    ).bind(id, packId, uid, name, rarity, title, era, blurb, quote, bgTheme, customBg, customAvatar, paletteIdx, JSON.stringify(stats), JSON.stringify(talents), t, t).run()
  }

  const row = await db.prepare(
    `SELECT c.*, u.username AS creator_username, u.name AS creator_name, u.nick AS creator_nick
     FROM draw_custom_cards c LEFT JOIN users u ON u.id=c.creator_user_id WHERE c.id=?`,
  ).bind(id).first<CustomCardRow>()
  if (!row) throw new DrawGameError('保存卡牌失败', 503)
  return hydrateCustomCardRow(row)
}

export async function archiveCustomCard(db: D1Database, uid: number, isAdmin: boolean, cardId: string, t: number) {
  const row = await db.prepare('SELECT creator_user_id FROM draw_custom_cards WHERE id=?').bind(cardId).first<{ creator_user_id: number }>()
  if (!row) throw new DrawGameError('卡牌不存在', 404)
  if (row.creator_user_id !== uid && !isAdmin) throw new DrawGameError('只能删除自己投稿的卡牌', 403)
  await db.prepare("UPDATE draw_custom_cards SET status='archived',updated_at=? WHERE id=?").bind(t, cardId).run()
  return { ok: true }
}

export async function getWorkshopOverview(db: D1Database, uid: number) {
  const [allCustomPacks, myCardsRaw] = await Promise.all([
    listActiveCustomPacks(db),
    db.prepare(
      `SELECT c.*, u.username AS creator_username, u.name AS creator_name, u.nick AS creator_nick
       FROM draw_custom_cards c LEFT JOIN users u ON u.id=c.creator_user_id
       WHERE c.creator_user_id=? AND c.status='active'
       ORDER BY c.updated_at DESC LIMIT 200`,
    ).bind(uid).all<CustomCardRow>(),
  ])
  return {
    my_packs: allCustomPacks.filter((p) => p.creator_user_id === uid),
    community_packs: allCustomPacks,
    my_cards: myCardsRaw.results.map(hydrateCustomCardRow),
    color_presets: PACK_COLOR_PRESETS,
    palettes: JINHUAN_USER_PALETTES,
  }
}

// ========== 5 分钟随机 6 包集市货架 + 升级领取传说棱镜包 ==========

interface MarketStateRow {
  user_id: number
  window_start: number
  slots_json: string
  bought_json: string
  refresh_count: number
  claimed_legend_levels: string
  updated_at: number
}

function pickRandomSixPackIds(candidates: string[], prevIds: string[]): string[] {
  if (candidates.length <= MARKET_SHELF_SIZE) return [...candidates]
  const prevSet = new Set(prevIds)
  const fresh = candidates.filter((id) => !prevSet.has(id))
  const pool = [...candidates]
  const shuffle = (arr: string[]) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = secureInt(i + 1)
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
    return arr
  }
  // 尽量优先挑一批跟上一轮不一样的，让刷新更有惊喜感
  const picked: string[] = []
  for (const id of shuffle([...fresh])) {
    if (picked.length >= MARKET_SHELF_SIZE) break
    picked.push(id)
  }
  for (const id of shuffle(pool)) {
    if (picked.length >= MARKET_SHELF_SIZE) break
    if (!picked.includes(id)) picked.push(id)
  }
  return picked
}

export type AnyPackView = (PackDef & { is_custom?: false; creator_name?: string; floor_price?: number; card_pool_count?: number }) | CustomPackView

async function loadAllShelfCandidates(db: D1Database): Promise<Map<string, AnyPackView>> {
  const map = new Map<string, AnyPackView>()
  for (const p of PACKS) {
    if (p.id === 'mix-basic') continue
    map.set(p.id, { ...p, is_custom: false })
  }
  const customs = await listActiveCustomPacks(db)
  for (const cp of customs) map.set(cp.id, cp)
  return map
}

export async function getDrawMarket(
  db: D1Database,
  uid: number,
  playerLevel: number,
  freePacks: number,
  nextRefillIn: number,
  balance: number,
  t: number,
) {
  const candidates = await loadAllShelfCandidates(db)
  const candidateIds = [...candidates.keys()]
  let row = await db.prepare('SELECT * FROM draw_market_state WHERE user_id=?').bind(uid).first<MarketStateRow>()

  let slotIds: string[] = []
  let bought: number[] = []
  let claimedLegends: number[] = []
  let windowStart = t
  let refreshCount = 0

  if (row) {
    try { slotIds = JSON.parse(row.slots_json) } catch { slotIds = [] }
    try { bought = JSON.parse(row.bought_json) } catch { bought = [] }
    try { claimedLegends = JSON.parse(row.claimed_legend_levels) } catch { claimedLegends = [] }
    windowStart = Number(row.window_start || 0)
    refreshCount = Number(row.refresh_count || 0)
  }

  const expired = !row || (t - windowStart >= MARKET_REFRESH_SECONDS)
  const validSlots = slotIds.filter((id) => candidates.has(id))
  if (expired || validSlots.length < Math.min(MARKET_SHELF_SIZE, candidateIds.length)) {
    slotIds = pickRandomSixPackIds(candidateIds, validSlots)
    bought = []
    windowStart = t
    await db.prepare(
      `INSERT INTO draw_market_state(user_id,window_start,slots_json,bought_json,refresh_count,claimed_legend_levels,updated_at)
       VALUES(?,?,?,?,?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET
         window_start=excluded.window_start,
         slots_json=excluded.slots_json,
         bought_json=excluded.bought_json,
         updated_at=excluded.updated_at`,
    ).bind(uid, windowStart, JSON.stringify(slotIds), '[]', refreshCount, JSON.stringify(claimedLegends), t).run()
  } else {
    slotIds = validSlots
  }

  const boughtSet = new Set(bought)
  const slots = slotIds.map((id, idx) => ({
    slot_idx: idx,
    pack: candidates.get(id)!,
    bought: boughtSet.has(idx),
  }))

  const claimableLegends = LEGEND_CLAIM_LEVELS.filter((lv) => lv <= playerLevel && !claimedLegends.includes(lv))
  const nextLegendLevel = LEGEND_CLAIM_LEVELS.find((lv) => lv > playerLevel) ?? null
  const nextRefreshIn = Math.max(0, MARKET_REFRESH_SECONDS - (t - windowStart))

  return {
    balance,
    basic_pack: {
      pack: PACK_MAP.get('mix-basic')!,
      free_packs: freePacks,
      next_refill_in: nextRefillIn,
    },
    legend_reward: {
      pack: PACK_MAP.get('legend-pack')!,
      current_level: playerLevel,
      claimable_levels: claimableLegends,
      claimed_levels: claimedLegends,
      next_level: nextLegendLevel,
      all_levels: LEGEND_CLAIM_LEVELS,
    },
    shelf: {
      window_start: windowStart,
      refresh_seconds: MARKET_REFRESH_SECONDS,
      next_refresh_in: nextRefreshIn,
      refresh_cost: MARKET_REFRESH_COST,
      refresh_count: refreshCount,
      slots,
    },
    community_pack_count: [...candidates.values()].filter((p) => p.is_custom).length,
  }
}

export async function refreshDrawMarket(
  db: D1Database,
  uid: number,
  ownerIds: number[],
  playerLevel: number,
  freePacks: number,
  nextRefillIn: number,
  t: number,
) {
  const candidates = await loadAllShelfCandidates(db)
  const candidateIds = [...candidates.keys()]
  const existing = await db.prepare('SELECT * FROM draw_market_state WHERE user_id=?').bind(uid).first<MarketStateRow>()
  let prevIds: string[] = []
  let claimedLegends: number[] = []
  let prevRefreshes = 0
  if (existing) {
    try { prevIds = JSON.parse(existing.slots_json) } catch { prevIds = [] }
    try { claimedLegends = JSON.parse(existing.claimed_legend_levels) } catch { claimedLegends = [] }
    prevRefreshes = Number(existing.refresh_count || 0)
  }

  await ensureCoinWallet(db, uid, t)
  const ownerId = ownerIds[0] || uid
  if (ownerId !== uid) await ensureCoinWallet(db, ownerId, t)

  const attempt = `draw-mkt-refresh:${uid}:${t}:${randHex(4)}`
  const nextSlots = pickRandomSixPackIds(candidateIds, prevIds)

  const stmts: D1PreparedStatement[] = [
    db.prepare(
      `INSERT INTO coin52_ledger(user_id,kind,ref,attempt,delta,balance_after,created_at)
       SELECT ?1,'draw-market-refresh',?2,?3,-?4,balance-?4,?5
       FROM coin52_wallets WHERE user_id=?1 AND balance>=?4`,
    ).bind(uid, attempt, attempt, MARKET_REFRESH_COST, t),
    db.prepare(
      `UPDATE coin52_wallets SET balance=balance-?1,revision=revision+1,updated_at=?2
       WHERE user_id=?3 AND EXISTS(SELECT 1 FROM coin52_ledger WHERE user_id=?3 AND attempt=?4)`,
    ).bind(MARKET_REFRESH_COST, t, uid, attempt),
    db.prepare(
      `INSERT INTO draw_market_state(user_id,window_start,slots_json,bought_json,refresh_count,claimed_legend_levels,updated_at)
       SELECT ?1,?2,?3,'[]',?4,?5,?2
       WHERE EXISTS(SELECT 1 FROM coin52_ledger WHERE user_id=?1 AND attempt=?6)
       ON CONFLICT(user_id) DO UPDATE SET
         window_start=excluded.window_start,
         slots_json=excluded.slots_json,
         bought_json='[]',
         refresh_count=draw_market_state.refresh_count+1,
         updated_at=excluded.updated_at`,
    ).bind(uid, t, JSON.stringify(nextSlots), prevRefreshes + 1, JSON.stringify(claimedLegends), attempt),
  ]

  if (ownerId !== uid) {
    const revAttempt = `draw-mkt-rev:${attempt}`
    stmts.push(
      db.prepare(
        `INSERT INTO coin52_ledger(user_id,kind,ref,attempt,delta,balance_after,created_at)
         SELECT ?1,'draw-market-revenue',?2,?3,?4,balance+?4,?5
         FROM coin52_wallets WHERE user_id=?1
         AND EXISTS(SELECT 1 FROM coin52_ledger WHERE user_id=?6 AND attempt=?7)`,
      ).bind(ownerId, attempt, revAttempt, MARKET_REFRESH_COST, t, uid, attempt),
      db.prepare(
        `UPDATE coin52_wallets SET balance=balance+?1,revision=revision+1,updated_at=?2
         WHERE user_id=?3 AND EXISTS(SELECT 1 FROM coin52_ledger WHERE user_id=?3 AND attempt=?4)`,
      ).bind(MARKET_REFRESH_COST, t, ownerId, revAttempt),
    )
  }

  await db.batch(stmts)
  const paid = await db.prepare('SELECT 1 FROM coin52_ledger WHERE user_id=? AND attempt=?').bind(uid, attempt).first()
  if (!paid) throw new DrawGameError(`D币不足：手动刷新集市需要 ${MARKET_REFRESH_COST} D币`, 409)

  const w = await db.prepare('SELECT balance FROM coin52_wallets WHERE user_id=?').bind(uid).first<{ balance: number }>()
  return getDrawMarket(db, uid, playerLevel, freePacks, nextRefillIn, Number(w?.balance ?? 0), t)
}

export async function getPackInventory(db: D1Database, uid: number): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  try {
    const rows = (await db.prepare(
      'SELECT pack_id, qty FROM draw_pack_inventory WHERE user_id=? AND qty>0',
    ).bind(uid).all<{ pack_id: string; qty: number }>()).results
    for (const r of rows) {
      const q = Number(r.qty || 0)
      if (q > 0) out[r.pack_id] = q
    }
  } catch { /* 兼容未迁移测试库 */ }
  return out
}

export async function buyMarketPack(
  db: D1Database,
  p: { uid: number; packId: string; marketSlotIdx?: number; ownerIds: number[]; t: number },
) {
  const pack: PackDef | CustomPackView | null = PACK_MAP.get(p.packId) ?? (await getCustomPackById(db, p.packId))
  if (!pack) throw new DrawGameError('卡包不存在或已下架', 404)

  let slotWindowStart: number | null = null
  let oldBoughtJson: string | null = null
  let nextBoughtJson: string | null = null

  if (p.marketSlotIdx != null) {
    const row = await db.prepare('SELECT * FROM draw_market_state WHERE user_id=?').bind(p.uid).first<MarketStateRow>()
    if (!row || p.t - row.window_start >= MARKET_REFRESH_SECONDS) {
      throw new DrawGameError('本轮集市货架已自动刷新，请重新选择卡包', 409)
    }
    let slotIds: string[] = []
    let bought: number[] = []
    try { slotIds = JSON.parse(row.slots_json) } catch { slotIds = [] }
    try { bought = JSON.parse(row.bought_json) } catch { bought = [] }
    if (p.marketSlotIdx < 0 || p.marketSlotIdx >= slotIds.length || slotIds[p.marketSlotIdx] !== pack.id) {
      throw new DrawGameError('货架卡包已更新，请刷新集市后再买', 409)
    }
    if (bought.includes(p.marketSlotIdx)) {
      throw new DrawGameError('本轮这个槽位已经买过啦，等 5 分钟刷新或花 100 D币立即刷新吧', 409)
    }
    slotWindowStart = row.window_start
    oldBoughtJson = row.bought_json
    nextBoughtJson = JSON.stringify([...bought, p.marketSlotIdx])
  } else {
    const isAlwaysDirect = pack.id === 'mix-basic' || pack.id === 'legend-pack'
    const isOwnCustom = 'is_custom' in pack && pack.is_custom && pack.creator_user_id === p.uid
    if (!isAlwaysDirect && !isOwnCustom) {
      throw new DrawGameError('这款卡包需要在「市场」随机 6 包货架刷出后才能购买', 409)
    }
  }

  await ensureCoinWallet(db, p.uid, p.t)
  const ownerId = p.ownerIds[0] || p.uid
  if (ownerId !== p.uid) await ensureCoinWallet(db, ownerId, p.t)

  const attempt = `draw-mkt-buy:${p.uid}:${p.t}:${randHex(5)}`
  const price = pack.price
  const stmts: D1PreparedStatement[] = []

  if (slotWindowStart != null && oldBoughtJson != null && nextBoughtJson != null) {
    stmts.push(
      db.prepare(
        `INSERT INTO coin52_ledger(user_id,kind,ref,attempt,delta,balance_after,created_at)
         SELECT ?1,'draw-market-buy',?2,?3,-?4,balance-?4,?5
         FROM coin52_wallets WHERE user_id=?1 AND balance>=?4
           AND EXISTS(SELECT 1 FROM draw_market_state WHERE user_id=?1 AND window_start=?6 AND bought_json=?7)`,
      ).bind(p.uid, attempt, attempt, price, p.t, slotWindowStart, oldBoughtJson),
    )
  } else {
    stmts.push(
      db.prepare(
        `INSERT INTO coin52_ledger(user_id,kind,ref,attempt,delta,balance_after,created_at)
         SELECT ?1,'draw-market-buy',?2,?3,-?4,balance-?4,?5
         FROM coin52_wallets WHERE user_id=?1 AND balance>=?4`,
      ).bind(p.uid, attempt, attempt, price, p.t),
    )
  }

  stmts.push(
    db.prepare(
      `UPDATE coin52_wallets SET balance=balance-?1,revision=revision+1,updated_at=?2
       WHERE user_id=?3 AND EXISTS(SELECT 1 FROM coin52_ledger WHERE user_id=?3 AND attempt=?4)`,
    ).bind(price, p.t, p.uid, attempt),
  )

  if (ownerId !== p.uid) {
    const revAttempt = `draw-mkt-buy-rev:${attempt}`
    stmts.push(
      db.prepare(
        `INSERT INTO coin52_ledger(user_id,kind,ref,attempt,delta,balance_after,created_at)
         SELECT ?1,'draw-market-buy-income',?2,?3,?4,balance+?4,?5
         FROM coin52_wallets WHERE user_id=?1
           AND EXISTS(SELECT 1 FROM coin52_ledger WHERE user_id=?6 AND attempt=?7)`,
      ).bind(ownerId, attempt, revAttempt, price, p.t, p.uid, attempt),
      db.prepare(
        `UPDATE coin52_wallets SET balance=balance+?1,revision=revision+1,updated_at=?2
         WHERE user_id=?3 AND EXISTS(SELECT 1 FROM coin52_ledger WHERE user_id=?3 AND attempt=?4)`,
      ).bind(price, p.t, ownerId, revAttempt),
    )
  }

  if (slotWindowStart != null && nextBoughtJson != null) {
    stmts.push(
      db.prepare(
        `UPDATE draw_market_state SET bought_json=?1,updated_at=?2
         WHERE user_id=?3 AND window_start=?4
           AND EXISTS(SELECT 1 FROM coin52_ledger WHERE user_id=?3 AND attempt=?5)`,
      ).bind(nextBoughtJson, p.t, p.uid, slotWindowStart, attempt),
    )
  }

  stmts.push(
    db.prepare(
      `INSERT INTO draw_pack_inventory(user_id,pack_id,qty,updated_at)
       SELECT ?1,?2,1,?3
       WHERE EXISTS(SELECT 1 FROM coin52_ledger WHERE user_id=?1 AND attempt=?4)
       ON CONFLICT(user_id,pack_id) DO UPDATE SET
         qty=draw_pack_inventory.qty+1,
         updated_at=excluded.updated_at`,
    ).bind(p.uid, pack.id, p.t, attempt),
  )

  await db.batch(stmts)
  const paid = await db.prepare('SELECT 1 FROM coin52_ledger WHERE user_id=? AND attempt=?').bind(p.uid, attempt).first()
  if (!paid) {
    const w = await db.prepare('SELECT balance FROM coin52_wallets WHERE user_id=?').bind(p.uid).first<{ balance: number }>()
    if (Number(w?.balance ?? 0) < price) {
      throw new DrawGameError(`D币不足：购买「${pack.name}」需要 ${price} D币，你当前有 ${Number(w?.balance ?? 0)} D币`, 409)
    }
    throw new DrawGameError('货架状态刚刚变化，请刷新集市后再试（未扣款）', 409)
  }

  const [w, inventory] = await Promise.all([
    db.prepare('SELECT balance FROM coin52_wallets WHERE user_id=?').bind(p.uid).first<{ balance: number }>(),
    getPackInventory(db, p.uid),
  ])
  return {
    pack,
    qty: inventory[pack.id] || 1,
    paid: price,
    balance: Number(w?.balance ?? 0),
    inventory,
  }
}

export async function claimFreeLegendPackToInventory(
  db: D1Database,
  p: { uid: number; playerLevel: number; level: number; t: number },
) {
  if (!LEGEND_CLAIM_LEVELS.includes(p.level)) throw new DrawGameError('传说棱镜包领取档位无效', 400)
  if (p.playerLevel < p.level) throw new DrawGameError(`达到 Lv ${p.level} 后才可领取这一档传说棱镜包`, 400)

  const row = await db.prepare('SELECT * FROM draw_market_state WHERE user_id=?').bind(p.uid).first<MarketStateRow>()
  let claimed: number[] = []
  if (row) {
    try { claimed = JSON.parse(row.claimed_legend_levels) } catch { claimed = [] }
  }
  if (claimed.includes(p.level)) throw new DrawGameError(`Lv ${p.level} 传说棱镜包已经领取过了`, 409)

  const nextClaimedJson = JSON.stringify([...claimed, p.level].sort((a, b) => a - b))
  const claimStmt = row
    ? db.prepare(
        'UPDATE draw_market_state SET claimed_legend_levels=?1,updated_at=?2 WHERE user_id=?3 AND claimed_legend_levels=?4',
      ).bind(nextClaimedJson, p.t, p.uid, row.claimed_legend_levels)
    : db.prepare(
        `INSERT OR IGNORE INTO draw_market_state(user_id,window_start,slots_json,bought_json,refresh_count,claimed_legend_levels,updated_at)
         VALUES(?1,0,'[]','[]',0,?2,?3)`,
      ).bind(p.uid, nextClaimedJson, p.t)

  const invStmt = db.prepare(
    `INSERT INTO draw_pack_inventory(user_id,pack_id,qty,updated_at)
     SELECT ?1,'legend-pack',1,?2
     WHERE EXISTS(SELECT 1 FROM draw_market_state WHERE user_id=?1 AND claimed_legend_levels=?3)
     ON CONFLICT(user_id,pack_id) DO UPDATE SET
       qty=draw_pack_inventory.qty+1,
       updated_at=excluded.updated_at`,
  ).bind(p.uid, p.t, nextClaimedJson)

  const results = await db.batch([claimStmt, invStmt])
  if (!results[0]?.meta?.changes) {
    throw new DrawGameError(`Lv ${p.level} 传说棱镜包已经领取过了`, 409)
  }

  const inventory = await getPackInventory(db, p.uid)
  return {
    pack: PACK_MAP.get('legend-pack')!,
    level: p.level,
    qty: inventory['legend-pack'] || 1,
    inventory,
  }
}

export async function verifyAndPrepareMarketSlot(
  db: D1Database,
  uid: number,
  slotIdx: number,
  packId: string,
  t: number,
): Promise<DrawExtraGate> {
  const row = await db.prepare('SELECT * FROM draw_market_state WHERE user_id=?').bind(uid).first<MarketStateRow>()
  if (!row || t - row.window_start >= MARKET_REFRESH_SECONDS) {
    throw new DrawGameError('本轮集市货架已自动刷新，请重新选择卡包', 409)
  }
  let slotIds: string[] = []
  let bought: number[] = []
  try { slotIds = JSON.parse(row.slots_json) } catch { slotIds = [] }
  try { bought = JSON.parse(row.bought_json) } catch { bought = [] }
  if (slotIdx < 0 || slotIdx >= slotIds.length || slotIds[slotIdx] !== packId) {
    throw new DrawGameError('货架卡包已更新，请刷新集市后再买', 409)
  }
  if (bought.includes(slotIdx)) {
    throw new DrawGameError('本轮这个槽位已经买过啦，等 5 分钟刷新或花 100 D币立即刷新吧', 409)
  }
  const nextBoughtJson = JSON.stringify([...bought, slotIdx])
  // 审查修复：货架状态在同一事务里比对（原版只在读的时候查，和 /market/buy 并发时同一槽位能买两次）
  return {
    gateSql: 'EXISTS(SELECT 1 FROM draw_market_state WHERE user_id=?2 AND window_start=?19 AND bought_json=?20)',
    gateArgs: [row.window_start, row.bought_json],
    after: (firstCardId: string) =>
      db.prepare(
        `UPDATE draw_market_state SET bought_json=?1,updated_at=?2
         WHERE user_id=?3 AND window_start=?4
           AND EXISTS(SELECT 1 FROM draw_cards WHERE id=?5 AND user_id=?3)`,
      ).bind(nextBoughtJson, t, uid, row.window_start, firstCardId),
  }
}

export async function prepareLegendLevelClaim(
  db: D1Database,
  uid: number,
  playerLevel: number,
  level: number,
  t: number,
): Promise<DrawExtraGate> {
  if (!LEGEND_CLAIM_LEVELS.includes(level)) throw new DrawGameError('传说棱镜包领取档位无效', 400)
  if (playerLevel < level) throw new DrawGameError(`达到 Lv ${level} 后才可领取这一档传说棱镜包`, 400)
  const row = await db.prepare('SELECT * FROM draw_market_state WHERE user_id=?').bind(uid).first<MarketStateRow>()
  let claimed: number[] = []
  if (row) {
    try { claimed = JSON.parse(row.claimed_legend_levels) } catch { claimed = [] }
  }
  if (claimed.includes(level)) throw new DrawGameError(`Lv ${level} 传说棱镜包已经领取过了`, 409)
  // 审查修复：原版先读后整串覆盖 claimed_legend_levels。和 /market/claim-legend 并发时，同一档能领两次，
  // 另一档的领取记录还会被旧值覆盖掉、可以反复再领。现在「未领过」在事务里判断，写入时在当前值上追加。
  return {
    gateSql: 'NOT EXISTS(SELECT 1 FROM draw_market_state ms, json_each(ms.claimed_legend_levels) j WHERE ms.user_id=?2 AND j.value=?19)',
    gateArgs: [level],
    after: (firstCardId: string) =>
      db.prepare(
        `INSERT INTO draw_market_state(user_id,window_start,slots_json,bought_json,refresh_count,claimed_legend_levels,updated_at)
         SELECT ?1,0,'[]','[]',0,json_array(?2),?3
         WHERE EXISTS(SELECT 1 FROM draw_cards WHERE id=?4 AND user_id=?1)
         ON CONFLICT(user_id) DO UPDATE SET
           claimed_legend_levels=(SELECT json_group_array(v) FROM (SELECT value AS v FROM json_each(draw_market_state.claimed_legend_levels) UNION SELECT ?2 ORDER BY v)),
           updated_at=excluded.updated_at`,
      ).bind(uid, level, t, firstCardId),
  }
}
