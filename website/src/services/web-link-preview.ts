import {parse, type DefaultTreeAdapterTypes as Html} from 'parse5'
import {webPreviewLink,type WebPreviewLink} from '../../public/social-links.js'
import type {Env} from '../env'
import type {Preview} from './social-preview'
import {boundedBytes} from './social-x'
import {sniffBitmap} from './ext-proxy'

const MAX_HTML_BYTES = 256 * 1024
const MAX_JSON_LD_BYTES = 64 * 1024
const REDIRECTS = [301, 302, 303, 307, 308]
const entities: Record<string,string> = {amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' '}
const compact = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()
const truncate = (text: string, max: number) => {
  const points = [...text]
  return points.length <= max ? text : points.slice(0, max - 1).join('').trimEnd() + '…'
}
function excerpt(text: string, max: number) {
  const points = [...text]
  if (points.length <= max) return text
  const prefix = points.slice(0,max - 1).join('')
  const sentence = [...prefix.matchAll(/[。！？!?]|\.(?=\s)/gu)].at(-1)
  if (sentence && [...prefix.slice(0,sentence.index + 1)].length >= max * 0.6) return prefix.slice(0,sentence.index + 1)
  const endsMidWord = /[a-z\d]$/i.test(prefix) && /^[a-z\d]$/i.test(points[max - 1])
  const relaxed = endsMidWord ? prefix.replace(/\s+[a-z\d_-]+$/i,'') : prefix
  return ([...relaxed].length >= max * 0.86 ? relaxed : prefix).trimEnd() + '…'
}
export function previewText(raw: string, length: number) {
  return truncate(compact(raw.replace(/&(#(?:x[0-9a-f]+|\d+)|[a-z]+);/gi, (whole, part) => {
    const name = part.toLowerCase()
    if (name[0] !== '#') return entities[name] ?? whole
    const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' '
  })), length)
}

type Element = Html.Element
type Node = Html.ChildNode
const isElement = (n: Node): n is Element => 'tagName' in n
const attr = (element: Element, key: string) => element.attrs.find(a => a.name === key)?.value || ''
const rawText = (node: Element) => node.childNodes.map(n => 'value' in n ? n.value : '').join('')
const skip = new Set(['script', 'style', 'noscript', 'template', 'head', 'nav', 'footer', 'aside', 'form', 'button', 'svg', 'dialog', 'iframe'])
function visible(node: Element) {
  return !skip.has(node.tagName) && !node.attrs.some(a => a.name === 'hidden' || (a.name === 'aria-hidden' && a.value === 'true')) &&
    !/^(?:navigation|banner|complementary|contentinfo|dialog|search)$/.test(attr(node, 'role')) &&
    !/(?:^|[\s_-])(?:cookie|consent|breadcrumb|comments|related|sidebar|advertisement|share-tools|headerlink|anchor-link)(?:[\s_-]|$)/i.test(`${attr(node, 'id')} ${attr(node, 'class')}`)
}
function visibleText(element: Element) {
  const stack = [...element.childNodes].reverse(), text = []
  let size = 0
  while (stack.length && size < 3000) {
    const node = stack.pop()!
    if ('value' in node) { const chunk = node.value.slice(0,3000 - size); text.push(chunk); size += chunk.length }
    else if (isElement(node) && visible(node)) {
      if (node.tagName === 'br') text.push(' ')
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i])
    }
  }
  return compact(text.join(''))
}

const challenge = /^(?:just a moment|attention required|checking (?:your )?browser|verify (?:that )?you are human|access denied|request blocked|安全验证|访问验证|请完成验证|人机验证)(?:[.!…！。\s|—-]+|$)/i
const boilerplate = /^(?:welcome(?: to .+)?|home|log\s?in|sign in|register|enable javascript(?: to .+)?|please (?:enable javascript|sign in|log in)(?: to .+)?|cookie (?:policy|notice)|this (?:site|website) uses cookies|接受.*cookie|本网站.*cookie|首页|登录|注册|暂无简介|暂无描述|请登录(?:后.*)?)[.!…！。]?$/i
const textValue = (v: unknown) => typeof v === 'string' ? compact(v.slice(0, 3500)) : ''
const key = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const useful = (s: string, host: string) => !!s && !challenge.test(s) && !boilerplate.test(s) && key(s) !== key(host.replace(/^www\./, '')) && key(s) !== key(host)
function descriptionFor(s: string, title: string, host: string, siteName: string) {
  s = compact(s.replace(/<\/?(?:p|br|b|em|strong|div|span|a)(?:\s[^<>]*|\s*\/?)>/gi,' '))
  if (!useful(s, host)) return ''
  const k = key(s)
  if (k.length < 8 || k === key(title) || k === key(siteName)) return ''
  if (title && s.toLowerCase().startsWith(title.toLowerCase())) {
    const suffix = s.slice(title.length).replace(/^\s*(?:[|:：—–.。·-]+\s*)+/, '').trim()
    if (suffix !== s.slice(title.length).trim() && key(suffix).length >= 8) return suffix
  }
  return s
}

const schemas = /^(?:Article|NewsArticle|TechArticle|ScholarlyArticle|BlogPosting|DiscussionForumPosting|VideoObject|Product|SoftwareApplication|Recipe|WebPage|ItemPage|AboutPage)$/i
const fields = new Set(['og:title','og:description','og:site_name','og:image','og:image:url','og:image:secure_url',
  'twitter:title','twitter:description','twitter:image','twitter:image:src','description','application-name','article:published_time','datepublished'])
const record = (v: unknown): Record<string,unknown> | null => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string,unknown> : null
function structuredData(scripts: Element[]) {
  const nodes: {v: Record<string,unknown>; score: number}[] = []
  for (const script of scripts.slice(0, 8)) {
    const raw = rawText(script).trim()
    if (!raw || raw.length > MAX_JSON_LD_BYTES) continue
    try {
      const queue: {item: unknown; main: boolean}[] = [{item:JSON.parse(raw), main:false}]
      for (let i = 0; i < Math.min(80, queue.length); i++) {
        const {item, main} = queue[i]
        if (Array.isArray(item)) { for (const entry of item.slice(0, 24)) queue.push({item:entry, main}); continue }
        const v = record(item)
        if (!v) continue
        const types = [v['@type']].flat().map(t => typeof t === 'string' ? t.split(/[\/#]/).at(-1) || '' : '')
        if (types.some(t => schemas.test(t))) {
          const page = types.some(t => /^(?:WebPage|ItemPage|AboutPage)$/i.test(t))
          const score = (main ? 8 : 0) + (page ? 0 : 4) + (textValue(v.headline || v.name) ? 2 : 0) + (textValue(v.description) ? 1 : 0)
          nodes.push({v, score})
        }
        if (v.mainEntity) queue.push({item:v.mainEntity, main:true})
        if (v['@graph']) queue.push({item:v['@graph'], main})
      }
    } catch { /* A malformed JSON-LD block does not affect the other sources. */ }
  }
  return nodes.sort((a,b) => b.score - a.score).map(n => n.v)
}
function structuredImage(v: unknown) {
  for (const it of [v].flat().slice(0, 4)) {
    const obj = record(it), url = textValue(obj ? obj.contentUrl || obj.url : it)
    if (url) return url
  }
  return ''
}
const imageUrl = (raw: string, base: string) => {
  try {
    const link = webPreviewLink(new URL(raw, base).href)
    return link && !/\.svgz?$/i.test(new URL(link.url).pathname) ? link.url : null
  } catch { return null }
}
const publishedDate = (v: unknown) => {
  const s = textValue(v), date = /^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/.exec(s)?.[1]
  if (!date) return ''
  const t = new Date(date)
  return Number.isFinite(+t) && t.toISOString().slice(0, 10) === date ? date : ''
}

export const emptyLinkPreview = (link:WebPreviewLink):Preview => ({title:link.host,description:'',image:null,available:false})

export function parseWebLinkPreview(html: string, link: WebPreviewLink) {
  const document = parse(html)
  const root = document.childNodes.find((n): n is Element => isElement(n) && n.tagName === 'html')
  const head = root?.childNodes.find((n): n is Element => isElement(n) && n.tagName === 'head')
  const body = root?.childNodes.find((n): n is Element => isElement(n) && n.tagName === 'body')
  const meta = new Map<string,string>(), scripts: Element[] = [], headings: {s:string;main:boolean}[] = []
  const descriptionCandidates: {s:string;main:boolean}[] = []
  let htmlTitle = ''
  function scanMetadata(node: Element) {
    if (node.tagName === 'meta') {
      const field = (attr(node,'property') || attr(node,'name') || attr(node,'itemprop')).trim().toLowerCase()
      const content = textValue(attr(node,'content'))
      if (content && fields.has(field) && !meta.has(field)) meta.set(field,content)
    }
    if (node.tagName === 'script' && attr(node,'type').split(';')[0].trim().toLowerCase() === 'application/ld+json' && scripts.length < 8) scripts.push(node)
  }
  for (const n of head?.childNodes || []) if (isElement(n)) {
    scanMetadata(n)
    if (n.tagName === 'title' && !htmlTitle) htmlTitle = textValue(rawText(n))
  }
  // Crawl only the bounded document prefix. Prefer semantic content over surrounding boilerplate.
  const pending: {node: Node; main:boolean}[] = body ? [...body.childNodes].reverse().map(node => ({node,main:false})) : []
  while (pending.length) {
    const {node,main} = pending.pop()!
    if (!isElement(node)) continue
    if (node.tagName === 'script') scanMetadata(node)
    if (!visible(node) || (node.tagName === 'header' && !main)) continue
    const primary = main || node.tagName === 'main' || node.tagName === 'article' || attr(node,'role') === 'main'
    if (node.tagName === 'h1' && headings.length < 16) headings.push({s:visibleText(node),main:primary})
    if (node.tagName === 'p' && descriptionCandidates.length < 60) descriptionCandidates.push({s:visibleText(node),main:primary})
    for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push({node:node.childNodes[i],main:primary})
  }
  const get = (name: string) => meta.get(name) || ''
  if (challenge.test(htmlTitle) || challenge.test(get('og:title'))) return emptyLinkPreview(link)
  const structured = structuredData(scripts), entity = structured[0]
  const siteName = [get('og:site_name'), get('application-name'), textValue(record(entity?.publisher)?.name)]
    .find(s => useful(s, link.host)) || ''
  const h1 = [...headings.filter(h => h.main), ...headings.filter(h => !h.main)].map(h => h.s)
  const documentTitle = h1.find(s => s.length >= 8 && htmlTitle.startsWith(s) && /^\s+[—–|]\s/.test(htmlTitle.slice(s.length))) || htmlTitle
  const title = [get('og:title'), get('twitter:title'), textValue(entity?.headline || entity?.name), documentTitle, ...h1]
    .find(s => useful(s, link.host)) || ''
  const canonicalDescription = [get('og:description'), get('twitter:description'), textValue(entity?.description), get('description')]
    .map(s => descriptionFor(s,title,link.host,siteName)).find(Boolean) || ''
  const paragraphs = [...descriptionCandidates.filter(p => p.main), ...descriptionCandidates.filter(p => !p.main)]
  const fallback = paragraphs.map(p => descriptionFor(p.s,title,link.host,siteName))
    .find(s => key(s).length >= 22 && !/^(?:(?:subscribe|sign up|read more|click here|this (?:site|website) uses cookies)\b|免责声明|本文转载|未经许可|版权所有|订阅|点击查看)/i.test(s)) || ''
  const description = canonicalDescription || fallback
  if (!title && !description) return emptyLinkPreview(link)
  const image = [get('og:image:secure_url'), get('og:image'), get('og:image:url'), get('twitter:image'), get('twitter:image:src'), structuredImage(entity?.image), structuredImage(entity?.thumbnailUrl)]
    .filter(Boolean).map(s => imageUrl(s,link.url)).find(Boolean) || null
  const published = [get('article:published_time'), get('datepublished'), ...structured.slice(0, 3).map(v => v.datePublished)].map(publishedDate).find(Boolean)
  return {
    title:truncate(title,104) || link.host, description:excerpt(description,180), image, available:true,
    ...(siteName ? {siteName:truncate(siteName,40)} : {}), ...(published ? {published} : {}), host:link.host,
  }
}

function decoded(bytes: Uint8Array, contentType: string) {
  const first = new TextDecoder('windows-1252').decode(bytes.subarray(0, 4096))
  const header = /charset\s*=\s*["']?([\w.-]+)/i.exec(contentType)?.[1]
  const meta = /<meta\b[^>]*?\bcharset\s*=\s*["']?([\w.-]+)/i.exec(first)?.[1]
  const bom = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be'
    : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 'utf-8' : ''
  for (const charset of [bom,header,meta,'utf-8']) if (charset) {
    try { return new TextDecoder(charset).decode(bytes) } catch { /* Unsupported declaration. */ }
  }
  return ''
}

async function readHtml(response: Response, contentType: string, link: WebPreviewLink): Promise<Preview> {
  const reader = response.body?.getReader()
  if (!reader) return emptyLinkPreview(link)
  const bytes = new Uint8Array(MAX_HTML_BYTES)
  let size = 0, sampledHead = false, head: Preview | undefined
  const ascii = new TextDecoder('windows-1252')
  try {
    while (size < bytes.length) {
      const {value, done} = await reader.read()
      if (done) break
      if (!value?.length) continue
      const chunk = value.subarray(0, bytes.length - size), offset = size
      bytes.set(chunk,size); size += chunk.length
      if (!sampledHead && /<\/(?:head)\s*>/i.test(ascii.decode(bytes.subarray(Math.max(0,offset - 32),size)))) {
        sampledHead = true
        const text = decoded(bytes.subarray(0,size),contentType)
        const end = /<\/head\s*>/i.exec(text)
        if (end) {
          head = parseWebLinkPreview(text.slice(0,end.index + end[0].length), link)
          if (head.available && head.description && head.title !== link.host) return head
        }
      }
    }
  } catch { /* A stalled body can still have usable metadata in the prefix. */ }
  finally { void reader.cancel().catch(() => {}); reader.releaseLock() }
  return size ? parseWebLinkPreview(decoded(bytes.subarray(0,size),contentType),link) : head || emptyLinkPreview(link)
}

export const samePreviewHost = (a: string, b: string) => a.toLowerCase().replace(/\.$/,'').replace(/^www\./,'') === b.toLowerCase().replace(/\.$/,'').replace(/^www\./,'')
export async function fetchWebLinkPreview(link:WebPreviewLink, request:Env['PUBLIC_LINK_FETCH'], siteHost:string):Promise<Preview> {
  const empty = emptyLinkPreview(link)
  if (!request) return empty
  const signal = AbortSignal.timeout(5000)
  const seen = new Set<string>()
  let target = link
  try {
    for (let hop=0; hop<4; hop++) {
      if (samePreviewHost(target.host,siteHost) || seen.has(target.url)) return empty
      seen.add(target.url)
      const response = await request(target.url,signal)
      if (REDIRECTS.includes(response.status)) {
        const location = response.headers.get('location')
        await response.body?.cancel()
        const next = location ? webPreviewLink(new URL(location,target.url).href) : null
        if (!next) return empty
        target = next
        continue
      }
      const type = response.headers.get('content-type') || ''
      if (!response.ok || !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(type) ||
          ![null,'identity'].includes(response.headers.get('content-encoding'))) {
        await response.body?.cancel()
        return empty
      }
      return await readHtml(response,type,target)
    }
  } catch { /* Keep the original link usable when metadata is unavailable. */ }
  return empty
}

const MAX_COVER_BYTES = 768 * 1024
// Cover addresses come from the inspected page, never from a browser query parameter.
export async function fetchWebLinkCover(raw: string, request: Env['PUBLIC_LINK_FETCH'], siteHost: string) {
  if (!request) return null
  const signal = AbortSignal.timeout(4000), seen = new Set<string>()
  let target = webPreviewLink(raw)
  try {
    for (let hop = 0; target && hop < 4; hop++) {
      if (samePreviewHost(target.host,siteHost) || seen.has(target.url)) return null
      seen.add(target.url)
      const response = await request(target.url,signal,'image')
      if (REDIRECTS.includes(response.status)) {
        const location = response.headers.get('location')
        await response.body?.cancel()
        target = location ? webPreviewLink(new URL(location,target.url).href) : null
        continue
      }
      const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
      if (!response.ok || !['image/png','image/jpeg','image/webp'].includes(mime) ||
          ![null,'identity'].includes(response.headers.get('content-encoding')) ||
          Number(response.headers.get('content-length') || 0) > MAX_COVER_BYTES) {
        await response.body?.cancel()
        return null
      }
      const bytes = await boundedBytes(response,MAX_COVER_BYTES)
      return sniffBitmap(bytes) === mime ? {bytes,mime} : null
    }
  } catch { /* Fall back to the text-only card. */ }
  return null
}
