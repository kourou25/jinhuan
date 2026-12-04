const origin = location.hostname === 'cc.52dmeme.com' ? 'https://52dmeme.com' : ''
const KINDS = ['bubble', 'title', 'badge', 'reply', 'frame']
const SKIN_SELECTOR = KINDS.map(kind => `.cskin-${kind}`).join(', ')
const NAME_SELECTOR = '[data-community-name], [data-community-badge-name]'
const HIDDEN_SELECTOR = '[hidden], details:not([open]) > :not(summary), dialog:not([open]), .cm-chat-column[inert]'
const RETRY_DELAY = 5000
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{2,47}$/.test(id)
const validHash = hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash)
let entries = [], loading = null, loadedAt = 0
let retryAfter = 0
let catalog = { source: '', entries: [], archived: [] }
let publishedParts = new Map()
const installedStyles = new WeakMap()
const siteDocuments = new Map()

export function communityClass(id, kind) {
  return validId(id) && KINDS.includes(kind) ? ` cskin-${kind} cskin-${kind}-${id}` : ''
}
export function communityName(id) { return entries.find(x => x.id === id)?.name || (id === 'aurora-preset' ? '极光流转' : '社区装扮') }
export function communityEntries() { return entries }
export function communitySkinCatalog() { return catalog }

function imageRule(selector, kind, part) {
  const url = `${origin}/api/community-skins/image/${part.sha256}`
  // 外扩 18%，头像框的装饰层不挡点击。
  if (kind === 'frame') return `${selector}::after{content:"";position:absolute;inset:-18%;background:url("${url}") center/contain no-repeat;pointer-events:none;z-index:1}`
  if (kind === 'badge') return `${selector}{display:inline-block;vertical-align:middle;width:24px;height:24px;background:url("${url}") center/contain no-repeat}`
  const { width, height } = part
  const fallback = Number.isSafeInteger(width) && Number.isSafeInteger(height)
    ? Math.max(0, Math.min(6, Math.floor((width - 1) / 2), Math.floor((height - 1) / 2))) : 0
  const slice = Array.isArray(part.slice) && part.slice.length === 4 && part.slice.every(x => Number.isInteger(x) && x >= 0 && x <= 64)
    ? part.slice : [fallback, fallback, fallback, fallback]
  return `${selector}{border:6px solid transparent!important;border-image-source:url("${url}")!important;border-image-slice:${slice.join(' ')}!important;border-image-width:6px!important;border-image-repeat:stretch!important}`
}

function skinParts(skins) {
  const parts = new Map()
  for (const skin of skins) {
    if (!validId(skin.id)) continue
    for (const [kind, part] of Object.entries(skin.components || {})) {
      if (!KINDS.includes(kind) || !validHash(part?.sha256)) continue
      const cls = `cskin-${kind}-${skin.id}`
      const cssOnly = part.type === 'text/css'
      const cssHash = cssOnly ? part.sha256 : part.style?.sha256
      const css = validHash(cssHash) ? `${origin}/api/community-skins/css/${skin.id}/${kind}/${cssHash}` : ''
      parts.set(cls, { css, rule: cssOnly ? '' : imageRule(`.${cls}`, kind, part) })
    }
  }
  return parts
}

const samePart = (a, b) => a?.css === b?.css && a?.rule === b?.rule

function updateStyles(doc, changes, retryFailed = false) {
  if (!changes.size) return
  let state = installedStyles.get(doc)
  if (!state) {
    const style = doc.createElement('style')
    style.id = 'community-skins-style'
    doc.head.append(style)
    state = { style, parts: new Map() }
    installedStyles.set(doc, state)
  }
  let rulesChanged = false
  const links = []
  for (const [cls, next] of changes) {
    const previous = state.parts.get(cls)
    const failed = previous?.retryAt
    if (samePart(previous, next) && (!failed || (!retryFailed && Date.now() < failed))) continue
    let link = previous?.link
    if (previous?.css !== next?.css || failed) {
      link?.remove()
      link = null
      if (next?.css) {
        link = doc.createElement('link')
        link.rel = 'stylesheet'
        link.href = next.css
        link.setAttribute('data-community-css', '')
        link.addEventListener('error', () => {
          const installed = state.parts.get(cls)
          if (installed?.link !== link) return
          link.remove()
          installed.link = null
          installed.retryAt = Date.now() + RETRY_DELAY
        }, { once: true })
        links.push(link)
      }
    }
    if ((previous?.rule || '') !== (next?.rule || '')) rulesChanged = true
    if (next) state.parts.set(cls, { ...next, link })
    else state.parts.delete(cls)
  }
  if (rulesChanged) state.style.textContent = [...state.parts.values()].map(part => part.rule).filter(Boolean).join('\n')
  if (links.length) doc.head.append(...links)
}

// 工坊预览独立安装所选套装。再次调用时移除上一个套装的规则和链接。
export function installCommunitySkinStyles(doc, skins) {
  const parts = skinParts(skins)
  for (const cls of installedStyles.get(doc)?.parts.keys() || []) {
    if (!parts.has(cls)) parts.set(cls, null)
  }
  updateStyles(doc, parts, true)
}

// 主站和小窗只检查新增或刚显示的子树，以及原地更换装扮类名的元素。
export function observeCommunitySkinDocument(doc) {
  const existing = siteDocuments.get(doc)
  if (existing) return existing.stop
  const selector = `${SKIN_SELECTOR}, ${NAME_SELECTOR}`
  function apply(elements, refresh = false, retryFailed = false) {
    const needed = new Map()
    let catalogNeeded = false
    for (const el of elements) {
      if (!el.isConnected || el.ownerDocument !== doc) continue
      if (el.hasAttribute('data-community-name')) {
        const name = communityName(el.getAttribute('data-community-name'))
        if (el.textContent !== name) el.textContent = name
      }
      if (el.hasAttribute('data-community-badge-name')) {
        const name = communityName(el.getAttribute('data-community-badge-name'))
        if (el.title !== name) el.title = name
      }
      if (!el.matches(SKIN_SELECTOR) || el.closest(HIDDEN_SELECTOR)) continue
      if (!loadedAt && !KINDS.some(kind => el.classList.contains(`cskin-${kind}-draft-preview`))) catalogNeeded = true
      for (const cls of el.classList) {
        const part = publishedParts.get(cls)
        if (part) needed.set(cls, part)
      }
    }
    if (refresh) {
      for (const [cls, installed] of installedStyles.get(doc)?.parts || []) {
        if (!needed.has(cls) && !samePart(installed, publishedParts.get(cls))) needed.set(cls, null)
      }
    }
    updateStyles(doc, needed, retryFailed)
    if (catalogNeeded && !loading && Date.now() >= retryAfter) {
      void loadCommunitySkins().catch(() => { retryAfter = Date.now() + RETRY_DELAY })
    }
  }
  function collect(root, elements) {
    if (root.nodeType !== 1 || !root.isConnected || root.ownerDocument !== doc) return
    if (root.matches(selector)) elements.add(root)
    for (const el of root.querySelectorAll(selector)) elements.add(el)
  }
  const observer = new doc.defaultView.MutationObserver(records => {
    const elements = new Set()
    for (const record of records) {
      if (record.type === 'childList') {
        for (const node of record.addedNodes) collect(node, elements)
      } else if (record.attributeName === 'class') {
        if (record.target.matches(selector)) elements.add(record.target)
      } else if (record.attributeName === 'open' ? record.target.hasAttribute('open') : !record.target.hasAttribute(record.attributeName)) {
        collect(record.target, elements)
      }
    }
    apply(elements)
  })
  observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'inert'] })
  const refresh = (retryFailed = false) => {
    const elements = new Set()
    collect(doc.body, elements)
    apply(elements, true, retryFailed)
  }
  const stop = () => {
    if (siteDocuments.get(doc)?.stop !== stop) return
    observer.disconnect()
    siteDocuments.delete(doc)
  }
  siteDocuments.set(doc, { refresh, stop })
  refresh()
  return stop
}

export function loadCommunitySkins(force = false) {
  if (!force && Date.now() - loadedAt < 60000) return Promise.resolve(entries)
  if (loading) return loading
  loading = fetch(origin + '/api/community-skins', { credentials: 'omit', cache: force ? 'reload' : 'default', signal: AbortSignal.timeout(7000) }).then(r => {
    if (!r.ok) throw Error('社区装扮暂时不可用')
    return r.json()
  }).then(data => {
    if (!Array.isArray(data.entries) || data.entries.length > 200 || data.archived !== undefined && !Array.isArray(data.archived)) throw Error('社区装扮目录无效')
    const active = data.entries.filter(x => validId(x?.id) && typeof x.name === 'string')
    const archived = (data.archived || []).filter(x => validId(x?.id) && typeof x.name === 'string' && x.components?.bubble)
    const source = typeof data.source === 'string' && /^[a-f0-9]{40}$/.test(data.source) ? data.source : ''
    catalog = { source, entries: active, archived }
    entries = [...active]
    for (const old of archived) {
      const index = entries.findIndex(x => x.id === old.id)
      if (index === -1) entries.push({ ...old, archived: true })
      else if (!entries[index].components?.bubble) {
        const current = entries[index]
        entries[index] = { ...current, components: { ...current.components, bubble: old.components.bubble } }
      }
    }
    publishedParts = skinParts(entries)
    loadedAt = Date.now()
    for (const state of siteDocuments.values()) state.refresh(force)
    return entries
  }).finally(() => { loading = null })
  return loading
}

void loadCommunitySkins().catch(() => {
  // 冷开目录失败时，只在页面已经有需要装扮的内容时重试。
  for (const state of siteDocuments.values()) state.refresh()
})
observeCommunitySkinDocument(document)
