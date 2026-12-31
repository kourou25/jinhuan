// 前后端共用对象地址解析；普通主页、任意域名及红包地址不进入预览链路。
export function socialLink(input) {
  let u; try { u=new URL(input) } catch { return null }
  if(u.protocol!=='https:'||u.username||u.password||u.port||input.length>2048)return null
  const host=u.hostname,path=u.pathname
  let m,provider,id,url,short=false
  if(['x.com','www.x.com','twitter.com','www.twitter.com','mobile.twitter.com'].includes(host)&&(m=path.match(/^\/(?:[A-Za-z0-9_]{1,30}|i\/web)\/status\/(\d{5,25})(?:\/(?:photo|video)\/\d)?\/?$/))){provider='x';id=m[1];url=`https://x.com/i/web/status/${id}`}
  else if(['www.tiktok.com','tiktok.com'].includes(host)&&(m=path.match(/^\/@[\w.-]+\/(?:video|photo)\/(\d{5,25})\/?$/))){provider='tiktok';id=m[1];url='https://www.tiktok.com'+path.replace(/\/$/,'')}
  else if(['www.instagram.com','instagram.com','instagr.am'].includes(host)&&(m=path.match(/^\/(?:[A-Za-z0-9_.]{1,30}\/)?(p|reels?|tv)\/([A-Za-z0-9_-]{5,40})\/?$/))){provider='instagram';id=m[2];url=`https://www.instagram.com/${m[1]==='reels'?'reel':m[1]}/${id}/`}
  else if(['www.douyin.com','douyin.com','jingxuan.douyin.com','www.iesdouyin.com'].includes(host)&&(m=path.match(/^\/(?:m\/|share\/)?(?:video|note)\/(\d{5,25})\/?$/))){provider='douyin';id=m[1];url=u.origin+path}
  else if(host==='v.douyin.com'&&(m=path.match(/^\/([A-Za-z0-9_-]{4,40})\/?$/))){provider='douyin';id=m[1];url=u.origin+path;short=true}
  else if(['weibo.com','www.weibo.com'].includes(host)&&(m=path.match(/^\/\d{4,20}\/([A-Za-z0-9]{5,25})\/?$/))){provider='weibo';id=m[1];url='https://weibo.com'+path}
  else if(['weibo.com','www.weibo.com'].includes(host)&&(m=path.match(/^\/2\/detail\/(\d{5,25})\/?$/))){provider='weibo';id=m[1];url='https://weibo.com'+path}
  else if(['m.weibo.cn','m.weibo.com'].includes(host)&&(m=path.match(/^\/(?:detail|status)\/([A-Za-z0-9]{5,25})\/?$/))){provider='weibo';id=m[1];url=u.origin+path}
  else return null
  return {provider,id,url,short,label:({x:'X / Twitter',tiktok:'TikTok',instagram:'Instagram',douyin:'抖音',weibo:'微博'})[provider]}
}
export function socialLinks(text='') {
  const found=[],seen=new Set()
  for(const m of text.matchAll(/https:\/\/[^\s<>"'）)\]，。！？]+/g)){
    const link=socialLink(m[0]);if(!link||seen.has(link.url))continue
    seen.add(link.url);found.push(link);if(found.length===2)break
  }
  return found
}
export const canSocialPost = provider => ['x','douyin','weibo','instagram','tiktok'].includes(provider)
export const isOfficialEmbed = provider => provider==='instagram'||provider==='tiktok'

export function bilibiliLink(input) {
  let video
  try { video = new URL(input) } catch { return null }
  if (video.protocol !== 'https:' || video.username || video.password || video.port || input.length > 2048) return null

  if (video.hostname === 'b23.tv' && /^\/[A-Za-z0-9_-]{1,32}\/?$/.test(video.pathname)) {
    return { provider: 'bilibili', short: true, url: `https://b23.tv${video.pathname.replace(/\/$/, '')}`, playerUrl: null }
  }
  if (!['www.bilibili.com', 'm.bilibili.com', 'bilibili.com'].includes(video.hostname)) return null
  const id = video.pathname.match(/^\/video\/(?:BV([A-Za-z0-9]{10})|av([1-9]\d{0,19}))\/?$/)
  if (!id) return null

  const canonical = new URL(`https://www.bilibili.com/video/${id[1] ? 'BV' + id[1] : 'av' + id[2]}`)
  const params = new URLSearchParams({ autoplay: '0', poster: '1' })
  params.set(id[1] ? 'bvid' : 'aid', id[1] ? 'BV' + id[1] : id[2])
  const part = video.searchParams.get('p')
  if (part && /^[1-9]\d*$/.test(part) && part !== '1') {
    params.set('p', part)
    canonical.searchParams.set('p', part)
  }
  return { provider: 'bilibili', short: false, url: canonical.href, playerUrl: 'https://player.bilibili.com/player.html?' + params }
}

export function bilibiliLinks(text) {
  const links = new Map()
  for (const [address] of text.matchAll(/https:\/\/[^\s<>"'`）)\]】、，。；！？;]+/g)) {
    const link = bilibiliLink(address)
    if (link) links.set(link.url, link)
    if (links.size === 2) break
  }
  return [...links.values()]
}

// 寄存柜（drop.lafi.sh）的文件链接：聊天里显示成卡片，点开后在嵌入页里预览。
// 只认要登录才能看的 /f/；/s/ 公开链接按次计数，仍走普通链接摘要。
export const DROP_ORIGIN = 'https://drop.lafi.sh'
const DROP_HOST = new URL(DROP_ORIGIN).hostname
// /f/ 下的文件只允许主动打开。即使带有标点或图片后缀，也不自动抓取摘要或直链图。
export function isDropFilePath(url) {
  return url.hostname.replace(/\.$/, '') === DROP_HOST && url.pathname.startsWith('/f/')
}

export function dropLink(input) {
  let url
  try { url = new URL(input) } catch { return null }
  const id = url.origin === DROP_ORIGIN && !url.username && !url.password && input.length <= 2048 &&
    url.pathname.match(/^\/f\/([A-Za-z0-9_-]{4,64})\/?$/)
  return id ? { provider: 'drop', id: id[1], url: `${DROP_ORIGIN}/f/${id[1]}`, embedUrl: `${DROP_ORIGIN}/embed/${id[1]}` } : null
}

export function dropLinks(text) {
  const links = new Map()
  for (const [address] of text.matchAll(/https:\/\/[^\s<>"'`）)\]】、，。；！？;]+/g)) {
    const link = dropLink(address)
    if (link) links.set(link.id, link)
    if (links.size === 2) break
  }
  return [...links.values()]
}

export function webPreviewLink(input) {
  let url
  try { url = new URL(input) } catch { return null }
  if (isDropFilePath(url)) return null
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port || input.length > 2048 ||
      !url.hostname.includes('.') || !/[a-z]/i.test(url.hostname) || !/^[a-z0-9.-]+$/i.test(url.hostname)) return null
  url.hash = ''
  return { provider: 'web', url: url.href, host: url.hostname }
}

export const sameSiteHost = (a, b) => {
  const normalize = (host) => host.toLowerCase().replace(/\.$/, '').replace(/^www\./, '')
  return normalize(a) === normalize(b)
}

export function webPreviewLinks(text, siteHost = '') {
  const links = new Map()
  for (const [address] of text.matchAll(/https?:\/\/[^\s<>"'`）)\]】、，。；！？]+/g)) {
    if (socialLink(address) || bilibiliLink(address)) continue
    const link = webPreviewLink(address)
    if (link && !sameSiteHost(link.host, siteHost)) links.set(link.url, link)
    if (links.size === 2) break
  }
  return [...links.values()]
}

// 仅用于外站抓取的配文：保留正文，去掉话题标记和平台分享尾文。
export function socialCaption(text=''){
 return String(text).replace(/(?:复制此链接|复制链接，?打开抖音|打开抖音搜索)[\s\S]*$/,'')
  .replace(/(^|[\s，,。！？!?])#[\p{L}\p{N}_][\p{L}\p{N}_-]*#?/gu,'$1')
  .replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim()
}
// 标准分享口令整行隐藏；用户单独输入的评论保留。原文仍可从消息菜单复制。
export function socialMessageText(text=''){
 if(!socialLinks(text).length)return text
 return text.split('\n').filter(line=>!(/https:\/\/v\.douyin\.com\//.test(line)&&/复制此链接|打开抖音/.test(line))).map(line=>line.replace(/https:\/\/[^\s<>"'）)\]，。！？]+/g,url=>socialLink(url)?'':url)).join('\n').trim()
}
