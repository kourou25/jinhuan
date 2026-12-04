import fs from 'node:fs'
import postcss from 'postcss'

const SRC = '/Users/Zhuanz/Documents/learn/jinhuan-chatroom/100bcards-ref/style.css'
const OUT = '/Users/Zhuanz/Documents/learn/jinhuan-chatroom/jinhuan/website/public/draw-ref.css'
const ROOT = '.dr-ref'

const CLASS_MAP = {
  // result + card
  result: 'dr-result',
  'result-bar': 'dr-result-bar',
  'result-progress': 'dr-result-progress',
  back: 'dr-pill-back',
  favorite: 'dr-pill-heart',
  'card-stage': 'dr-card-stage',
  'card-stack': 'dr-card-stack',
  pool: 'dr-pool',
  aura: 'dr-aura',
  card: 'dr-card',
  'card-body': 'dr-card-body',
  'card-inner': 'dr-card-inner',
  'card-back': 'dr-card-back',
  edge: 'dr-card-edge',
  'foil-skin': 'dr-foil-skin',
  twinkles: 'dr-twinkles',
  'ur-motes': 'dr-ur-motes',
  portrait: 'dr-portrait',
  'portrait-meta': 'dr-portrait-meta',
  'portrait-flags': 'dr-portrait-flags',
  serial: 'dr-serial',
  record: 'dr-record',
  'record-content': 'dr-record-content',
  'name-row': 'dr-name-row',
  'name-grade': 'dr-name-grade',
  rarity: 'dr-name-grade',
  'card-score': 'dr-card-score',
  origin: 'dr-origin',
  life: 'dr-life',
  'life-line': 'dr-life-line',
  wish: 'dr-wish',
  radar: 'dr-radar',
  'radar-label': 'dr-radar-label',
  'radar-readout': 'dr-radar-readout',
  'radar-grid': 'dr-radar-grid',
  'radar-axis': 'dr-radar-axis',
  'radar-shape': 'dr-radar-shape',
  'radar-dot': 'dr-radar-dot',
  'tags-heading': 'dr-tags-heading',
  'tag-row': 'dr-tag-row',
  'ability-tag': 'dr-ability-tag',
  'ability-more': 'dr-ability-more',
  'cta-row': 'dr-card-acts',
  primary: 'dr-cta',
  // rarity modifier classes
  N: 'r-N', R: 'r-R', SR: 'r-SR', SSR: 'r-SSR', UR: 'r-UR',
  // home stage
  intro: 'dr-hero',
  tagline: 'dr-hero-sub',
  rule: 'dr-rule',
  stage: 'dr-stage',
  'pack-wrap': 'dr-pack-wrap',
  'pack-shadow': 'dr-pack-shadow',
  pouch: 'dr-pouch',
  'tray-wrap': 'dr-tray-wrap',
  'tray-shell': 'dr-tray-shell',
  tray: 'dr-tray',
  'tray-pack': 'dr-tray-pack',
  'tray-count': 'dr-tray-count',
  'tray-art': 'dr-tray-art',
  'level-row': 'dr-level-row',
  'level-num': 'dr-lv-num',
  'level-info': 'dr-info-i',
  'level-bar': 'dr-segs',
  'level-chest': 'dr-chest-ic',
  'chest-badge': 'dr-chest-badge',
  binder: 'dr-binder',
  'binder-list': 'dr-binder-list',
  'binder-card': 'dr-binder-card',
  'binder-open': 'dr-binder-open',
  'binder-meta': 'dr-binder-meta',
  'binder-controls': 'dr-binder-controls',
  'binder-tabs': 'dr-binder-tabs',
  'binder-sort': 'dr-binder-sort',
  'binder-count': 'dr-binder-count',
  'binder-favorite': 'dr-binder-fav',
  'tier-filter': 'dr-tier-filter',
  'rarity-frame': 'dr-rarity-frame',
  pager: 'dr-pager',
  empty: 'dr-empty',
  thumb: 'dr-thumb',
  'home-entries': 'dr-dock',
  entry: 'dr-dock-btn',
  counter: 'dr-sub-stat',
}

const RARITY = { N: 'r-N', R: 'r-R', SR: 'r-SR', SSR: 'r-SSR', UR: 'r-UR' }

function mapClasses(sel) {
  return sel.replace(/\.([A-Za-z_][\w-]*)/g, (m, name) => {
    if (name in CLASS_MAP) return '.' + CLASS_MAP[name]
    return m
  })
}

function scopeSel(sel) {
  return sel.split(',').map((raw) => {
    let s = raw.trim()
    if (!s) return s
    if (s === ':root') return ROOT
    if (s === 'html' || s === 'body') return null
    if (s.startsWith('html.') || s.startsWith('body.')) return null
    if (s.startsWith('html[') || s.startsWith('body[')) return null
    if (s === 'html:before' || s === 'body:before' || s === 'html::before' || s === 'body::before') return null
    if (s === 'html:after' || s === 'body:after' || s === 'html::after' || s === 'body::after') return null
    s = mapClasses(s)
    if (s === '*') return `${ROOT} *`
    if (s.startsWith(ROOT)) return s
    return `${ROOT} ${s}`
  }).filter(Boolean).join(',')
}

let css = fs.readFileSync(SRC, 'utf8')
css = css.replace(/^\s*<style>\s*/i, '').replace(/<\/style>\s*$/i, '')

const root = postcss.parse(css)
const hoisted = []
const body = postcss.root()
let fontFace = 0

function walk(container, target) {
  container.each((node) => {
    if (node.type === 'atrule') {
      const name = node.name.toLowerCase()
      if (name === 'font-face') {
        fontFace += 1
        node.walkDecls(/^src$/, (d) => {
          const w = fontFace === 1 ? 400 : 750
          d.value = d.value.replace(/url\(FONT\)/i, `url(/draw-ref/archive-${w}.woff)`)
        })
        hoisted.push(node)
        return
      }
      if (name === 'keyframes' || name === 'property') {
        hoisted.push(node)
        return
      }
      if (name === 'media' || name === 'supports') {
        const copy = node.clone({ nodes: [] })
        walk(node, copy)
        target.append(copy)
        return
      }
      hoisted.push(node)
      return
    }
    if (node.type === 'rule') {
      const sels = scopeSel(node.selector)
      if (!sels) return
      target.append(node.clone({ selector: sels }))
    }
  })
  return target
}

const vars = []
root.walkRules((rule) => {
  if (rule.selector.trim() === ':root') {
    rule.walkDecls((d) => vars.push(d.clone()))
    rule.remove()
  }
})

walk(root, body)

const out = postcss.root()
out.append(postcss.comment({ text: 'AUTO-GENERATED from 100bcards-ref/style.css by scripts/build-draw-ref-css.mjs (scope: .dr-ref per-view wrapper). Do not hand-edit.' }))
if (vars.length) out.append(postcss.rule({ selector: ROOT, nodes: vars }))
for (const n of hoisted) out.append(n)
out.append(...body.nodes)

fs.writeFileSync(OUT, out.toString())
console.log('wrote', OUT, out.toString().length, 'bytes; vars', vars.length, 'fonts', fontFace)
