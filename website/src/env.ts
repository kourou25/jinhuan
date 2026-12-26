export type DuelUser = { id: number; name: string; avatar: string }
export interface Env {
  /** 漂流瓶小程序的程序 ID；留空时小程序入口关闭 */
  BOTTLE_APP_ID?: string
  DB: D1Database
  CHAT_BOT_WEBHOOK_KEY?: string
  CHAT_BOT_PERSONAS_ENABLED?: string // 1 独立开放，0 关闭，未配置时跟随群生图空间
  PUBLIC_BOT_CALLBACK?: (url: string, opts: {method: string; signal: AbortSignal; headers: Record<string,string>; body: string | Uint8Array}) => Promise<Response>
  CHAT_REALTIME?: {
    /** CHAT_REALTIME_GROUPS 解析结果：不填 = 所有群（size 为 Infinity），off = 关闭（size 0） */
    groups: { has(id: number): boolean; readonly size: number }
    withSnapshot<T>(read: (db: D1Database) => Promise<T>): Promise<T>
    /** 账号在线状态（同一进程内的实时连接汇总）：active 表示有页面正在使用，views 是这些页面正在看的会话（g:群号、dm:会话号） */
    presence?: { of(userId: number): { connected: boolean; active: boolean; views: Set<string> } }
  }
  /** 群聊牌局的联机牌桌，只有自有服务器提供（server/chat-duel.mjs）；没有时网页只能单机 */
  DUEL?: {
    open(gid: number, user: DuelUser, body: Record<string, unknown>): { id: string }
    lobbyLook(gid: number, uid: number, rev: number): Promise<unknown>
    look(gid: number, id: string, uid: number, at: { rev: number; after: number; epoch: string }): Promise<unknown>
    command(gid: number, id: string, user: DuelUser, body: Record<string, unknown>): unknown
  }
  MUSIC_ORIGIN?: string
  MUSIC_TOKEN?: string
  PUSH_VAPID_PUBLIC_KEY?: string
  PUSH_VAPID_PRIVATE_KEY?: string
  PUSH_EXTRA_ENDPOINT_HOSTS?: string // 另外信任的推送中继主机名，逗号分隔，精确匹配；不填只认浏览器厂商的推送平台
  BUCKET: R2Bucket
  ASSETS: Fetcher
  PUBLIC_LINK_FETCH?: (href:string,signal:AbortSignal,kind?:'image')=>Promise<Response>
  LINUXDO_CLIENT_ID: string
  LINUXDO_CLIENT_SECRET: string
  ADMIN_USERNAMES?: string
  ADMIN_USER_IDS?: string
  GUESS_FISH_ENABLED?: string
  GUESS_FISH_CUSTODIAN_ID?: string // 指定 ADMIN_USER_IDS 中的站长用户 ID
  GAME_SERVICE_SECRET?: string // 仅游戏服务间使用，不传入浏览器
  GAME_HUB?: Fetcher // 共用 meme-guess 的既有实时房间
  GUESS_SIMULATED_LDC?: string // 仅隔离测试夹具
  PASSWORD_PEPPER?: string
  REGISTER_MODE?: string
  MAIN_ACTIVATION?: string // "required" 时主站要邀请码激活；默认不需要（2026-11-04 起）
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  GITHUB_CLIENT_ID?: string // GitHub OAuth App（回调 /auth/github/callback）
  GITHUB_CLIENT_SECRET?: string
  COMMUNITY_GITHUB_TOKEN?: string // 社区 Issue 写入专用凭据
  RESEND_API_KEY?: string
  MAIL_FROM?: string
  EMAIL_DAILY_MAX?: string
  TURNSTILE_SITE_KEY?: string
  TURNSTILE_SECRET_KEY?: string
  AUTH_RL?: RateLimit
  AI_BASE_URL?: string
  AI_MODEL?: string
  AI_API_KEY?: string
  JEV_RELAY?: Fetcher
  AI_VISION_BASE_URL?: string
  AI_VISION_MODEL?: string
  AI_VISION_API_KEY?: string
  AI_FALLBACK_BASE_URL?: string
  AI_FALLBACK_MODEL?: string
  AI_FALLBACK_API_KEY?: string
  IMAGE_SPACE_ENABLED?: string // 仅 '1' 恢复生图空间，仍须逐群开通
  IMAGE_SPACE_USER_CONCURRENCY?: string // 仅 '2' 开启同一账号双并发
  LDC_ENCRYPTION_KEY?: string // 独立32字节Base64 AES-GCM主密钥；仅Worker secret
  MIN_POST_TRUST_LEVEL?: string
  EXT_HOSTS?: string
  DEV_LOGIN_KEY?: string // 测试登录口令（secret），不配就没有测试登录
  BLOCK_COUNTRIES?: string // 拒绝访问的国家/地区代码，逗号分隔，比如 CN；不填或填 none 不限制
  OAUTH_ISSUER?: string // OIDC 签发方，如 https://52dmeme.com；不填按请求域名
  OAUTH_SIGNING_KEY?: string // ID Token 签名私钥（ES256，一行 P-256 JWK JSON，只放 /meme/config/.env），生成方法见 docs/oauth.md
  OAUTH_SIGNING_KEY_PREVIOUS?: string // 轮换时的旧私钥：只在 JWKS 里继续公布公钥
  RATE_LIMIT?: string // 频率限制（发帖 / 评论 / 回应 / 群聊发太快）：填 on 才打开；人少的时候先关着
}

