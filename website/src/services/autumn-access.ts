import { getCookie } from 'hono/cookie'
import type { C } from '../types'
import type { Env } from '../env'
import { fail } from '../lib/http'
import { sha256 } from '../lib/crypto'
import { autumnImageTagged } from './autumn'

export const AUTUMN_REVIEW_ROOM = '天上人间'
const membersFrom = `FROM chat_members am JOIN chat_groups ag ON ag.id=am.group_id WHERE ag.name='${AUTUMN_REVIEW_ROOM}'
 AND (SELECT count(*) FROM chat_groups WHERE name='${AUTUMN_REVIEW_ROOM}')=1
 AND NOT EXISTS(SELECT 1 FROM chat_bans ab WHERE ab.group_id=am.group_id AND ab.user_id=am.user_id)`
const requestAccess = new WeakMap<C, Promise<boolean>>()
export function seesAutumn(c: C) {
  const user=c.get('user')
  if(!user || user.kind==='bot' || user.disabled) return Promise.resolve(false)
  const check=requestAccess.get(c)??c.env.DB.prepare(`SELECT 1 ${membersFrom} AND am.user_id=?`).bind(user.id).first().then(Boolean)
  requestAccess.set(c,check)
  return check
}
export async function needAutumn(c: C) {
  if(!await seesAutumn(c)) fail(403,'加入「天上人间」群后才能浏览此内容','autumn_members_only')
}
export const autumnVisibleSql = (allowed:boolean,id='m.id')=>allowed?'1':`NOT ${autumnImageTagged(id)}`
export async function hidesAutumnPost(c:C,id:number) {
  return !await seesAutumn(c)&&!!await c.env.DB.prepare(`SELECT ${autumnImageTagged('?1')} AS yes`).bind(id).first<number>('yes')
}

export function privateAutumn(headers:Headers) {
  headers.set('cache-control','private, no-store')
  headers.set('cdn-cache-control','no-store')
  const vary=new Set((headers.get('vary')||'').toLowerCase().split(',').map(s=>s.trim()).filter(Boolean))
  vary.add('cookie');headers.set('vary',[...vary].join(', '))
  return headers
}
export function privateAutumnResponse(res:Response) {
  return new Response(res.body,{status:res.status,statusText:res.statusText,headers:privateAutumn(new Headers(res.headers))})
}
export function setPrivateAutumnResponse(c: C) {
  try { privateAutumn(c.res.headers) } catch { c.res = privateAutumnResponse(c.res) }
}
export function autumnMediaHeaders(headers:Headers) {
  privateAutumn(headers)
  headers.set('vary',headers.get('vary')+', Sec-Fetch-Dest, Sec-Fetch-Site')
  headers.set('content-disposition','inline')
  headers.set('cross-origin-resource-policy','same-origin')
  return headers
}
// Serve the preview only when the browser is loading a same-origin media element.
// This removes a product download surface; bytes already delivered to a viewer are not DRM-protected.
export function autumnInlineRequest(c:C) {
  return ['image','video','audio'].includes(c.req.header('sec-fetch-dest')||'') && c.req.header('sec-fetch-site')==='same-origin'
    && !['download','attachment','n'].some(key=>c.req.query(key)!==undefined)
}
export async function autumnAssetRule(db:Env['DB'],asset:string) {
  return await db.prepare('SELECT max(original_only) AS original FROM autumn_private_assets WHERE asset=?').bind(asset).first<number|null>('original')
}
export async function allowAutumnAsset(c:C,asset:string) {
  const rule=await autumnAssetRule(c.env.DB,asset)
  if(rule===null) return 'public'
  if(rule===1||!autumnInlineRequest(c)) return 'deny'
  if(c.get('user')) return await seesAutumn(c)?'private':'deny'
  // /img and /ext skip the normal session lookup for ordinary assets.
  const sid=getCookie(c,'sid')
  if(!sid)return 'deny'
  const ok=await c.env.DB.prepare(`SELECT 1 ${membersFrom} AND am.user_id IN (
    SELECT u.id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.expires_at>unixepoch() AND u.kind='user' AND u.disabled=0)`).bind(await sha256(sid)).first()
  return ok?'private':'deny'
}
