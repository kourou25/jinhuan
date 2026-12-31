import {Hono} from 'hono'
import type {Ctx,C} from '../types'
import {needUser} from '../services/auth'
import {anonHistorySql,CHAT_READ_FLOOR,CHAT_READ_SINCE} from '../services/chat-access'
import {fail} from '../lib/http'
import {bilibiliLinks,dropLinks,socialLinks,socialCaption,webPreviewLinks,type WebPreviewLink} from '../../public/social-links.js'
import {fetchPreview} from '../services/social-preview'
import {fetchXMedia} from '../services/social-x'
import {douyinMediaUrl} from '../services/social-douyin'
import {weiboMediaUrl} from '../services/social-weibo'
import {instagramMediaUrl} from '../services/social-instagram'
import {fetchSocialVideo,SocialVideoError} from '../services/social-video'
import {postShareLink} from '../services/social-post'
import {fetchWebLinkCover,fetchWebLinkPreview} from '../services/web-link-preview'
import {EXT_SAFE_HEADERS} from '../services/ext-proxy'
import {dropViewToken} from '../services/drop-view'
const failedMedia=new Map<string,number>()
export async function socialMediaResponse(c:C,url:string,kind:'image'|'video',provider='x',alternates:string[]=[]){
 const allowed=provider==='douyin'?douyinMediaUrl:provider==='weibo'?weiboMediaUrl:provider==='instagram'?instagramMediaUrl:undefined
 const all=[...new Set([url,...alternates])]
 if(provider==='douyin'&&kind==='video')all.sort((a,b)=>Number(new URL(a).hostname.endsWith('.amemv.com'))-Number(new URL(b).hostname.endsWith('.amemv.com')))
 const at=Date.now()
 all.sort((a,b)=>Number((failedMedia.get(a)||0)>at)-Number((failedMedia.get(b)||0)>at))
 const candidates=all.slice(0,3),deadline=Date.now()+15000
 for(const candidate of candidates){
  try{
   const timeout=Math.max(1,Math.min(candidates.length>1?6000:15000,deadline-Date.now()))
   if(kind==='video'){const result=await fetchSocialVideo(candidate,{range:c.req.header('Range'),ifRange:c.req.header('If-Range'),allowed,headerTimeoutMs:timeout});failedMedia.delete(candidate);return result}
   const key=new Request(new URL('/__social_media_v1?url='+encodeURIComponent(candidate),c.req.url)),cache=caches.default
   let result=await cache.match(key)
   if(!result){const media=await fetchXMedia(candidate,kind,fetch,allowed,timeout);result=new Response(media.bytes,{headers:{'Content-Type':media.mime,'Cache-Control':'public, max-age=3600','X-Content-Type-Options':'nosniff'}});c.executionCtx.waitUntil(cache.put(key,result.clone()))}
   const headers=new Headers(result.headers);headers.set('Cache-Control','private, max-age=300');headers.set('X-Content-Type-Options','nosniff')
   failedMedia.delete(candidate)
   return new Response(result.body,{headers})
  }catch(error){
   if(error instanceof SocialVideoError&&error.code==='range')fail(416,'视频分段请求无效，请重新播放')
   if(failedMedia.size>=512&&!failedMedia.has(candidate))failedMedia.delete(failedMedia.keys().next().value!)
   failedMedia.set(candidate,Date.now()+60000)
   console.warn('social_media_upstream',{provider,kind,host:new URL(candidate).hostname,reason:error instanceof SocialVideoError?error.code:error instanceof Error&&/^media_response_\d+$/.test(error.message)?error.message:error instanceof Error?error.name:'unknown',status:error instanceof SocialVideoError?error.upstreamStatus:undefined})
   if(Date.now()>=deadline)break
  }
 }
 fail(503,kind==='video'?'原站视频暂不可读取，请稍后重试':'原站媒体暂不可用，请重试')
}
const limits=new Map<number,{at:number;n:number}>()
const pending=new Map<string,Promise<Awaited<ReturnType<typeof fetchPreview>>>>()
const coverLimits=new Map<number,{at:number;n:number}>()
const pendingCovers=new Map<string,ReturnType<typeof fetchWebLinkCover>>()
const takePreviewQuota=(limits:Map<number,{at:number;n:number}>, id:number)=>{
 const t=Date.now(),last=limits.get(id),limit=last&&t-last.at<60000?last:{at:t,n:0}
 if(limit.n>=40)fail(429,'预览请求较多，请稍后再试')
 if(limits.size>=2000&&!limits.has(id))limits.delete(limits.keys().next().value!)
 limit.n++;limits.set(id,limit)
}
export const socialPreview=new Hono<Ctx>()
async function sourceMessage(c:C,drop=false){
 const u=needUser(c),id=Number(c.req.param('id')),index=Number(c.req.query('index')||0)
 if(!Number.isSafeInteger(id)||id<=0||!Number.isInteger(index)||index<0||index>1)fail(400,'预览来源无效')
 const row=await c.env.DB.prepare(`SELECT m.body FROM chat_messages m JOIN chat_members cm ON cm.group_id=m.group_id AND cm.user_id=?
  WHERE m.id=? AND m.deleted=0 AND (m.redpack_id IS NULL) AND m.created_at>=${CHAT_READ_SINCE} AND m.id>=${CHAT_READ_FLOOR}
  AND ${anonHistorySql(c)}
  ${drop?`AND m.system_kind IS NULL AND NOT EXISTS(SELECT 1 FROM chat_group_policy p WHERE p.group_id=m.group_id AND p.kind='abyss')`:''}
  AND NOT EXISTS(SELECT 1 FROM chat_bans b WHERE b.group_id=m.group_id AND b.user_id=cm.user_id)`).bind(u.id,id).first<{body:string}>()
 if(!row)fail(404,'来源消息已不可查看')
 return {u,body:row!.body,index}
}
async function source(c:C){
 const {u,body,index}=await sourceMessage(c)
 const link=socialLinks(body)[index]
 if(!link||!['x','douyin','weibo','instagram'].includes(link.provider))fail(400,'该链接不使用分享页预览')
 return {u,link}
}
export async function cachedSocialPreview(c:C,u:{id:number},link:Parameters<typeof fetchPreview>[0]|WebPreviewLink){
 c.header('Cache-Control','no-store')
 const prefix=link.provider==='web'?'/__web_link_preview_v2?url=':'/__social_preview_v6?url='
 const key=new Request(new URL(prefix+encodeURIComponent(link.url),c.req.url)),cache=caches.default
 const hit=await cache.match(key);if(hit)return await hit.json<Awaited<ReturnType<typeof fetchPreview>>>()
 takePreviewQuota(limits,u.id)
 let work=pending.get(link.url)
 if(!work){if(pending.size>=60)fail(429,'预览忙碌，请稍后再试');work=link.provider==='web'
   ? fetchWebLinkPreview(link,c.env.PUBLIC_LINK_FETCH,new URL(c.req.url).hostname) : fetchPreview(link)
  pending.set(link.url,work);work.finally(()=>pending.delete(link.url))}
 const data=await work
 c.executionCtx.waitUntil(cache.put(key,Response.json(data,{headers:{'Cache-Control':'public, max-age='+(data.available?(['douyin','instagram'].includes(link.provider)?300:1800):(data as {reason?:string}).reason==='login'?1800:30)}})))
 return data
}
socialPreview.get('/api/chat/messages/:id/preview',async c=>{
 const {u,link}=await source(c);return c.json(await cachedSocialPreview(c,u,link))
})
socialPreview.get('/api/chat/messages/:id/preview/bilibili',async c=>{
 const {u,body,index}=await sourceMessage(c)
 const link=bilibiliLinks(body)[index]
 if(!link?.short)fail(400,'该消息没有可解析的 B 站短链')
 return c.json(await cachedSocialPreview(c,u,link))
})
// 寄存柜文件的查看凭证：来源消息看得到才签，只能打开消息里的那个文件，几分钟后失效。
const dropLimits=new Map<number,{at:number;n:number}>()
socialPreview.get('/api/chat/messages/:id/preview/drop',async c=>{
 c.header('Cache-Control','no-store')
 const {u,body,index}=await sourceMessage(c,true)
 const file=c.req.query('file')
 if(!file)fail(400,'请选择寄存柜文件')
 const link=dropLinks(body)[index]
 if(!link)fail(400,'该消息没有寄存柜文件')
 if(file!==link.id)fail(409,'寄存柜文件已变化，请刷新消息')
 // 点开前只核对可见性。嵌入页请求凭证时，再从当前正文核对文件和权限。
 if(c.req.query('check')==='1')return c.json({file:link.id})
 takePreviewQuota(dropLimits,u.id)
 const token=await dropViewToken(c.env,{issuer:c.env.OAUTH_ISSUER||new URL(c.req.url).origin,uid:u.id,file:link!.id})
 if(!token)fail(503,'寄存柜预览暂不可用')
 return c.json({token,file:link!.id})
})
async function webLinkSource(c:C){
 const {u,body,index}=await sourceMessage(c)
 const siteHost=new URL(c.req.url).hostname
 const link=webPreviewLinks(body,siteHost)[index]
 return {u,link,index,siteHost}
}
socialPreview.get('/api/chat/messages/:id/preview/link',async c=>{
 const {u,link,index}=await webLinkSource(c)
 if(!link)fail(400,'该消息没有可预览的站外链接')
 const {title,description,available,siteName,published,host,image}=await cachedSocialPreview(c,u,link)
 return c.json({title,description,available,siteName,published,host,
  cover: image ? `/api/chat/messages/${c.req.param('id')}/preview/link/cover?index=${index}` : undefined})
})
socialPreview.get('/api/chat/messages/:id/preview/link/cover',async c=>{
 const {u,link,siteHost}=await webLinkSource(c)
 if(!link)return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})
 const {image}=await cachedSocialPreview(c,u,link)
 if(!image)return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})
 const key=new Request(new URL('/__web_link_cover_v1?url='+encodeURIComponent(image),c.req.url))
 const cache=caches.default
 let result=await cache.match(key)
 if(!result){
  takePreviewQuota(coverLimits,u.id)
  let work=pendingCovers.get(image)
  if(!work){
   if(pendingCovers.size>=20)fail(429,'预览忙碌，请稍后再试')
   work=fetchWebLinkCover(image,c.env.PUBLIC_LINK_FETCH,siteHost).finally(()=>pendingCovers.delete(image))
   pendingCovers.set(image,work)
  }
  const cover=await work
  result=cover?new Response(cover.bytes,{headers:{...EXT_SAFE_HEADERS,'Content-Type':cover.mime,'Cache-Control':'public, max-age=1800'}})
    :new Response(null,{status:404,headers:{'Cache-Control':'public, max-age=60'}})
  c.executionCtx.waitUntil(cache.put(key,result.clone()))
 }
 const headers=new Headers(result.headers)
 headers.set('Cache-Control','no-store')
 return new Response(result.body,{status:result.status,headers})
})
socialPreview.get('/api/social/preview',async c=>{
 const u=needUser(c),link=postShareLink(c.req.query('share'))
 const data=await cachedSocialPreview(c,u,link)
 return c.json({available:data.available,reason:(data as {reason?:string}).reason,description:socialCaption(data.description),embed:data.embed,sensitive:!!data.sensitive,media:data.media?.map((it,i)=>({kind:it.kind,url:`/api/social/preview/media/${i}?share=${encodeURIComponent(link.url)}`,poster:it.poster?`/api/social/preview/media/${i}?poster=1&share=${encodeURIComponent(link.url)}`:undefined}))||[]})
})
socialPreview.get('/api/social/preview/media/:media',async c=>{
 const u=needUser(c),link=postShareLink(c.req.query('share')),idx=Number(c.req.param('media'))
 if(!Number.isInteger(idx)||idx<0||idx>11)fail(400,'媒体无效')
 const data=await cachedSocialPreview(c,u,link),item=data.media?.[idx],poster=c.req.query('poster')==='1'
 const url=poster?item?.poster:item?.url
 if(!url)fail(404,'媒体暂不可用')
 return socialMediaResponse(c,url!,poster?'image':item!.kind,link.provider,poster?item?.posterAlternates:item?.alternates)
})
socialPreview.get('/api/chat/messages/:id/preview/media/:media',async c=>{
 const {u,link}=await source(c),idx=Number(c.req.param('media'))
 if(!['x','douyin','weibo','instagram'].includes(link.provider)||!Number.isInteger(idx)||idx<0||idx>11)fail(400,'媒体无效')
 const data=await cachedSocialPreview(c,u,link),item=data.media?.[idx]
 if(!item)fail(404,'媒体暂不可用')
 const poster=c.req.query('poster')==='1',url=poster?item!.poster:item!.url,kind=poster?'image':item!.kind
 if(!url)fail(404,'媒体暂不可用')
 return socialMediaResponse(c,url!,kind,link.provider,poster?item?.posterAlternates:item?.alternates)
})
