import type { Env } from '../env'
import { fail } from '../lib/http'
import { isAutumnImageTag } from './autumn'

type DB = Env['DB']
export const AUTUMN_REVIEW_ROOM = '天上人间'
export const AUTUMN_TAG_LIMIT = 12

export function normalizeAutumnTag(raw: unknown) {
  if (typeof raw !== 'string') return fail(400, '请输入标签名称')
  const name = raw.normalize('NFKC').trim().replace(/ +/g, ' ')
  if (![...name].length || [...name].length > 24 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name)) fail(400, '标签名称应为 1–24 个可见字符')
  if (isAutumnImageTag(name)) fail(400, '不能使用板块主标签作为细分标签')
  return { name, key: name.toLowerCase() }
}

export async function settleAutumnTags(db: DB) {
  await db.prepare(`UPDATE autumn_tags AS t SET state=CASE WHEN (
    SELECT sum(choice=0)>=4 AND sum(choice=0)>sum(choice=1) FROM chat_poll_votes WHERE poll_id=t.poll_id
  )
  THEN 'approved' ELSE 'rejected' END
  WHERE state='pending' AND (poll_id IS NULL OR EXISTS(SELECT 1 FROM chat_polls p WHERE p.id=t.poll_id AND p.ends_at<=unixepoch()))`).run()
}

export const hasAutumnParent = (tags: readonly string[]) => tags.some(isAutumnImageTag)

export async function validateAutumnTags(db: DB, raw: unknown, allowed = true): Promise<string> {
  if (raw === undefined) return '[]'
  if (!Array.isArray(raw) || raw.length > AUTUMN_TAG_LIMIT || raw.some((id) => typeof id !== 'string' || !/^[a-z\d-]{1,36}$/.test(id))) return fail(400, '细分标签格式错误或选择过多')
  const ids = [...new Set(raw)]
  if (!ids.length) return '[]'
  if (!allowed) fail(400, '请先选择「生如夏花」或「死如秋叶」标签')
  await settleAutumnTags(db)
  const json = JSON.stringify(ids)
  const row = await db.prepare("SELECT count(*) n FROM autumn_tags WHERE state='approved' AND id IN (SELECT value FROM json_each(?))").bind(json).first<{ n: number }>()
  if (row?.n !== ids.length) fail(400, '所选细分标签尚未通过审核或已删除，请重新选择')
  return json
}

// Column fragments are supplied only by server code, never by a request.
export const autumnTagListSql = (column: string) => `CASE WHEN ${column}='[]' THEN '[]' ELSE (SELECT json_group_array(json_object('id',id,'name',name)) FROM (SELECT a.id,a.name FROM json_each(${column}) j JOIN autumn_tags a ON a.id=j.value AND a.state='approved' ORDER BY j.key)) END`
export const autumnTagMatchSql = (column: string, bind = '?') => `EXISTS(SELECT 1 FROM json_each(${column}) j JOIN autumn_tags a ON a.id=j.value AND a.state='approved' WHERE a.id=${bind})`
