// 「抽一下」群聊晒卡解析、序列化与聊天内嵌卡片渲染（风格同 novel-excerpt.js）
const HEAD = /^\[draw-card:v1:([a-f0-9]{16}):(N|R|SR|SSR|UR):([a-z]{2,16}):(\d{1,3})\]\n([^\n]{1,120})\n([^\n]{1,140})\n([^\n]{0,200})(?:\n([\s\S]{0,200}))?$/

export function parseDrawCard(body) {
  if (typeof body !== 'string' || body.length > 900) return null
  const m = HEAD.exec(body.trim())
  if (!m) return null
  const score = Number(m[4])
  if (!Number.isFinite(score) || score < 0 || score > 100) return null
  return {
    cardId: m[1],
    rarity: m[2],
    theme: m[3],
    score,
    headline: m[5],
    meta: m[6],
    talents: m[7],
    note: (m[8] || '').trim(),
  }
}

export function serializeDrawCard(card, note = '') {
  const clean = (s, max) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max)
  const headline = clean(card.form_label ? `${card.name} · ${card.form_label}` : card.name, 120)
  const meta = clean(`${card.theme_name || card.theme}${card.era ? ' · ' + card.era : ''}`, 140)
  const talents = clean((card.talents || []).map((t) => `[${t.rarity}]${t.name}`).join(' · '), 200) || '抽一下典藏'
  const extra = clean(note, 180)
  const out = `[draw-card:v1:${card.id}:${card.rarity}:${card.theme}:${Math.round(card.score)}]\n${headline}\n${meta}\n${talents}${extra ? '\n' + extra : ''}`
  if (!parseDrawCard(out)) throw Error('分享卡片格式无效')
  return out
}

export function drawChatCard(item, h, { onInspect } = {}) {
  if (!document.getElementById('draw-styles')) {
    const link = document.createElement('link')
    link.id = 'draw-styles'
    link.rel = 'stylesheet'
    link.href = '/draw.css?v=20261204g'
    document.head.append(link)
  }
  const href = `/draw?card=${item.cardId}`
  return h('article', { class: `dr-chat-card r-${item.rarity}`, 'data-theme': item.theme, 'aria-label': `抽一下卡牌 ${item.headline}` },
    h('div', { class: 'dr-chat-head' },
      h('span', { class: `dr-rbadge r-${item.rarity}` }, item.rarity),
      h('span', { class: 'dr-chat-kicker' }, '抽一下 · 晒卡'),
      h('span', { class: 'dr-chat-score' }, `${item.score} 分`)),
    h('strong', { class: 'dr-chat-name' }, item.headline),
    h('div', { class: 'dr-chat-meta' }, item.meta),
    item.talents && h('div', { class: 'dr-chat-talents' }, item.talents),
    item.note && h('p', { class: 'dr-chat-note' }, `「${item.note}」`),
    h('div', { class: 'dr-chat-foot' },
      onInspect
        ? h('button', { type: 'button', class: 'dr-chat-btn', onclick: () => onInspect(item.cardId) }, '查看 3D 卡面 ✦')
        : h('a', { class: 'dr-chat-btn', href, 'data-link': '' }, '查看 3D 卡面 ✦'),
      h('a', { class: 'dr-chat-go', href: '/draw', 'data-link': '' }, '去抽一下 ↗')))
}
