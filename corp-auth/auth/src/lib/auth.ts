// auth zone 唯一持有 Better Auth 实例、数据库连接与 BETTER_AUTH_SECRET。
// 其他仓库只通过 @org/auth-sdk 调用 /api/authz/*，不直接 import 本文件。
import { betterAuth } from 'better-auth';
import { genericOAuth, admin as adminPlugin } from 'better-auth/plugins';
import { nextCookies } from 'better-auth/next-js';
import { Pool } from 'pg';
import Redis from 'ioredis';
import { ac, roles } from './permissions';

const env = (k: string, d?: string) => {
  const v = process.env[k] ?? d;
  if (v === undefined) throw new Error(`缺少环境变量 ${k}`);
  return v;
};

// 飞书端点：生产 = 官方域名；本地 / CI = mock-feishu（FEISHU_ACCOUNTS_BASE / FEISHU_OPEN_BASE 指向 http://localhost:4000）
const ACCOUNTS = env('FEISHU_ACCOUNTS_BASE', 'https://accounts.feishu.cn');
const OPEN = env('FEISHU_OPEN_BASE', 'https://open.feishu.cn');
const FEISHU_APP_ID = env('FEISHU_APP_ID');
const FEISHU_APP_SECRET = env('FEISHU_APP_SECRET');
const FEISHU_TENANT_KEY = env('FEISHU_TENANT_KEY');
const ADMIN_FEISHU_IDS = new Set(env('ADMIN_FEISHU_IDS', '').split(',').map((s) => s.trim()).filter(Boolean));

const redis = new Redis(env('REDIS_URL', 'redis://localhost:6379'), { lazyConnect: false, maxRetriesPerRequest: 2 });

interface FeishuUserInfo {
  user_id?: string;
  union_id: string;
  open_id: string;
  name: string;
  en_name?: string;
  enterprise_email?: string;
  email?: string;
  avatar_url?: string;
  tenant_key: string;
}

export const auth = betterAuth({
  appName: '企业门户',
  baseURL: env('BETTER_AUTH_URL'),
  secret: env('BETTER_AUTH_SECRET'),
  database: new Pool({ connectionString: env('DATABASE_URL'), max: 10 }),

  // 会话缓存 / 限流计数放 Valkey，多副本 auth 共享
  secondaryStorage: {
    get: (key) => redis.get(key),
    getAndDelete: (key) => redis.getdel(key),
    // 原子自增：首次创建时设置 TTL，之后不续期（固定窗口限流）
    increment: async (key, ttl) => {
      const [[, n]] = (await redis.multi().incr(key).expire(key, ttl, 'NX').exec()) as [[unknown, number]];
      return n;
    },
    set: async (key, value, ttl) => {
      if (ttl) await redis.set(key, value, 'EX', ttl);
      else await redis.set(key, value);
    },
    delete: async (key) => {
      await redis.del(key);
    },
  },
  rateLimit: {
    enabled: true,
    storage: 'secondary-storage',
    window: 60,
    max: 300,
    // Better Auth 默认对 /sign-in/* 限流 3次/10秒：内网同出口 NAT 或早高峰飞书登录会误伤 429。
    // 放宽飞书 OAuth 跳转，但对"破窗密码登录"保持严格限流防爆破。
    customRules: {
      '/sign-in/social': { window: 60, max: 120 },
      '/sign-in/email': { window: 60, max: 5 },
    },
  },

  session: {
    expiresIn: 60 * 60 * 12, // 12h，贴合工作日
    updateAge: 60 * 60,
    storeSessionInDatabase: true, // 便于审计与按用户吊销
    // 不启用 cookieCache：会话由 auth zone 服务端从 Valkey 读取（亚毫秒级），
    // 封禁 / 改角色 / 吊销会话即时生效；cookieCache 会让下游在 maxAge 内看到旧角色。
    cookieCache: { enabled: false },
  },

  advanced: {
    cookiePrefix: 'corp', // SDK 依赖此前缀识别会话 Cookie
    // 多个 zone 在同一网关域名下，无需跨子域 Cookie；若按子域拆分，打开 crossSubDomainCookies
  },
  trustedOrigins: env('TRUSTED_ORIGINS', '').split(',').filter(Boolean),

  // 只给"破窗管理员"使用：禁止自助注册，账号由运维脚本创建
  emailAndPassword: { enabled: true, disableSignUp: true },

  user: {
    additionalFields: {
      feishuUserId: { type: 'string', required: false, input: false },
    },
  },

  databaseHooks: {
    // feishuUserId 是服务端字段（input: false），OAuth 的 mapProfileToUser 无法写入——这是刻意的安全设计。
    // 因此在"飞书账号绑定"时由服务端写入：accountId 即 getUserInfo 返回的 user_id / union_id。
    account: {
      create: {
        after: async (account, ctx) => {
          if (account.providerId !== 'feishu' || !ctx) return;
          await ctx.context.internalAdapter.updateUser(account.userId, {
            feishuUserId: account.accountId,
            // 首批管理员引导：只在首次绑定时生效，之后在管理页调整
            ...(ADMIN_FEISHU_IDS.has(account.accountId) ? { role: 'admin' } : {}),
          });
        },
      },
    },
  },

  plugins: [
    genericOAuth({
      config: [
        {
          providerId: 'feishu',
          clientId: FEISHU_APP_ID,
          clientSecret: FEISHU_APP_SECRET,
          authorizationUrl: `${ACCOUNTS}/open-apis/authen/v1/authorize`,
          tokenUrl: `${ACCOUNTS}/oauth/v3/token`,
          userInfoUrl: `${OPEN}/open-apis/authen/v1/user_info`,
          // 需要 user_id 时，在飞书后台开通 contact:user.employee_id:readonly 并在此声明
          scopes: ['contact:user.employee_id:readonly'],
          pkce: true,
          // 飞书 token 端点要求 JSON body，自己发请求最稳妥
          getToken: async ({ code, redirectURI, codeVerifier }) => {
            const res = await fetch(`${ACCOUNTS}/oauth/v3/token`, {
              method: 'POST',
              headers: { 'content-type': 'application/json; charset=utf-8' },
              body: JSON.stringify({
                grant_type: 'authorization_code',
                client_id: FEISHU_APP_ID,
                client_secret: FEISHU_APP_SECRET,
                code,
                redirect_uri: redirectURI,
                code_verifier: codeVerifier,
              }),
            });
            const j = (await res.json()) as Record<string, unknown>;
            if (!res.ok || !j.access_token) throw new Error(`飞书换取 token 失败: ${JSON.stringify(j)}`);
            return {
              accessToken: j.access_token as string,
              refreshToken: j.refresh_token as string | undefined,
              tokenType: 'Bearer',
              accessTokenExpiresAt: j.expires_in ? new Date(Date.now() + Number(j.expires_in) * 1000) : undefined,
              scopes: typeof j.scope === 'string' && j.scope ? j.scope.split(' ') : [],
            };
          },
          // 飞书 user_info 包在 { code, msg, data } 里，且必须校验租户
          getUserInfo: async (tokens) => {
            const res = await fetch(`${OPEN}/open-apis/authen/v1/user_info`, {
              headers: { authorization: `Bearer ${tokens.accessToken}` },
            });
            const j = (await res.json()) as { code: number; msg: string; data?: FeishuUserInfo };
            if (j.code !== 0 || !j.data) {
              console.error('[feishu] user_info 失败', j.code, j.msg);
              return null;
            }
            const u = j.data;
            if (u.tenant_key !== FEISHU_TENANT_KEY) {
              console.warn('[feishu] 拒绝非本企业租户登录', u.tenant_key);
              return null; // Better Auth 会以错误重定向结束流程
            }
            // 身份主键：优先 user_id（企业内稳定），否则 union_id；绝不用 open_id（按应用变化）
            const id = u.user_id || u.union_id;
            const email = u.enterprise_email || u.email || `${id}@feishu.invalid`;
            return {
              id,
              name: u.name,
              email,
              image: u.avatar_url,
              emailVerified: Boolean(u.enterprise_email),
            };
          },
          overrideUserInfo: true, // 每次登录用飞书最新姓名/头像覆盖
        },
      ],
    }),
    adminPlugin({ ac, roles, defaultRole: 'member', adminRoles: ['admin'] }),
    nextCookies(), // 必须放最后：让 server action 中调用 auth.api 时能写 Cookie
  ],
});

export type Auth = typeof auth;
