// 「抽一下」HTTP 接口路由：卡池目录、首页状态、原子开包、里程碑宝箱、图鉴、单卡详情（供群聊晒卡点开查看）、收藏、全站榜单与退选开关。
import { Hono } from 'hono'
import type { Ctx } from '../types'
import { needUser } from '../services/auth'
import { boundedJson, fail, sameOrigin } from '../lib/http'
import { now } from '../lib/time'
import { ensureCoinWallet } from '../farm/coin-packets'
import {
  ACHIEVEMENTS, FREE_REFILL_CAP, FREE_REFILL_SECONDS, JINHUAN_FORMS, LEGEND_CLAIM_LEVELS,
  MARKET_REFRESH_COST, MARKET_REFRESH_SECONDS, MAX_LEVEL, MILESTONES, MIN_RARITY_UNIT_PRICE,
  PACKS, PACK_COLOR_PRESETS, PITY_SSR_LIMIT, RARITIES, RARITY_EXP, RARITY_LABEL, STAT_NAMES,
  STATIC_CHARS, THEMES, rarityRates,
} from '../services/draw-data'
import {
  DrawGameError, OPTED_OUT_SQL, STATIC_TOTAL_BY_THEME, claimDrawMilestone, computeFreeRefill, countOuterGroupPool,
  countPendingSubmissions, createDrawSubmission, ensureDrawPlayer, formatPlayerView, getDrawLeaderboard,
  getMyDrawProfile, hydrateCards, openDrawPack, redeemDrawGift, resolveDrawOwnerIds, reviewDrawSubmission,
  saveDrawMemberProfile, searchOuterPoolMembers, withdrawDrawSubmission, type DrawCardRow,
} from '../services/draw'
import {
  archiveCustomCard, archiveCustomPack, buyMarketPack, claimFreeLegendPackToInventory, forkPackToCustom,
  getDrawMarket, getPackInventory, getWorkshopOverview, listActiveCustomPacks, listCustomCardsByPack,
  refreshDrawMarket, saveCustomCard, saveCustomPack,
} from '../services/draw-ugc'

export const draw = new Hono<Ctx>()

draw.use('/api/draw/*', async (c, next) => {
  needUser(c)
  c.header('cache-control', 'private, no-store')
  await next()
})

// 目录：主题、预制卡包、社区共创卡包、概率说明、成就、里程碑、定价与集市参数
draw.get('/api/draw/catalog', async (c) => {
  const customPacks = await listActiveCustomPacks(c.env.DB)
  return c.json({
    themes: THEMES,
    packs: PACKS,
    custom_packs: customPacks,
    rarities: RARITIES,
    rarity_labels: RARITY_LABEL,
    rarity_exp: RARITY_EXP,
    stat_names: STAT_NAMES,
    milestones: MILESTONES,
    achievements: ACHIEVEMENTS,
    jinhuan_forms: JINHUAN_FORMS,
    max_level: MAX_LEVEL,
    free_cap: FREE_REFILL_CAP,
    refill_seconds: FREE_REFILL_SECONDS,
    pity_ssr_limit: PITY_SSR_LIMIT,
    market_refresh_seconds: MARKET_REFRESH_SECONDS,
    market_refresh_cost: MARKET_REFRESH_COST,
    legend_claim_levels: LEGEND_CLAIM_LEVELS,
    min_rarity_unit_price: MIN_RARITY_UNIT_PRICE,
    pack_color_presets: PACK_COLOR_PRESETS,
    static_totals: STATIC_TOTAL_BY_THEME,
    static_chars: STATIC_CHARS.map((ch) => ({
      key: ch.key, theme: ch.theme, rarity: ch.rarity, name: ch.name, title: ch.title, era: ch.era, motif: ch.motif, palette: ch.palette,
    })),
    rate_presets: {
      normal: rarityRates('normal', 1),
      gold: rarityRates('gold', 1),
      legend: rarityRates('legend', 1),
    },
  })
})

// 首页玩家状态、近期抽到的卡、已解锁成就、图鉴统计
draw.get('/api/draw/home', async (c) => {
  const u = needUser(c), db = c.env.DB, t = now()
  const ownerIds = await resolveDrawOwnerIds(db, c.env.ADMIN_USER_IDS)
  await ensureCoinWallet(db, u.id, t)
  const player = await ensureDrawPlayer(db, u.id, t)
  const [wallet, opt, recentRaw, achs, colSummary, memberCount, pendingSubCount, inventory] = await Promise.all([
    db.prepare('SELECT balance FROM coin52_wallets WHERE user_id=?').bind(u.id).first<{ balance: number }>(),
    db.prepare(OPTED_OUT_SQL).bind(u.id).first(),
    db.prepare('SELECT * FROM draw_cards WHERE user_id=? ORDER BY created_at DESC, batch_idx DESC LIMIT 12').bind(u.id).all<DrawCardRow>(),
    db.prepare('SELECT ach_id,got_at FROM draw_achievements WHERE user_id=? ORDER BY got_at DESC').bind(u.id).all<{ ach_id: string; got_at: number }>(),
    db.prepare('SELECT theme,COUNT(*) AS unique_count,SUM(count) AS total_count FROM draw_collection WHERE user_id=? GROUP BY theme').bind(u.id).all<{ theme: string; unique_count: number; total_count: number }>(),
    countOuterGroupPool(db, ownerIds),
    countPendingSubmissions(db, u.id),
    getPackInventory(db, u.id),
  ])
  const recent = await hydrateCards(db, recentRaw.results, ownerIds)
  return c.json({
    player: formatPlayerView(player, t, Number(wallet?.balance ?? 0), !!opt),
    inventory,
    recent,
    achievements: achs.results,
    collection_summary: colSummary.results,
    jinhuan_member_count: memberCount,
    pending_submissions: pendingSubCount,
  })
})

// 原子开包（免费包、D 币购买、集市货架槽位购买、或升级免费领传说棱镜包）
draw.post('/api/draw/open', async (c) => {
  sameOrigin(c)
  const u = needUser(c), b = await boundedJson(c, 1024)
  if (u.silenced) fail(403, '当前账号已禁言，暂不能抽卡')
  try {
    const ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
    const slotRaw = b.market_slot_idx != null ? Number(b.market_slot_idx) : undefined
    const legendRaw = b.free_legend_level != null ? Number(b.free_legend_level) : undefined
    const result = await openDrawPack(c.env.DB, {
      uid: u.id,
      requestId: String(b.request_id || ''),
      packId: String(b.pack_id || ''),
      useFree: b.use_free !== false,
      marketSlotIdx: Number.isInteger(slotRaw) ? slotRaw : undefined,
      freeLegendLevel: Number.isInteger(legendRaw) ? legendRaw : undefined,
      ownerIds,
      t: now(),
    })
    return c.json(result)
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

// 领取等级里程碑宝箱
draw.post('/api/draw/claim-milestone', async (c) => {
  sameOrigin(c)
  const u = needUser(c), b = await boundedJson(c, 256)
  try {
    return c.json(await claimDrawMilestone(c.env.DB, u.id, Number(b.level), now()))
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

// 个人图鉴 + 卡牌列表
draw.get('/api/draw/collection', async (c) => {
  const u = needUser(c), db = c.env.DB, ownerIds = await resolveDrawOwnerIds(db, c.env.ADMIN_USER_IDS)
  const theme = c.req.query('theme') || ''
  const rarity = c.req.query('rarity') || ''
  const fav = c.req.query('fav') === '1'
  const where = ['user_id=?1']
  const args: unknown[] = [u.id]
  if (theme) { args.push(theme); where.push(`theme=?${args.length}`) }
  if (rarity) { args.push(rarity); where.push(`rarity=?${args.length}`) }
  if (fav) where.push('favorite=1')

  const [cardsRaw, colRows] = await Promise.all([
    db.prepare(`SELECT * FROM draw_cards WHERE ${where.join(' AND ')} ORDER BY favorite DESC, score DESC, created_at DESC LIMIT 200`).bind(...args).all<DrawCardRow>(),
    db.prepare('SELECT theme,char_key,rarity,count,best_score,best_card_id,first_at,last_at FROM draw_collection WHERE user_id=? ORDER BY last_at DESC').bind(u.id).all<{
      theme: string; char_key: string; rarity: string; count: number; best_score: number; best_card_id: string; first_at: number; last_at: number
    }>(),
  ])
  return c.json({
    cards: await hydrateCards(db, cardsRaw.results, ownerIds),
    binder: colRows.results,
  })
})

// 礼物码：输入预制彩蛋码，直接获得一张指定角色/群友的卡（每个码每人一次）
draw.post('/api/draw/gift', async (c) => {
  sameOrigin(c)
  const u = needUser(c)
  const b = await boundedJson(c, 256)
  const code = typeof b.code === 'string' ? b.code.slice(0, 64) : ''
  try {
    const ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
    return c.json(await redeemDrawGift(c.env.DB, u.id, code, ownerIds, now()))
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

// 收藏 / 取消收藏
draw.put('/api/draw/cards/:id/favorite', async (c) => {
  sameOrigin(c)
  const u = needUser(c), id = c.req.param('id') || '', b = await boundedJson(c, 128)
  if (!/^[a-f0-9]{16}$/.test(id)) fail(400, '卡牌编号无效')
  const on = b.on === true ? 1 : 0
  const r = await c.env.DB.prepare('UPDATE draw_cards SET favorite=? WHERE id=? AND user_id=?').bind(on, id, u.id).run()
  if (!r.meta.changes) fail(404, '卡牌不存在')
  return c.json({ favorite: !!on })
})

// 查看任意一张已抽出的卡牌（供群聊晒卡点开查看完整六维与天赋）
draw.get('/api/draw/cards/:id', async (c) => {
  const u = needUser(c)
  const id = c.req.param('id') || '', ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
  if (!/^[a-f0-9]{16}$/.test(id)) fail(404, '卡牌不存在')
  const row = await c.env.DB.prepare(
    `SELECT c.*,u.username AS holder_username,u.name AS holder_name,u.nick AS holder_nick,u.avatar AS holder_avatar
     FROM draw_cards c JOIN users u ON u.id=c.user_id WHERE c.id=?`,
  ).bind(id).first<DrawCardRow & { holder_username: string; holder_name: string | null; holder_nick: string | null; holder_avatar: string | null }>()
  if (!row) return fail(404, '卡牌不存在')
  const [card] = await hydrateCards(c.env.DB, [row], ownerIds)
  // 审查修复：卡牌编号会随「晒卡」发进群聊（包括 1 群）。原版任何人拿编号就能查到持有者真名和头像，
  // 匿名状态下晒卡等于自曝身份。现在只有持有者本人能看到持有者信息。
  const mine = row.user_id === u.id
  return c.json({
    card: { ...card, batch_id: mine ? card.batch_id : '' },
    holder: mine
      ? { id: row.user_id, username: row.holder_username, name: row.holder_nick || row.holder_name || row.holder_username, avatar: row.holder_avatar }
      : null,
  })
})

// 全站多维度榜单
draw.get('/api/draw/leaderboard', async (c) => {
  needUser(c)
  const ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
  return c.json(await getDrawLeaderboard(c.env.DB, ownerIds))
})

// 隐私设置：是否允许自己出现在「尽欢群像」卡包中
draw.put('/api/draw/opt-out', async (c) => {
  sameOrigin(c)
  const u = needUser(c), b = await boundedJson(c, 128)
  if (typeof b.on !== 'boolean') fail(400, '参数无效')
  // 群像卡池默认收录外群成员；on=true 表示主动退出卡池，on=false 表示恢复加入
  const db = c.env.DB, t = now()
  if (b.on) {
    await db.prepare('INSERT OR IGNORE INTO draw_opt_out(user_id,at) VALUES(?,?)').bind(u.id, t).run()
  } else {
    await db.prepare('DELETE FROM draw_opt_out WHERE user_id=?').bind(u.id).run()
  }
  return c.json({ opt_out: b.on })
})

// 「我的」群像卡面配置、待审核投稿与我投过的稿
draw.get('/api/draw/my-profile', async (c) => {
  const u = needUser(c), db = c.env.DB
  const ownerIds = await resolveDrawOwnerIds(db, c.env.ADMIN_USER_IDS)
  return c.json(await getMyDrawProfile(db, u.id, !!u.is_admin, ownerIds))
})

// 保存本人群像卡面（N~UR 分稀有度称号/简介/语录/卡面视觉/不限条数自定义稀有度天赋）；管理员也可指定 target_user_id
draw.put('/api/draw/my-profile', async (c) => {
  sameOrigin(c)
  const u = needUser(c), b = await boundedJson(c, 32768)
  const ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
  const targetUid = b.target_user_id != null ? Number(b.target_user_id) : u.id
  if (!Number.isSafeInteger(targetUid) || targetUid === 0) fail(400, '目标用户无效')
  try {
    const origin = new URL(c.req.url).origin
    const profile = await saveDrawMemberProfile(c.env.DB, u.id, targetUid, !!u.is_admin, ownerIds, {
      title: b.title,
      quote: b.quote,
      talents: b.talents,
      forms: b.forms,
    }, now(), origin)
    return c.json({ profile })
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

// 搜索外群（group_id=1）非匿名在池群友（供「给群友投稿」选择目标）
draw.get('/api/draw/pool-members', async (c) => {
  const u = needUser(c), q = c.req.query('q') || ''
  const ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
  const members = await searchOuterPoolMembers(c.env.DB, q, ownerIds, u.id)
  return c.json({ members })
})

// 给外群实名群友投稿梗/语录/称号（对方确认后生效）
draw.post('/api/draw/submissions', async (c) => {
  sameOrigin(c)
  const u = needUser(c), b = await boundedJson(c, 1024)
  if (u.silenced) fail(403, '当前账号已禁言，暂不能投稿')
  const ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
  try {
    return c.json({ submission: await createDrawSubmission(c.env.DB, u.id, ownerIds, b, now()) })
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

// 审核收到的投稿（本人或站长/管理员可采纳/婉拒）
draw.post('/api/draw/submissions/:id/review', async (c) => {
  sameOrigin(c)
  const u = needUser(c), id = c.req.param('id') || '', b = await boundedJson(c, 256)
  const ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
  try {
    const action = b.action === 'approve' ? 'approve' : b.action === 'reject' ? 'reject' : null
    if (!action) return fail(400, '审核操作无效')
    return c.json(await reviewDrawSubmission(c.env.DB, u.id, !!u.is_admin, ownerIds, id, action, now()))
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

// 撤回自己发出的待确认投稿
draw.delete('/api/draw/submissions/:id', async (c) => {
  sameOrigin(c)
  const u = needUser(c), id = c.req.param('id') || ''
  try {
    return c.json(await withdrawDrawSubmission(c.env.DB, u.id, id))
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

// ========== 市场：基础大混池包 + 5 分钟随机 6 包集市货架 + 升级免费领传说棱镜包 ==========

draw.get('/api/draw/market', async (c) => {
  const u = needUser(c), db = c.env.DB, t = now()
  await ensureCoinWallet(db, u.id, t)
  const player = await ensureDrawPlayer(db, u.id, t)
  const refill = computeFreeRefill(player, t)
  const [wallet, inventory] = await Promise.all([
    db.prepare('SELECT balance FROM coin52_wallets WHERE user_id=?').bind(u.id).first<{ balance: number }>(),
    getPackInventory(db, u.id),
  ])
  const market = await getDrawMarket(db, u.id, player.level, refill.free_packs, refill.next_refill_in, Number(wallet?.balance ?? 0), t)
  return c.json({ ...market, inventory })
})

draw.post('/api/draw/market/refresh', async (c) => {
  sameOrigin(c)
  const u = needUser(c), db = c.env.DB, t = now()
  if (u.silenced) fail(403, '当前账号已禁言，暂不能操作')
  try {
    const ownerIds = await resolveDrawOwnerIds(db, c.env.ADMIN_USER_IDS)
    const player = await ensureDrawPlayer(db, u.id, t)
    const refill = computeFreeRefill(player, t)
    const [market, inventory] = await Promise.all([
      refreshDrawMarket(db, u.id, ownerIds, player.level, refill.free_packs, refill.next_refill_in, t),
      getPackInventory(db, u.id),
    ])
    return c.json({ ...market, inventory })
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

// 市场购买入背包（只购买不直接撕开）
draw.post('/api/draw/market/buy', async (c) => {
  sameOrigin(c)
  const u = needUser(c), db = c.env.DB, t = now(), b = await boundedJson(c, 512)
  if (u.silenced) fail(403, '当前账号已禁言，暂不能购买')
  try {
    const ownerIds = await resolveDrawOwnerIds(db, c.env.ADMIN_USER_IDS)
    const slotRaw = b.market_slot_idx != null ? Number(b.market_slot_idx) : undefined
    const res = await buyMarketPack(db, {
      uid: u.id,
      packId: String(b.pack_id || ''),
      marketSlotIdx: Number.isInteger(slotRaw) ? slotRaw : undefined,
      ownerIds,
      t,
    })
    return c.json(res)
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

// 市场升级免费领取传说棱镜包入背包（只领取不直接撕开）
draw.post('/api/draw/market/claim-legend', async (c) => {
  sameOrigin(c)
  const u = needUser(c), db = c.env.DB, t = now(), b = await boundedJson(c, 256)
  if (u.silenced) fail(403, '当前账号已禁言，暂不能领取')
  try {
    const player = await ensureDrawPlayer(db, u.id, t)
    const res = await claimFreeLegendPackToInventory(db, {
      uid: u.id,
      playerLevel: player.level,
      level: Number(b.level),
      t,
    })
    return c.json(res)
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

// ========== 卡包工坊：自定义卡包 / 复制二创 / 自定义卡牌（即时上架，无需审核） ==========

draw.get('/api/draw/workshop', async (c) => {
  const u = needUser(c)
  return c.json(await getWorkshopOverview(c.env.DB, u.id))
})

draw.post('/api/draw/custom-packs', async (c) => {
  sameOrigin(c)
  const u = needUser(c), b = await boundedJson(c, 8192)
  if (u.silenced) fail(403, '当前账号已禁言，暂不能上架卡包')
  try {
    const ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
    const canMod = !!u.is_admin || ownerIds.includes(u.id)
    const pack = await saveCustomPack(c.env.DB, u.id, canMod, b, now())
    return c.json({ pack })
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

draw.post('/api/draw/custom-packs/fork', async (c) => {
  sameOrigin(c)
  const u = needUser(c), b = await boundedJson(c, 512)
  if (u.silenced) fail(403, '当前账号已禁言，暂不能创建卡包')
  try {
    const ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
    const canMod = !!u.is_admin || ownerIds.includes(u.id)
    const pack = await forkPackToCustom(c.env.DB, u.id, canMod, String(b.source_pack_id || ''), now())
    return c.json({ pack })
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

draw.delete('/api/draw/custom-packs/:id', async (c) => {
  sameOrigin(c)
  const u = needUser(c), id = c.req.param('id') || ''
  try {
    const ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
    const canMod = !!u.is_admin || ownerIds.includes(u.id)
    return c.json(await archiveCustomPack(c.env.DB, u.id, canMod, id, now()))
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

draw.get('/api/draw/packs/:id/cards', async (c) => {
  needUser(c)
  const id = c.req.param('id') || ''
  return c.json({ cards: await listCustomCardsByPack(c.env.DB, id) })
})

draw.post('/api/draw/custom-cards', async (c) => {
  sameOrigin(c)
  const u = needUser(c), b = await boundedJson(c, 16384)
  if (u.silenced) fail(403, '当前账号已禁言，暂不能投稿卡牌')
  try {
    const origin = new URL(c.req.url).origin
    const ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
    const canMod = !!u.is_admin || ownerIds.includes(u.id)
    const card = await saveCustomCard(c.env.DB, u.id, canMod, b, now(), origin)
    return c.json({ card })
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})

draw.delete('/api/draw/custom-cards/:id', async (c) => {
  sameOrigin(c)
  const u = needUser(c), id = c.req.param('id') || ''
  try {
    const ownerIds = await resolveDrawOwnerIds(c.env.DB, c.env.ADMIN_USER_IDS)
    const canMod = !!u.is_admin || ownerIds.includes(u.id)
    return c.json(await archiveCustomCard(c.env.DB, u.id, canMod, id, now()))
  } catch (e) {
    if (e instanceof DrawGameError) fail(e.status, e.message)
    throw e
  }
})
