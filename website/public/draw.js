// 「抽一下」前端主模块：照 100bcards.com 的最终版「白桌面 + 印刷卡纸」重做卡面、卡包与分级演出。
// 结构/动效移植点：卡牌 cqi 排版与 reveal-0..4、SSR 星光、UR 虹彩/全息膜、卡堆与左右滑动、WebGL 卡包撕口。
import { serializeDrawCard } from '/draw-card-embed.js?v=20261204b'
import { drawCardForeground, getThemeBackdropUrl, getPaperGrainDataUrl } from '/draw-art.js?v=20261204c'
import { createPack3D, packThumbDataUrl, renderMiniPack } from '/draw-pack3d.js?v=20261204c'
import { createDrawFx, TIER_COLORS, DOT_COLORS } from '/draw-fx.js?v=20261204b'
import { avatarImage } from '/avatar-view.js?v=20261204b'

const TIER_KEYS = ['N', 'R', 'SR', 'SSR', 'UR']
const TIER = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 }
const REVEAL_DONE = [650, 1250, 2600, 4700, 7000]
const SSR_EFFECT_END = 8400
const UR_EFFECT_END = 10200
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const uuid = () => crypto.randomUUID?.() || ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16))

// 规范化用户粘贴的站内图片地址（兼容复制完整同站地址 https://52dmeme.com/img/... 与 #av=... 裁剪参数）
function normalizeLocalImgUrl(raw) {
  let s = String(raw ?? '').trim()
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s)
      if (u.origin === location.origin && !u.search) s = u.pathname + u.hash
    } catch { /* 保留原值让校验提示错误 */ }
  }
  return s
}

function isSafeLocalImgUrl(raw) {
  const s = normalizeLocalImgUrl(raw)
  if (!s) return true
  if (s.includes('..') || s.includes('//')) return false
  if (/^\/img\/a\/\d{4}\/\d{2}\/[a-f0-9]{24}\.(?:gif|webp|png|jpg)(?:#av=\d{1,4},\d{1,4},(?:0|90|180|270),[\d.]{1,8},[\d.]{1,8},[\d.]{1,8})?$/.test(s)) return true
  if (/^\/img\/[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(s) && !/^\/img\/[dqx]\//.test(s)) return true
  if (/^\/draw-bg\/[a-z]+\.webp$/.test(s)) return true
  return false
}

// 轻量 WebAudio 合成音效（铝箔撕裂 + 分级稀有度和弦）
function createAudio() {
  let ctx = null
  let muted = localStorage.getItem('draw:muted') === '1'
  const ensure = () => {
    if (muted) return null
    try {
      ctx ??= new (window.AudioContext || window.webkitAudioContext)()
      if (ctx.state === 'suspended') ctx.resume()
      return ctx
    } catch { return null }
  }
  const rip = () => {
    const c = ensure(); if (!c) return
    const dur = 0.32, buf = c.createBuffer(1, Math.round(c.sampleRate * dur), c.sampleRate), data = buf.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 1.15) * 0.36
    const src = c.createBufferSource(); src.buffer = buf
    const filt = c.createBiquadFilter(); filt.type = 'bandpass'
    filt.frequency.setValueAtTime(1100, c.currentTime)
    filt.frequency.exponentialRampToValueAtTime(4200, c.currentTime + dur)
    const gain = c.createGain()
    gain.gain.setValueAtTime(0.28, c.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.01, c.currentTime + dur)
    src.connect(filt).connect(gain).connect(c.destination); src.start()
  }
  const reveal = (rarity) => {
    const c = ensure(); if (!c) return
    const chords = {
      N: [392, 493.88],
      R: [440, 554.37, 659.25],
      SR: [523.25, 659.25, 783.99, 1046.5],
      SSR: [587.33, 739.99, 880, 1174.66, 1479.98],
      UR: [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98],
    }[rarity] || [440]
    chords.forEach((freq, i) => {
      const osc = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + i * 0.055
      osc.type = rarity === 'UR' || rarity === 'SSR' ? 'triangle' : 'sine'
      osc.frequency.setValueAtTime(freq, t0)
      g.gain.setValueAtTime(0.001, t0)
      g.gain.linearRampToValueAtTime(rarity === 'UR' ? 0.12 : 0.08, t0 + 0.02)
      g.gain.exponentialRampToValueAtTime(0.001, t0 + (rarity === 'UR' ? 0.78 : 0.44))
      osc.connect(g).connect(c.destination); osc.start(t0); osc.stop(t0 + 0.82)
    })
  }
  const swell = () => {
    const c = ensure(); if (!c) return
    const osc = c.createOscillator(), g = c.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(70, c.currentTime)
    osc.frequency.exponentialRampToValueAtTime(320, c.currentTime + 1.6)
    g.gain.setValueAtTime(0.001, c.currentTime)
    g.gain.linearRampToValueAtTime(0.1, c.currentTime + 1.2)
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 1.8)
    osc.connect(g).connect(c.destination); osc.start(); osc.stop(c.currentTime + 1.85)
  }
  return {
    rip, reveal, swell,
    isMuted: () => muted,
    toggle: () => { muted = !muted; localStorage.setItem('draw:muted', muted ? '1' : '0'); return muted },
  }
}

function fmtCountdown(sec) {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

function estimateRankFromScore(score) {
  const s = Math.max(1, Math.min(100, Number(score) || 50))
  const pct = Math.max(0.01, Number((100 - s * 0.995).toFixed(2)))
  return { pct, rank: Math.max(1, Math.round((pct / 100) * 10000000)) }
}

// 卡背：深色星图 + 烫金框（原站 drawCardBack 的简化移植，按需生成一次）
// 卡面详情弹窗（天赋/排名）挂在 body 上，离开抽一下页面时统一清掉
const cardSheets = new Set()
let cardBackUrl = ''
function getCardBackArt() {
  if (cardBackUrl) return cardBackUrl
  const c = document.createElement('canvas')
  c.width = 720; c.height = 1440
  const g = c.getContext('2d')
  const bg = g.createRadialGradient(360, 620, 40, 360, 720, 900)
  bg.addColorStop(0, '#2a2450'); bg.addColorStop(0.6, '#171334'); bg.addColorStop(1, '#0a0918')
  g.fillStyle = bg; g.fillRect(0, 0, 720, 1440)
  let seed = 20261203
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
  for (let i = 0; i < 220; i++) {
    const x = rnd() * 720, y = rnd() * 1440, r = 0.4 + rnd() * 1.4
    g.globalAlpha = 0.25 + rnd() * 0.6
    g.fillStyle = rnd() < 0.2 ? '#ffe9c4' : '#dfe4ff'
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill()
  }
  g.globalAlpha = 1
  const gold = g.createLinearGradient(0, 0, 720, 1440)
  gold.addColorStop(0, '#8a6428'); gold.addColorStop(0.4, '#f6e6bd'); gold.addColorStop(0.65, '#b98e4c'); gold.addColorStop(1, '#e5c684')
  g.strokeStyle = gold
  g.lineWidth = 8
  g.beginPath(); g.roundRect(40, 40, 640, 1360, 34); g.stroke()
  g.lineWidth = 2; g.globalAlpha = 0.55
  g.beginPath(); g.roundRect(68, 68, 584, 1304, 22); g.stroke()
  g.globalAlpha = 1
  g.save()
  g.translate(360, 620)
  g.strokeStyle = 'rgba(242,208,130,.6)'; g.lineWidth = 3
  for (let i = 0; i < 6; i++) {
    g.beginPath(); g.arc(0, 0, 60 + i * 46, 0, Math.PI * 2); g.stroke()
  }
  g.fillStyle = gold
  g.textAlign = 'center'; g.textBaseline = 'middle'
  g.font = '900 92px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
  g.fillText('抽一下', 0, 0)
  g.font = '700 26px ui-monospace, SFMono-Regular, monospace'
  g.globalAlpha = 0.8
  g.fillText('JINHUAN  ARCHIVE', 0, 92)
  g.restore()
  cardBackUrl = c.toDataURL('image/png')
  return cardBackUrl
}

function buildCardView(card, statNames, h, opts = {}) {
  const { onBack = null, backLabel = '← 返回', onFav = null, onShare = null, hold = false, animateFlip = false, onAxis = null, progress = '' } = opts
  const tier = TIER[card.rarity] ?? 0
  const key = card.rarity || 'N'
  const paper = `url("${getPaperGrainDataUrl()}")`

  const wrap = h('div', { class: 'dr-result dr-ref' })
  wrap.style.setProperty('--dr-paper-tex', paper)
  wrap.style.setProperty('--dr-card-back-art', `url(${getCardBackArt()})`)

  if (onBack || onFav || onShare) {
    wrap.append(h('div', { class: 'dr-result-bar' },
      onBack
        ? h('button', { type: 'button', class: 'dr-pill-back', onclick: onBack }, backLabel)
        : h('span', null),
      progress
        ? h('span', { class: 'dr-result-progress' }, progress)
        : h('span', { class: 'dr-result-progress', hidden: true }),
      h('span', { style: 'display:inline-flex;align-items:center;gap:6px' },
        onShare
          ? h('button', { type: 'button', class: 'dr-pill-share', title: '分享到群聊', 'aria-label': '分享到群聊', onclick: onShare },
              h('span', { html: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/></svg>' }))
          : null,
        onFav
          ? h('button', {
              type: 'button',
              class: 'dr-pill-heart' + (card.favorite ? ' is-fav' : ''),
              title: card.favorite ? '取消收藏' : '收藏此卡',
              'aria-label': card.favorite ? '取消收藏' : '收藏此卡',
              'aria-pressed': String(!!card.favorite),
              onclick: onFav,
            }, card.favorite ? '♥' : '♡')
          : null)))
  }

  const stage = h('div', { class: `dr-card-stage r-${key}${hold ? '' : ' lit'}` })
  const stack = h('div', { class: 'dr-card-stack', 'aria-hidden': 'true' })
  const pool = h('div', { class: 'dr-pool', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'))
  const aura = h('div', { class: 'dr-aura', 'aria-hidden': 'true' })

  const cardEl = h('article', { class: `dr-card rarity-frame r-${key}${hold ? ' hold' : ''}${animateFlip ? ` dr-reveal dr-reveal-${tier}` : ''}` })

  const [bg1, bg2, acc] = card.palette || ['#243b4a', '#48708a', '#b9882d']
  cardEl.style.setProperty('--c-bg1', bg1)
  cardEl.style.setProperty('--c-bg2', bg2)
  cardEl.style.setProperty('--c-acc', acc)

  const body = h('div', { class: 'dr-card-body' })
  for (let z = 1; z <= 3; z++) body.append(h('i', { class: 'dr-card-edge', style: `--z:-${z}px`, 'aria-hidden': 'true' }))
  body.append(h('div', { class: 'dr-card-back', 'aria-hidden': 'true' }))

  const inner = h('div', { class: 'dr-card-inner' })
  if (tier === 3) {
    inner.append(h('div', { class: 'dr-twinkles', 'aria-hidden': 'true' }, ...Array.from({ length: 11 }, () => h('i'))))
  }
  if (tier === 4) {
    inner.append(h('div', { class: 'dr-foil-skin', 'aria-hidden': 'true' }, h('i')))
    inner.append(h('div', { class: 'dr-ur-motes', 'aria-hidden': 'true' }, ...urMotes()))
  }

  // 立绘：主题 WebP 底图（支持玩家自定义 bg_theme / custom_bg）+ 180×90 像素主角层（尽欢群像用真实/自定义头像）
  const portrait = h('div', { class: 'dr-portrait' })
  const fallbackBg = getThemeBackdropUrl(card.bg_theme || card.theme)
  const bgEl = h('img', { class: 'dr-art-bg', src: card.custom_bg || fallbackBg, alt: '', draggable: 'false', decoding: 'async' })
  if (card.custom_bg) bgEl.addEventListener('error', () => { bgEl.src = fallbackBg }, { once: true })
  portrait.append(
    bgEl,
    (() => { const cv = h('canvas', { class: 'dr-art-sprite', 'aria-hidden': 'true' }); drawCardForeground(cv, card); return cv })(),
  )
  if (card.theme === 'jinhuan' || card.avatar) {
    const initial = (card.name || '欢').slice(0, 1)
    let avNode
    if (card.avatar) {
      avNode = avatarImage(h, card.avatar, card.name, 74, 'dr-art-avatar')
      const imgEl = avNode.tagName === 'IMG' ? avNode : avNode.querySelector('img')
      if (imgEl) imgEl.addEventListener('error', () => avNode.replaceWith(h('span', { class: 'dr-art-avatar-fallback' }, initial)))
    } else avNode = h('span', { class: 'dr-art-avatar-fallback' }, initial)
    portrait.append(h('div', { class: 'dr-art-avatar-wrap' }, avNode))
  }
  portrait.append(
    h('div', { class: 'dr-portrait-meta' }, h('span', { class: 'dr-serial' }, `NO. ${String(card.serial || 0).padStart(9, '0')}`)),
    (card.is_new || card.is_owner_card) && h('div', { class: 'dr-portrait-flags' },
      card.is_owner_card && h('span', { class: 'dr-owner-tag' }, '固定 N · 站长'),
      card.is_new && h('span', { class: 'dr-new-tag' }, 'NEW')),
  )

  const scoreNum = Math.round(Number(card.score) || 50)
  const { rank: totalRank } = estimateRankFromScore(scoreNum)
  const sub1 = [card.era, card.theme_name || card.theme].filter(Boolean).join(' · ')
  const formShort = card.title || card.form_label || (card.is_owner_card ? '站长巡场' : '典藏形态')

  // 参考站不在卡面里塞天赋说明：卡面只留稀有度胶囊，排名/天赋说明一律点开弹窗看，
  // 这样小屏卡面不会被 8px 的说明文字挤爆（原站 abilityDetails / attributeDetails）。
  const CARD_POPULATION = 10000000
  const rankPanel = (grade, value, place, label = '全人类排名') => h('div', { class: `dr-rank-panel r-${grade}` },
    h('div', { class: 'dr-rank-head' },
      h('span', { class: `dr-rbadge r-${grade}` }, grade),
      h('span', null, label)),
    h('strong', null, value),
    h('small', null, place))
  const openCardSheet = (title, ...content) => {
    const sheet = h('dialog', { class: 'dr-dialog dr-info-sheet', 'aria-label': title })
    const heading = h('h3', { tabindex: '-1' }, title)
    sheet.append(
      h('div', { class: 'dr-dialog-head' },
        heading,
        h('button', { type: 'button', class: 'dr-dialog-close', 'aria-label': '关闭', onclick: () => sheet.close() }, '×')),
      h('div', { class: 'dr-dialog-body' }, ...content.filter(Boolean)),
    )
    sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close() })
    sheet.addEventListener('close', () => { cardSheets.delete(sheet); sheet.remove() })
    cardSheets.add(sheet)
    document.body.append(sheet)
    sheet.showModal()
    heading.focus({ preventScroll: true })
  }
  const rankSheet = (title, grade, value) => {
    const { pct, rank } = estimateRankFromScore(parseFloat(value))
    openCardSheet(title,
      rankPanel(grade, `${value}`, `第 ${rank.toLocaleString()} 名 / ${CARD_POPULATION.toLocaleString()} 人`),
      h('p', { class: 'dr-rank-note' }, `超越了约 ${(100 - pct).toFixed(1)}% 的人物。`))
  }
  const talentSheet = (t) => {
    const grade = t.rarity || 'N'
    openCardSheet(t.name,
      rankPanel(grade, t.odds || '—', t.odds ? '天赋出现概率' : '天赋', '天赋档案'),
      t.desc ? h('p', { class: 'dr-talent-desc' }, t.desc) : null)
  }

  const record = h('div', { class: 'dr-record' })
  const content = h('div', { class: 'dr-record-content' })
  content.append(
    h('div', { class: 'dr-name-row' },
      h('span', { class: `dr-name-grade r-${key}` }, key),
      h('h3', { class: 'dr-name', title: card.name }, card.name),
      h('span', {
        class: 'dr-card-score',
        title: '点击查看卡片排名',
        onclick: () => rankSheet('卡片排名', key, `${scoreNum} 分`),
      }, String(scoreNum))),
    h('p', { class: 'dr-origin' },
      h('b', null, formShort),
      sub1 ? ` · ${sub1}` : ''),
    h('dl', { class: 'dr-life' },
      h('div', null, h('dt', null, '主题'), h('dd', null, card.theme_name || card.theme || '—')),
      h('div', null, h('dt', null, '形态'), h('dd', null, formShort)),
      h('div', null, h('dt', null, '估算排名'), h('dd', null, `#${totalRank.toLocaleString()}`))),
    h('div', { class: 'dr-life-line' + (tier ? ` r-${key}` : ''), role: 'progressbar', 'aria-label': '综合评分', 'aria-valuenow': String(scoreNum) },
      h('i', { style: `width:${clamp(scoreNum, 4, 100)}%` })),
    (card.quote || card.blurb) && h('p', { class: 'dr-wish' },
      h('b', null, card.quote ? '此时的心愿' : '典藏记录'),
      card.quote ? `「${card.quote}」` : card.blurb),
    h('div', { class: 'dr-attributes' }, buildRadar(card, statNames, key, (i, v, name) => {
      rankSheet(name, key, `${v} 分`)
      onAxis?.(i, v)
    })),
    h('div', { class: 'dr-tags-heading' }, h('strong', null, '天赋')),
    h('div', { class: 'dr-tag-row' }, ...(card.talents || []).slice(0, 3).map((t) =>
      h('button', {
        type: 'button',
        class: `dr-ability-tag r-${t.rarity || 'N'}`,
        'aria-label': `${t.rarity || 'N'} 天赋 ${t.name}，查看详情`,
        onclick: () => talentSheet(t),
      }, h('b', null, t.rarity || 'N'), h('span', null, t.name)))),
  )
  record.append(content)
  inner.append(portrait, record)
  body.append(inner)
  cardEl.append(body)

  const applyBack = (url) => { stage.style.setProperty('--dr-card-back-art', `url(${url})`) }
  applyBack(getCardBackArt())

  const setStack = (total, faceDown = false) => {
    const behind = Math.max(0, Math.min(4, total - 1))
    stage.classList.toggle('with-stack', behind > 0)
    const stepX = Math.min(8, 28 / Math.max(1, behind))
    const stepY = Math.min(12, 40 / Math.max(1, behind))
    stage.style.setProperty('--dr-stack-step-x', `${stepX}px`)
    stage.style.setProperty('--dr-stack-step-y', `${stepY}px`)
    stage.style.setProperty('--dr-stack-overhang', `${behind * stepY}px`)
    stack.replaceChildren(...Array.from({ length: behind }, (_, i) => {
      const s = h('div', { class: 'dr-stack-sheet' })
      s.style.setProperty('--dr-stack-depth', String(behind - i))
      return s
    }))
    stage.classList.toggle('stack-pending', behind > 0 && faceDown)
  }
  setStack(opts.stackTotal || 1, hold)

  stage.append(stack, pool, aura, cardEl)
  wrap.append(stage)

  // 鼠标倾斜：--mx 驱动全息扫光（原站 tiltCard）
  let restTimer = 0
  const resetTilt = () => {
    if (!cardEl.classList.contains('tilting')) return
    cardEl.classList.remove('tilting'); cardEl.classList.add('rest')
    for (const name of ['--rx', '--ry', '--mx']) cardEl.style.removeProperty(name)
    clearTimeout(restTimer)
    restTimer = setTimeout(() => cardEl.classList.remove('rest'), 460)
  }
  cardEl.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || e.buttons) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const r = cardEl.getBoundingClientRect()
    const x = clamp((e.clientX - r.x) / r.width, 0, 1), y = clamp((e.clientY - r.y) / r.height, 0, 1)
    clearTimeout(restTimer)
    cardEl.classList.remove('rest'); cardEl.classList.add('tilting')
    cardEl.style.setProperty('--ry', `${((x - 0.5) * 13).toFixed(2)}deg`)
    cardEl.style.setProperty('--rx', `${((0.5 - y) * 8).toFixed(2)}deg`)
    cardEl.style.setProperty('--mx', `${(120 - x * 150).toFixed(1)}%`)
  })
  for (const type of ['pointerleave', 'pointerup', 'pointercancel']) cardEl.addEventListener(type, resetTilt)

  return wrap
}

// 六维雷达（原站 radarMarkup：240×160 视角框 + 四层网格 + 顶点标签）
const RADAR_DIRECTIONS = [[0, -1], [Math.sqrt(3) / 2, -0.5], [Math.sqrt(3) / 2, 0.5], [0, 1], [-Math.sqrt(3) / 2, 0.5], [-Math.sqrt(3) / 2, -0.5]]
const RADAR_LABELS = [[50, 5.5], [87, 31], [87, 69], [50, 94.5], [13, 69], [13, 31]]
function buildRadar(card, statNames, rarity, onPick) {
  const NS = 'http://www.w3.org/2000/svg'
  const stats = (card.stats || [60, 60, 60, 60, 60, 60]).map((v) => Number(v) || 0)
  const full = 58, reach = (s) => (s <= 100 ? full * Math.max(0, s) / 100 : full + (58 - full) * Math.min(1, (s - 100) / 80))
  const point = (i, score) => { const [x, y] = RADAR_DIRECTIONS[i], r = reach(score); return [120 + x * r, 80 + y * r] }
  const radar = document.createElement('div')
  radar.className = 'dr-radar'
  radar.setAttribute('role', 'group')
  radar.setAttribute('aria-label', '六项属性雷达图')
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', '0 0 240 160')
  svg.setAttribute('aria-hidden', 'true')
  const el = (tag, attrs) => {
    const node = document.createElementNS(NS, tag)
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
    return node
  }
  for (const value of [25, 50, 75, 100]) {
    svg.append(el('polygon', {
      class: `dr-radar-grid${value === 100 ? ' dr-radar-limit' : ''}`,
      points: RADAR_DIRECTIONS.map((_, i) => point(i, value).join(',')).join(' '),
    }))
  }
  RADAR_DIRECTIONS.forEach((_, i) => {
    const [x, y] = point(i, Math.max(100, stats[i]))
    svg.append(el('line', { class: 'dr-radar-axis', x1: 120, y1: 80, x2: x.toFixed(2), y2: y.toFixed(2) }))
  })
  svg.append(el('polygon', { class: 'dr-radar-shape', points: stats.map((v, i) => point(i, v).join(',')).join(' ') }))
  stats.forEach((v, i) => {
    const [x, y] = point(i, v)
    svg.append(el('circle', { class: 'dr-radar-dot', cx: x.toFixed(2), cy: y.toFixed(2), r: v >= 80 ? '3.4' : '2.4' }))
  })
  radar.append(svg)

  stats.forEach((v, i) => {
    const [lx, ly] = RADAR_LABELS[i]
    const name = statNames[i] || `属性${i + 1}`
    const label = document.createElement('button')
    label.type = 'button'
    label.className = `dr-radar-label ${i === 0 || i === 3 ? 'r-N' : ''}`
    label.dataset.attribute = String(i)
    label.style.setProperty('--dr-label-x', `${lx}%`)
    label.style.setProperty('--dr-label-y', `${ly}%`)
    // 参考站 CSS 用的是 --label-x/--label-y，两个都写上，双份样式表都能定位。
    label.style.setProperty('--label-x', `${lx}%`)
    label.style.setProperty('--label-y', `${ly}%`)
    label.setAttribute('aria-label', `${name}，${v} 分，查看排名`)
    label.innerHTML = `<span>${name}</span><span class="dr-radar-readout"><b>${v}</b></span>`
    label.addEventListener('click', () => {
      onPick?.(i, v, name)
    })
    radar.append(label)
  })
  return radar
}

// 让长文本在固定卡面里自适应（原站 fitCardText 的简化版：先缩字号，再缩雷达高度）
function fitCardText(scope) {
  const content = scope.querySelector?.('.dr-record-content')
  if (!content || !content.clientHeight) return
  const card = content.closest('.dr-card')
  if (!card) return
  const fits = () => content.scrollHeight <= content.clientHeight
  card.style.removeProperty('--card-font-scale')
  card.style.removeProperty('--dr-radar-h')
  if (fits()) return
  let lo = 0.76, hi = 1, best = 1
  for (let i = 0; i < 7; i++) {
    const mid = (lo + hi) / 2
    card.style.setProperty('--card-font-scale', mid.toFixed(2))
    if (fits()) { best = mid; lo = mid } else hi = mid
  }
  card.style.setProperty('--card-font-scale', best.toFixed(2))
  const radarEl = content.querySelector('.dr-radar')
  for (const h of [142, 132, 122]) {
    if (fits()) return
    // 小屏上雷达的自然高度本来就只有 5x px；原逻辑会把雷达从 58px「缩」成 142px，
    // 反而把卡面撑爆。只在目标值比当前高度更小时才收雷达。
    if (!radarEl || h >= radarEl.getBoundingClientRect().height) continue
    card.style.setProperty('--dr-radar-h', `${h}px`)
  }
}

function urMotes() {
  let seed = 77
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
  return Array.from({ length: 16 }, () => {
    const i = document.createElement('i')
    if (rnd() < 0.35) i.className = 'star'
    i.style.cssText = `--x:${(4 + rnd() * 92).toFixed(1)}%;--d:${(5 + rnd() * 5).toFixed(2)}s;--t:${(-rnd() * 10).toFixed(2)}s;--s:${(0.6 + rnd() * 0.9).toFixed(2)};--h:${Math.floor(rnd() * 360)}deg;--w:${((rnd() - 0.5) * 24).toFixed(1)}px`
    return i
  })
}

export async function inspectDrawCardDialog(cardId, { api, h, toast }) {
  if (!document.getElementById('draw-styles')) {
    document.head.append(h('link', { id: 'draw-styles', rel: 'stylesheet', href: '/draw.css?v=20261204g' }))
  }
  if (!document.getElementById('draw-ref-styles')) {
    document.head.append(h('link', { id: 'draw-ref-styles', rel: 'stylesheet', href: '/draw-ref.css?v=20261203f' }))
  }
  if (!document.getElementById('draw-ref-bridge')) {
    document.head.append(h('link', { id: 'draw-ref-bridge', rel: 'stylesheet', href: '/draw-ref-bridge.css?v=20261204f' }))
  }
  const d = h('dialog', { class: 'dr-dialog dr-card-sheet', 'aria-label': '卡牌详情' })
  const body = h('div', { class: 'dr-dialog-body' }, h('p', null, '正在取出卡面…'))
  d.append(
    h('div', { class: 'dr-dialog-head' }, h('h3', null, '抽一下 · 典藏卡'), h('button', { type: 'button', class: 'dr-dialog-close', 'aria-label': '关闭', onclick: () => d.close() }, '×')),
    body,
  )
  d.addEventListener('click', (e) => { if (e.target === d) d.close() })
  d.addEventListener('close', () => d.remove())
  document.body.append(d); d.showModal()
  try {
    const [cat, detail] = await Promise.all([api('/draw/catalog'), typeof cardId === 'object' ? cardId : api('/draw/cards/' + encodeURIComponent(cardId))])
    body.replaceChildren(
      buildCardView(detail.card, cat.stat_names, h, { animateFlip: true }),
      h('p', { style: 'text-align:center;font-size:12px;color:#7a7080;margin:10px 0 0' }, `持有者：${detail.holder?.name || '群友'}`),
    )
    requestAnimationFrame(() => fitCardText(body))
  } catch (e) {
    body.replaceChildren(h('p', null, e.message || '卡牌读取失败'))
    toast?.(e.message, 'err')
  }
}

export async function mountDraw(main, ctx) {
  const { api, h, toast, onLeave } = ctx
  let left = false
  const dialogs = new Set()
  let timer = 0
  let activePack3D = null
  let fx = null

  const destroyPack3D = () => {
    if (activePack3D) { activePack3D.destroy(); activePack3D = null }
  }

  const root = h('section', { class: 'dr-stage-root' })
  root.style.setProperty('--dr-paper-tex', `url("${getPaperGrainDataUrl()}")`)
  const syncViewport = () => {
    const headerH = document.querySelector('header.topbar')?.getBoundingClientRect().height || 56
    const rootTop = root.isConnected ? Math.round(root.getBoundingClientRect().top + window.scrollY) : headerH
    const top = Math.max(headerH, rootTop)
    const mob = document.querySelector('.mobile-nav')
    const bot = mob && getComputedStyle(mob).display !== 'none' ? mob.getBoundingClientRect().height : 0
    root.style.setProperty('--dr-top', Math.round(top) + 'px')
    root.style.setProperty('--dr-bottom', Math.round(bot) + 'px')
  }
  let syncRaf = 0
  const scheduleSync = () => {
    if (syncRaf || left) return
    syncRaf = requestAnimationFrame(() => { syncRaf = 0; if (!left) syncViewport() })
  }
  const layoutObs = typeof MutationObserver === 'function'
    ? new MutationObserver(scheduleSync)
    : null
  layoutObs?.observe(document.body, { childList: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] })
  let refitTimer = 0
  const onResize = () => {
    syncViewport()
    clearTimeout(refitTimer)
    refitTimer = window.setTimeout(() => fitCardText(root), 180)
  }
  window.addEventListener('resize', onResize)

  onLeave(() => {
    left = true
    clearInterval(timer)
    layoutObs?.disconnect()
    if (syncRaf) cancelAnimationFrame(syncRaf)
    destroyPack3D()
    fx?.destroy()
    window.removeEventListener('resize', onResize)
    clearTimeout(refitTimer)
    for (const d of dialogs) d.remove()
    dialogs.clear()
    for (const d of cardSheets) d.close()
    cardSheets.clear()
  })

  const audio = createAudio()
  fx = createDrawFx()
  fx.mountTop()
  root.append(fx.layer)

  let catalog, home
  try {
    ;[catalog, home] = await Promise.all([api('/draw/catalog'), api('/draw/home')])
  } catch (e) {
    if (!left) main.replaceChildren(h('div', { class: 'empty' }, h('div', { class: 'empty-title' }, '「抽一下」暂时打不开'), h('p', null, e.message)))
    return
  }
  if (left) return

  let tab = 'home'
  let selectedPackId = catalog.packs[0].id
  let busy = false
  let batchCards = null
  let batchPack = null
  let batchIdx = 0
  let shouldFlipCard = false
  let colFilter = { theme: 'all', rarity: 'all', fav: false }
  let colPage = 0
  let colSort = 'score'
  let lbTab = 'best_cards'
  let mineTab = 'profile' // profile | workshop | submit | inbox
  let mineRarity = 'N' // N | R | SR | SSR | UR
  let mineQuery = ''
  let minePicked = null
  let revealPending = false
  let refillSpan = null
  let marketData = null
  let marketRefreshLeft = 0
  let marketTimerSpan = null
  let wsMode = 'packs' // packs | cards
  let wsEditPackId = ''
  let wsCardPackId = ''
  let wsEditCardId = ''

  home.inventory = home.inventory || {}
  const allPacks = () => [...(catalog.packs || []), ...(catalog.custom_packs || [])]
  const findPack = (id) => allPacks().find((p) => p.id === id) || catalog.packs[0]
  const ownedPackCount = (pOrId) => {
    const id = typeof pOrId === 'string' ? pOrId : pOrId?.id
    if (!id) return 0
    const inv = Number(home.inventory?.[id] || 0)
    return id === 'mix-basic' ? Number(home.player?.free_packs || 0) + inv : inv
  }
  const totalOwnedPacks = () => {
    const invSum = Object.values(home.inventory || {}).reduce((s, n) => s + Number(n || 0), 0)
    return Number(home.player?.free_packs || 0) + invSum
  }
  const ownedPacksList = () => allPacks()
    .filter((p) => ownedPackCount(p) > 0)
    .sort((a, b) => {
      if (a.id === 'mix-basic') return -1
      if (b.id === 'mix-basic') return 1
      return ownedPackCount(b) - ownedPackCount(a)
    })
  let emptyRefillSpan = null
  const COUNT_MULT = { 1: 1, 2: 2, 3: 2.85, 4: 3.7, 5: 4.5, 6: 5.3, 7: 6.1, 8: 6.9, 9: 7.7, 10: 8.5 }
  const UNIT_FLOOR = catalog.min_rarity_unit_price || { N: 200, R: 350, SR: 1200, SSR: 4500, UR: 15000 }
  const computePackFloor = (minR, count) => {
    const c = clamp(Number(count) || 1, 1, 10)
    const unit = UNIT_FLOOR[minR] || 200
    const mult = COUNT_MULT[c] || c
    return Math.max(100, Math.round((unit * mult) / 10) * 10)
  }
  const refreshCatalog = async () => {
    try { catalog = await api('/draw/catalog') } catch { /* ignore */ }
  }

  const queryCard = new URLSearchParams(location.search).get('card')

  const openModal = (title, content) => {
    const d = h('dialog', { class: 'dr-dialog', 'aria-label': title })
    d.append(
      h('div', { class: 'dr-dialog-head' }, h('h3', null, title), h('button', { type: 'button', class: 'dr-dialog-close', 'aria-label': '关闭', onclick: () => d.close() }, '×')),
      h('div', { class: 'dr-dialog-body' }, content),
    )
    d.addEventListener('click', (e) => { if (e.target === d) d.close() })
    d.addEventListener('close', () => { dialogs.delete(d); d.remove() })
    dialogs.add(d); document.body.append(d); d.showModal()
    return d
  }

  // 图鉴/排行点卡：整屏卡面；当 opts.ceremony=true 时，在全屏预览中完整重现对应稀有度的抽卡演出动画！
  const openCardView = (card, backLabel = '← 返回', opts = {}) => {
    const ceremony = !!opts.ceremony
    const tier = TIER[card.rarity] ?? 0
    const d = h('dialog', { class: 'dr-dialog dr-card-sheet' + (ceremony ? ' is-ceremony' : ''), 'aria-label': `${card.name} 卡面` })
    let closed = false
    const pFx = ceremony ? createDrawFx() : null

    const view = buildCardView(card, catalog.stat_names, h, {
      backLabel,
      hold: ceremony,
      animateFlip: !ceremony,
      onBack: () => d.close(),
      onShare: ceremony ? null : () => openShareModal(card),
      onFav: ceremony ? null : async () => {
        try {
          const r = await api(`/draw/cards/${card.id}/favorite`, { method: 'PUT', body: { on: !card.favorite } })
          card.favorite = r.favorite
          d.close(); render()
        } catch (e) { toast(e.message, 'err') }
      },
    })

    const startCeremony = () => {
      if (!pFx || closed) return
      pFx.clear()
      const stage = d.querySelector('.dr-card-stage')
      const cardEl = d.querySelector('.dr-card')
      const acts = d.querySelector('.dr-card-acts')
      if (stage) { stage.classList.remove('lit'); stage.classList.add('stack-pending') }
      if (cardEl) {
        cardEl.classList.remove('dr-reveal-0', 'dr-reveal-1', 'dr-reveal-2', 'dr-reveal-3', 'dr-reveal-4', 'foil', 'dissolve')
        cardEl.classList.add('hold')
        void cardEl.offsetWidth
      }
      if (acts) acts.classList.add('waiting')
      if (tier >= 3) {
        d.classList.remove('is-shake'); void d.offsetWidth; d.classList.add('is-shake')
      }
      pFx.burst(stage || cardEl, tier)
      runCeremony(tier, { quick: false, scope: d, fxInst: pFx, isAlive: () => !closed && !left })
    }

    const replayActs = ceremony
      ? h('div', { class: 'dr-card-acts dr-ref waiting' },
          h('button', { type: 'button', class: 'dr-cta', onclick: startCeremony },
            `↻ 重播 ${card.rarity} 抽卡演出`,
            h('span', { class: 'dr-cta-arrow arrow', 'aria-hidden': 'true' }, '↻')))
      : null

    if (pFx) d.append(pFx.layer)
    d.append(view)
    if (replayActs) d.append(replayActs)
    if (pFx) d.append(pFx.top)

    d.addEventListener('close', () => {
      closed = true
      pFx?.destroy()
      d.remove()
    })
    document.body.append(d)
    d.showModal()
    requestAnimationFrame(() => {
      fitCardText(d)
      if (ceremony) startCeremony()
    })
  }

  async function openShareModal(card) {
    let groups = []
    try {
      const res = await api('/chat/groups')
      groups = Array.isArray(res.groups) ? res.groups : Array.isArray(res) ? res : []
    } catch (e) { toast(e.message || '读取群聊列表失败', 'err'); return }
    if (!groups.length) { toast('你还没有加入任何群聊', 'err'); return }
    const noteIn = h('input', { class: 'dr-note-input', maxlength: 140, placeholder: '附上一句炫耀语（选填）' })
    const box = h('div', null,
      h('p', { style: 'margin:0 0 8px;font-size:12px;color:#7a7080' }, `将「${card.rarity} · ${card.name}（${card.score} 分）」发送到群聊：`),
      noteIn,
      h('div', { class: 'dr-group-list' }, ...groups.map((g) =>
        h('button', {
          type: 'button', class: 'dr-group-btn',
          onclick: async (e) => {
            const btn = e.currentTarget; btn.disabled = true
            try {
              const body = serializeDrawCard(card, noteIn.value)
              await api(`/chat/groups/${g.id}/messages`, { method: 'POST', body: { body } })
              d.close(); toast(`已晒卡到「${g.name}」`, 'ok')
            } catch (err) { btn.disabled = false; toast(err.message || '发送失败', 'err') }
          },
        }, h('span', { style: 'font-size:13px;color:#221b25;font-weight:700' }, g.name), h('span', null, '发送 ↗')))),
    )
    const d = openModal('选择要发送的群聊', box)
  }

  function openGiftDialog() {
    const input = h('input', {
      class: 'dr-note-input dr-gift-input', maxlength: '64', autocomplete: 'off', spellcheck: 'false',
      placeholder: '输入礼物码，例如 JINHUAN',
    })
    const msg = h('p', { class: 'dr-gift-msg', role: 'status' }, '彩蛋码藏在群友的名场面里，每个码每人只能领一次。')
    const submit = h('button', { type: 'button', class: 'dr-gift-submit' }, '领取礼物')
    const body = h('div', null,
      h('p', { class: 'dr-gift-intro' }, '输入礼物码，直接获得一张限定卡：'),
      input,
      submit,
      msg)
    const d = h('dialog', { class: 'dr-dialog dr-gift-dialog', 'aria-label': '礼物' })
    d.append(
      h('div', { class: 'dr-dialog-head' },
        h('h3', { tabindex: '-1' }, '礼物'),
        h('button', { type: 'button', class: 'dr-dialog-close', 'aria-label': '关闭', onclick: () => d.close() }, '×')),
      h('div', { class: 'dr-dialog-body' }, body),
    )
    d.addEventListener('click', (e) => { if (e.target === d) d.close() })
    d.addEventListener('close', () => d.remove())
    const claim = async () => {
      const code = input.value.trim()
      if (!code) { msg.textContent = '先输入礼物码'; input.focus(); return }
      submit.disabled = true; input.disabled = true
      msg.textContent = '正在打开礼物…'
      try {
        const res = await api('/draw/gift', { method: 'POST', body: { code } })
        d.close()
        toast(res.already ? `这个码已经领过了：${res.card.rarity} · ${res.card.name}` : `领取成功：${res.card.rarity} · ${res.card.name}`, 'ok')
        openCardView(res.card, '← 返回')
      } catch (e) {
        msg.textContent = e.message || '礼物码无效'
        submit.disabled = false; input.disabled = false
        input.focus(); input.select()
      }
    }
    submit.addEventListener('click', claim)
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); claim() } })
    document.body.append(d)
    d.showModal()
    d.querySelector('h3')?.focus({ preventScroll: true })
    window.setTimeout(() => input.focus(), 60)
  }

  function showRatesModal() {
    const r = home.player.rates
    const g = catalog.rate_presets.gold
    const l = catalog.rate_presets.legend
    const mMin = Math.round((catalog.market_refresh_seconds || 300) / 60)
    const mCost = catalog.market_refresh_cost || 100
    const lvs = (catalog.legend_claim_levels || [5, 10, 15, 20]).join(' / ')
    openModal('概率、市场与卡包共创规则', h('div', { style: 'font-size:13px;line-height:1.75' },
      h('p', { style: 'margin-top:0' }, `当前 ${home.player.level} 级基础掉率：N ${r.N}% · R ${r.R}% · SR ${r.SR}% · SSR ${r.SSR}% · UR ${r.UR}%（升级永久提升高稀有度掉率）。`),
      h('p', null, `全明星基础包（定时免费领 / 200 D币直购）：大混池收录官方全主题与尽欢卡池群友！每 ${Math.round(catalog.refill_seconds / 60)} 分钟自动恢复 1 包（上限 ${catalog.free_cap} 包）。`),
      h('p', null, `随机 6 包集市：每 ${mMin} 分钟自动轮换 6 款预制与社区共创卡包，每槽位每轮限购 1 次；也可花 ${mCost} D币立即换新货架。`),
      h('p', null, `传说棱镜包（保底 SSR+，UR ${l.UR}%+）：达到 Lv ${lvs} 时可在「市场」免费领取！璀璨鎏金包保底 SR+（SSR ${g.SSR}%+）。`),
      h('p', null, `防重抽机制：每次抽到对应稀有度时，优先必出尚未拥有的新卡（同包多连优先不重复），直到该卡包当前稀有度的图鉴全部集齐为止。`),
      h('p', null, `全池共享 ${catalog.pity_ssr_limit} 抽小保底（当前 ${home.player.pity_ssr}/${catalog.pity_ssr_limit}）；卡包张数（如 1 / 3 / 5 / 10 张）由卡包自身属性决定。`),
      h('p', null, `尽欢卡池与创意工坊：尽欢群友与站长默认加入尽欢卡池（不影响群聊匿名），随时可以一键退出；退出后已抽出的旧卡也会隐藏你的名字和头像。前往「创意工坊」可配置自己的 N~UR 卡面、新建/复制二创卡包。`),
      h('div', { style: 'margin-top:12px;padding-top:12px;border-top:1px solid #e6decb;display:flex;align-items:center;justify-content:space-between;gap:10px' },
        h('span', { style: 'font-size:12px;color:#7a7080' }, home.player.opt_out ? '你当前已退出尽欢群像卡池' : '你当前在尽欢群像卡池中'),
        h('button', {
          type: 'button', class: 'dr-sub-btn', style: 'box-shadow:inset 0 0 0 1px #d9cdb6;padding:6px 12px',
          onclick: async () => {
            try {
              const next = !home.player.opt_out
              await api('/draw/opt-out', { method: 'PUT', body: { on: next } })
              home.player.opt_out = next
              toast(next ? '已退出尽欢群像卡池' : '已恢复加入尽欢群像卡池', 'ok')
              render()
            } catch (e) { toast(e.message, 'err') }
          },
        }, home.player.opt_out ? '恢复加入' : '退出卡池')),
    ))
  }

  let refillLeft = home.player.next_refill_in || 0
  timer = setInterval(() => {
    if (left) return
    if (refillLeft > 0) {
      refillLeft--
      if (refillSpan && refillSpan.isConnected) {
        refillSpan.textContent = refillLeft > 0 ? `免费恢复 ${fmtCountdown(refillLeft)}` : '免费包已恢复！'
      }
      if (emptyRefillSpan && emptyRefillSpan.isConnected) {
        emptyRefillSpan.textContent = refillLeft > 0 ? `⏱ 下次免费基础包 +1：${fmtCountdown(refillLeft)}` : '✨ 免费基础包已恢复！'
      }
      if (refillLeft === 0) {
        api('/draw/home').then((f) => { if (!left) { home = f; refillLeft = home.player.next_refill_in || 0; render() } }).catch(() => {})
      }
    }
    if (marketRefreshLeft > 0) {
      marketRefreshLeft--
      if (marketTimerSpan && marketTimerSpan.isConnected) {
        marketTimerSpan.textContent = marketRefreshLeft > 0 ? `自动刷新 ${fmtCountdown(marketRefreshLeft)}` : '货架已刷新…'
      }
      if (marketRefreshLeft === 0 && tab === 'market') {
        marketData = null
        render()
      }
    }
  }, 1000)

  main.replaceChildren(root)
  syncViewport()

  // ---------- 开包（主页只能撕开背包已有卡包，用完需回市场购买/领取） ----------
  async function triggerOpenPack(pack, pack3d, extraOpts = {}) {
    if (busy || chestBusy || swappingPack) return
    const { marketSlotIdx = null, freeLegendLevel = null } = extraOpts
    const isFreeLegend = freeLegendLevel != null
    const isMarketSlot = marketSlotIdx != null
    const useFree = !isFreeLegend && !isMarketSlot && pack.id === 'mix-basic' && home.player.free_packs > 0
    const useInv = !isFreeLegend && !isMarketSlot && !useFree && Number(home.inventory?.[pack.id] || 0) > 0
    if (!isFreeLegend && !isMarketSlot && !useFree && !useInv) {
      toast(`背包里没有「${pack.name}」了，请先去「市场」购买或领取`, 'err')
      pack3d?.snapBack()
      return
    }
    if (isMarketSlot && home.player.balance < pack.price) {
      toast(`D币不足：需要 ${pack.price} D币，当前余额 ${home.player.balance} D币`, 'err')
      pack3d?.snapBack()
      return
    }
    busy = true
    audio.rip()
    const body = { request_id: uuid(), pack_id: pack.id, use_free: useFree, use_inventory: useInv }
    if (isMarketSlot) body.market_slot_idx = marketSlotIdx
    if (isFreeLegend) body.free_legend_level = freeLegendLevel
    const apiPromise = api('/draw/open', { method: 'POST', body })
    const rankOf = (rar) => TIER[rar] ?? 0
    apiPromise.then((res) => {
      if (!pack3d || !res?.cards?.length) return
      const top = res.cards.reduce((b, c) => (rankOf(c.rarity) > rankOf(b) ? c.rarity : b), 'N')
      pack3d.setRarityHint(top)
    }).catch(() => {})

    const animPeakPromise = pack3d
      ? new Promise((ok) => pack3d.playOpen(ok, pack.ratePreset === 'legend' ? 'SSR' : 'SR'))
      : new Promise((ok) => setTimeout(ok, 220))

    try {
      const [res] = await Promise.all([apiPromise, animPeakPromise])
      if (left) return
      home.player = res.player
      if (res.inventory) home.inventory = res.inventory
      refillLeft = home.player.next_refill_in || 0
      marketData = null
      batchCards = res.cards
      batchPack = pack
      batchIdx = 0
      shouldFlipCard = true
      tab = 'home'
      const topRarity = res.cards.reduce((b, c) => (rankOf(c.rarity) > rankOf(b) ? c.rarity : b), 'N')
      const topTier = TIER[topRarity] ?? 0
      const burstEl = root.querySelector('.dr-pack-wrap') || root.querySelector('.dr-market-card.is-selected .dr-market-pack')
      fx.burst(burstEl, topTier)
      await new Promise((ok) => window.setTimeout(ok, matchMedia('(prefers-reduced-motion: reduce)').matches ? 45 : 470))
      if (left) return
      if (topTier >= 3) {
        root.classList.remove('is-shake'); void root.offsetWidth; root.classList.add('is-shake')
      }
      audio.reveal(topRarity)
      if (res.new_achievements?.length) {
        const names = res.new_achievements.map((id) => catalog.achievements.find((a) => a.id === id)?.name || id).join('、')
        toast(`解锁新奖杯：${names}`, 'ok')
        api('/draw/home').then((f) => { if (!left) { home.achievements = f.achievements; home.collection_summary = f.collection_summary } }).catch(() => {})
      }
      busy = false
      render()
    } catch (e) {
      busy = false
      pack3d?.reset()
      toast(e.message || '开包失败', 'err')
    }
  }

  // ---------- 卡包拖拽撕口（原站 beginGrip/moveGrip/endGrip） ----------
  function bindPouch(pouch, wrap, pack) {
    let grip = null
    const threshold = 8
    const tearPoint = () => {
      const r = pouch.getBoundingClientRect()
      const p = activePack3D?.progress ?? 0
      return [r.x + r.width * p, r.y + r.height * 0.125]
    }
    const update = (value) => {
      activePack3D?.setTear(value)
      wrap.style.setProperty('--tear', `${(value * 100).toFixed(2)}%`)
      wrap.style.setProperty('--shine', String(Math.min(1, value * 3.2)))
      wrap.classList.toggle('torn', value > 0)
    }
    pouch.addEventListener('pointerdown', (e) => {
      if (busy || chestBusy || swappingPack || e.button !== 0 || !e.isPrimary) return
      const r = pouch.getBoundingClientRect()
      grip = {
        id: e.pointerId, x: e.clientX, start: activePack3D?.progress ?? 0, active: false,
        travel: clamp(r.width * 0.72, 92, 170),
      }
      pouch.setPointerCapture?.(e.pointerId)
      pouch.classList.add('dragging')
      wrap.classList.add('gripped')
      wrap.classList.add('has-interacted')
    })
    pouch.addEventListener('pointermove', (e) => {
      if (!grip || grip.id !== e.pointerId || busy) return
      const dx = e.clientX - grip.x
      if (!grip.active) {
        if (Math.abs(dx) < threshold) return
        if (dx < 0 && grip.start === 0) return
        grip.active = true
      }
      const distance = grip.start * grip.travel + dx
      const value = distance >= grip.travel - 3 ? 1 : clamp(distance / grip.travel, 0, 1)
      update(value)
      if (Math.random() < 0.8) {
        const [x, y] = tearPoint()
        const tier = TIER[activePack3D?.rarity || 'SR'] ?? 2
        fx.emit(x, y, 2, { colors: TIER_COLORS[tier], angle: -Math.PI / 2.4, spread: 1.9, speed: [40, 220], life: [0.3, 0.7], size: [0.7, 1.9], gravity: 380, drag: 2.2 })
      }
      if (value >= 1) {
        grip = null
        pouch.classList.remove('dragging')
        wrap.classList.remove('gripped')
        void triggerOpenPack(pack, activePack3D)
      }
    })
    const end = (e) => {
      if (!grip || grip.id !== e.pointerId) return
      const wasActive = grip.active
      const dx = e.clientX - grip.x
      grip = null
      pouch.classList.remove('dragging')
      wrap.classList.remove('gripped')
      if (busy) return
      if (wasActive) {
        const travel = clamp(pouch.getBoundingClientRect().width * 0.72, 92, 170)
        const value = clamp(dx / travel, 0, 1)
        if (value >= 0.999) void triggerOpenPack(pack, activePack3D)
        else activePack3D?.snapBack()
      } else if (e.type === 'pointerup') {
        void triggerOpenPack(pack, activePack3D)
      }
    }
    pouch.addEventListener('pointerup', end)
    pouch.addEventListener('pointercancel', end)
    pouch.addEventListener('lostpointercapture', end)
    pouch.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void triggerOpenPack(pack, activePack3D) } })
  }

  function stepPack(delta) {
    const packs = ownedPacksList()
    if (!packs.length) return
    const idx = Math.max(0, packs.findIndex((p) => p.id === selectedPackId))
    const next = (idx + delta + packs.length) % packs.length
    selectedPackId = packs[next].id
    batchCards = null
    render()
  }

  // ---------- 分级演出（原站 ceremony，支持主页与全屏预览复用） ----------
  function runCeremony(tier, { quick = false, scope = root, fxInst = fx, isAlive = () => !left } = {}) {
    fxInst.clearTimers()
    fxInst.dimTo(0)
    const stage = scope.querySelector('.dr-card-stage')
    const card = scope.querySelector('.dr-card')
    const acts = scope.querySelector('.dr-card-acts')
    if (!stage || !card) return
    const key = TIER_KEYS[tier]
    const present = () => {
      stage.classList.remove('stack-pending')
      stage.classList.add('lit')
      card.classList.remove('hold')
      card.classList.add(`dr-reveal-${tier}`)
    }
    const big = Math.max(innerWidth, innerHeight)
    const colors = TIER_COLORS[tier]
    const at = (ms, fn) => fxInst.timeout(fn, ms)
    at(REVEAL_DONE[tier], () => { acts?.classList.remove('waiting'); fitCardText(scope) })

    if (quick) {
      present()
      audio.reveal(key)
      const r = card.getBoundingClientRect()
      for (const [x, direction] of [[r.left, Math.PI], [r.right, 0]]) {
        fxInst.emit(x, r.y + r.height * 0.5, tier === 2 ? 14 : 6, {
          colors: DOT_COLORS[tier], angle: direction, spread: 1.8,
          speed: [25, 105], life: [0.21, 0.34], size: [1.4, 3.2], gravity: -28, drag: 2.2, jitter: r.width * 0.5,
        })
      }
      return
    }
    if (tier === 0) { present(); audio.reveal('N'); return }
    if (tier === 1) {
      present(); audio.reveal('R')
      at(620, () => {
        const [x, y, r] = fxInst.cardCenter(card)
        fxInst.ripples(x, y, colors, 2, big * 0.55, 1.7, 0.32)
        fxInst.floatDots(x, y, 1, 24, r.width * 0.8)
      })
      return
    }
    if (tier === 2) {
      fxInst.dimTo(0.5); audio.swell()
      fxInst.band(colors, { duration: 1.7, thick: 0.45, amp: 18, alpha: 0.55 })
      fxInst.band(['#fbf6ff', '#d9c2ff', '#fbf6ff'], { duration: 1.9, thick: 0.28, amp: 12, alpha: 0.42, delay: 0.2 })
      fxInst.bubble(innerWidth / 2, innerHeight + 10, 30, { colors, spreadX: innerWidth * 0.5, size: [3, 12], rise: [120, 260], life: [2, 3.2], window: 1.2 })
      at(700, () => { present(); audio.reveal('SR') })
      at(2000, () => {
        const [x, y, r] = fxInst.cardCenter(card)
        fxInst.ripples(x, y, colors, 4, big * 0.85, 2.1, 0.3)
        fxInst.bubble(x, r.bottom - 10, 22, { colors, spreadX: r.width * 0.7, size: [2, 6], rise: [40, 130], window: 1.6 })
        fxInst.floatDots(x, y, 2, 70, r.width * 1.2)
      })
      at(5400, () => fxInst.dimTo(0))
      return
    }
    if (tier === 3) {
      const gold = ['#fff1cc', '#ffd36b', '#f5a623', '#ff7a1a', '#ffd36b', '#fff1cc']
      fxInst.dimTo(0.7)
      fxInst.band(gold, { duration: 2.7, thick: 1.35, amp: 26, alpha: 0.86 })
      fxInst.band(gold.slice().reverse(), { duration: 2.9, thick: 0.6, amp: 18, alpha: 0.45, delay: 0.25 })
      fxInst.bubble(innerWidth / 2, innerHeight + 10, 60, { colors, spreadX: innerWidth * 0.55, size: [4, 16], rise: [140, 320], life: [2.2, 3.4], window: 2 })
      at(380, () => fxInst.showSplash('SSR', 'ssr'))
      at(2600, () => { present(); audio.reveal('SSR') })
      at(4100, () => {
        const [x, y, r] = fxInst.cardCenter(card)
        fxInst.ripples(x, y, colors, 6, big, 2.5, 0.26)
        fxInst.bubble(x, r.bottom, 22, { colors, spreadX: r.width * 0.8, size: [2, 6], rise: [40, 150], window: 2 })
        fxInst.floatDots(x, y, 3, 80, r.width * 1.4)
      })
      at(SSR_EFFECT_END, () => fxInst.dimTo(0))
      return
    }
    // UR：节拍蓄力 → UR 字 → 全息膜包裹 → 光膜碎裂 → 卡面落地
    const holo = ['#e8437f', '#f08a2c', '#e8c22a', '#2fc08c', '#3b82f6', '#8b5cf6', '#e8437f']
    fxInst.dimTo(0.9)
    fxInst.rays.classList.remove('go'); void fxInst.rays.offsetWidth; fxInst.rays.classList.add('go')
    fxInst.pulseBeat()
    const cx = innerWidth / 2, cy = innerHeight * 0.45
    const pulse = (k, scale) => {
      fxInst.ripples(cx, cy, [holo[k % 6]], 1, big * scale, 0.9, 0)
      fxInst.pulseBeat()
    }
    ;[0, 750, 1350, 1800].forEach((d, i) => at(d + 450, () => pulse(i, 0.35 + i * 0.1)))
    for (let i = 0; i < 8; i++) at(1000 + Math.pow(i / 8, 0.7) * 1000, () => fxInst.floatDots(cx + (Math.random() - 0.5) * innerWidth * 0.6, cy + (Math.random() - 0.5) * innerHeight * 0.4, 4, 3, 30))
    at(2000, () => {
      fxInst.showSplash('UR', 'ur')
      fxInst.flash(4)
      fxInst.band(holo, { duration: 3, thick: 1.5, amp: 28, alpha: 0.9 })
      fxInst.band(holo.slice().reverse(), { duration: 3.2, thick: 0.7, amp: 20, alpha: 0.5, delay: 0.3 })
      fxInst.bubble(innerWidth / 2, innerHeight + 10, 50, { colors: holo, spreadX: innerWidth * 0.55, size: [4, 16], rise: [140, 320], life: [2.2, 3.4], window: 2 })
    })
    for (let i = 0; i < 4; i++) at(2900 + i * 950 + 420, () => pulse(i + 4, 0.3))
    at(4000, () => { card.classList.add('foil'); present(); audio.reveal('UR') })
    at(5100, () => {
      card.classList.add('dissolve')
      const r = card.getBoundingClientRect(), start = performance.now(), dur = 1300
      const shed = () => {
        const k = (performance.now() - start) / dur
        if (k > 1 || !isAlive()) return
        const y = r.top + r.height * k
        for (let i = 0; i < 7; i++) fxInst.emit(r.left + r.width * Math.random(), y, 1, { colors: holo, angle: -Math.PI / 2, spread: 1.4, speed: [40, 160], life: [0.7, 1.4], size: [1.2, 3], gravity: -60, drag: 1.6 })
        fxInst.timeout(shed, 30)
      }
      shed()
    })
    at(6400, () => {
      card.classList.remove('foil', 'dissolve')
      const [x, y, r] = fxInst.cardCenter(card)
      fxInst.ripples(x, y, holo, 6, big * 1.1, 2.4, 0.24)
      fxInst.floatDots(x, y, 4, 80, r.width * 1.4)
      for (let k = 0; k < 3; k++) at(k * 240, () => fxInst.emit(innerWidth / 2, -12, 30, { colors: holo, spread: Math.PI * 2, speed: [30, 150], life: [2.6, 3.8], size: [2, 4.2], gravity: 150, drag: 1.1, jitter: innerWidth * 0.55 }))
    })
    at(UR_EFFECT_END, () => { fxInst.dimTo(0); fxInst.rays.classList.remove('go') })
  }

  // ---------- 主页中央（仅展示背包实际拥有的卡包，抽完即消失，需去市场补货） ----------
  function renderHomeCenter(center) {
    destroyPack3D()
    const packs = ownedPacksList()
    if (packs.length && !packs.some((p) => p.id === selectedPackId)) {
      selectedPackId = packs[0].id
    }
    const pack = packs.find((p) => p.id === selectedPackId) || packs[0] || null

    if (batchCards && batchCards.length) {
      const card = batchCards[batchIdx]
      const verb = batchPack?.actionVerb || null
      const hasNext = batchIdx < batchCards.length - 1
      const againPack = batchPack || pack
      const againOwned = againPack ? ownedPackCount(againPack) : 0
      const nextPackInBag = packs[0] || null
      const nextLabel = verb ? `${verb} (${batchIdx + 2}/${batchCards.length})` : `下一张 (${batchIdx + 2}/${batchCards.length})`
      const tier = TIER[card.rarity] ?? 0
      const doFlip = shouldFlipCard
      shouldFlipCard = false
      revealPending = doFlip

      const cardNode = buildCardView(card, catalog.stat_names, h, {
        hold: doFlip && batchIdx === 0,
        stackTotal: batchCards.length,
        progress: batchCards.length > 1 ? `${batchIdx + 1} / ${batchCards.length}` : '',
        backLabel: '← 返回',
        onShare: () => openShareModal(card),
        onBack: () => { batchCards = null; fx.clear(); render() },
        onFav: async () => {
          try {
            const r = await api(`/draw/cards/${card.id}/favorite`, { method: 'PUT', body: { on: !card.favorite } })
            card.favorite = r.favorite; render()
          } catch (e) { toast(e.message, 'err') }
        },
      })

      const arrowIcon = h('span', { class: 'dr-cta-arrow arrow', 'aria-hidden': 'true' },
        h('span', { html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h13M12 5l7 7-7 7"/></svg>' }))

      let cta
      if (hasNext) {
        cta = h('button', { type: 'button', class: 'dr-cta', onclick: () => advanceCard() }, nextLabel, arrowIcon)
      } else if (againPack && againOwned > 0) {
        const againLabel = verb ? `再${verb}一包 (余 ${againOwned})` : `再撕一包 (余 ${againOwned})`
        cta = h('button', {
          type: 'button', class: 'dr-cta',
          onclick: () => { batchCards = null; fx.clear(); triggerOpenPack(againPack, null) },
        }, againLabel, arrowIcon)
      } else if (nextPackInBag) {
        const nextBagCnt = ownedPackCount(nextPackInBag)
        cta = h('button', {
          type: 'button', class: 'dr-cta',
          onclick: () => { selectedPackId = nextPackInBag.id; batchCards = null; fx.clear(); render() },
        }, `换下一包 · ${nextPackInBag.name} (余 ${nextBagCnt})`, arrowIcon)
      } else {
        cta = h('button', {
          type: 'button', class: 'dr-cta',
          onclick: () => { batchCards = null; fx.clear(); tab = 'market'; render() },
        }, '卡包已拆完 · 去市场买卡包', arrowIcon)
      }

      const acts = h('div', { class: 'dr-card-acts dr-ref' + (doFlip && batchIdx === 0 ? ' waiting' : '') }, cta)

      center.replaceChildren(cardNode, acts)
      bindCardSwipe(cardNode.querySelector('.dr-card'))
      return { tier, cardEl: cardNode.querySelector('.dr-card') }
    }

    revealPending = false

    if (!pack) {
      emptyRefillSpan = h('span', { class: 'dr-home-empty-timer' },
        refillLeft > 0 ? `⏱ 下次免费基础包 +1：${fmtCountdown(refillLeft)}` : '✨ 免费基础包即将恢复')
      center.replaceChildren(h('div', { class: 'dr-home-arena' },
        h('div', { class: 'dr-home-empty' },
          h('div', { class: 'dr-home-empty-ic', 'aria-hidden': 'true' }, '🎒'),
          h('strong', null, '背包里的卡包已经拆完啦'),
          h('p', null, '去「市场」挑选每 5 分钟轮换的 6 款卡包、升级免费领传说棱镜包，或等待定时免费基础包恢复。'),
          emptyRefillSpan,
          h('button', {
            type: 'button', class: 'dr-home-verb-btn',
            onclick: () => { tab = 'market'; render() },
          }, '🛍️ 去市场买卡包 / 领包 →'))))
      return null
    }

    emptyRefillSpan = null
    const customVerb = pack.actionVerb || null
    const owned = ownedPackCount(pack)
    const canvas = h('canvas', { class: 'dr-pack3d', 'aria-hidden': 'true' })
    const pouch = h('button', {
      type: 'button', class: 'dr-pouch', 'aria-label': customVerb ? `向右划开顶部封口，${customVerb}` : '向右划开顶部封口，或点击撕开',
    }, h('span', { class: 'dr-mouth', 'aria-hidden': 'true' }))
    const wrap = h('div', { class: 'dr-pack-wrap' }, canvas, pouch)
    const shadow = h('div', { class: 'dr-pack-shadow', 'aria-hidden': 'true' })
    const stage = h('div', { class: 'dr-stage' }, shadow, h('div', { class: 'dr-pack-shell' }, wrap))

    activePack3D = createPack3D(canvas, shadow, pack, { pouchEl: pouch })
    stage.insertBefore(activePack3D.ribbons, shadow)

    wrap.addEventListener('pointermove', (e) => {
      const r = wrap.getBoundingClientRect()
      const nx = clamp((e.clientX - r.left) / r.width, 0, 1)
      const ny = clamp((e.clientY - r.top) / r.height, 0, 1)
      activePack3D?.setPointer(nx, ny, true)
    })
    wrap.addEventListener('pointerleave', () => activePack3D?.setPointer(0.5, 0.5, false))
    bindPouch(pouch, wrap, pack)

    const tray = h('div', { class: 'dr-tray-wrap' }, h('div', { class: 'dr-tray-shell' },
      h('div', { class: 'dr-tray', role: 'list', 'aria-label': '我的卡包背包' }, ...packs.map((p, i) => {
        const cnt = ownedPackCount(p)
        return h('button', {
          type: 'button', class: 'dr-tray-pack is-owned', role: 'listitem', style: `--i:${i}`, 'data-pack': p.id,
          'aria-pressed': String(p.id === selectedPackId), 'aria-label': `${p.name}（背包余 ${cnt}）`,
          onclick: (e) => {
            if (busy || chestBusy || swappingPack) return
            if (p.id === selectedPackId) { triggerOpenPack(p, activePack3D); return }
            void swapTrayPack(e.currentTarget, p)
          },
        }, h('span', { class: 'dr-tray-art' }, h('img', { src: packThumbDataUrl(p), alt: '', draggable: 'false' }),
          h('i', { class: 'dr-tray-count is-owned' }, `×${cnt}`)))
      }))))

    const actionText = customVerb
      ? `${customVerb} ${pack.name}（余 ${owned}）`
      : `撕开 ${pack.name}（余 ${owned}）`

    center.replaceChildren(h('div', { class: 'dr-home-arena' },
      h('div', { class: 'dr-ref dr-home-ref' }, stage, tray),
      h('div', { class: 'dr-home-caption' },
        h('button', {
          type: 'button',
          class: 'dr-home-verb-btn' + (customVerb ? ' is-jinhuan' : ''),
          disabled: busy || owned <= 0,
          onclick: () => triggerOpenPack(pack, activePack3D),
        }, actionText),
        h('span', { class: 'dr-home-hint' }, `${pack.is_custom ? `[共创 · by ${pack.creator_name}] ` : ''}${pack.desc}（每包 ${pack.count} 张 · SSR+ 保底 ${home.player.pity_ssr}/${home.player.pity_ssr_limit}）`))))
    return null
  }

  function advanceCard() {
    if (batchCards && batchIdx < batchCards.length - 1) {
      const card = root.querySelector('.dr-card')
      const finish = () => { batchIdx++; shouldFlipCard = true; fx.clear(); render() }
      if (card && !matchMedia('(prefers-reduced-motion: reduce)').matches && typeof card.animate === 'function') {
        const anim = card.animate([
          { transform: getComputedStyle(card).transform, opacity: 1 },
          { transform: 'translate3d(-60vw,16px,0) rotate(-13deg)', opacity: 0 },
        ], { duration: 220, easing: 'cubic-bezier(.18,.65,.37,1)', fill: 'forwards' })
        anim.finished.catch(() => {}).then(finish)
      } else finish()
    }
  }

  function bindCardSwipe(card) {
    if (!card) return
    let gesture = null
    let blockClickUntil = 0
    const view = card.closest('.dr-result') || root
    view.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.button !== 0 || busy) return
      gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, horizontal: false }
    }, { passive: true })
    view.addEventListener('pointermove', (e) => {
      if (!gesture || gesture.id !== e.pointerId) return
      const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y
      if (!gesture.horizontal) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return
        if (Math.abs(dx) <= Math.abs(dy) * 1.25) { gesture = null; return }
        gesture.horizontal = true
      }
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
      card.classList.add('swiping')
      card.style.setProperty('--dr-swipe-x', `${dx}px`)
      card.style.setProperty('--dr-swipe-y', `${dy * 0.25}px`)
      card.style.setProperty('--dr-swipe-angle', `${clamp(dx * 0.075, -12, 12)}deg`)
    }, { passive: true })
    const end = (e) => {
      if (!gesture || gesture.id !== e.pointerId) return
      const { x, y, horizontal } = gesture
      const dx = e.clientX - x
      gesture = null
      const release = e.type === 'pointerup' && Math.abs(dx) > Math.abs(e.clientY - y) * 1.5
      card.classList.remove('swiping')
      card.classList.add('swipe-reset')
      for (const p of ['--dr-swipe-x', '--dr-swipe-y', '--dr-swipe-angle']) card.style.removeProperty(p)
      setTimeout(() => card.classList.remove('swipe-reset'), 200)
      if ((horizontal || release) && Math.abs(dx) > 50) { blockClickUntil = performance.now() + 400; advanceCard() }
    }
    view.addEventListener('pointerup', end, { passive: true })
    view.addEventListener('pointercancel', end, { passive: true })
    view.addEventListener('click', (e) => { if (e.detail && performance.now() < blockClickUntil) { e.preventDefault(); e.stopImmediatePropagation() } }, true)
  }

  async function renderMarketCenter(center) {
    destroyPack3D()
    center.replaceChildren(h('div', { class: 'dr-ref' }, h('section', { class: 'market dr-mkt-v2' }, h('h2', null, '市场'), h('p', { class: 'market-timer' }, '正在加载今日集市货架…'))))
    try {
      const m = marketData || await api('/draw/market')
      if (left || tab !== 'market') return
      marketData = m
      home.player.balance = m.balance
      home.player.free_packs = m.basic_pack.free_packs
      if (m.inventory) home.inventory = m.inventory
      refillLeft = m.basic_pack.next_refill_in || 0
      marketRefreshLeft = m.shelf.next_refresh_in || 0

      // 市场只购买/领取入背包，绝不直接撕开！
      const buyIntoBag = async (pack, slotIdx = null, btnEl = null, offerEl = null) => {
        if (busy) return
        if (home.player.balance < pack.price) {
          toast(`D币不足：购买「${pack.name}」需要 ${pack.price} D币`, 'err')
          return
        }
        if (btnEl) btnEl.disabled = true
        if (offerEl) offerEl.classList.add('claiming')
        try {
          const body = { pack_id: pack.id }
          if (slotIdx != null) body.market_slot_idx = slotIdx
          const res = await api('/draw/market/buy', { method: 'POST', body })
          home.player.balance = res.balance
          home.inventory = res.inventory || home.inventory
          if (slotIdx != null && marketData?.shelf?.slots?.[slotIdx]) {
            marketData.shelf.slots[slotIdx].bought = true
            marketData.balance = res.balance
            marketData.inventory = res.inventory
          } else if (marketData) {
            marketData.balance = res.balance
            marketData.inventory = res.inventory
          }
          audio.reveal('N')
          toast(`已购买「${pack.name}」×1，已收入卡包背包！回「主页」即可撕开`, 'ok')
          window.setTimeout(() => { if (!left && tab === 'market') render() }, 240)
        } catch (e) {
          if (btnEl) btnEl.disabled = false
          if (offerEl) offerEl.classList.remove('claiming')
          toast(e.message || '购买失败', 'err')
        }
      }

      const claimLegendIntoBag = async (lv, btnEl) => {
        if (busy) return
        if (btnEl) btnEl.disabled = true
        try {
          const res = await api('/draw/market/claim-legend', { method: 'POST', body: { level: lv } })
          home.inventory = res.inventory || home.inventory
          marketData = null
          audio.reveal('SR')
          toast(`已免费领取 Lv ${lv}「传说棱镜包」×1，已收入卡包背包！回「主页」即可撕开`, 'ok')
          render()
        } catch (e) {
          if (btnEl) btnEl.disabled = false
          toast(e.message || '领取失败', 'err')
        }
      }

      const basicP = m.basic_pack.pack
      const freeCnt = m.basic_pack.free_packs
      const basicOwned = ownedPackCount(basicP)
      const leg = m.legend_reward
      const legPack = leg.pack
      const legOwned = ownedPackCount(legPack)
      const claimableLv = leg.claimable_levels[0] ?? null
      const nextLv = leg.next_level
      const prevMilestone = leg.all_levels.filter((lv) => lv <= leg.current_level).pop() || 0
      const legPct = nextLv ? clamp(((leg.current_level - prevMilestone) / Math.max(1, nextLv - prevMilestone)) * 100, 8, 100) : 100

      const openIfOwned = (p) => {
        if (busy) return
        if (ownedPackCount(p) > 0) {
          selectedPackId = p.id; batchCards = null; tab = 'home'; render()
        } else {
          toast(`背包里还没有「${p.name}」，请先点击下方「购买」收入背包`, 'ok')
        }
      }

      const basicCard = h('div', { class: 'dr-mkt-hero is-basic' },
        h('button', {
          type: 'button', class: 'dr-mkt-hero-art', title: basicOwned > 0 ? '去主页撕开此包' : '购买后收入背包再撕开', 'aria-label': basicP.name,
          onclick: () => openIfOwned(basicP),
        }, h('canvas', { class: 'dr-mini-pack', 'data-pack': basicP.id, 'aria-hidden': 'true' })),
        h('div', { class: 'dr-mkt-hero-info' },
          h('div', { class: 'dr-mkt-hero-top' },
            h('strong', null, basicP.name),
            h('span', { class: 'dr-mkt-chip is-mix' }, '大混池 · 社区共创全收录')),
          h('p', { class: 'dr-mkt-hero-desc' }, '官方全主题 + 尽欢卡池群友全收录，定时免费领或直购！'),
          h('div', { class: 'dr-mkt-hero-meta' },
            h('span', null, `背包已有 ×${basicOwned}`),
            h('span', null, freeCnt >= home.player.free_cap ? '定时免费包已满' : `下次免费 +1：${fmtCountdown(refillLeft)}`)),
          h('div', { class: 'dr-mkt-hero-acts' },
            h('button', {
              type: 'button', class: 'dr-mkt-btn is-primary',
              disabled: busy || home.player.balance < basicP.price,
              onclick: (e) => buyIntoBag(basicP, null, e.currentTarget),
            }, `${basicP.price} D币购买`),
            basicOwned > 0 && h('button', {
              type: 'button', class: 'dr-mkt-btn is-ghost',
              onclick: () => { if (busy) return; selectedPackId = basicP.id; batchCards = null; tab = 'home'; render() },
            }, '去主页撕开 →'))))

      const legendCard = h('div', { class: 'dr-mkt-hero is-legend' + (claimableLv != null ? ' is-ready' : '') },
        h('button', {
          type: 'button', class: 'dr-mkt-hero-art', title: legOwned > 0 ? '去主页撕开此包' : '升级免费领或购买后收入背包', 'aria-label': legPack.name,
          onclick: () => openIfOwned(legPack),
        }, h('canvas', { class: 'dr-mini-pack', 'data-pack': legPack.id, 'aria-hidden': 'true' })),
        h('div', { class: 'dr-mkt-hero-info' },
          h('div', { class: 'dr-mkt-hero-top' },
            h('strong', null, legPack.name),
            h('span', { class: 'dr-mkt-chip is-gold' }, '保底 SSR+ · 升级免费领'),
            legOwned > 0 && h('span', { class: 'dr-mkt-chip is-mix' }, `背包 ×${legOwned}`)),
          h('p', { class: 'dr-mkt-hero-desc' }, `升级至 Lv ${leg.all_levels.slice(0, 5).join(' / ')}… 免费领入背包！已领 ${leg.claimed_levels.length}/${leg.all_levels.length} 档。`),
          h('div', { class: 'dr-mkt-prog' },
            h('div', { class: 'dr-mkt-prog-bar' }, h('i', { style: `width:${legPct}%` })),
            h('span', null, nextLv ? `Lv ${leg.current_level} → 下一档 Lv ${nextLv}` : `Lv ${leg.current_level} · 全档位已达成`)),
          h('div', { class: 'dr-mkt-hero-acts' },
            claimableLv != null
              ? h('button', {
                  type: 'button', class: 'dr-mkt-btn is-gold', disabled: busy,
                  onclick: (e) => claimLegendIntoBag(claimableLv, e.currentTarget),
                }, `✨ 免费领 Lv ${claimableLv} 传说包${leg.claimable_levels.length > 1 ? ` (×${leg.claimable_levels.length})` : ''}`)
              : h('button', {
                  type: 'button', class: 'dr-mkt-btn is-ghost', disabled: true,
                }, nextLv ? `升至 Lv ${nextLv} 免费领` : '已领完全部等级奖励'),
            h('button', {
              type: 'button', class: 'dr-mkt-btn is-ghost', disabled: busy || home.player.balance < legPack.price,
              onclick: (e) => buyIntoBag(legPack, null, e.currentTarget),
            }, `${legPack.price} D币购买`))))

      marketTimerSpan = h('span', { class: 'dr-mkt-timer' }, `⏱ 自动刷新 ${fmtCountdown(marketRefreshLeft)}`)
      const refreshBtn = h('button', {
        type: 'button', class: 'dr-mkt-refresh-btn',
        disabled: busy || home.player.balance < m.shelf.refresh_cost,
        onclick: async () => {
          if (busy) return
          refreshBtn.disabled = true
          try {
            const nextM = await api('/draw/market/refresh', { method: 'POST' })
            marketData = nextM
            home.player.balance = nextM.balance
            if (nextM.inventory) home.inventory = nextM.inventory
            marketRefreshLeft = nextM.shelf.next_refresh_in || 0
            toast(`已花 ${m.shelf.refresh_cost} D币换新 6 款卡包！`, 'ok')
            render()
          } catch (e) {
            refreshBtn.disabled = false
            toast(e.message || '刷新失败', 'err')
          }
        },
      }, `🔄 花 ${m.shelf.refresh_cost} D币立即刷新`)

      const shelfOf = (p) => p.price >= 3000 || p.ratePreset === 'legend' ? 'shelf-gold' : p.price >= 800 || p.ratePreset === 'gold' ? 'shelf-purple' : 'shelf-blue'

      const slotCards = m.shelf.slots.map((slot, i) => {
        const p = slot.pack
        const disabled = busy || slot.bought || home.player.balance < p.price
        const minR = p.min_rarity || p.guarantee || 'N'
        const ownedCnt = ownedPackCount(p)
        const packArt = h('canvas', { class: 'dr-mini-pack', 'data-pack': p.id, 'aria-hidden': 'true' })
        return h('div', { class: `offer dr-mkt-slot ${shelfOf(p)}${slot.bought ? ' is-bought' : ''}`, style: `--i:${i}` },
          h('div', { class: 'dr-mkt-slot-badges' },
            h('span', { class: 'dr-mkt-pill' }, `${p.count}张`),
            minR !== 'N' && h('span', { class: `dr-mkt-pill r-${minR}` }, `${minR}+`),
            p.actionVerb && h('span', { class: 'dr-mkt-pill is-verb' }, p.actionVerb),
            ownedCnt > 0 && h('span', { class: 'dr-mkt-pill is-owned' }, `已有 ×${ownedCnt}`)),
          h('button', {
            type: 'button', class: 'offer-pack', 'aria-label': p.name,
            onclick: () => openIfOwned(p),
          }, packArt),
          h('div', { class: 'offer-name' }, p.name),
          p.is_custom
            ? h('div', { class: 'dr-mkt-creator' }, `社区共创 · by ${p.creator_name}`)
            : h('div', { class: 'dr-mkt-creator' }, p.badge || '官方预制'),
          h('p', { class: 'market-timer' }, `${p.price} D币`),
          h('button', {
            type: 'button', class: 'claim', disabled,
            onclick: (e) => buyIntoBag(p, slot.slot_idx, e.currentTarget, e.currentTarget.closest('.offer')),
          }, slot.bought ? '本轮已购' : '购买'))
      })

      const bagTotal = totalOwnedPacks()
      const marketRoot = h('div', { class: 'dr-ref' },
        h('section', { class: 'market dr-mkt-v2' },
          h('div', { class: 'dr-mkt-head' },
            h('h2', null, '市场'),
            h('div', { class: 'dr-mkt-head-right' },
              h('button', {
                type: 'button', class: 'dr-mkt-bag-btn',
                onclick: () => { if (busy) return; tab = 'home'; render() },
              }, `🎒 背包 ${bagTotal} 包 · 去主页撕开 →`),
              h('span', { class: 'dr-mkt-bal' }, `余额 ${home.player.balance.toLocaleString()} D币`))),
          h('div', { class: 'dr-mkt-heroes' }, basicCard, legendCard),
          h('div', { class: 'dr-mkt-shelf-bar' },
            h('div', { class: 'dr-mkt-shelf-title' },
              h('strong', null, '随机 6 包集市货架'),
              h('small', null, `每 5 分钟轮换 · 购买后收入背包，回主页撕开 · 含 ${m.community_pack_count} 款社区共创包`)),
            h('div', { class: 'dr-mkt-shelf-ctrl' }, marketTimerSpan, refreshBtn)),
          h('div', { class: 'market-grid dr-mkt-grid6' }, ...slotCards),
          h('div', { class: 'dr-mkt-foot' },
            h('button', {
              type: 'button', class: 'dr-mine-ghost-btn',
              onclick: () => { tab = 'mine'; mineTab = 'workshop'; render() },
            }, '✨ 想自制卡包、复制二创或往包里投稿新卡？前往「创意工坊 → 卡包工坊」→'))))

      center.replaceChildren(marketRoot)
      requestAnimationFrame(() => {
        marketRoot.querySelectorAll('canvas[data-pack]').forEach((cv, i) => {
          const slot = m.shelf.slots.find((s) => s.pack.id === cv.dataset.pack)
          const pack = slot?.pack || findPack(cv.dataset.pack)
          const ok = pack && renderMiniPack(cv, pack, i * 1.3, i % 2 ? 0.06 : -0.06)
          if (!ok) {
            const img = h('img', { src: packThumbDataUrl(pack), alt: '', draggable: 'false' })
            cv.replaceWith(img)
            return
          }
          cv.classList.add('dr-mini-sway')
          cv.style.setProperty('--ph', `${(i * 0.7).toFixed(2)}s`)
        })
      })
    } catch (e) {
      if (!left) center.replaceChildren(h('div', { class: 'dr-ref' }, h('section', { class: 'market' }, h('p', null, e.message || '集市加载失败'))))
    }
  }

  async function renderCollectionCenter(center) {
    destroyPack3D()
    const shell = h('div', { class: 'dr-ref dr-binder-shell' },
      h('section', { class: 'dr-binder' }, h('p', { role: 'status' }, '正在翻开卡册…')))
    center.replaceChildren(shell)
    try {
      const data = await api('/draw/collection')
      if (left || tab !== 'collection') return

      // 参考站图鉴是按“人/卡面”去重的，我们按 theme+char_key+rarity 去重，取最高分那张做代表。
      const unique = new Map()
      for (const c of data.cards || []) {
        const k = `${c.theme}|${c.char_key}|${c.rarity}`
        const prev = unique.get(k)
        if (!prev || Number(c.score) > Number(prev.score)) unique.set(k, c)
      }
      let list = [...unique.values()]
      if (colFilter.fav) list = list.filter((c) => c.favorite)
      if (colFilter.rarity !== 'all') list = list.filter((c) => c.rarity === colFilter.rarity)
      if (colFilter.theme !== 'all') list = list.filter((c) => c.theme === colFilter.theme)
      if (colSort === 'new') list.sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
      else if (colSort === 'rarity') list.sort((a, b) => (TIER[b.rarity] ?? 0) - (TIER[a.rarity] ?? 0) || b.score - a.score)
      else list.sort((a, b) => b.score - a.score)

      const pageSize = 10
      const pages = Math.max(1, Math.ceil(list.length / pageSize))
      colPage = Math.max(0, Math.min(colPage, pages - 1))
      const slice = list.slice(colPage * pageSize, (colPage + 1) * pageSize)

      const openCard = (c) => openCardView(c, '← 返回图鉴')

      const favToggle = async (c, btn) => {
        if (btn.disabled) return
        btn.disabled = true
        try {
          const r = await api(`/draw/cards/${c.id}/favorite`, { method: 'PUT', body: { on: !c.favorite } })
          c.favorite = r.favorite
          render()
        } catch (e) { btn.disabled = false; toast(e.message, 'err') }
      }

      const tabBtn = (on, label, onclick) => h('button', { type: 'button', 'aria-pressed': String(on), onclick }, label)
      const tierBtn = (on, r, label, onclick) => h('button', {
        type: 'button', class: `dr-name-grade r-${r}`, 'aria-pressed': String(on), onclick,
      }, label)

      const themeSel = h('select', {
        'aria-label': '按主题筛选',
        onchange: (e) => { colFilter.theme = e.currentTarget.value; colPage = 0; render() },
      }, h('option', { value: 'all', selected: colFilter.theme === 'all' }, '全部主题'),
        ...catalog.themes.map((th) => h('option', { value: th.key, selected: colFilter.theme === th.key }, th.short)))

      const sortSel = h('select', {
        'aria-label': '图鉴排序',
        onchange: (e) => { colSort = e.currentTarget.value; colPage = 0; render() },
      }, h('option', { value: 'score', selected: colSort === 'score' }, '按最高分'),
        h('option', { value: 'rarity', selected: colSort === 'rarity' }, '按稀有度'),
        h('option', { value: 'new', selected: colSort === 'new' }, '按最近获得'))

      const section = h('section', { class: 'dr-binder' },
        h('h2', null, '图鉴'),
        h('p', { class: 'dr-binder-count' }, `已点亮 ${data.binder.length} 种卡面 · 当前 ${list.length} 张`),
        h('div', { class: 'dr-binder-controls' },
          h('div', { class: 'dr-binder-tabs' },
            tabBtn(!colFilter.fav, '全部', () => { colFilter.fav = false; colPage = 0; render() }),
            tabBtn(colFilter.fav, '已收藏', () => { colFilter.fav = true; colPage = 0; render() })),
          h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
            h('div', { class: 'dr-binder-sort' }, themeSel),
            h('div', { class: 'dr-binder-sort' }, sortSel))),
        h('div', { class: 'dr-tier-filter' },
          tierBtn(colFilter.rarity === 'all', 'N', '全部', () => { colFilter.rarity = 'all'; colPage = 0; render() }),
          ...catalog.rarities.map((r) => tierBtn(colFilter.rarity === r, r, r, () => { colFilter.rarity = r; colPage = 0; render() }))),
        list.length
          ? h('div', { class: 'dr-binder-list' }, ...slice.map((c, i) =>
              h('article', { class: `dr-binder-card dr-rarity-frame r-${c.rarity}`, style: `--i:${Math.min(i, 12)}` },
                h('button', { type: 'button', class: 'dr-binder-open', onclick: () => openCard(c) },
                  h('span', { class: 'dr-thumb' },
                    (() => {
                      const fb = getThemeBackdropUrl(c.bg_theme || c.theme)
                      const img = h('img', { src: c.custom_bg || fb, alt: '', draggable: 'false' })
                      if (c.custom_bg) img.addEventListener('error', () => { img.src = fb }, { once: true })
                      return img
                    })(),
                    (() => { const cv = h('canvas', { 'aria-hidden': 'true' }); drawCardForeground(cv, c); return cv })(),
                    (c.theme === 'jinhuan' || c.avatar) && (() => {
                      const initial = (c.name || '欢').slice(0, 1)
                      let avNode
                      if (c.avatar) {
                        avNode = avatarImage(h, c.avatar, c.name, 40, 'dr-thumb-av')
                        const imgEl = avNode.tagName === 'IMG' ? avNode : avNode.querySelector('img')
                        if (imgEl) imgEl.addEventListener('error', () => avNode.replaceWith(h('span', { class: 'dr-thumb-av-ph' }, initial)))
                      } else avNode = h('span', { class: 'dr-thumb-av-ph' }, initial)
                      return h('span', { class: 'dr-thumb-av-wrap' }, avNode)
                    })(),
                    h('span', { class: 'dr-portrait-meta binder-portrait-meta' },
                      h('span', { class: 'dr-serial' }, `NO. ${String(c.serial || 0).padStart(9, '0')}`),
                      h('span', { class: `card-grade r-${c.rarity}` }, c.is_owner_card ? '固' : c.rarity))),
                  h('span', { class: 'dr-binder-meta' },
                    h('strong', null, c.name),
                    h('small', null, `${c.form_label || c.title} · ${c.score} 分`))),
                h('button', {
                  type: 'button',
                  class: 'dr-binder-fav',
                  'aria-label': c.favorite ? '取消收藏' : '收藏这张卡',
                  'aria-pressed': String(!!c.favorite),
                  onclick: (e) => favToggle(c, e.currentTarget),
                }, c.favorite ? '♥' : '♡'))))
          : h('p', { class: 'dr-empty' }, colFilter.fav ? '还没有收藏的卡牌' : '卡册里还没有符合条件的卡牌'),
        pages > 1 && h('nav', { class: 'dr-pager', 'aria-label': '图鉴翻页' },
          h('button', { type: 'button', disabled: colPage <= 0, onclick: () => { colPage--; render() }, 'aria-label': '上一页' }, '‹'),
          h('span', null, h('b', null, String(colPage + 1)), ` / ${pages}`),
          h('button', { type: 'button', disabled: colPage >= pages - 1, onclick: () => { colPage++; render() }, 'aria-label': '下一页' }, '›')))

      shell.replaceChildren(section)
    } catch (e) {
      if (!left) shell.replaceChildren(h('section', { class: 'dr-binder' }, h('p', null, e.message || '图鉴加载失败')))
    }
  }

  function renderTrophiesCenter(center) {
    destroyPack3D()
    const p = home.player || {}
    const doneMap = new Map((home.achievements || []).map((a) => [a.ach_id, a.got_at]))
    const uniq = (home.collection_summary || []).reduce((n, t) => n + (Number(t.unique_count) || 0), 0)
    const themesOwned = (home.collection_summary || []).filter((t) => Number(t.unique_count) > 0).length
    const progressOf = (id) => {
      const done = doneMap.has(id)
      const map = {
        first_draw: [p.total_draws || 0, 1],
        draw_10: [p.total_draws || 0, 10],
        draw_50: [p.total_draws || 0, 50],
        draw_200: [p.total_draws || 0, 200],
        first_sr: [done ? 1 : 0, 1],
        first_ssr: [p.total_ssr || 0, 1],
        first_ur: [p.total_ur || 0, 1],
        ur_5: [p.total_ur || 0, 5],
        score_95: [p.best_score || 0, 95],
        met_owner: [p.owner_hits || 0, 1],
        owner_5: [p.owner_hits || 0, 5],
        jinhuan_10: [p.jinhuan_draws || 0, 10],
        jinhuan_ur: [done ? 1 : 0, 1],
        col_15: [uniq, 15],
        col_40: [uniq, 40],
        col_80: [uniq, 80],
        all_themes: [themesOwned, 7],
        lv_5: [p.level || 0, 5],
        lv_15: [p.level || 0, 15],
        lv_30: [p.level || 0, 30],
      }
      if (!map[id]) return null
      const [value, target] = map[id]
      return { value: Math.min(value, target), target, pct: Math.max(0, Math.min(100, Math.round((value / target) * 100))) }
    }
    const fmt = (at) => new Date(at * 1000).toLocaleDateString('zh-CN')
    center.replaceChildren(h('div', { class: 'dr-ref' },
      h('section', { class: 'trophy' },
        h('h2', null, '奖杯', h('span', { class: 'trophy-count' }, `${doneMap.size} / ${catalog.achievements.length}`)),
        h('div', { class: 'trophy-list' }, ...catalog.achievements.map((a, i) => {
          const at = doneMap.get(a.id)
          const prog = at ? null : progressOf(a.id)
          return h('div', { class: `trophy-row${at ? ' done' : ' none'}`, style: `--i:${Math.min(i, 14)}` },
            h('span', { class: 'cup', 'aria-hidden': 'true' }, a.icon),
            h('div', { class: 't-main' },
              h('div', { class: 't-head' }, h('b', null, a.name)),
              h('div', { class: 't-goal' }, at ? `已获得 · ${fmt(at)}` : a.desc),
              !at && prog ? h('div', { class: 't-bar' }, h('i', { style: `width:${prog.pct}%` })) : null),
            at ? h('span', { class: 't-num' }, '已获得')
              : prog ? h('span', { class: 't-num' }, `${prog.value.toLocaleString()}/${prog.target.toLocaleString()}`) : null)
        })))))
  }

  async function renderLeaderboardCenter(center) {
    destroyPack3D()
    center.replaceChildren(h('div', { class: 'dr-ref' },
      h('section', { class: 'trophy' }, h('p', { role: 'status' }, '正在统计全站排行…'))))
    try {
      const lb = await api('/draw/leaderboard')
      if (left || tab !== 'leaderboard') return

      const subTabs = h('div', { class: 'dr-binder-tabs', style: 'margin:0 0 14px' }, ...[
        ['best_cards', '神卡总分榜'],
        ['collectors', '图鉴收集榜'],
        ['levels', '藏家等级榜'],
        ['luck', '欧皇榜'],
      ].map(([k, label]) => h('button', {
        type: 'button', 'aria-pressed': String(lbTab === k),
        onclick: () => { lbTab = k; render() },
      }, label)))

      const row = (rank, main, sub, value, onclick) => h('div', {
        class: 'trophy-row', style: onclick ? 'cursor:pointer' : '', onclick,
      },
      h('span', { class: 't-num', style: 'min-width:28px;text-align:center' }, String(rank)),
      h('div', { class: 't-main' },
        h('div', { class: 't-head' }, h('b', null, main)),
        sub ? h('div', { class: 't-goal' }, sub) : null),
      h('span', { class: 't-num' }, value))

      let rows = []
      if (lbTab === 'best_cards') {
        rows = (lb.best_cards || []).map((x, i) => row(i + 1,
          `${x.card.name} · ${x.card.form_label || x.card.title || ''}`,
          `${x.card.theme_name} · 持有者 ${x.holder.name}`,
          `${x.card.score} 分`,
          () => inspectDrawCardDialog({ card: x.card, holder: x.holder }, { api, h, toast })))
      } else if (lbTab === 'collectors') {
        rows = (lb.collectors || []).map((x, i) => row(i + 1,
          x.name, `Lv ${x.level} · 累计 ${x.total_cards} 张`, `${x.unique_count} 种`))
      } else if (lbTab === 'levels') {
        rows = (lb.levels || []).map((x, i) => row(i + 1,
          x.name, `累计 ${x.total_draws} 抽 · 最高 ${x.best_score} 分`, `${x.level} 级`))
      } else {
        rows = (lb.luck || []).map((x, i) => row(i + 1,
          x.name, `共 ${x.total_draws} 抽 · 见到站长 ${x.owner_hits} 次`, `UR ${x.total_ur} · SSR ${x.total_ssr}`))
      }

      center.replaceChildren(h('div', { class: 'dr-ref' },
        h('section', { class: 'trophy' },
          h('h2', null, '排行', h('span', { class: 'trophy-count' }, '点击神卡可直接预览卡面')),
          subTabs,
          h('div', { class: 'trophy-list' }, ...(rows.length ? rows : [h('p', { class: 'dr-empty' }, '暂无上榜数据')])))))
    } catch (e) {
      if (!left) center.replaceChildren(h('div', { class: 'dr-ref' }, h('section', { class: 'trophy' }, h('p', null, e.message || '榜单加载失败'))))
    }
  }

  async function renderMineCenter(center) {
    center.replaceChildren(h('div', { class: 'dr-ref' },
      h('section', { class: 'trophy dr-mine' }, h('p', { role: 'status' }, '正在加载创意工坊…'))))
    try {
      const data = await api('/draw/my-profile')
      if (left || tab !== 'mine') return
      home.pending_submissions = data.inbox.length
      home.player.opt_out = data.me.opt_out

      const KIND_LABEL = { talent: '专属天赋', quote: '招牌语录', title: '形态称号', blurb: '卡面简介' }
      const STATUS_LABEL = { pending: '待确认', approved: '已采纳', rejected: '未采纳' }
      const BG_CHOICES = [
        ['jinhuan', '尽欢庭院'],
        ['china', '华夏月夜'],
        ['world', '先贤港湾'],
        ['tech', '赛博机房'],
        ['anime', '樱花神社'],
        ['game', '翡翠城堡'],
        ['myth', '云海天宫'],
      ]
      const PALETTES = data.palettes || [
        ['#133b30', '#256b56', '#f2cf78'],
        ['#1d2e4a', '#355685', '#9ee6ff'],
        ['#3c2142', '#6e3d78', '#ffb8e2'],
        ['#3d2b18', '#75532f', '#ffd782'],
        ['#19363d', '#2f6573', '#80f5df'],
        ['#4a192c', '#8c3152', '#ffd180'],
      ]
      const pendingBadge = data.inbox.length ? ` (${data.inbox.length})` : ''

      const subTabs = h('div', { class: 'dr-filters' }, ...[
        ['profile', '我的卡面 (N~UR)'],
        ['workshop', '卡包工坊'],
        ['submit', '给群友投稿'],
        ['inbox', `待我确认${pendingBadge}`],
      ].map(([k, label]) => h('button', {
        type: 'button',
        'aria-pressed': String(mineTab === k),
        onclick: () => { mineTab = k; render() },
      }, label)))

      const body = h('div', { class: 'dr-mine-body' })

      const makeImgInputField = ({ value, placeholder, label, onChange }) => {
        const input = h('input', {
          class: 'dr-mine-input', maxlength: 400, value: value || '',
          placeholder,
        })
        const errEl = h('small', { class: 'dr-img-err', hidden: true })
        const syncState = (raw) => {
          const trimmed = String(raw ?? '').trim()
          clearBtn.hidden = !trimmed
          if (trimmed && !isSafeLocalImgUrl(trimmed)) {
            errEl.textContent = '仅支持本站图片（/img/... 或同站链接），暂不支持外站链接，可直接点右侧「上传图片」'
            errEl.hidden = false
          } else {
            errEl.textContent = ''
            errEl.hidden = true
          }
        }
        const clearBtn = h('button', {
          type: 'button', class: 'dr-mine-ghost-btn dr-img-clear',
          hidden: !String(value || '').trim(),
          onclick: () => {
            input.value = ''
            syncState('')
            onChange('')
          },
        }, '清空')
        const fileIn = h('input', {
          type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true,
          onchange: async (e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (!file) return
            if (file.size > 5 * 1024 * 1024) { toast(`${label}不能超过 5 MB`, 'err'); return }
            upBtn.disabled = true
            upBtn.textContent = '上传中…'
            try {
              const fd = new FormData()
              fd.set('file', file)
              fd.set('for', 'avatar')
              fd.set('nonce', uuid().replace(/-/g, '').slice(0, 24))
              const res = await api('/uploads', { method: 'POST', body: fd })
              if (!res?.url) throw new Error('上传未返回图片地址')
              input.value = res.url
              syncState(res.url)
              onChange(res.url)
              toast(`${label}已上传，记得点保存生效`, 'ok')
            } catch (err) {
              toast(err.message || '图片上传失败', 'err')
            } finally {
              upBtn.disabled = false
              upBtn.textContent = '上传图片'
            }
          },
        })
        const upBtn = h('button', {
          type: 'button', class: 'dr-mine-ghost-btn dr-img-up',
          onclick: () => fileIn.click(),
        }, '上传图片')
        input.addEventListener('input', (e) => {
          const raw = e.currentTarget.value
          const norm = normalizeLocalImgUrl(raw)
          if (norm !== raw && raw.trim().startsWith('http')) e.currentTarget.value = norm
          syncState(norm)
          onChange(norm)
        })
        syncState(value)
        const setValue = (v) => {
          input.value = v || ''
          syncState(v || '')
        }
        const el = h('div', { class: 'dr-img-field' },
          h('div', { class: 'dr-img-row' }, input, upBtn, clearBtn, fileIn),
          errEl)
        return { el, input, setValue }
      }

      if (mineTab === 'profile') {
        const av = data.me.avatar
          ? avatarImage(h, data.me.avatar, data.me.name, 46, 'dr-mine-av')
          : h('span', { class: 'dr-mine-av-ph' }, (data.me.name || '欢').slice(0, 1))
        const poolStatus = data.me.opt_out
          ? '已退出尽欢群像卡池（其他人不会再抽到你）'
          : data.me.in_outer_pool
            ? (data.me.is_owner ? '站长 / 群主 · 已在尽欢卡池中' : '已在尽欢卡池中（默认加入，不影响群聊匿名）')
            : '暂未进池（需先加入尽欢主群）'

        const optBtn = h('button', {
          type: 'button',
          class: 'dr-mine-ghost-btn',
          onclick: async () => {
            try {
              const next = !data.me.opt_out
              await api('/draw/opt-out', { method: 'PUT', body: { on: next } })
              home.player.opt_out = next
              toast(next ? '已退出尽欢群像卡池' : '已恢复加入尽欢群像卡池', 'ok')
              render()
            } catch (e) { toast(e.message, 'err') }
          },
        }, data.me.opt_out ? '恢复加入卡池' : '退出卡池')

        // N~UR 全部 5 档形态草稿（切换档位不丢未保存内容，一次性保存）
        const draftForms = {}
        for (const r of catalog.rarities) {
          const src = data.profile.forms?.[r] || {}
          draftForms[r] = {
            title: src.title || '',
            blurb: src.blurb || '',
            quote: src.quote || '',
            bg_theme: src.bg_theme || 'jinhuan',
            custom_bg: src.custom_bg || '',
            custom_avatar: src.custom_avatar || '',
            palette_idx: Number.isInteger(src.palette_idx) ? src.palette_idx : -1,
            talents: (src.talents || []).map((t) => ({
              name: t.name || '',
              desc: t.desc || '',
              rarity: t.rarity || r,
              by_uid: t.by_uid,
              by_name: t.by_name,
            })),
          }
        }

        let previewOffset = 0
        const joinedYear = data.me.created_at
          ? new Date((data.me.created_at + 28800) * 1000).toISOString().slice(0, 7)
          : '尽欢社区'

        const buildPreviewCardObj = (r) => {
          const f = draftForms[r]
          const defForm = catalog.jinhuan_forms?.[r] || { label: r, blurb: '' }
          const baseStat = { N: 54, R: 66, SR: 76, SSR: 86, UR: 94 }[r] || 65
          const stats = [baseStat - 3, baseStat + 4, baseStat + 2, baseStat, baseStat - 1, baseStat + 3].map((v) => clamp(v, 30, 99))
          const validTalents = f.talents.filter((t) => t.name.trim())
          let previewTalents = []
          if (validTalents.length) {
            for (let i = 0; i < Math.min(3, validTalents.length); i++) {
              const t = validTalents[(previewOffset + i) % validTalents.length]
              previewTalents.push({
                rarity: t.rarity || r,
                name: t.name.trim(),
                desc: t.desc.trim() || `${data.me.name} 的专属梗印记。`,
                odds: t.by_name ? `由 ${t.by_name} 投稿` : '卡面定制',
              })
            }
          } else {
            previewTalents = [{
              rarity: r,
              name: `${defForm.label || r} · 印记`,
              desc: '在左侧添加你的专属天赋，此处实时预览！',
              odds: '默认展示',
            }]
          }
          const pal = f.palette_idx >= 0 && PALETTES[f.palette_idx] ? PALETTES[f.palette_idx] : PALETTES[0]
          return {
            id: 'preview000000000',
            theme: 'jinhuan',
            theme_name: '尽欢群像',
            bg_theme: f.bg_theme || 'jinhuan',
            custom_bg: f.custom_bg.trim() || null,
            char_key: `user:${data.me.id}`,
            rarity: r,
            form_label: f.title.trim() || defForm.label || r,
            title: f.title.trim() || defForm.label || r,
            name: data.me.name,
            era: `入站 ${joinedYear} · @${data.me.username}`,
            blurb: f.blurb.trim() || defForm.blurb || '',
            quote: f.quote.trim() || null,
            avatar: f.custom_avatar.trim() || data.me.avatar || null,
            username: data.me.username,
            is_owner_card: data.me.is_owner,
            motif: 'jinhuan',
            palette: pal,
            serial: (TIER[r] || 0) * 100000000 + 5201314,
            score: Math.min(99, baseStat + 3),
            stats,
            talents: previewTalents,
            is_new: false,
            favorite: false,
          }
        }

        const rarityBar = h('div', { class: 'dr-mine-rbar' })
        const editorBox = h('div', { class: 'dr-mine-editor' })
        const previewHost = h('div', { class: 'dr-mine-preview-host' })

        const refreshPreview = () => {
          const pCard = buildPreviewCardObj(mineRarity)
          const view = buildCardView(pCard, catalog.stat_names, h, { animateFlip: false })
          previewHost.replaceChildren(view)
          requestAnimationFrame(() => fitCardText(previewHost))
        }

        const renderRarityBar = () => {
          rarityBar.replaceChildren(...catalog.rarities.map((r) => {
            const f = draftForms[r]
            const cnt = f.talents.filter((t) => t.name.trim()).length
            const customized = !!(f.title.trim() || f.quote.trim() || f.blurb.trim() || f.custom_bg.trim() || f.custom_avatar.trim() || f.bg_theme !== 'jinhuan' || f.palette_idx >= 0 || cnt)
            return h('button', {
              type: 'button',
              class: `dr-mine-rpill r-${r}${mineRarity === r ? ' on' : ''}`,
              onclick: () => { mineRarity = r; previewOffset = 0; renderRarityBar(); renderEditor(); refreshPreview() },
            }, h('b', null, r), h('span', null, cnt ? `${cnt}天赋` : customized ? '已配' : '默认'))
          }))
        }

        const renderEditor = () => {
          const r = mineRarity
          const f = draftForms[r]
          const defForm = catalog.jinhuan_forms?.[r] || { label: r, blurb: '' }

          const titleIn = h('input', {
            class: 'dr-mine-input', maxlength: 18, value: f.title,
            placeholder: `默认「${defForm.label}」（18字内）`,
            oninput: (e) => { f.title = e.currentTarget.value; renderRarityBar(); refreshPreview() },
          })
          const blurbIn = h('input', {
            class: 'dr-mine-input', maxlength: 80, value: f.blurb,
            placeholder: `默认：${defForm.blurb || '展示在卡面的形态简介'}（80字内）`,
            oninput: (e) => { f.blurb = e.currentTarget.value; renderRarityBar(); refreshPreview() },
          })
          const quoteIn = h('textarea', {
            class: 'dr-mine-textarea', maxlength: 80, rows: 2,
            placeholder: `写一句你在 ${r} 形态下的招牌语录（留空则显示简介，80字内）`,
            oninput: (e) => { f.quote = e.currentTarget.value; renderRarityBar(); refreshPreview() },
          }, f.quote)

          const bgGrid = h('div', { class: 'dr-mine-bg-grid' }, ...BG_CHOICES.map(([key, label]) =>
            h('button', {
              type: 'button',
              class: 'dr-mine-bg-opt' + (f.bg_theme === key && !f.custom_bg.trim() ? ' on' : ''),
              onclick: () => { f.bg_theme = key; f.custom_bg = ''; renderEditor(); renderRarityBar(); refreshPreview() },
            }, h('img', { src: getThemeBackdropUrl(key), alt: label, loading: 'lazy' }), h('span', null, label))))

          const customBgField = makeImgInputField({
            value: f.custom_bg,
            label: '自定义背景图',
            placeholder: '选填：上传本地图片，或粘贴本站图片地址（/img/...）',
            onChange: (val) => {
              f.custom_bg = val
              bgGrid.querySelectorAll('.dr-mine-bg-opt').forEach((btn, i) => {
                btn.classList.toggle('on', BG_CHOICES[i]?.[0] === f.bg_theme && !f.custom_bg.trim())
              })
              renderRarityBar()
              refreshPreview()
            },
          })
          const customAvField = makeImgInputField({
            value: f.custom_avatar,
            label: '自定义形态头像',
            placeholder: '选填：上传本地图片，或粘贴本站图片地址（留空用默认头像）',
            onChange: (val) => {
              f.custom_avatar = val
              renderRarityBar()
              refreshPreview()
            },
          })

          const palRow = h('div', { class: 'dr-mine-pals' },
            h('button', {
              type: 'button', class: 'dr-mine-pal-opt' + (f.palette_idx < 0 ? ' on' : ''),
              onclick: () => { f.palette_idx = -1; renderEditor(); renderRarityBar(); refreshPreview() },
            }, '默认'),
            ...PALETTES.map((pal, idx) =>
              h('button', {
                type: 'button',
                class: 'dr-mine-pal-swatch' + (f.palette_idx === idx ? ' on' : ''),
                title: `配色 ${idx + 1}`,
                style: `background:linear-gradient(135deg,${pal[0]},${pal[1]},${pal[2]})`,
                onclick: () => { f.palette_idx = idx; renderEditor(); renderRarityBar(); refreshPreview() },
              })))

          const syncVisualBtn = h('button', {
            type: 'button', class: 'dr-mine-ghost-btn',
            onclick: () => {
              for (const k of catalog.rarities) {
                draftForms[k].bg_theme = f.bg_theme
                draftForms[k].custom_bg = f.custom_bg
                draftForms[k].custom_avatar = f.custom_avatar
                draftForms[k].palette_idx = f.palette_idx
              }
              renderRarityBar()
              toast('已把当前卡面场景、立绘与配色同步到 N~UR 全部形态（别忘了点保存）', 'ok')
            },
          }, '将视觉同步到全部 N~UR')

          const talentsWrap = h('div', { class: 'dr-mine-talents' })
          const renderTalentEditors = () => {
            const rows = f.talents.map((t, idx) => {
              const rSel = h('select', {
                class: `dr-mine-rsel r-${t.rarity || r}`,
                'aria-label': '天赋稀有度',
                onchange: (e) => {
                  const val = e.currentTarget.value
                  f.talents[idx].rarity = val
                  e.currentTarget.className = `dr-mine-rsel r-${val}`
                  refreshPreview()
                },
              }, ...catalog.rarities.map((rk) => h('option', { value: rk, selected: (t.rarity || r) === rk }, rk)))
              const nameIn = h('input', {
                class: 'dr-mine-input', maxlength: 16, value: t.name || '',
                placeholder: '天赋名（如：绝不早睡，16字内）',
                oninput: (e) => { f.talents[idx].name = e.currentTarget.value; renderRarityBar(); refreshPreview() },
              })
              const descIn = h('input', {
                class: 'dr-mine-input', maxlength: 80, value: t.desc || '',
                placeholder: '天赋梗说明（点击天赋胶囊时弹出展示，80字内）',
                oninput: (e) => { f.talents[idx].desc = e.currentTarget.value; refreshPreview() },
              })
              return h('div', { class: 'dr-mine-trow' },
                h('div', { class: 'dr-mine-trow-top' },
                  rSel,
                  nameIn,
                  t.by_name && h('span', { class: 'dr-mine-tag' }, `由 ${t.by_name} 投稿`),
                  h('button', {
                    type: 'button', class: 'dr-mine-del', title: '删除此天赋',
                    onclick: () => { f.talents.splice(idx, 1); renderTalentEditors(); renderRarityBar(); refreshPreview() },
                  }, '×')),
                descIn)
            })
            const addBtn = h('button', {
              type: 'button', class: 'dr-mine-add-btn',
              onclick: () => { f.talents.push({ name: '', desc: '', rarity: r }); renderTalentEditors(); refreshPreview() },
            }, `+ 添加 ${r} 形态天赋（已配 ${f.talents.length} 条，不限数量）`)
            talentsWrap.replaceChildren(...rows, addBtn)
          }
          renderTalentEditors()

          editorBox.replaceChildren(
            h('div', { class: 'dr-mine-card dr-mine-form' },
              h('div', { class: 'dr-mine-sec-head' },
                h('span', { class: `dr-rbadge r-${r}` }, r),
                h('strong', null, `${r} 形态内容配置`)),
              h('label', { class: 'dr-mine-label' }, '形态称号', titleIn),
              h('label', { class: 'dr-mine-label' }, '招牌语录', quoteIn),
              h('label', { class: 'dr-mine-label' }, '卡面简介（无语录时展示）', blurbIn)),
            h('div', { class: 'dr-mine-card dr-mine-form' },
              h('div', { class: 'dr-mine-sec-head' }, h('strong', null, '卡面视觉配置'), syncVisualBtn),
              h('div', { class: 'dr-mine-label' }, h('span', null, '选择微缩像素场景底图'), bgGrid),
              h('div', { class: 'dr-mine-label' }, h('span', null, '卡面光环配色'), palRow),
              h('div', { class: 'dr-mine-label' }, h('span', null, '自定义背景图（可选）'), customBgField.el),
              h('div', { class: 'dr-mine-label' }, h('span', null, '自定义形态头像 / 立绘（可选）'), customAvField.el)),
            h('div', { class: 'dr-mine-card dr-mine-form' },
              h('div', { class: 'dr-mine-sec-head' },
                h('strong', null, `${r} 形态专属天赋池（不限数量，可自选稀有度）`),
                h('small', { class: 'dr-mine-hint' }, '抽卡时从此池随机带出最多 3 条')),
              talentsWrap))
        }

        const saveBtn = h('button', {
          type: 'button', class: 'dr-mine-save-btn',
          onclick: async () => {
            saveBtn.disabled = true
            try {
              const payloadForms = {}
              for (const rk of catalog.rarities) {
                const f = draftForms[rk]
                const bg = normalizeLocalImgUrl(f.custom_bg)
                const av = normalizeLocalImgUrl(f.custom_avatar)
                if (!isSafeLocalImgUrl(bg)) {
                  saveBtn.disabled = false
                  toast(`${rk} 形态自定义背景仅支持本站图片或点「上传图片」本地上传`, 'err')
                  return
                }
                if (!isSafeLocalImgUrl(av)) {
                  saveBtn.disabled = false
                  toast(`${rk} 形态自定义头像仅支持本站图片或点「上传图片」本地上传`, 'err')
                  return
                }
                payloadForms[rk] = {
                  ...f,
                  custom_bg: bg,
                  custom_avatar: av,
                  talents: f.talents.filter((t) => String(t.name || '').trim()),
                }
              }
              await api('/draw/my-profile', { method: 'PUT', body: { forms: payloadForms } })
              toast('N~UR 全部形态卡面配置已保存！', 'ok')
              render()
            } catch (e) {
              saveBtn.disabled = false
              toast(e.message || '保存失败', 'err')
            }
          },
        }, '保存全部 N~UR 配置')

        const previewCol = h('aside', { class: 'dr-mine-preview-col' },
          h('div', { class: 'dr-mine-preview-bar' },
            h('strong', null, '实时卡面预览'),
            h('div', { class: 'dr-mine-preview-acts' },
              h('button', {
                type: 'button', class: 'dr-mine-ghost-btn',
                onclick: () => { previewOffset += 3; refreshPreview() },
              }, '🎲 换一批天赋'),
              h('button', {
                type: 'button', class: 'dr-mine-ok-btn',
                onclick: () => openCardView(buildPreviewCardObj(mineRarity), '← 返回编辑', { ceremony: true }),
              }, '✦ 预览抽卡动画'))),
          previewHost,
          h('div', { class: 'dr-mine-save-dock' }, saveBtn))

        renderRarityBar()
        renderEditor()
        refreshPreview()

          body.replaceChildren(
          h('div', { class: 'dr-mine-card dr-mine-head' },
            av,
            h('div', { class: 'dr-mine-ident' },
              h('strong', null, data.me.name, h('small', null, ` @${data.me.username}`)),
              h('span', { class: 'dr-mine-status' + (data.me.in_outer_pool && !data.me.opt_out ? ' ok' : '') }, poolStatus)),
            optBtn),
          rarityBar,
          h('div', { class: 'dr-mine-studio' }, editorBox, previewCol))
      } else if (mineTab === 'workshop') {
        const ws = await api('/draw/workshop')
        if (left || tab !== 'mine' || mineTab !== 'workshop') return
        const colorPresets = ws.color_presets || catalog.pack_color_presets || [
          { name: '翡翠鎏金', colors: ['#143b30', '#2b735d', '#f2cf78'] },
        ]
        const staticThemeOpts = (catalog.themes || []).filter((t) => t.key !== 'jinhuan')
        const myPacks = ws.my_packs || []
        const allCommunity = ws.community_packs || []

        const modeBar = h('div', { class: 'dr-ws-modebar' },
          h('div', { class: 'dr-filters', style: 'margin:0' },
            h('button', { type: 'button', 'aria-pressed': String(wsMode === 'packs'), onclick: () => { wsMode = 'packs'; render() } }, '📦 卡包制作 / 复制二创'),
            h('button', { type: 'button', 'aria-pressed': String(wsMode === 'cards'), onclick: () => { wsMode = 'cards'; render() } }, '🃏 往卡包投稿 / 编辑卡牌')),
          h('span', { class: 'dr-mine-hint' }, '共创卡只会出现在你自己的卡包里，不会进入官方卡包；管理员可以下架违规内容'))

        const wsBody = h('div', { class: 'dr-ws-body' })

        if (wsMode === 'packs') {
          const editingPack = myPacks.find((p) => p.id === wsEditPackId) || null
          const draft = editingPack
            ? {
                id: editingPack.id,
                name: editingPack.name,
                badge: editingPack.badge || '社区共创',
                desc: editingPack.desc || '',
                action_verb: editingPack.actionVerb || '',
                card_count: editingPack.count || 1,
                min_rarity: editingPack.min_rarity || 'N',
                allowed_rarities: [...(editingPack.allowed_rarities || catalog.rarities)],
                include_jinhuan: !!editingPack.include_jinhuan,
                base_themes: [...(editingPack.base_themes || [])],
                colors: [...(editingPack.colors || colorPresets[0].colors)],
                price: editingPack.price,
              }
            : {
                id: '',
                name: '',
                badge: '社区共创',
                desc: '',
                action_verb: '',
                card_count: 1,
                min_rarity: 'N',
                allowed_rarities: [...catalog.rarities],
                include_jinhuan: true,
                base_themes: [],
                colors: [...colorPresets[0].colors],
                price: computePackFloor('N', 1),
              }

          // 复制二创下拉
          const forkSel = h('select', { class: 'dr-ws-sel' },
            h('optgroup', { label: '官方预制卡包' }, ...(catalog.packs || []).map((p) =>
              h('option', { value: p.id }, `${p.name}（${p.count}张 · ${p.price} D币）`))),
            allCommunity.length ? h('optgroup', { label: '社区共创卡包' }, ...allCommunity.map((p) =>
              h('option', { value: p.id }, `${p.name} · by ${p.creator_name}（${p.count}张）`))) : null)

          const forkBtn = h('button', {
            type: 'button', class: 'dr-mine-ok-btn',
            onclick: async () => {
              forkBtn.disabled = true
              try {
                const res = await api('/draw/custom-packs/fork', { method: 'POST', body: { source_pack_id: forkSel.value } })
                await refreshCatalog()
                marketData = null
                wsEditPackId = res.pack.id
                toast(`已复制创建「${res.pack.name}」，可自由修改属性与卡牌！`, 'ok')
                render()
              } catch (e) {
                forkBtn.disabled = false
                toast(e.message || '复制失败', 'err')
              }
            },
          }, '📋 一键复制二创')

          const topActions = h('div', { class: 'dr-mine-card dr-ws-topbar' },
            h('button', {
              type: 'button', class: 'dr-mine-ghost-btn',
              onclick: () => { wsEditPackId = ''; render() },
            }, '+ 新建空白卡包'),
            h('div', { class: 'dr-ws-fork-box' }, forkSel, forkBtn))

          const myPackStrip = myPacks.length
            ? h('div', { class: 'dr-mine-card' },
                h('div', { class: 'dr-mine-sec-title' }, `我上架的卡包（${myPacks.length}）`),
                h('div', { class: 'dr-ws-pack-list' }, ...myPacks.map((p) =>
                  h('div', { class: 'dr-ws-pchip' + (wsEditPackId === p.id ? ' on' : '') },
                    h('img', { src: packThumbDataUrl(p), alt: p.name, draggable: 'false' }),
                    h('div', { class: 'dr-ws-pchip-meta' },
                      h('strong', null, p.name),
                      h('small', null, `${p.count}张 · ${p.min_rarity}+ · ${p.price} D币 · 共创卡 ${p.card_pool_count || 0} 张`)),
                    h('div', { class: 'dr-ws-pchip-acts' },
                      h('button', { type: 'button', class: 'dr-mine-ghost-btn', onclick: () => { wsEditPackId = p.id; render() } }, '编辑'),
                      h('button', { type: 'button', class: 'dr-mine-ok-btn', onclick: () => { wsCardPackId = p.id; wsEditCardId = ''; wsMode = 'cards'; render() } }, '添卡'),
                      ownedPackCount(p) > 0
                        ? h('button', { type: 'button', class: 'dr-mine-ghost-btn', onclick: () => { selectedPackId = p.id; batchCards = null; tab = 'home'; render() } }, `去撕 (×${ownedPackCount(p)})`)
                        : h('button', {
                            type: 'button', class: 'dr-mine-ghost-btn',
                            onclick: async (e) => {
                              const b = e.currentTarget; b.disabled = true
                              try {
                                const res = await api('/draw/market/buy', { method: 'POST', body: { pack_id: p.id } })
                                home.player.balance = res.balance
                                home.inventory = res.inventory || home.inventory
                                marketData = null
                                selectedPackId = p.id; batchCards = null; tab = 'home'
                                toast(`已购买 1 包「${p.name}」收入背包，现在可以撕开啦！`, 'ok')
                                render()
                              } catch (err) { b.disabled = false; toast(err.message || '购买失败', 'err') }
                            },
                          }, `买1包试抽 (${p.price})`),
                      h('button', {
                        type: 'button', class: 'dr-mine-del', title: '下架卡包',
                        onclick: async () => {
                          if (!confirm(`确认下架「${p.name}」？已抽出的历史卡牌不受影响。`)) return
                          try {
                            await api(`/draw/custom-packs/${p.id}`, { method: 'DELETE' })
                            await refreshCatalog(); marketData = null
                            if (wsEditPackId === p.id) wsEditPackId = ''
                            toast('已下架该卡包', 'ok'); render()
                          } catch (e) { toast(e.message || '下架失败', 'err') }
                        },
                      }, '×'))))))
            : null

          const previewHost = h('div', { class: 'dr-ws-preview-pack' })
          const previewMeta = h('div', { class: 'dr-ws-preview-meta' })
          const floorHint = h('small', { class: 'dr-mine-hint' })
          const priceIn = h('input', {
            type: 'number', class: 'dr-mine-input', step: '10', value: String(draft.price),
            oninput: (e) => { draft.price = Math.max(0, Number(e.currentTarget.value) || 0); refreshPackPreview() },
          })

          const refreshPackPreview = () => {
            const floor = computePackFloor(draft.min_rarity, draft.card_count)
            if (draft.price < floor) { draft.price = floor; priceIn.value = String(floor) }
            const maxP = floor * 3
            if (draft.price > maxP) { draft.price = maxP; priceIn.value = String(maxP) }
            floorHint.textContent = `阶梯最低价 ${floor} D币（上限 ${maxP} D币；10张自动享 8.5 折而非 10 倍）`
            const fakePack = {
              id: draft.id || 'preview',
              name: draft.name.trim() || '我的共创卡包',
              badge: draft.badge.trim() || '社区共创',
              desc: draft.desc.trim() || '社区共创卡包',
              actionVerb: draft.action_verb.trim() || undefined,
              count: draft.card_count,
              min_rarity: draft.min_rarity,
              guarantee: draft.min_rarity !== 'N' ? draft.min_rarity : undefined,
              colors: draft.colors,
              price: draft.price,
              tier: draft.min_rarity === 'SSR' || draft.min_rarity === 'UR' ? 'legend' : draft.min_rarity === 'SR' ? 'gold' : 'theme',
              ratePreset: draft.min_rarity === 'SSR' || draft.min_rarity === 'UR' ? 'legend' : draft.min_rarity === 'SR' ? 'gold' : 'normal',
            }
            const cv = h('canvas', { class: 'dr-mini-pack dr-ws-preview-img dr-mini-sway', 'aria-hidden': 'true' })
            previewHost.replaceChildren(cv)
            requestAnimationFrame(() => {
              if (!cv.isConnected) return
              const ok = renderMiniPack(cv, fakePack, 0.9, -0.05)
              if (!ok) cv.replaceWith(h('img', { class: 'dr-ws-preview-img', src: packThumbDataUrl(fakePack), alt: fakePack.name, draggable: 'false' }))
            })
            previewMeta.replaceChildren(
              h('strong', null, fakePack.name),
              h('div', { class: 'dr-ws-tags' },
                h('span', { class: 'dr-mine-tag' }, `${draft.card_count} 张/包`),
                h('span', { class: 'dr-mine-tag' }, `最低 ${draft.min_rarity}`),
                draft.action_verb.trim() && h('span', { class: 'dr-mine-tag' }, `开包名：${draft.action_verb.trim()}`),
                h('span', { class: 'dr-mine-tag' }, `${draft.price} D币`)),
              h('p', { class: 'dr-mine-hint', style: 'margin:4px 0 0;text-align:center' }, `允许稀有度：${draft.allowed_rarities.join(' / ')}`))
          }

          const nameIn = h('input', {
            class: 'dr-mine-input', maxlength: 18, value: draft.name, placeholder: '给卡包起个响亮的名字（18字内）',
            oninput: (e) => { draft.name = e.currentTarget.value; refreshPackPreview() },
          })
          const badgeIn = h('input', {
            class: 'dr-mine-input', maxlength: 14, value: draft.badge, placeholder: '例如：尽欢限定 / 二创狂欢（14字内）',
            oninput: (e) => { draft.badge = e.currentTarget.value; refreshPackPreview() },
          })
          const verbIn = h('input', {
            class: 'dr-mine-input', maxlength: 8, value: draft.action_verb, placeholder: '自定义开包动作名（如：草饲 / 盲盒，留空默认撕开）',
            oninput: (e) => { draft.action_verb = e.currentTarget.value; refreshPackPreview() },
          })
          const descIn = h('input', {
            class: 'dr-mine-input', maxlength: 80, value: draft.desc, placeholder: '一句话介绍这个卡包里有什么惊喜（80字内）',
            oninput: (e) => { draft.desc = e.currentTarget.value; refreshPackPreview() },
          })

          const countWrap = h('div', { class: 'dr-filters', style: 'margin:0' })
          const minRWrap = h('div', { class: 'dr-filters', style: 'margin:0' })
          const allowWrap = h('div', { class: 'dr-ws-checks' })
          const colorWrap = h('div', { class: 'dr-mine-pals' })

          const renderPackControls = () => {
            countWrap.replaceChildren(...[1, 2, 3, 5, 10].map((c) => h('button', {
              type: 'button', 'aria-pressed': String(draft.card_count === c),
              onclick: () => {
                draft.card_count = c
                draft.price = computePackFloor(draft.min_rarity, c)
                priceIn.value = String(draft.price)
                renderPackControls(); refreshPackPreview()
              },
            }, c === 10 ? '10 张 (十连包)' : `${c} 张`)))

            minRWrap.replaceChildren(...catalog.rarities.map((rk) => h('button', {
              type: 'button', 'aria-pressed': String(draft.min_rarity === rk),
              onclick: () => {
                draft.min_rarity = rk
                const minIdx = TIER[rk] ?? 0
                draft.allowed_rarities = catalog.rarities.filter((x) => (TIER[x] ?? 0) >= minIdx)
                draft.price = computePackFloor(rk, draft.card_count)
                priceIn.value = String(draft.price)
                renderPackControls(); refreshPackPreview()
              },
            }, `${rk}+`)))

            const minIdx = TIER[draft.min_rarity] ?? 0
            allowWrap.replaceChildren(...catalog.rarities.map((rk) => {
              const locked = (TIER[rk] ?? 0) < minIdx || rk === draft.min_rarity
              const checked = draft.allowed_rarities.includes(rk)
              return h('label', { class: 'dr-ws-chk' + (locked ? ' is-lock' : '') },
                h('input', {
                  type: 'checkbox', checked, disabled: locked,
                  onchange: (e) => {
                    if (e.currentTarget.checked) {
                      if (!draft.allowed_rarities.includes(rk)) draft.allowed_rarities.push(rk)
                    } else {
                      draft.allowed_rarities = draft.allowed_rarities.filter((x) => x !== rk)
                    }
                    draft.allowed_rarities.sort((a, b) => (TIER[a] ?? 0) - (TIER[b] ?? 0))
                    refreshPackPreview()
                  },
                }),
                h('span', null, rk))
            }))

            colorWrap.replaceChildren(...colorPresets.map((cp) => {
              const on = cp.colors[0] === draft.colors[0] && cp.colors[1] === draft.colors[1]
              return h('button', {
                type: 'button', class: 'dr-mine-pal-swatch' + (on ? ' on' : ''), title: cp.name,
                style: `background:linear-gradient(135deg,${cp.colors[0]},${cp.colors[1]},${cp.colors[2]})`,
                onclick: () => { draft.colors = [...cp.colors]; renderPackControls(); refreshPackPreview() },
              })
            }))
          }
          renderPackControls()

          const poolChecks = h('div', { class: 'dr-ws-checks' },
            h('label', { class: 'dr-ws-chk' },
              h('input', { type: 'checkbox', checked: draft.include_jinhuan, onchange: (e) => { draft.include_jinhuan = e.currentTarget.checked } }),
              h('span', null, '尽欢卡池')),
            ...staticThemeOpts.map((th) => h('label', { class: 'dr-ws-chk' },
              h('input', {
                type: 'checkbox', checked: draft.base_themes.includes(th.key),
                onchange: (e) => {
                  if (e.currentTarget.checked) { if (!draft.base_themes.includes(th.key)) draft.base_themes.push(th.key) }
                  else draft.base_themes = draft.base_themes.filter((k) => k !== th.key)
                },
              }),
              h('span', null, th.name))))

          const priceQuick = h('div', { class: 'dr-ws-pquick' }, ...[[1, '最低价'], [1.2, '1.2×'], [1.5, '1.5×']].map(([mul, lbl]) =>
            h('button', {
              type: 'button', class: 'dr-mine-ghost-btn',
              onclick: () => {
                const fl = computePackFloor(draft.min_rarity, draft.card_count)
                draft.price = Math.round((fl * mul) / 10) * 10
                priceIn.value = String(draft.price)
                refreshPackPreview()
              },
            }, lbl)))

          const savePackBtn = h('button', {
            type: 'button', class: 'dr-mine-save-btn',
            onclick: async () => {
              if (!draft.name.trim()) { toast('先给卡包起个名字吧', 'err'); return }
              savePackBtn.disabled = true
              try {
                const res = await api('/draw/custom-packs', { method: 'POST', body: draft })
                await refreshCatalog()
                marketData = null
                wsEditPackId = res.pack.id
                toast(`卡包「${res.pack.name}」已立即上架！已加入集市随机货架与主页托盘。`, 'ok')
                render()
              } catch (e) {
                savePackBtn.disabled = false
                toast(e.message || '保存失败', 'err')
              }
            },
          }, draft.id ? '保存修改并即时生效' : '立即创建并上架卡包')

          refreshPackPreview()

          const leftCol = h('div', { class: 'dr-mine-editor' },
            h('div', { class: 'dr-mine-card dr-mine-form' },
              h('div', { class: 'dr-mine-sec-head' },
                h('strong', null, draft.id ? `编辑卡包：${draft.name}` : '新建自定义卡包'),
                draft.id && h('button', { type: 'button', class: 'dr-mine-ok-btn', onclick: () => { wsCardPackId = draft.id; wsEditCardId = ''; wsMode = 'cards'; render() } }, '去给此包添加卡牌 →')),
              h('label', { class: 'dr-mine-label' }, '卡包名称', nameIn),
              h('div', { class: 'dr-ws-2col' },
                h('label', { class: 'dr-mine-label' }, '副标签', badgeIn),
                h('label', { class: 'dr-mine-label' }, '自定义开包动作名', verbIn)),
              h('label', { class: 'dr-mine-label' }, '卡包介绍', descIn)),
            h('div', { class: 'dr-mine-card dr-mine-form' },
              h('div', { class: 'dr-mine-sec-head' }, h('strong', null, '出卡张数、稀有度与价格')),
              h('div', { class: 'dr-mine-label' }, h('span', null, '每包出卡张数（十连是包的属性）'), countWrap),
              h('div', { class: 'dr-mine-label' }, h('span', null, '最低保底稀有度'), minRWrap),
              h('div', { class: 'dr-mine-label' }, h('span', null, '本包可抽出的稀有度范围'), allowWrap),
              h('div', { class: 'dr-mine-label' }, h('span', null, '卡包售价（D币）'), h('div', { class: 'dr-ws-prow' }, priceIn, priceQuick), floorHint)),
            h('div', { class: 'dr-mine-card dr-mine-form' },
              h('div', { class: 'dr-mine-sec-head' }, h('strong', null, '基础卡池混入 & 铝箔外壳配色')),
              h('div', { class: 'dr-mine-label' }, h('span', null, '除了你往包里投稿的自定义卡，还可勾选混入现有卡池（全不勾则只出本包自定义卡）'), poolChecks),
              h('div', { class: 'dr-mine-label' }, h('span', null, '铝箔封膜配色'), colorWrap)))

          const rightCol = h('aside', { class: 'dr-mine-preview-col' },
            h('div', { class: 'dr-mine-card dr-ws-preview-card' },
              h('div', { class: 'dr-mine-preview-bar' }, h('strong', null, '实时卡包封膜预览')),
              previewHost,
              previewMeta,
              h('div', { class: 'dr-mine-save-dock' }, savePackBtn)))

          wsBody.replaceChildren(...[topActions, myPackStrip, h('div', { class: 'dr-mine-studio' }, leftCol, rightCol)].filter(Boolean))
        } else {
          // Mode B: 往任意卡包投稿 / 编辑自定义卡牌（带实时 3D 卡面预览）
          const targetPacks = [...myPacks, ...allCommunity.filter((p) => p.creator_user_id !== data.me.id), ...(catalog.packs || [])]
          if (!wsCardPackId || !targetPacks.some((p) => p.id === wsCardPackId)) {
            wsCardPackId = myPacks[0]?.id || catalog.packs[0]?.id || 'mix-basic'
          }
          const packCardsRes = await api(`/draw/packs/${encodeURIComponent(wsCardPackId)}/cards`)
          if (left || tab !== 'mine' || mineTab !== 'workshop') return
          const packCards = packCardsRes.cards || []
          const editingCard = packCards.find((c) => c.id === wsEditCardId) || null
          const canEditCurrent = !editingCard || editingCard.creator_user_id === data.me.id || data.me.is_admin

          const defStatsFor = (rk) => {
            const b = { N: 54, R: 66, SR: 76, SSR: 86, UR: 94 }[rk] || 66
            return [b - 2, b + 3, b + 1, b, b - 1, b + 2]
          }
          const cDraft = editingCard && canEditCurrent
            ? {
                id: editingCard.id,
                pack_id: editingCard.pack_id,
                name: editingCard.name,
                rarity: editingCard.rarity,
                title: editingCard.title || '',
                era: editingCard.era || '',
                blurb: editingCard.blurb || '',
                quote: editingCard.quote || '',
                bg_theme: editingCard.bg_theme || 'world',
                custom_bg: editingCard.custom_bg || '',
                custom_avatar: editingCard.custom_avatar || '',
                palette_idx: Number.isInteger(editingCard.palette_idx) ? editingCard.palette_idx : -1,
                stats: [...(editingCard.stats || defStatsFor(editingCard.rarity))],
                talents: (editingCard.talents || []).map((t) => ({ name: t.name || '', desc: t.desc || '', rarity: t.rarity || editingCard.rarity })),
              }
            : {
                id: '',
                pack_id: wsCardPackId,
                name: '',
                rarity: 'SR',
                title: '',
                era: '社区共创',
                blurb: '',
                quote: '',
                bg_theme: 'anime',
                custom_bg: '',
                custom_avatar: '',
                palette_idx: -1,
                stats: defStatsFor('SR'),
                talents: [{ name: '', desc: '', rarity: 'SR' }],
              }

          const packSel = h('select', {
            class: 'dr-ws-sel',
            onchange: (e) => { wsCardPackId = e.currentTarget.value; wsEditCardId = ''; render() },
          },
            myPacks.length ? h('optgroup', { label: '我创建的卡包' }, ...myPacks.map((p) => h('option', { value: p.id, selected: p.id === wsCardPackId }, `${p.name} (${p.count}张)`))) : null,
            ctx.user?.is_admin && allCommunity.filter((p) => p.creator_user_id !== data.me.id).length
              ? h('optgroup', { label: '社区其他卡包' }, ...allCommunity.filter((p) => p.creator_user_id !== data.me.id).map((p) => h('option', { value: p.id, selected: p.id === wsCardPackId }, `${p.name} · by ${p.creator_name}`)))
              : null,
            ctx.user?.is_admin ? h('optgroup', { label: '官方预制卡包（仅管理员）' }, ...(catalog.packs || []).map((p) => h('option', { value: p.id, selected: p.id === wsCardPackId }, p.name))) : null)

          const existingStrip = h('div', { class: 'dr-mine-card' },
            h('div', { class: 'dr-ws-topbar' },
              h('div', { class: 'dr-ws-fork-box' }, h('strong', { style: 'font-size:13px;white-space:nowrap' }, '目标卡包：'), packSel),
              h('button', { type: 'button', class: 'dr-mine-ghost-btn', onclick: () => { wsEditCardId = ''; render() } }, '+ 新增一张卡牌')),
            h('div', { class: 'dr-ws-card-chips' }, ...(packCards.length
              ? packCards.map((c) => {
                  const mine = c.creator_user_id === data.me.id || data.me.is_admin
                  return h('div', { class: 'dr-ws-cchip' + (wsEditCardId === c.id ? ' on' : '') },
                    h('button', {
                      type: 'button', class: 'dr-ws-cchip-btn',
                      onclick: () => {
                        if (!mine) { toast(`这张卡由 ${c.creator_name} 投稿，暂仅作者本人可编辑`, 'err'); return }
                        wsEditCardId = c.id; render()
                      },
                    }, h('span', { class: `dr-rbadge r-${c.rarity}`, style: 'padding:1px 5px;font-size:10px' }, c.rarity), h('span', null, c.name)),
                    mine && h('button', {
                      type: 'button', class: 'dr-mine-del', title: '删除卡牌',
                      onclick: async () => {
                        if (!confirm(`确认删除「${c.name}」？`)) return
                        try {
                          await api(`/draw/custom-cards/${c.id}`, { method: 'DELETE' })
                          if (wsEditCardId === c.id) wsEditCardId = ''
                          toast('已删除该卡牌', 'ok'); render()
                        } catch (e) { toast(e.message || '删除失败', 'err') }
                      },
                    }, '×'))
                })
              : [h('span', { class: 'dr-mine-hint' }, '该卡包目前还没有社区共创卡牌，快来投稿第一张吧！')])))

          const cPreviewHost = h('div', { class: 'dr-mine-preview-host' })
          const buildCustomPreviewCard = () => {
            const validT = cDraft.talents.filter((t) => String(t.name || '').trim())
            const pal = cDraft.palette_idx >= 0 && PALETTES[cDraft.palette_idx] ? PALETTES[cDraft.palette_idx] : PALETTES[1]
            const avg = Math.round(cDraft.stats.reduce((a, b) => a + b, 0) / 6)
            return {
              id: 'preview000000001',
              theme: cDraft.bg_theme,
              theme_name: '社区共创',
              bg_theme: cDraft.bg_theme,
              custom_bg: cDraft.custom_bg.trim() || null,
              char_key: 'custom:preview',
              rarity: cDraft.rarity,
              form_label: cDraft.title.trim() || `${cDraft.rarity} 阶共创`,
              title: cDraft.title.trim() || `${cDraft.rarity} 阶共创`,
              name: cDraft.name.trim() || '未命名角色',
              era: `${cDraft.era.trim() || '社区共创'} · by ${data.me.name}`,
              blurb: cDraft.blurb.trim() || '在左侧填写角色简介或招牌语录，此处实时渲染！',
              quote: cDraft.quote.trim() || null,
              avatar: cDraft.custom_avatar.trim() || null,
              username: null,
              is_owner_card: false,
              motif: 'jinhuan',
              palette: pal,
              serial: (TIER[cDraft.rarity] ?? 0) * 100000000 + 8888888,
              score: clamp(avg + ({ N: -2, R: 0, SR: 2, SSR: 4, UR: 7 }[cDraft.rarity] || 0), 20, 100),
              stats: cDraft.stats,
              talents: validT.length
                ? validT.slice(0, 3).map((t) => ({ rarity: t.rarity || cDraft.rarity, name: t.name.trim(), desc: t.desc.trim() || '社区共创天赋', odds: '社区共创' }))
                : [{ rarity: cDraft.rarity, name: '添加你的专属天赋', desc: '支持不限条数与自定义稀有度', odds: '实时预览' }],
              is_new: true,
              favorite: false,
            }
          }
          const refreshCardPreview = () => {
            const view = buildCardView(buildCustomPreviewCard(), catalog.stat_names, h, { animateFlip: false })
            cPreviewHost.replaceChildren(view)
            requestAnimationFrame(() => fitCardText(cPreviewHost))
          }

          const cNameIn = h('input', { class: 'dr-mine-input', maxlength: 20, value: cDraft.name, placeholder: '角色 / 卡牌名称（20字内）', oninput: (e) => { cDraft.name = e.currentTarget.value; refreshCardPreview() } })
          const cTitleIn = h('input', { class: 'dr-mine-input', maxlength: 18, value: cDraft.title, placeholder: '称号 / 形态（18字内）', oninput: (e) => { cDraft.title = e.currentTarget.value; refreshCardPreview() } })
          const cEraIn = h('input', { class: 'dr-mine-input', maxlength: 28, value: cDraft.era, placeholder: '出处 / 时代（如：尽欢名场面 / 赛博纪元）', oninput: (e) => { cDraft.era = e.currentTarget.value; refreshCardPreview() } })
          const cQuoteIn = h('input', { class: 'dr-mine-input', maxlength: 80, value: cDraft.quote, placeholder: '招牌台词 / 名梗语录（选填，80字内）', oninput: (e) => { cDraft.quote = e.currentTarget.value; refreshCardPreview() } })
          const cBlurbIn = h('input', { class: 'dr-mine-input', maxlength: 80, value: cDraft.blurb, placeholder: '角色简介（80字内）', oninput: (e) => { cDraft.blurb = e.currentTarget.value; refreshCardPreview() } })
          const cBgField = makeImgInputField({
            value: cDraft.custom_bg,
            label: '自定义背景图',
            placeholder: '选填：上传本地图片，或粘贴本站图片地址（/img/...）',
            onChange: (val) => {
              cDraft.custom_bg = val
              cBgGrid.querySelectorAll('.dr-mine-bg-opt').forEach((btn, i) => {
                btn.classList.toggle('on', BG_CHOICES[i]?.[0] === cDraft.bg_theme && !cDraft.custom_bg.trim())
              })
              refreshCardPreview()
            },
          })
          const cAvField = makeImgInputField({
            value: cDraft.custom_avatar,
            label: '自定义头像 / 立绘',
            placeholder: '选填：上传本地图片，或粘贴本站图片地址（/img/...）',
            onChange: (val) => {
              cDraft.custom_avatar = val
              refreshCardPreview()
            },
          })

          const cRarWrap = h('div', { class: 'dr-filters', style: 'margin:0' })
          const cBgGrid = h('div', { class: 'dr-mine-bg-grid' })
          const cPalRow = h('div', { class: 'dr-mine-pals' })
          const cStatWrap = h('div', { class: 'dr-ws-stats' })
          const cTalWrap = h('div', { class: 'dr-mine-talents' })

          const renderCardControls = () => {
            cRarWrap.replaceChildren(...catalog.rarities.map((rk) => h('button', {
              type: 'button', 'aria-pressed': String(cDraft.rarity === rk),
              onclick: () => { cDraft.rarity = rk; renderCardControls(); refreshCardPreview() },
            }, rk)))
            cBgGrid.replaceChildren(...BG_CHOICES.map(([k, lbl]) => h('button', {
              type: 'button', class: 'dr-mine-bg-opt' + (cDraft.bg_theme === k && !cDraft.custom_bg.trim() ? ' on' : ''),
              onclick: () => { cDraft.bg_theme = k; cDraft.custom_bg = ''; cBgField.setValue(''); renderCardControls(); refreshCardPreview() },
            }, h('img', { src: getThemeBackdropUrl(k), alt: lbl, loading: 'lazy' }), h('span', null, lbl))))
            cPalRow.replaceChildren(
              h('button', { type: 'button', class: 'dr-mine-pal-opt' + (cDraft.palette_idx < 0 ? ' on' : ''), onclick: () => { cDraft.palette_idx = -1; renderCardControls(); refreshCardPreview() } }, '默认'),
              ...PALETTES.map((pal, idx) => h('button', {
                type: 'button', class: 'dr-mine-pal-swatch' + (cDraft.palette_idx === idx ? ' on' : ''),
                style: `background:linear-gradient(135deg,${pal[0]},${pal[1]},${pal[2]})`,
                onclick: () => { cDraft.palette_idx = idx; renderCardControls(); refreshCardPreview() },
              })))
            cStatWrap.replaceChildren(...(catalog.stat_names || ['气场', '才智', '战力', '梗度', '幸运', '羁绊']).map((sn, idx) => {
              const valSpan = h('b', null, String(cDraft.stats[idx]))
              return h('label', { class: 'dr-ws-stat-row' },
                h('span', null, sn),
                h('input', {
                  type: 'range', min: 20, max: 100, value: cDraft.stats[idx],
                  oninput: (e) => { cDraft.stats[idx] = Number(e.currentTarget.value); valSpan.textContent = e.currentTarget.value; refreshCardPreview() },
                }),
                valSpan)
            }))
            cTalWrap.replaceChildren(
              ...cDraft.talents.map((t, idx) => {
                const rSel = h('select', {
                  class: `dr-mine-rsel r-${t.rarity || cDraft.rarity}`,
                  onchange: (e) => { cDraft.talents[idx].rarity = e.currentTarget.value; e.currentTarget.className = `dr-mine-rsel r-${e.currentTarget.value}`; refreshCardPreview() },
                }, ...catalog.rarities.map((rk) => h('option', { value: rk, selected: (t.rarity || cDraft.rarity) === rk }, rk)))
                return h('div', { class: 'dr-mine-trow' },
                  h('div', { class: 'dr-mine-trow-top' },
                    rSel,
                    h('input', { class: 'dr-mine-input', maxlength: 16, value: t.name || '', placeholder: '天赋名（16字内）', oninput: (e) => { cDraft.talents[idx].name = e.currentTarget.value; refreshCardPreview() } }),
                    h('button', { type: 'button', class: 'dr-mine-del', onclick: () => { cDraft.talents.splice(idx, 1); renderCardControls(); refreshCardPreview() } }, '×')),
                  h('input', { class: 'dr-mine-input', maxlength: 80, value: t.desc || '', placeholder: '天赋梗说明（80字内）', oninput: (e) => { cDraft.talents[idx].desc = e.currentTarget.value; refreshCardPreview() } }))
              }),
              h('button', { type: 'button', class: 'dr-mine-add-btn', onclick: () => { cDraft.talents.push({ name: '', desc: '', rarity: cDraft.rarity }); renderCardControls(); refreshCardPreview() } }, `+ 添加天赋（已配 ${cDraft.talents.length} 条，不限数量）`))
          }
          renderCardControls()
          refreshCardPreview()

          const saveCardBtn = h('button', {
            type: 'button', class: 'dr-mine-save-btn',
            onclick: async () => {
              if (!cDraft.name.trim()) { toast('先填个角色名称吧', 'err'); return }
              const cleanBg = normalizeLocalImgUrl(cDraft.custom_bg)
              const cleanAv = normalizeLocalImgUrl(cDraft.custom_avatar)
              if (!isSafeLocalImgUrl(cleanBg)) { toast('自定义背景图仅支持本站图片或点「上传图片」本地上传', 'err'); return }
              if (!isSafeLocalImgUrl(cleanAv)) { toast('自定义头像 / 立绘仅支持本站图片或点「上传图片」本地上传', 'err'); return }
              saveCardBtn.disabled = true
              try {
                const res = await api('/draw/custom-cards', {
                  method: 'POST',
                  body: { ...cDraft, custom_bg: cleanBg, custom_avatar: cleanAv, pack_id: wsCardPackId, talents: cDraft.talents.filter((t) => String(t.name || '').trim()) },
                })
                await refreshCatalog()
                wsEditCardId = res.card.id
                toast(`卡牌「${res.card.name}」已发布！已进入目标卡包与全明星基础大混池！`, 'ok')
                render()
              } catch (e) {
                saveCardBtn.disabled = false
                toast(e.message || '发布失败', 'err')
              }
            },
          }, cDraft.id ? '保存修改并即时生效' : '立即发布卡牌（进目标包 + 大混池）')

          const cLeft = h('div', { class: 'dr-mine-editor' },
            h('div', { class: 'dr-mine-card dr-mine-form' },
              h('div', { class: 'dr-mine-sec-head' }, h('strong', null, cDraft.id ? `编辑卡牌：${cDraft.name}` : '创作新卡牌')),
              h('div', { class: 'dr-mine-label' }, h('span', null, '卡牌稀有度'), cRarWrap),
              h('div', { class: 'dr-ws-2col' },
                h('label', { class: 'dr-mine-label' }, '角色名称', cNameIn),
                h('label', { class: 'dr-mine-label' }, '称号 / 形态', cTitleIn)),
              h('label', { class: 'dr-mine-label' }, '出处 / 标签', cEraIn),
              h('label', { class: 'dr-mine-label' }, '招牌语录', cQuoteIn),
              h('label', { class: 'dr-mine-label' }, '角色简介', cBlurbIn)),
            h('div', { class: 'dr-mine-card dr-mine-form' },
              h('div', { class: 'dr-mine-sec-head' },
                h('strong', null, '六维属性'),
                h('button', { type: 'button', class: 'dr-mine-ghost-btn', onclick: () => { cDraft.stats = defStatsFor(cDraft.rarity); renderCardControls(); refreshCardPreview() } }, '按稀有度一键推荐')),
              cStatWrap),
            h('div', { class: 'dr-mine-card dr-mine-form' },
              h('div', { class: 'dr-mine-sec-head' }, h('strong', null, '卡面视觉与背景')),
              h('div', { class: 'dr-mine-label' }, h('span', null, '场景底图'), cBgGrid),
              h('div', { class: 'dr-mine-label' }, h('span', null, '光环配色'), cPalRow),
              h('div', { class: 'dr-mine-label' }, h('span', null, '自定义背景图（选填）'), cBgField.el),
              h('div', { class: 'dr-mine-label' }, h('span', null, '自定义头像 / 立绘（选填）'), cAvField.el)),
            h('div', { class: 'dr-mine-card dr-mine-form' },
              h('div', { class: 'dr-mine-sec-head' }, h('strong', null, '专属天赋池（不限条数，每条可自选 N~UR 稀有度）')),
              cTalWrap))

          const cRight = h('aside', { class: 'dr-mine-preview-col' },
            h('div', { class: 'dr-mine-preview-bar' },
              h('strong', null, '实时卡牌预览'),
              h('button', { type: 'button', class: 'dr-mine-ok-btn', onclick: () => openCardView(buildCustomPreviewCard(), '← 返回工坊', { ceremony: true }) }, '✦ 预览抽卡动画')),
            cPreviewHost,
            h('div', { class: 'dr-mine-save-dock' }, saveCardBtn))

          wsBody.replaceChildren(existingStrip, h('div', { class: 'dr-mine-studio' }, cLeft, cRight))
        }

        body.replaceChildren(modeBar, wsBody)
      } else if (mineTab === 'submit') {
        const searchIn = h('input', {
          class: 'dr-mine-input', value: mineQuery,
          placeholder: '搜索已加入群像卡池的群友昵称或用户名…',
        })
        const listBox = h('div', { class: 'dr-mine-members' }, h('span', { class: 'dr-mine-hint' }, '正在读取尽欢卡池群友…'))
        const formBox = h('div', { class: 'dr-mine-subform' })

        const renderSubForm = () => {
          if (!minePicked) {
            formBox.replaceChildren(h('p', { class: 'dr-mine-hint', style: 'margin:4px 0 0' }, '先在上方点选一位群友，再选择给 TA 的哪个稀有度形态（N~UR）投稿。'))
            return
          }
          let targetRarity = 'R'
          let kind = 'talent'
          let talentRarity = targetRarity
          const trBtns = []
          const kindBtns = []
          const talRBtns = []
          const contentIn = h('input', { class: 'dr-mine-input', maxlength: 16, placeholder: '天赋名（例如：凌晨三点不睡觉，16字内）' })
          const detailIn = h('input', { class: 'dr-mine-input', maxlength: 80, placeholder: '天赋梗说明（选填，80字内）' })
          const talRWrap = h('div', { class: 'dr-mine-subrow' })

          const syncTR = (r) => {
            targetRarity = r
            trBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.r === targetRarity)))
          }
          const syncTalR = (r) => {
            talentRarity = r
            talRBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.r === talentRarity)))
          }
          const syncKind = (k) => {
            kind = k
            kindBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.k === k)))
            if (k === 'talent') {
              contentIn.maxLength = 16
              contentIn.placeholder = '天赋名（例如：凌晨三点不睡觉，16字内）'
              detailIn.hidden = false
              talRWrap.hidden = false
            } else if (k === 'quote') {
              contentIn.maxLength = 80
              contentIn.placeholder = '写一句 TA 的名言或经典群梗（80字内）'
              detailIn.hidden = true
              talRWrap.hidden = true
            } else if (k === 'blurb') {
              contentIn.maxLength = 80
              contentIn.placeholder = '写一段 TA 该形态的卡面简介（80字内）'
              detailIn.hidden = true
              talRWrap.hidden = true
            } else {
              contentIn.maxLength = 18
              contentIn.placeholder = '给 TA 该形态起个专属称号（18字内）'
              detailIn.hidden = true
              talRWrap.hidden = true
            }
          }

          const trRow = h('div', { class: 'dr-mine-subrow' },
            h('span', { class: 'dr-mine-hint' }, '投给对方哪个形态：'),
            h('div', { class: 'dr-filters', style: 'margin:0' }, ...catalog.rarities.map((rk) => {
              const b = h('button', { type: 'button', 'data-r': rk, 'aria-pressed': String(rk === targetRarity), onclick: () => syncTR(rk) }, rk)
              trBtns.push(b)
              return b
            })))

          const kindRow = h('div', { class: 'dr-filters', style: 'margin:4px 0' }, ...[
            ['talent', '专属梗天赋'],
            ['quote', '招牌语录'],
            ['title', '形态称号'],
            ['blurb', '卡面简介'],
          ].map(([k, label]) => {
            const b = h('button', { type: 'button', 'data-k': k, 'aria-pressed': String(k === kind), onclick: () => syncKind(k) }, label)
            kindBtns.push(b)
            return b
          }))

          talRWrap.append(
            h('span', { class: 'dr-mine-hint' }, '该天赋稀有度：'),
            h('div', { class: 'dr-filters', style: 'margin:0' }, ...catalog.rarities.map((rk) => {
              const b = h('button', { type: 'button', 'data-r': rk, 'aria-pressed': String(rk === talentRarity), onclick: () => syncTalR(rk) }, rk)
              talRBtns.push(b)
              return b
            })))

          const postBtn = h('button', {
            type: 'button', class: 'dr-mine-save-btn',
            onclick: async () => {
              if (!contentIn.value.trim()) { toast('先填点内容再投稿吧', 'err'); return }
              postBtn.disabled = true
              try {
                await api('/draw/submissions', {
                  method: 'POST',
                  body: {
                    target_user_id: minePicked.id,
                    target_rarity: targetRarity,
                    kind,
                    talent_rarity: talentRarity,
                    content: contentIn.value,
                    detail: detailIn.value,
                  },
                })
                toast(`已投稿给「${minePicked.name}」的 ${targetRarity} 形态，等待对方确认！`, 'ok')
                render()
              } catch (e) {
                postBtn.disabled = false
                toast(e.message || '投稿失败', 'err')
              }
            },
          }, `投稿给 ${minePicked.name}`)

          formBox.replaceChildren(
            h('div', { class: 'dr-mine-picked' },
              h('span', null, '正在给 ', h('strong', null, minePicked.name), minePicked.is_owner ? '（站长）' : '', ' 投稿'),
              h('button', { type: 'button', class: 'dr-mine-ghost-btn', onclick: () => { minePicked = null; renderSubForm() } }, '换人')),
            trRow,
            kindRow,
            talRWrap,
            contentIn,
            detailIn,
            h('div', { class: 'dr-mine-foot' },
              h('span', { class: 'dr-mine-hint' }, '对方在「创意工坊 → 待我确认」同意后自动写入对应形态'),
              postBtn))
        }

        let searchTimer = 0
        const loadMembers = async (q) => {
          try {
            const res = await api('/draw/pool-members?q=' + encodeURIComponent(q))
            if (left || tab !== 'mine' || mineTab !== 'submit') return
            const list = res.members || []
            if (!list.length) {
              listBox.replaceChildren(h('span', { class: 'dr-mine-hint' }, '没有搜到匹配的群友'))
              return
            }
            listBox.replaceChildren(...list.map((m) =>
              h('button', {
                type: 'button',
                class: 'dr-mine-mchip' + (minePicked?.id === m.id ? ' on' : ''),
                onclick: (e) => {
                  minePicked = m
                  listBox.querySelectorAll('.dr-mine-mchip').forEach((el) => el.classList.remove('on'))
                  e.currentTarget.classList.add('on')
                  renderSubForm()
                },
              },
              m.avatar
                ? avatarImage(h, m.avatar, m.name, 22, 'dr-mine-mav')
                : h('span', { class: 'dr-mine-mav-ph' }, (m.name || '欢').slice(0, 1)),
              h('span', null, m.name),
              m.is_owner && h('em', null, '站长'))))
          } catch (e) {
            listBox.replaceChildren(h('span', { class: 'dr-mine-hint' }, e.message || '加载失败'))
          }
        }
        searchIn.addEventListener('input', () => {
          mineQuery = searchIn.value
          clearTimeout(searchTimer)
          searchTimer = window.setTimeout(() => loadMembers(mineQuery), 180)
        })
        loadMembers(mineQuery)
        renderSubForm()

        const sentList = h('div', { class: 'dr-mine-list' }, ...(data.sent.length
          ? data.sent.map((s) => h('div', { class: 'dr-mine-item' },
              h('div', { class: 'dr-mine-item-main' },
                h('div', { class: 'dr-mine-item-top' },
                  h('span', { class: `dr-rbadge r-${s.target_rarity || 'R'}`, style: 'padding:2px 6px;font-size:10px' }, `${s.target_rarity || 'R'}卡`),
                  h('span', { class: 'dr-mine-tag' }, s.kind === 'talent' ? `${s.talent_rarity || 'R'} 天赋` : (KIND_LABEL[s.kind] || s.kind)),
                  h('strong', null, `投给 ${s.target.name}`),
                  h('span', { class: `dr-mine-st st-${s.status}` }, STATUS_LABEL[s.status] || s.status)),
                h('div', { class: 'dr-mine-item-txt' }, s.content),
                s.detail && h('small', { class: 'dr-mine-item-sub' }, s.detail)),
              s.status === 'pending' && h('button', {
                type: 'button', class: 'dr-mine-ghost-btn',
                onclick: async () => {
                  try {
                    await api(`/draw/submissions/${s.id}`, { method: 'DELETE' })
                    toast('已撤回投稿', 'ok'); render()
                  } catch (e) { toast(e.message, 'err') }
                },
              }, '撤回')))
          : [h('p', { class: 'dr-mine-hint' }, '还没有给群友投过稿，去帮熟悉的朋友写个梗吧！')]))

        body.replaceChildren(
          h('div', { class: 'dr-mine-card' }, searchIn, listBox, formBox),
          h('div', { class: 'dr-mine-card' },
            h('div', { class: 'dr-mine-sec-title' }, '我投过的稿'),
            sentList))
      } else {
        const makeReviewRow = (s, showTarget = false) => h('div', { class: 'dr-mine-item' },
          h('div', { class: 'dr-mine-item-main' },
            h('div', { class: 'dr-mine-item-top' },
              h('span', { class: `dr-rbadge r-${s.target_rarity || 'R'}`, style: 'padding:2px 6px;font-size:10px' }, `${s.target_rarity || 'R'}卡`),
              h('span', { class: 'dr-mine-tag' }, s.kind === 'talent' ? `${s.talent_rarity || 'R'} 天赋` : (KIND_LABEL[s.kind] || s.kind)),
              h('strong', null, showTarget ? `${s.author.name} → ${s.target.name}` : `来自 ${s.author.name}`)),
            h('div', { class: 'dr-mine-item-txt' }, s.content),
            s.detail && h('small', { class: 'dr-mine-item-sub' }, s.detail)),
          h('div', { class: 'dr-mine-item-acts' },
            h('button', {
              type: 'button', class: 'dr-mine-ok-btn',
              onclick: async () => {
                try {
                  await api(`/draw/submissions/${s.id}/review`, { method: 'POST', body: { action: 'approve' } })
                  toast(`已采纳并写入 ${s.target_rarity || 'R'} 形态卡面！`, 'ok'); render()
                } catch (e) { toast(e.message, 'err') }
              },
            }, '采纳上卡'),
            h('button', {
              type: 'button', class: 'dr-mine-ghost-btn',
              onclick: async () => {
                try {
                  await api(`/draw/submissions/${s.id}/review`, { method: 'POST', body: { action: 'reject' } })
                  toast('已婉拒该投稿', 'ok'); render()
                } catch (e) { toast(e.message, 'err') }
              },
            }, '婉拒')))

        const inboxCard = h('div', { class: 'dr-mine-card' },
          h('div', { class: 'dr-mine-sec-title' }, `群友给我投的稿${pendingBadge}`),
          h('div', { class: 'dr-mine-list' }, ...(data.inbox.length
            ? data.inbox.map((s) => makeReviewRow(s, false))
            : [h('p', { class: 'dr-mine-hint' }, '暂时没有待确认的投稿～')])))

        const adminCard = data.admin_inbox?.length && h('div', { class: 'dr-mine-card' },
          h('div', { class: 'dr-mine-sec-title' }, `管理员协助审核 (${data.admin_inbox.length})`),
          h('div', { class: 'dr-mine-list' }, ...data.admin_inbox.map((s) => makeReviewRow(s, true))))

        body.replaceChildren(...[inboxCard, adminCard].filter(Boolean))
      }

      center.replaceChildren(h('div', { class: 'dr-ref' },
        h('section', { class: 'trophy dr-mine' + (mineTab === 'profile' || mineTab === 'workshop' ? ' is-studio' : '') },
          h('h2', null, '创意工坊', h('span', { class: 'trophy-count' }, '自由配置 N~UR 卡面、自制/二创卡包与无限天赋')),
          subTabs,
          body)))
    } catch (e) {
      if (!left) center.replaceChildren(h('div', { class: 'dr-ref' }, h('section', { class: 'trophy' }, h('p', null, e.message || '加载失败'))))
    }
  }

  const DOCK_ICONS = {
    home: '<svg viewBox="0 0 24 24"><path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z"/></svg>',
    collection: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="7" height="14" rx="1.5"/><rect x="13.5" y="5" width="7" height="14" rx="1.5"/><path d="M3.5 9.5h17"/></svg>',
    trophies: '<svg viewBox="0 0 24 24"><path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 5H5v2a3 3 0 0 0 3 3M16 5h3v2a3 3 0 0 1-3 3M12 13v4M8 21h8M9 21v-2h6v2"/></svg>',
    market: '<svg viewBox="0 0 24 24"><path d="M4 9h16l-1 11H5z"/><path d="M8 9V7a4 4 0 0 1 8 0v2"/></svg>',
    leaderboard: '<svg viewBox="0 0 24 24"><path d="M4 20V11M10 20V5M16 20v-6M22 20H2"/></svg>',
    mine: '<svg viewBox="0 0 24 24"><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg>',
  }

  // ---------- 等级宝箱 & 卡包交换（原站 levelChest / tray swap） ----------
  // 原站宝箱是内联 SVG（金边珐琅箱 + 开盖 + 光晕 + 角标），开箱时卡包从箱口飞出、绕弧线落到托盘槽位。
  const CHEST_SVG = '<svg viewBox="0 0 32 30" aria-hidden="true">'
    + '<defs><linearGradient id="drChE" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3f3270"/><stop offset=".6" stop-color="#241c47"/><stop offset="1" stop-color="#140f28"/></linearGradient>'
    + '<linearGradient id="drChL" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6a57a8"/><stop offset=".6" stop-color="#3a2d6c"/><stop offset="1" stop-color="#2a2052"/></linearGradient>'
    + '<linearGradient id="drChG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff3c4"/><stop offset=".3" stop-color="#f1c75e"/><stop offset=".65" stop-color="#b07a26"/><stop offset="1" stop-color="#f3d27a"/></linearGradient>'
    + '<linearGradient id="drChJ" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe1f6"/><stop offset=".4" stop-color="#c08bff"/><stop offset="1" stop-color="#5a2bd8"/></linearGradient>'
    + '<radialGradient id="drChH" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffe9a6" stop-opacity=".9"/><stop offset="1" stop-color="#ffe9a6" stop-opacity="0"/></radialGradient></defs>'
    + '<ellipse class="ch-halo" cx="16" cy="16" rx="16" ry="14" fill="url(#drChH)"/>'
    + '<ellipse cx="16" cy="27.6" rx="12" ry="1.2" fill="#221b25" opacity=".2"/>'
    + '<path d="M3.5 15h25v8.9a2.6 2.6 0 0 1-2.6 2.6H6.1a2.6 2.6 0 0 1-2.6-2.6z" fill="url(#drChE)" stroke="url(#drChG)" stroke-width=".9"/>'
    + '<path d="M8.6 15v11.5M23.4 15v11.5" stroke="url(#drChG)" stroke-width="1.5"/>'
    + '<path d="M3.5 23.6v.3a2.6 2.6 0 0 0 2.6 2.6h1.6M28.5 23.6v.3a2.6 2.6 0 0 1-2.6 2.6h-1.6" fill="none" stroke="url(#drChG)" stroke-width="1.7" stroke-linecap="round"/>'
    + '<g class="ch-lid"><path d="M3.5 15v-3.1C3.5 8.6 8.5 6.5 16 6.5s12.5 2.1 12.5 5.4V15z" fill="url(#drChL)" stroke="url(#drChG)" stroke-width=".9" stroke-linejoin="round"/>'
    + '<path d="M8.6 7.8V15M23.4 7.8V15" stroke="url(#drChG)" stroke-width="1.5"/>'
    + '<path d="M5.6 10.6c2.2-1.6 5.2-2.4 8.4-2.5" fill="none" stroke="#ffffff66" stroke-width=".9" stroke-linecap="round"/>'
    + '<path d="M3.2 15h25.6" stroke="url(#drChG)" stroke-width="1.7" stroke-linecap="round"/></g>'
    + '<circle cx="16" cy="16.4" r="3.6" fill="url(#drChG)"/><path d="M16 13.7l2.1 2.5-2.1 3-2.1-3z" fill="url(#drChJ)"/>'
    + '<path d="M16 14.5l.9 1.1-.9.7-.9-.7z" fill="#fff" opacity=".8"/></svg>'
    + '<i class="dr-chest-badge" hidden></i>'
  let chestSeen = null
  let chestBusy = false
  let swappingPack = false

  function chestPad(ms) { return new Promise((ok) => window.setTimeout(ok, ms)) }

  // 领奖 + 原站式开箱：开盖、喷金屑、卡包飞出弧线落到托盘免费包槽位、槽位回弹
  async function openChest(btn) {
    if (chestBusy || swappingPack || busy || left) return
    const pl = home.player
    const levels = [...(pl.claimable_milestones || [])]
    if (!levels.length) {
      const nextM = catalog.milestones.find((m) => !(pl.claimed_milestones || []).includes(m.level))
      toast(nextM ? `升到 ${nextM.level} 级可领取「${nextM.label}」` : '已领取全部里程碑宝箱！', 'ok')
      return
    }
    chestBusy = true
    const cr = btn.getBoundingClientRect()
    const cx = cr.x + cr.width / 2, cy = cr.y + cr.height / 2
    const oldFree = pl.free_packs
    btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop')
    window.setTimeout(() => btn.classList.remove('pop'), 520)
    audio.reveal('R')
    fx.emit(cx, cr.y + cr.height * 0.4, 34, { colors: TIER_COLORS[3], angle: -Math.PI / 2, spread: 1.8, speed: [60, 260], life: [0.5, 1.1], size: [1.2, 3.2], gravity: 260, drag: 1.8 })
    fx.ripples(cx, cy, TIER_COLORS[3], 1, 74, 0.7, 0.06)
    const startedAt = performance.now()
    let last = null
    try {
      for (const lv of levels) last = await api('/draw/claim-milestone', { method: 'POST', body: { level: lv } })
    } catch (e) {
      chestBusy = false
      toast(e.message || '领取失败', 'err')
      // 可能已经领到一部分：以服务器状态为准
      api('/draw/home').then((f) => { if (!left) { home = f; refillLeft = home.player.next_refill_in || 0; render() } }).catch(() => {})
      return
    }
    if (left || !last) { chestBusy = false; return }
    const rest = 380 - (performance.now() - startedAt)
    if (rest > 0) await chestPad(rest)
    if (left) { chestBusy = false; return }
    home.player = last.player
    refillLeft = home.player.next_refill_in || 0
    const gained = Math.max(0, home.player.free_packs - oldFree)
    const labels = levels.map((lv) => catalog.milestones.find((m) => m.level === lv)?.label).filter(Boolean)
    // 先就地收掉角标（不等动画结束，避免重复领取的假象）
    btn.classList.remove('has', 'got')
    const badge = btn.querySelector('.dr-chest-badge')
    if (badge) badge.hidden = true
    chestSeen = (home.player.claimable_milestones || []).length
    const slot = root.querySelector('.dr-tray-pack[data-pack="mix-basic"]')
    try { await flyChestPack(cr, slot) } catch (e) { console.warn('宝箱飞入动效中断', e) }
    if (left) { chestBusy = false; return }
    chestBusy = false
    render()
    toast(`领取「${labels.join('、')}」成功${gained ? `，+${gained} 包` : ''}！`, 'ok')
  }

  // 卡包从箱口 → 顶点 → 托盘槽位的抛物线飞行（原站 CHEST_T=1700 / chestEase / chestOut）
  function flyChestPack(fromRect, slot) {
    return new Promise((resolve) => {
      const freePack = catalog.packs.find((p) => p.id === 'mix-basic') || catalog.packs[0]
      const art = slot?.querySelector('.dr-tray-art')
      const chip = slot?.querySelector('.dr-tray-count')
      const dr = art ? art.getBoundingClientRect() : null
      const to = dr
        ? { x: dr.x + dr.width / 2, y: dr.y + dr.height / 2, w: dr.width }
        : { x: innerWidth / 2, y: innerHeight * 0.78, w: 46 }
      const from = { x: fromRect.x + fromRect.width / 2, y: fromRect.y + fromRect.height * 0.45 }
      const land = () => {
        if (chip) chip.textContent = `×${home.player.free_packs}`
        if (slot) {
          slot.classList.remove('landed'); void slot.offsetWidth; slot.classList.add('landed')
          window.setTimeout(() => slot.classList.remove('landed'), 480)
        }
        fx.emit(to.x, to.y, 24, { colors: TIER_COLORS[3], spread: Math.PI * 2, speed: [30, 160], life: [0.4, 0.8], size: [1, 2.6], gravity: 60, drag: 2.4 })
        audio.reveal('N')
      }
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) { land(); resolve(); return }
      const midW = Math.min(170, innerWidth * 0.44), midH = midW / 0.75
      const mid = { x: innerWidth / 2, y: fromRect.y + fromRect.height + 20 + midH / 2 }
      const img = new Image()
      img.className = 'dr-chest-flight'; img.alt = ''; img.src = packThumbDataUrl(freePack)
      img.style.width = midW + 'px'; img.style.height = midH + 'px'
      const halo = document.createElement('i')
      halo.className = 'dr-chest-halo'
      document.body.append(halo, img)
      const start = performance.now(), T = 1700
      const out = (x) => 1 - Math.pow(1 - x, 3)
      const inOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)
      let peaked = false
      const tick = (now) => {
        const p = Math.min(1, (now - start) / T)
        let x, y, w, spin
        if (p < 0.32) {
          const e = out(p / 0.32)
          x = from.x + (mid.x - from.x) * e; y = from.y + (mid.y - from.y) * e
          w = 24 + (midW - 24) * e; spin = -8 * e
        } else if (p < 0.5) {
          const q = (p - 0.32) / 0.18
          x = mid.x; y = mid.y - Math.sin(q * Math.PI) * 6; w = midW; spin = 0
        } else {
          const e = inOut((p - 0.5) / 0.5)
          x = mid.x + (to.x - mid.x) * e; y = mid.y + (to.y - mid.y) * e
          w = midW + (to.w - midW) * e; spin = Math.sin(e * Math.PI) * 9
        }
        const k = Math.max(0, (p - 0.5) / 0.5)
        img.style.transform = `translate3d(${x - midW / 2}px,${y - midH / 2}px,0) rotate(${spin}deg) scale(${w / midW})`
        const hs = Math.max(24, w * 2.65 * (p < 0.5 ? Math.min(1, p / 0.25) : 1 - 0.55 * k))
        halo.style.width = halo.style.height = hs + 'px'
        halo.style.transform = `translate3d(${x - hs / 2}px,${y - hs / 2}px,0)`
        if (!peaked && p >= 0.32) {
          peaked = true
          fx.emit(x, y, 30, { colors: TIER_COLORS[3], spread: Math.PI * 2, speed: [40, 190], life: [0.5, 1.1], size: [1.2, 3], gravity: 30, drag: 2 })
          fx.ripples(x, y, TIER_COLORS[3], 1, midW * 0.9, 0.8, 0.05)
        }
        if (p < 1) requestAnimationFrame(tick)
        else { img.remove(); halo.remove(); land(); resolve() }
      }
      requestAnimationFrame(tick)
    })
  }

  // 托盘选包：原站把点击的小卡包升到舞台、原大卡包落回托盘（runPackSwap，760ms 弧线）
  async function swapTrayPack(btn, pack) {
    if (swappingPack || busy || left) return
    const big = root.querySelector('.dr-pack-wrap')
    const art = btn.querySelector('.dr-tray-art')
    const incomingImg = art?.querySelector('img')
    if (!big || !art || !incomingImg || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      selectedPackId = pack.id; batchCards = null; render(); return
    }
    const oldId = selectedPackId
    const outSlot = root.querySelector(`.dr-tray-pack[data-pack="${oldId}"]`)
    const outArt = outSlot?.querySelector('.dr-tray-art') || art
    const bigRect = big.getBoundingClientRect(), inRect = art.getBoundingClientRect(), outRect = outArt.getBoundingClientRect()
    if (!bigRect.width || !inRect.width) { selectedPackId = pack.id; batchCards = null; render(); return }
    swappingPack = true
    root.classList.add('is-swapping')
    root.querySelector('.dr-tray-wrap')?.classList.add('is-swapping')
    const side = Math.min(90, innerWidth * 0.18)
    const bigC = { x: bigRect.x + bigRect.width / 2, y: bigRect.y + bigRect.height / 2 }
    const inC = { x: inRect.x + inRect.width / 2, y: inRect.y + inRect.height / 2 }
    const outC = { x: outRect.x + outRect.width / 2, y: outRect.y + outRect.height / 2 }
    const incoming = document.createElement('img')
    incoming.className = 'dr-tray-flight'; incoming.alt = ''; incoming.src = incomingImg.src
    incoming.style.left = inRect.x + 'px'; incoming.style.top = inRect.y + 'px'
    incoming.style.width = inRect.width + 'px'; incoming.style.height = inRect.height + 'px'
    document.body.append(incoming)
    art.style.visibility = 'hidden'
    big.style.animation = 'none'
    const outScale = outRect.width / bigRect.width
    const inScale = bigRect.width / inRect.width
    const outAnim = big.animate([
      { transform: 'translate3d(0,0,0) scale(1) rotate(0deg)', opacity: 1 },
      { transform: `translate3d(${(outC.x - bigC.x) * 0.55 - side}px,${(outC.y - bigC.y) * 0.5}px,0) scale(${((1 + outScale) / 2) * 0.98}) rotate(-5deg)`, opacity: 0.96, offset: 0.5 },
      { transform: `translate3d(${outC.x - bigC.x}px,${outC.y - bigC.y}px,0) scale(${outScale}) rotate(6deg)`, opacity: 0.9 },
    ], { duration: 760, easing: 'cubic-bezier(.55,0,.3,1)', fill: 'forwards' })
    const inAnim = incoming.animate([
      { transform: 'translate3d(0,0,0) scale(1) rotate(0deg)', offset: 0, easing: 'cubic-bezier(.35,0,.5,1)' },
      { transform: `translate3d(${(bigC.x - inC.x) * 0.55 + side}px,${(bigC.y - inC.y) * 0.5}px,0) scale(${inScale * 0.55}) rotate(4deg)`, offset: 0.5, easing: 'cubic-bezier(.5,0,.7,1)' },
      { transform: `translate3d(${bigC.x - inC.x}px,${bigC.y - inC.y}px,0) scale(${inScale}) rotate(0deg)`, offset: 1 },
    ], { duration: 760, easing: 'linear', fill: 'forwards' })
    await Promise.all([outAnim.finished.catch(() => {}), inAnim.finished.catch(() => {})])
    incoming.remove()
    root.classList.remove('is-swapping')
    if (left) return
    swappingPack = false
    selectedPackId = pack.id
    batchCards = null
    tab = 'home'
    audio.reveal('N')
    render()
  }

  function render() {
    const pl = home.player
    const filledSegs = pl.next_exp > 0 ? Math.min(10, Math.round((pl.exp / pl.next_exp) * 10)) : 10

    const hero = h('header', { class: 'dr-hero' },
      h('h1', { class: 'dr-hero-title' }, h('em', null, '抽'), '一下'),
      h('p', { class: 'dr-hero-sub' }, '从尽欢群友、历史名人与二次元宇宙中抽一张'),
      h('div', { class: 'dr-rule', 'aria-hidden': 'true' }, h('i')))

    const readyChests = pl.claimable_milestones || []
    const chestBtn = h('button', {
      type: 'button',
      class: 'dr-chest-ic' + (readyChests.length ? ' has' : ''),
      title: readyChests.length ? `点击领取 ${readyChests.length} 个里程碑宝箱！` : '升级解锁里程碑宝箱',
      'aria-label': readyChests.length ? `等级宝箱，${readyChests.length} 个待领取` : '等级宝箱',
      html: CHEST_SVG,
      onclick: (e) => { void openChest(e.currentTarget) },
    })
    const chestBadge = chestBtn.querySelector('.dr-chest-badge')
    if (chestBadge) { chestBadge.hidden = !readyChests.length; chestBadge.textContent = String(readyChests.length) }
    if (chestSeen !== null && readyChests.length > chestSeen) {
      chestBtn.classList.add('got')
      window.setTimeout(() => chestBtn.classList.remove('got'), 620)
    }
    chestSeen = readyChests.length

    const levelRow = h('div', { class: 'dr-level-row' },
      h('span', { class: 'dr-lv-num' }, `Lv ${pl.level}`),
      h('button', { type: 'button', class: 'dr-info-i', title: '查看掉率与规则', 'aria-label': '查看掉率与规则', onclick: showRatesModal }, 'i'),
      h('div', { class: 'dr-segs', title: pl.next_exp > 0 ? `经验 ${pl.exp} / ${pl.next_exp}` : '已满级' },
        ...Array.from({ length: 10 }, (_, i) => h('i', {
          class: 'dr-seg' + (i < filledSegs ? ' on' : '') + (i === filledSegs - 1 && filledSegs === 10 ? ' ur' : ''),
          style: `--i:${i}`,
        }))),
      chestBtn)

    const center = h('div', { class: 'dr-center' })

    const pendingSub = Number(home.pending_submissions || 0)
    const dock = h('nav', { class: 'dr-dock', 'aria-label': '抽一下菜单' }, ...[
      ['home', '主页', 'home'],
      ['collection', '图鉴', 'collection'],
      ['trophies', '奖杯', 'trophies'],
      ['market', '市场', 'market'],
      ['leaderboard', '排行', 'leaderboard'],
      ['mine', '创意工坊', 'mine'],
    ].map(([id, label, ic]) =>
      h('button', {
        type: 'button', class: 'dr-dock-btn', 'aria-pressed': String(tab === id),
        onclick: () => { if (tab === id || busy) return; tab = id; fx.clear(); destroyPack3D(); render() },
      }, h('span', { html: DOCK_ICONS[ic] }), h('span', null, label), id === 'mine' && pendingSub > 0 && h('i', { class: 'dr-dock-dot', title: `${pendingSub} 条投稿待确认` }, String(pendingSub > 9 ? '9+' : pendingSub)))))

    refillSpan = h('span', null, pl.free_packs >= pl.free_cap ? `免费包已满 (${pl.free_packs})` : `免费恢复 ${fmtCountdown(refillLeft)}`)
    const subbar = h('div', { class: 'dr-subbar' },
      h('button', { type: 'button', class: 'dr-sub-btn', onclick: openGiftDialog }, '🎁 礼物'),
      h('button', { type: 'button', class: 'dr-sub-btn', onclick: () => { const m = audio.toggle(); toast(m ? '已静音' : '已开启音效', 'ok'); render() } }, audio.isMuted() ? '🔇 静音' : '🔊 音效'),
      h('span', { class: 'dr-sub-stat' }, '余额 ', h('strong', null, `${pl.balance.toLocaleString()} D币`)),
      h('span', { class: 'dr-sub-stat' }, '已开启 ', h('strong', null, String(pl.total_draws)), ' 张'),
      refillSpan,
      h('button', { type: 'button', class: 'dr-sub-btn', onclick: showRatesModal }, '规则'))

    root.classList.toggle('is-result', tab === 'home' && !!(batchCards && batchCards.length))
    root.classList.toggle('is-revealing', tab === 'home' && !!(batchCards && batchCards.length))
    root.classList.remove('has-batch')
    root.classList.toggle('is-panel', tab !== 'home')
    root.replaceChildren(fx.layer, h('div', { class: 'dr-ref dr-home-chrome' }, hero, levelRow), center, h('footer', { class: 'dr-footer-stack' }, dock, subbar))
    syncViewport()

    let revealInfo = null
    if (tab === 'home') revealInfo = renderHomeCenter(center)
    else if (tab === 'market') renderMarketCenter(center)
    else if (tab === 'collection') renderCollectionCenter(center)
    else if (tab === 'trophies') renderTrophiesCenter(center)
    else if (tab === 'mine') renderMineCenter(center)
    else renderLeaderboardCenter(center)

    requestAnimationFrame(() => fitCardText(root))
    // 字体加载完成 / 入场动效结束后再量一次：第一次量的时候中文字体可能还没换好，
    // 卡面会在换字体后多出几像素，把最底下那行天赋挤到卡框外。
    window.setTimeout(() => { if (!left) fitCardText(root) }, 320)
    document.fonts?.ready.then(() => { if (!left) fitCardText(root) }).catch(() => {})
    if (revealInfo && revealPending) {
      revealPending = false
      const quick = batchIdx > 0
      if (revealInfo.tier >= 3) {
        root.classList.remove('is-shake'); void root.offsetWidth; root.classList.add('is-shake')
      }
      runCeremony(revealInfo.tier, { quick })
    }
  }

  render()
  if (queryCard && /^[a-f0-9]{16}$/.test(queryCard)) {
    inspectDrawCardDialog(queryCard, { api, h, toast })
  }
}
