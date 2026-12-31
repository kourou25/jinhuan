// 寄存柜（drop.lafi.sh）嵌入预览的查看凭证：ES256 JWT，和登录用同一把密钥，寄存柜按 /oauth/jwks.json 验证。
// aud 和 use 都与 ID Token 不同，两种令牌不能互相顶替。
import { DROP_ORIGIN } from '../../public/social-links.js'
import { b64url, signJwt, signer } from './oauth-keys'

const TTL = 300
type Env = { OAUTH_SIGNING_KEY?: string }

// 对方只需要认得出是不是同一个人（限制频率），不需要知道站内用户编号
async function subject(env: Env, uid: number) {
  const secret = new TextEncoder().encode(env.OAUTH_SIGNING_KEY)
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('drop_view:' + uid))).slice(0, 24)
}

// 没配签名密钥时返回 null
export async function dropViewToken(env: Env, a: { issuer: string; uid: number; file: string }) {
  if (!(await signer(env))) return null
  const t = Math.floor(Date.now() / 1000)
  return signJwt(env, {
    iss: a.issuer.replace(/\/+$/, ''), aud: DROP_ORIGIN + '/embed', use: 'drop_view',
    sub: await subject(env, a.uid), file: a.file, iat: t, exp: t + TTL,
  })
}
