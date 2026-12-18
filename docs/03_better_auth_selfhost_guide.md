# Better Auth 自主部署选型指南（Next.js Multi-Zones / Node / TS）

> 版本基线（2026-12）：**Better Auth 1.7 为稳定版**，1.8 处于 Beta。1.7 已移除旧的 `oidcProvider` 插件，需要对外提供 OIDC 时改用 `@better-auth/oauth-provider`。

## ✅ 最终方案（约束：200 人以下｜全部 Node / Next.js / TS｜**多仓库**）

> [!IMPORTANT]
> 多仓库下**不要**让每个 zone 都内嵌 Better Auth 服务端实例（方式 A）。否则每个仓库都要持有认证数据库凭据和 `BETTER_AUTH_SECRET`，而且每次升级 Better Auth 都要所有仓库同步发版，在多仓库里几乎做不到。
> **改为"集中会话服务 + 轻量 SDK"（方式 B）**：Better Auth 只在 auth 仓库里运行，其他仓库只依赖一个不包含 Better Auth 服务端的 `@org/auth-sdk`。

```mermaid
flowchart LR
    B["浏览器<br/>Cookie: example.com"] --> GW["网关 Nginx / Ingress<br/>按路径路由到各 zone"]
    GW -- "/auth/*, /api/auth/*" --> AZ["auth 仓库<br/>Next.js + Better Auth<br/>唯一持有 DB / Secret"]
    GW -- "/dashboard/*" --> Z1["dashboard 仓库"]
    GW -- "/admin/*" --> Z2["admin 仓库"]
    Z1 & Z2 -- "内网调用 get-session / has-permission<br/>转发 Cookie" --> AZ
    Z1 & Z2 -.-> SDK["@org/auth-sdk<br/>私有 npm"]
    AZ --> PG[("Postgres")] & RD[("Valkey")]
```

| 决策 | 结论 | 理由 |
|---|---|---|
| Better Auth 服务端 | **只在 `auth` 仓库运行** | 认证数据库凭据和 Secret 只放在一个地方；升级 Better Auth 只需要改一个仓库 |
| 其他仓库 | 依赖 **`@org/auth-sdk`**（私有 npm，semver 版本） | SDK 只包含：类型、权限声明、`getSession()`、`requirePermission()`、`proxy` 辅助函数、React hooks |
| 会话校验 | SDK 通过**内网地址**（K8s Service）调用 auth zone 封装的 `/api/authz/session`、`/api/authz/check`，转发 Cookie；同一请求内用 React `cache()` 去重 | 内网调用一般只需几毫秒；auth zone 会话存 Valkey（secondaryStorage），不会频繁查库 |
| 权限判断 | 调用 auth zone 的 `has-permission`；或者 auth zone 封装一个批量接口 `/api/authz/check` | 开启 dynamicAccessControl 后角色存在数据库里，只有 auth zone 掌握完整的角色定义 |
| `jwt` 插件 | **建议开启（第二阶段）** | 只给高 QPS 的 API 用：本地用 `jose` + JWKS 校验，不用每次请求 auth zone，也和 Better Auth 的版本无关 |
| 路由 | **在网关层（Nginx / Ingress）配置路径路由**，不依赖 shell 应用的 `rewrites` | 各仓库可以独立部署，不需要改 shell 的配置 |
| 浏览器端 | 各 zone 的 `createAuthClient` 都指向同域的 `/api/auth`（由网关转发到 auth zone） | 登录、登出、切换组织统一由 auth zone 处理 |
| 共享包 | `@org/auth-sdk`、`@org/ui`、`@org/tsconfig`、`@org/eslint-config` 全部发布到私有 npm（Verdaccio / GitLab / GitHub Packages） | — |
| 版本治理 | auth 仓库使用 Changesets 发布 SDK；各仓库用 **Renovate** 自动提升级 PR；SDK 遵循 semver，只有大版本才有破坏性变更 | 200 人规模，靠流程而不是靠人工通知 |
| 契约测试 | SDK 的集成测试对着 auth zone 的预发环境跑；auth 仓库发版前先跑 SDK 测试 | 防止接口变更把下游搞坏 |
| 插件 | `organization`（开启 dynamicAccessControl）+ `admin` + `twoFactor` + `passkey`（第二阶段再加 `jwt`） | — |
| 授权 | Better Auth 访问控制 + CASL（前端）+ Postgres RLS；需要时再加 Cerbos | — |
| 负责人 | 平台组负责 `auth` 仓库和 `@org/auth-sdk` | — |

**SDK 核心示意**（`@org/auth-sdk/server`）
```ts
import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import type { Session, Permissions } from './types'; // 由 auth 仓库生成并发布

const AUTH = process.env.AUTH_INTERNAL_URL!;   // 例如 http://auth.svc.cluster.local:3000
const ORIGIN = process.env.PUBLIC_ORIGIN!;     // 例如 https://www.example.com

async function call<T>(path: string, init?: RequestInit): Promise<T | null> {
  const h = await headers();
  const res = await fetch(`${AUTH}${path}`, {
    ...init,
    headers: { cookie: h.get('cookie') ?? '', origin: ORIGIN, 'content-type': 'application/json' },
    cache: 'no-store',
  });
  return res.ok ? ((await res.json()) as T) : null;
}

export const getSession = cache(() => call<Session>('/api/auth/get-session'));

export async function requireSession() {
  const s = await getSession();
  if (!s) throw new Error('UNAUTHORIZED');
  return s;
}

export async function requirePermission(permissions: Permissions) {
  await requireSession();
  const r = await call<{ success: boolean }>('/api/auth/organization/has-permission', {
    method: 'POST',
    body: JSON.stringify({ permissions }),
  });
  if (!r?.success) throw new Error('FORBIDDEN');
}
```

> [!WARNING]
> - 服务端之间的 POST 请求带 Cookie 时，Better Auth 会校验 `Origin`。要么像上面那样传入公网 origin，要么把它加进 `trustedOrigins`。
> - 接口路径以所用 Better Auth 版本的文档为准；更稳妥的做法是在 auth zone 里自己封装稳定的 `/api/authz/*` 接口，把 Better Auth 的内部路径和 SDK 隔离开。
> - auth zone 是所有 zone 的关键依赖，**至少部署 2 个副本、配置健康检查**，SDK 要设超时（例如 1.5 秒），失败时"拒绝访问"而不是放行。


> [!IMPORTANT]
> **默认推荐（适合大多数团队）**
> - 拓扑：**独立 auth zone**（一个专门负责登录的 Next.js 应用，处理 `/auth/*` 页面和 `/api/auth/*` 接口）
> - 其他 zone：引用共享包 `packages/auth`，**连接同一数据库，直接调用 `auth.api.getSession`**
> - 非 Node 服务：开启 `jwt` 插件，通过 **JWKS** 校验
> - 存储：**PostgreSQL + Drizzle**，**Redis/Valkey** 作为二级存储（存 session 和限流计数）
> - 插件：`organization` + `admin` + `twoFactor` + `passkey` + `jwt`，其余按需添加
> - 授权：Better Auth 访问控制（RBAC）+ CASL（前端）；需要细粒度授权时再加自托管的 **Cerbos**

---

## 决策 1：部署拓扑（三选一）

```mermaid
flowchart TD
    Q1{"除了 Next.js zones,<br/>还有其他系统要登录吗?<br/>例如 Java/Go 服务、移动端、第三方应用"}
    Q1 -- "没有" --> Q2{"zone 数量 / 团队数"}
    Q2 -- "1-2 个, 一个团队" --> T1["T1 内嵌到主 zone"]
    Q2 -- "3 个以上 / 多团队" --> T2["T2 独立 auth zone ⭐"]
    Q1 -- "有, 或者要跨多个顶级域名" --> T3["T3 独立认证服务<br/>Hono/Node + oauth-provider"]
```

| | T1 内嵌主 zone | **T2 独立 auth zone ⭐** | T3 独立认证服务 |
|---|---|---|---|
| 形态 | shell 应用里挂 `/api/auth/[...all]` | 单独一个 Next.js app，通过 rewrites 挂在同一域名下 | `auth.example.com` 上的 Hono/Express 服务 |
| 登录页 | shell 里 | auth zone 里（统一品牌） | 独立 UI 或各应用自建 |
| 发布耦合 | 认证跟着 shell 一起发版 | 认证独立发版 | 完全独立 |
| 对外 SSO | 弱 | 中（可加 oauth-provider） | 强（自己就是一个 OIDC Provider） |
| 运维复杂度 | 最低 | 低 | 中-高（密钥轮换、令牌撤销、可用性都要自己负责） |

> [!WARNING]
> T3 相当于自己运营一个 OAuth/OIDC 服务器。1.7 增加了 DPoP、back-channel logout 等协议能力，但密钥轮换、令牌撤销、安全补丁的运维成本都在你们这边。**没有外部系统接入需求就不要选 T3。**

---

## 决策 2：其他 zone 如何校验会话

| 方式 | 做法 | 优点 | 缺点 | 适用 |
|---|---|---|---|---|
| **A. 共享实例 ⭐** | 各 zone 引用 `@repo/auth/server`，连同一个 DB/Redis，用同一个 `BETTER_AUTH_SECRET` | 零网络跳转、类型安全、可直接调用 `hasPermission` | 各 zone 必须使用**同一版本**的 Better Auth，并且都能访问认证数据库 | Monorepo 内的 Next.js/Node 服务 |
| B. 调用认证接口 | 转发 Cookie 请求 `/api/auth/get-session` | 解耦，不需要数据库权限 | 多一次网络请求，需要做缓存 | 不同仓库 / 不允许直连数据库 |
| C. JWT + JWKS | `jwt` 插件签发短期 token，服务端用 `jose` 校验 | 无状态，跨语言 | 撤销有延迟（取决于 token 有效期） | Java/Go/Python 服务、网关 |

**推荐组合**：Next.js zones 用 A，非 Node 服务用 C。

---

## 决策 3：数据库与 ORM

| 选项 | 建议 |
|---|---|
| 数据库 | **PostgreSQL**（首选，可配合 RLS 做多租户隔离）；MySQL、SQLite 也支持 |
| ORM | **Drizzle**（轻量，TS 体验最好，Better Auth 示例最多）/ Prisma（团队已在用就继续用）/ 内置 Kysely（可以直接用 `migrate` 命令） |
| 迁移 | Drizzle/Prisma：先用 `npx auth@latest generate` 生成 schema，再用 ORM 自己的工具迁移；Kysely：`npx auth@latest migrate` |
| Schema | 认证表放进独立 schema（例如 `auth`），业务表通过外键引用 `user.id` |
| ID | 统一用 UUID/ULID，方便跨服务引用 |

---

## 决策 4：会话与缓存

| 配置 | 推荐值 | 说明 |
|---|---|---|
| `secondaryStorage` | Redis / Valkey | 存放 session、验证码、限流计数；**多副本部署时必须配置** |
| `rateLimit.storage` | `"secondary-storage"` | 默认存在内存里，多实例部署时限流会失效 |
| `session.cookieCache` | **关闭**（多仓库方案 B） | 会话已在 Valkey，cookieCache 只会让角色变更/封禁延迟生效（参考实现实测） |
| `session.expiresIn` / `updateAge` | 7 天 / 1 天 | 按安全要求调整；后台系统可以设得更短 |
| Cookie 域 | Multi-Zones 同域名时不用设置；跨子域名时开启 `crossSubDomainCookies` | |
| `trustedOrigins` | 列出所有 zone 的来源 | 防 CSRF / 开放重定向 |

---

## 决策 5：插件按需选择

| 级别 | 插件 | 用途 |
|---|---|---|
| **必选** | `organization` | 租户/组织、团队、成员、邀请、组织级 RBAC（可开启 `dynamicAccessControl` 把角色存进数据库） |
| **必选** | `admin` | 平台级用户管理：列表、封禁、模拟登录、设置角色 |
| **推荐** | `twoFactor`、`passkey` | MFA / 无密码登录 |
| **推荐** | `jwt` | 签发 JWT 并暴露 JWKS，供非 Node 服务使用 |
| 按需 | `emailOTP` / `magicLink` / `phoneNumber` | 验证码、邮件链接或短信登录 |
| 按需 | `genericOAuth` | 接入企业微信、钉钉、飞书或公司已有的 OIDC |
| 按需 | `apiKey` | 机器对机器调用、开放平台 |
| B2B | `sso` + `@better-auth/scim` | 企业客户的 SAML/OIDC 单点登录 + SCIM 账号自动开通/回收 |
| 对外 IdP | `@better-auth/oauth-provider` | 让其他系统通过你们的账号登录（T3 拓扑） |

> 原则：**插件越多，攻击面和升级成本越大。**首期只上必选和推荐的插件。

---

## 决策 6：授权升级路径

```mermaid
flowchart LR
    L1["阶段 1<br/>Better Auth 访问控制<br/>组织角色 + 自定义权限"] --> L2["阶段 2<br/>+ CASL<br/>前端菜单/按钮显示控制<br/>+ Postgres RLS 兜底"]
    L2 --> L3["阶段 3<br/>+ Cerbos 自托管<br/>ABAC 条件 / 多服务共享策略"]
    L3 --> L4["阶段 4 可选<br/>+ OpenFGA / SpiceDB<br/>资源级共享 ReBAC"]
```

- 坚持自托管时，阶段 3 优先选 **Cerbos**（开源，以 sidecar 形式部署，YAML 策略可以放进 Git 管理）；Permit.io 默认依赖托管控制面，不太符合"自主部署"的要求。
- 权限声明（statement）放在 `packages/auth/permissions.ts`，作为唯一来源，前后端共用。

---

## 决策 7：国内场景（如适用）

| 需求 | 做法 |
|---|---|
| 企业微信 / 钉钉 / 飞书登录 | 用 `genericOAuth` 配置；部分平台的 OAuth 参数不完全遵循标准（例如用 `appid` 而不是 `client_id`），需要自定义 token/userinfo 映射，**上线前要实测** |
| 微信扫码登录 | 同上，通常需要写自定义 provider 来处理 `openid`/`unionid` |
| 短信验证码 | `phoneNumber` 插件 + 阿里云/腾讯云短信（实现 `sendOTP` 回调） |
| 邮件 | 自建 SMTP 或国内邮件服务，配合 `emailOTP` / 重置密码 |
| 数据合规 | 数据全部在自有数据库中；对手机号等敏感字段做加密或脱敏 |

---

## 决策 8：生产部署与运维

| 项 | 建议 |
|---|---|
| 运行时 | **Node.js 运行时**（不要用 Edge）；Docker 镜像 + K8s 或 PM2，至少 2 个副本 |
| 密钥 | `BETTER_AUTH_SECRET` 通过 KMS/Vault 注入；所有 zone 必须一致；规划好轮换流程 |
| 网络 | 全站 HTTPS；auth zone 前面加 WAF/网关限流；`baseURL` 写成对外域名 |
| 版本 | **锁定精确版本**（pnpm catalog），所有 zone 同步升级；订阅 [GitHub Security Advisories](https://github.com/better-auth/better-auth/security/advisories)（2026 年已出现多个 OAuth/OIDC 相关安全公告） |
| 升级流程 | 读 release note → 预发环境运行 `generate`/迁移 → 回归测试登录、权限 → 灰度发布 |
| 备份 | 认证数据库做 PITR 备份；Redis 丢失只会导致用户需要重新登录，可以接受 |
| 可观测性 | 用 `databaseHooks` 或 `hooks` 记录登录、失败、角色变更、模拟登录日志，写入审计表或 SIEM |
| 测试 | E2E（Playwright）覆盖登录、登出、跨 zone 跳转、越权访问 |

---

## 推荐目录骨架

```
repo/
├─ apps/
│  ├─ auth/        # T2 auth zone：/auth/* 页面 + app/api/auth/[...all]/route.ts
│  ├─ shell/       # proxy.ts 做乐观检查
│  ├─ dashboard/
│  └─ admin/       # 用户/组织/角色管理后台（调用 admin + organization API）
├─ packages/
│  ├─ auth/
│  │  ├─ server.ts       # betterAuth({...}) 唯一实例配置
│  │  ├─ client.ts       # createAuthClient + 插件客户端
│  │  ├─ permissions.ts  # createAccessControl 权限声明 + 角色
│  │  ├─ dal.ts          # requireSession() / requirePermission()  'server-only'
│  │  └─ casl.ts         # 把角色映射为 CASL Ability（前端用）
│  └─ db/                # Drizzle schema（auth + 业务）
└─ docker/               # postgres, valkey, (cerbos)
```

```ts
// packages/auth/server.ts —— 骨架（API 以 1.7 文档为准）
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { organization, admin, twoFactor, jwt } from 'better-auth/plugins';
import { passkey } from '@better-auth/passkey';
import { db } from '@repo/db';
import { redis } from './redis';
import { ac, roles } from './permissions';

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: 'pg' }),
  secondaryStorage: {
    get: (k) => redis.get(k),
    set: (k, v, ttl) => (ttl ? redis.set(k, v, 'EX', ttl) : redis.set(k, v)),
    delete: (k) => redis.del(k).then(() => {}),
  },
  session: { cookieCache: { enabled: false } }, // 方案 B：会话从 Valkey 读，变更即时生效
  rateLimit: { enabled: true, storage: 'secondary-storage' },
  trustedOrigins: [process.env.APP_ORIGIN!],
  emailAndPassword: { enabled: true, requireEmailVerification: true },
  plugins: [
    organization({ ac, roles, dynamicAccessControl: { enabled: true } }),
    admin(),
    twoFactor(),
    passkey(),
    jwt(),
  ],
});
```

> [!NOTE]
> 插件的导入路径在不同小版本之间有调整（例如部分插件已拆成 `@better-auth/*` 独立包），以 [官方文档](https://better-auth.com/docs/plugins) 为准。

---

## 参考
- [Session Management](https://better-auth.com/docs/concepts/session-management) · [Database](https://better-auth.com/docs/concepts/database) · [Rate Limit](https://better-auth.com/docs/concepts/rate-limit)
- [Organization](https://better-auth.com/docs/plugins/organization) · [Admin](https://better-auth.com/docs/plugins/admin) · [SSO](https://better-auth.com/docs/plugins/sso) · [OAuth 2.1 Provider](https://better-auth.com/docs/plugins/oauth-provider) · [Generic OAuth](https://better-auth.com/docs/plugins/generic-oauth)
- [Better Auth 1.7 发布说明](https://better-auth.com/blog/1-7) · [Hono 集成](https://better-auth.com/docs/integrations/hono) · [Next.js 集成](https://better-auth.com/docs/integrations/next)
- [WorkOS：自建 OAuth/OIDC Provider 的运维成本](https://workos.com/blog/problems-with-running-your-own-oauth-oidc-provider-2026)（立场偏向托管服务，可作风险参考）
