// `node scripts/test-web-link-preview.mjs` tests the parser and route with isolated fixtures.
// `--live` additionally samples public pages with the production HTTP connector.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath,pathToFileURL } from 'node:url'
import { webPreviewLink } from '../public/social-links.js'
import { fetchPublicHttp } from '../server/public-http.mjs'

const root = fileURLToPath(new URL('../',import.meta.url))
const {outputFiles:[bundle]} = await build({stdin:{contents:`
  export { default as worker } from './src/worker'
  export * from './src/services/web-link-preview'
  export { socialPreview } from './src/routes/social-preview'
`,resolveDir:root},bundle:true,platform:'node',format:'esm',write:false,
  banner:{js:`import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);`}})
const dir = await mkdtemp(join(tmpdir(),'link-preview-test-'))
const file = join(dir,'preview.mjs')
await writeFile(file,bundle.contents)
const {parseWebLinkPreview:parse,fetchWebLinkPreview:fetchPreview,fetchWebLinkCover:fetchCover,socialPreview} =
  await import(pathToFileURL(file).href).finally(()=>rm(dir,{recursive:true,force:true}))
const link = webPreviewLink('https://news.example/topics/story')
const html = (head='',body='') => `<html><head>${head}</head><body>${body}</body></html>`
const page = (markup, contentType='text/html; charset=utf-8') => new Response(markup,{headers:{'content-type':contentType}})

const metadata = html(`<title>站点首页</title><meta property="og:title" content="中文 &amp; A &gt; B"><meta property="og:description" content="中文 &amp; A &gt; B"><meta name="twitter:description" content="&lt;p&gt;取可用简介，而不是重复显示标题。&lt;/p&gt;"><meta property="og:site_name" content="示例新闻"><meta property="article:published_time" content="2026-11-01T10:00:00Z"><meta property="og:image" content="../cover.png">`)
assert.deepEqual(parse(metadata,link),{title:'中文 & A > B',description:'取可用简介，而不是重复显示标题。',image:'https://news.example/cover.png',available:true,siteName:'示例新闻',published:'2026-11-01',host:'news.example'})
const structured = html(`<title>简单页面</title><script type="application/ld+json">{"@graph":[{"@type":"Organization","name":"网站运营商"},{"@type":"WebPage","name":"站点标题","mainEntity":{"@type":"NewsArticle","headline":"新闻原始标题","description":"这段摘要来自新闻站明确提供的结构化文章数据。","datePublished":"2026-11-02","image":[{"contentUrl":"https://img.example/article.webp"}],"publisher":{"name":"新闻站"}}}]}</script>`)
assert.deepEqual(parse(structured,link),{title:'新闻原始标题',description:'这段摘要来自新闻站明确提供的结构化文章数据。',image:'https://img.example/article.webp',available:true,siteName:'新闻站',published:'2026-11-02',host:'news.example'})
const article = '<main><article><header><h1>从文章取得标题</h1></header><p>文章的第一段给读者足够的背景，说明了这个链接具体在讲什么，而且没有生成新内容。</p></article></main>'
const bare = html('',`<header><h1>网站导航</h1></header><div class="cookie-banner"><p>本网站使用 cookie 需要大量提示但与文章完全无关。</p></div><p>这是语义区域外的其他信息，长度足够但不是要读的内容。</p>${article}`)
assert.equal(parse(bare,link).title,'从文章取得标题')
assert.match(parse(bare,link).description,/^文章的第一段/)
assert.equal(parse(html('<title>Just a moment…</title>',article),link).available,false)
assert.equal(parse(html('<title>登录</title>','<form><p>请登录后查看正文。</p></form>'),link).available,false)
assert.equal(parse(html('<title>T</title><meta property="og:image" content="data:image/png,anything">'),link).image,null)
assert.equal(parse(html('<title>T</title><meta property="og:image" content="/asset.svg">'),link).image,null)
assert.equal(parse(html('<title>T</title><meta property="og:description" content="'+ '中文'.repeat(150) +'">'),link).description.length,180)

// GB18030/GBK pages can describe their encoding in HTML rather than in HTTP.
const gbk = Buffer.concat([Buffer.from('<meta charset="gb2312"><title>'),Buffer.from('d6d0cec4b1eacce2','hex'),Buffer.from('</title>')])
assert.equal((await fetchPreview(link,async()=>page(gbk,'text/html'),'own.example')).title,'中文标题')
const headChunk = `<head><title>Fast head</title><meta name="description" content="A useful description is available before the entire body."></head>`
let cancelled = false
const stream = new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(headChunk))},cancel(){cancelled=true}},{highWaterMark:0})
assert.equal((await fetchPreview(link,async()=>page(stream),'own.example')).title,'Fast head')
assert.equal(cancelled,true)
const textOnly = await fetchPreview(link,async()=>page(new ReadableStream({
  start(c){c.enqueue(new TextEncoder().encode('<title>Partial response</title>'));},
  pull(c){c.error(new Error('upstream closed'));},
})),'own.example')
assert.equal(textOnly.title,'Partial response')
let calls = 0
const redirected = await fetchPreview(link,async url=>{
  calls++; return url===link.url?new Response(null,{status:302,headers:{location:'https://articles.example/final'}}):page(bare)
},'own.example')
assert.equal(calls,2)
assert.equal(redirected.host,'articles.example')
assert.equal((await fetchPreview(link,async()=>page('not markup','application/pdf'),'own.example')).available,false)
assert.equal((await fetchPreview(link,async()=>new Response(null,{status:302,headers:{location:'http://www.own.example/secret'}}),'own.example')).available,false)
assert.equal((await fetchPreview(link,async()=>new Response(null,{status:302,headers:{location:link.url}}),'own.example')).available,false)
assert.equal((await fetchPreview(link,async()=>page(' '.repeat(256*1024)+article),'own.example')).available,false)

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZioAAAAASUVORK5CYII=','base64')
const bitmap = () => new Response(png,{headers:{'content-type':'image/png'}})
assert.equal((await fetchCover('https://img.example/a.png',async(href,signal,kind)=>{assert.equal(kind,'image');return bitmap()},'own.example')).mime,'image/png')
assert.equal(await fetchCover('https://img.example/a.png',async()=>new Response('<svg/>',{headers:{'content-type':'image/png'}}),'own.example'),null)
assert.equal(await fetchCover('https://img.example/a.png',async()=>new Response(png,{headers:{'content-type':'image/png','content-length':'800000'}}),'own.example'),null)
assert.equal(await fetchCover('https://img.example/a.png',async()=>new Response(Buffer.alloc(800000),{headers:{'content-type':'image/png'}}),'own.example'),null)

const { Hono } = await import('hono')
const app = new Hono()
app.onError((err,c)=> c.json({error:err.message},err.status||500))
app.use('*',async(c,next)=>{ c.set('user',{id:101}); await next() })
app.route('/',socialPreview)
const map = new Map(), scheduled = []
globalThis.caches = {default:{match:async k=>map.get(k.url)?.clone(),put:async(k,r)=>map.set(k.url,r.clone())}}
let eligible = true, message = link.url
const requests = []
const env = {
  DB:{prepare(sql){assert.match(sql,/FROM chat_messages/);return {bind(){return this},
    async first(){return eligible?{body:message}:null},
  }}},
  async PUBLIC_LINK_FETCH(url,signal,kind){requests.push([url,kind]);return kind==='image'?bitmap():page(metadata)},
}
const endpoint = 'https://own.example/api/chat/messages/987654/preview/link'
const call = (url=endpoint) => app.request(url,{},env,{waitUntil:p=>scheduled.push(p)})
let response = await call()
const json = await response.json()
assert.equal(response.status,200)
assert.equal(json.title,'中文 & A > B')
assert.equal(json.cover,'/api/chat/messages/987654/preview/link/cover?index=0')
assert.equal(json.image,undefined)
await Promise.all(scheduled)
response = await call(endpoint+'/cover?image=https%3A%2F%2Fnot-requested.example%2Fevil.png')
assert.equal(response.status,200)
assert.equal(response.headers.get('cache-control'),'no-store')
assert.equal(response.headers.get('x-content-type-options'),'nosniff')
assert.deepEqual(requests,[ [link.url,undefined], ['https://news.example/cover.png','image'] ])
await Promise.all(scheduled)
assert.equal((await call(endpoint+'/cover')).status,200)
assert.equal(requests.length,2)
eligible=false
assert.equal((await call(endpoint+'/cover')).status,404)
assert.equal(requests.length,2)
eligible=true
message='https://own.example/m/42 https://www.own.example/img/private.png'
assert.equal((await call()).status,400)
assert.equal((await call(endpoint+'/cover')).status,404)
assert.equal(requests.length,2)
message=`${message} ${link.url} https://other.example/news`
assert.equal((await (await call()).json()).cover,'/api/chat/messages/987654/preview/link/cover?index=0')
assert.equal((await (await call(endpoint+'?index=1')).json()).cover,'/api/chat/messages/987654/preview/link/cover?index=1')
assert.deepEqual(requests.at(-1),['https://other.example/news',undefined])
console.log('Link fixtures passed: metadata, structured data, visible text, legacy encoding, bounds, redirect, media and message permission checks.')

if (process.argv.includes('--live')) {
  const urls = [
    'https://www.rfc-editor.org/rfc/rfc9110.html',
    'https://www.kernel.org/doc/html/latest/process/submitting-patches.html',
    'https://github.com/kourou25/jinhuan',
    'https://ogp.me/',
    'https://www.w3.org/TR/2020/REC-json-ld11-20200716/',
  ]
  await Promise.all(urls.map(async url=>{
    const result = await fetchPreview(webPreviewLink(url),(href,signal)=>fetchPublicHttp(href,{signal,headers:{
      Accept:'text/html,application/xhtml+xml','Accept-Encoding':'identity','User-Agent':'JinhuanLinkPreview/1.0',
    }}),'own.example')
    console.log(JSON.stringify({url,title:result.title,description:result.description,site:result.siteName,published:result.published,cover:!!result.image,available:result.available}))
  }))
}
