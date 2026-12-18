# 微前端场景下的用户管理与权限方案调研（Next.js / Node / TypeScript）

> 调研时间：2026-12 ｜ 前提：沿用上一份报告的架构（Next.js App Router + Multi-Zones + Turborepo + TypeScript）

> [!IMPORTANT]
> **一句话结论**
> - **认证（AuthN）最受欢迎的 TS 方案：Better Auth**。Auth.js（原 NextAuth）已于 2025-09 并入 Better Auth 团队，官方提供迁移指南，新项目直接选 Better Auth。
> - **托管 SaaS 最受欢迎：Clerk**（B2C/通用），B2B 企业 SSO 选 **WorkOS**，大型企业常用 **Auth0**。
> - **独立身份服务器（自建 IdP）**：功能最全选 **Keycloak**；多租户 B2B 选 **Zitadel**（注意 v3 起为 AGPL）或 **Logto**；国内团队常用 **Casdoor**。
> - **授权（AuthZ）**：先用 Better Auth 自带的 **Organization + Access Control（RBAC）**，前端 UI 权限用 **CASL**；出现按资源的细粒度授权（文档/项目级共享）时，再接入 **Cerbos / Permit.io / OpenFGA** 这类策略引擎。
> - **Next.js 16 要点**：`middleware.ts` 已更名为 **`proxy.ts`**，只适合做"乐观"检查（有没有 session）；**真正的权限判断必须放在服务端数据访问层（DAL）**，包括 Server Actions 和 Route Handlers。

---

## 1. 分层模型：先把"用户管理与权限"拆开

```mermaid
flowchart LR
    A["身份 Identity<br/>注册、登录、MFA、Passkey、SSO"] --> B["会话 Session<br/>Cookie / JWT / 跨 zone 共享"]
    B --> C["用户与组织管理<br/>用户、组织/租户、团队、邀请、封禁"]
    C --> D["授权 Authorization<br/>RBAC / ABAC / ReBAC"]
    D --> E["执行点<br/>proxy.ts / DAL / API / 数据库 RLS / 前端 UI"]
    D --> F["审计<br/>谁在何时做了什么"]
```

| 层 | 主流选项 |
|---|---|
| 身份 + 会话 | Better Auth、Clerk、WorkOS、Auth0、Supabase Auth、Keycloak、Zitadel、Logto、Casdoor |
| 用户/组织管理 | Better Auth `admin` + `organization` 插件；各 IdP 自带控制台 |
| 授权模型 | RBAC（角色）、ABAC（属性/条件）、ReBAC（关系，Google Zanzibar 模型） |
| 授权引擎 | CASL、Casbin、Cerbos、Permit.io、OpenFGA、SpiceDB、Permify、OPA、Cedar |

---

## 2. 认证层方案对比

### 2.1 应用内库（Library，数据存在自己的数据库）

| 方案 | 状态（2026-12） | 亮点 | 适合 |
|---|---|---|---|
| **[Better Auth](https://better-auth.com/)** ([GitHub](https://github.com/better-auth/better-auth)) | ⭐ **TS 生态事实标准**；Auth.js 已并入（[公告](https://better-auth.com/blog/authjs-joins-better-auth)） | 插件化：`organization`（多租户/团队/RBAC）、`admin`（用户管理/封禁/模拟登录）、`sso`（OIDC/SAML）、OAuth/OIDC Provider（自己当 IdP）、JWT/JWKS、Passkey、2FA、API Key、`@better-auth/scim`；支持 Next.js 16 `proxy.ts` | 想自主掌控数据、要自托管、TS 全栈 |
| Auth.js (NextAuth v5) | 维护中，由 Better Auth 团队接管 | 社区存量最大 | 只建议老项目继续用，新项目不推荐 |
| Lucia | 已转为"教程/学习资源"，不再作为库维护 | — | 不推荐 |
| SuperTokens | 开源 + 托管 | 自带前端组件，会话管理强 | 需要独立认证服务 |

### 2.2 托管 SaaS

| 方案 | 亮点 | 注意 |
|---|---|---|
| **Clerk** | Next.js 集成最顺手，自带 UI 组件、Organizations、权限、多域名（satellite domains） | 按 MAU 计费，用户数据存在第三方 |
| **WorkOS (AuthKit)** | B2B 企业 SSO/SCIM/目录同步最强，AuthKit 有较大的免费额度 | 偏 B2B |
| **Auth0 (Okta)** | 企业级成熟，提供 FGA（基于 OpenFGA） | 成本较高 |
| **Supabase Auth** | 和 Postgres RLS 深度结合，支持 SAML，可作为 OIDC Provider | 和 Supabase 平台绑定较深 |

### 2.3 自建身份服务器（独立 IdP，OIDC/SAML）

| 方案 | 语言/许可 | 特点 |
|---|---|---|
| **[Keycloak](https://github.com/keycloak/keycloak)** | Java / Apache-2.0 | 最成熟：SAML、LDAP/AD 对接、Organizations、SCIM（26.8+）；比较重 |
| **[Zitadel](https://github.com/zitadel/zitadel)** | Go / **AGPL-3.0（v3 起）** | 多租户组织模型、事件溯源审计，适合 B2B SaaS |
| **[Logto](https://github.com/logto-io/logto)** | TS / MPL-2.0 | 开发者体验好，组织 + RBAC，Next.js SDK 完善；未见文档化的 SCIM 支持 |
| **[Casdoor](https://github.com/casdoor/casdoor)** | Go / Apache-2.0 | 国内社区活跃，内置 Casbin 授权，支持微信/钉钉等国内登录方式 |
| **[authentik](https://github.com/goauthentik/authentik)** | Python | 适合内部员工 SSO、反向代理鉴权 |
| **[Ory](https://github.com/ory)** (Kratos/Hydra/Keto) | Go / Apache-2.0 | Headless、API 优先，Keto 支持 Zanzibar 模型 |

---

## 3. 授权层方案对比

| 方案 | 类型 | 模型 | 部署 | 适合 |
|---|---|---|---|---|
| **Better Auth Access Control** | 内置 | RBAC（支持动态角色，存数据库） | 应用内 | 组织级角色：owner/admin/member + 自定义权限 |
| **[CASL](https://github.com/stalniy/casl)** | TS 库 | RBAC + ABAC（条件） | 前后端同构 | **前端按钮/菜单权限**、与 Prisma 集成做查询过滤 |
| **[Casbin](https://github.com/casbin/node-casbin)** | 多语言库 | ACL/RBAC/ABAC（配置模型） | 应用内 | 多语言后端统一权限模型 |
| **[Cerbos](https://github.com/cerbos/cerbos)** | 策略引擎 (PDP) | RBAC + ABAC（YAML 策略） | 自托管 sidecar | 策略与代码解耦、多服务共享策略 |
| **[Permit.io](https://www.permit.io/)** | 托管控制面 + 本地 PDP | RBAC/ABAC/ReBAC | 托管 + 本地 | 需要可视化策略编辑器、可嵌入的权限管理 UI |
| **[OpenFGA](https://github.com/openfga/openfga)** / **[SpiceDB](https://github.com/authzed/spicedb)** / Permify | Zanzibar 服务 | **ReBAC** | 独立服务 | 类似 Google Docs 的共享模型：文档/文件夹/项目继承 |
| **Postgres RLS** | 数据库层 | 行级策略 | DB | 兜底防线，尤其适合多租户隔离 |

**怎么升级**：Better Auth RBAC → 加 CASL 做前端展示 → 需要"按资源/按关系"授权时，引入 Cerbos（自托管）或 OpenFGA（ReBAC）。

---

## 4. 微前端（Multi-Zones）下的三种认证架构

### 架构 A：同域共享 Session + 集中认证 zone（推荐默认）

```mermaid
flowchart LR
    U["浏览器<br/>Cookie: example.com"] --> G["网关 / rewrites"]
    G -- "/auth/*, /api/auth/*" --> AZ["auth zone<br/>Better Auth 实例"]
    G -- "/dashboard/*" --> Z1["dashboard zone"]
    G -- "/admin/*" --> Z2["admin zone<br/>用户/角色管理后台"]
    Z1 & Z2 --> PKG["packages/auth<br/>getSession, can(), 权限定义"]
    AZ & PKG --> DB[("Postgres<br/>user / session / org / member")]
```

- 所有 zone 在**同一域名**下，Session Cookie 天然共享；如果用了子域名，开启 Better Auth 的 `crossSubDomainCookies`。
- 各 zone 通过共享包 `packages/auth` 用同一套配置和数据库校验 session；或者启用 JWT 插件，由各服务通过 JWKS 做无状态校验。
- 优点：简单，没有额外服务，类型安全。缺点：认证和应用部署在一起，跨系统、跨语言的 SSO 能力较弱（可以用 Better Auth 的 OIDC Provider 能力弥补）。

### 架构 B：独立 IdP + OIDC（企业 / 多系统 SSO）

```mermaid
flowchart LR
    U["浏览器"] --> Z1["Next.js zone A"] & Z2["Next.js zone B"] & L["遗留系统 / 第三方"]
    Z1 & Z2 & L -- "OIDC 授权码 + PKCE" --> IDP["Keycloak / Zitadel / Logto / Casdoor"]
    Z1 & Z2 -- "Access Token (JWT)" --> API["Node API / BFF<br/>JWKS 校验 + 授权引擎"]
    API --> PDP["Cerbos / OpenFGA"]
```

- 每个 zone（或统一的 BFF）是一个 OIDC Client；IdP 统一管理用户、组织、MFA、SAML 和 LDAP 对接。
- 适合：已有多个系统（包括非 Next.js、非 Node 的）需要统一登录，或者企业客户要求 SAML/SCIM。

### 架构 C：托管 SaaS（最快上线）
- Clerk / WorkOS / Auth0，每个 zone 都接入同一个实例的 SDK；Clerk 用 satellite domains 支持多域名。
- 适合：团队小、上线速度优先、可以接受数据放在第三方和按用量计费。

---

## 5. 选型决策

```mermaid
flowchart TD
    S["起点"] --> Q1{"必须自托管 / 数据不出境?"}
    Q1 -- "否" --> Q2{"B2B 企业 SSO / SCIM 是核心?"}
    Q2 -- "是" --> R1["WorkOS"]
    Q2 -- "否" --> R2["Clerk 或 Supabase Auth"]
    Q1 -- "是" --> Q3{"需要给多个异构系统做统一 SSO<br/>或要充当 SAML IdP / 对接 AD?"}
    Q3 -- "是" --> Q4{"多租户 B2B?"}
    Q4 -- "是" --> R3["Zitadel / Logto"]
    Q4 -- "否, 企业内部 / AD" --> R4["Keycloak 或 Casdoor"]
    Q3 -- "否, 主要是 Next.js/Node 自家应用" --> R5["Better Auth<br/>架构 A"]
    R5 --> Q5{"需要资源级 / 关系型权限?"}
    R3 --> Q5
    R4 --> Q5
    Q5 -- "否" --> R6["Better Auth RBAC + CASL"]
    Q5 -- "是" --> R7["+ Cerbos / Permit.io / OpenFGA"]
```

---

## 6. 推荐组合（符合"Node + Next.js + TS + 微前端"）

| 场景 | 推荐栈 |
|---|---|
| **默认推荐** | Better Auth（organization + admin + jwt + 2FA/passkey）+ Drizzle/Prisma + Postgres + CASL + `packages/auth` 共享 |
| 企业多系统 SSO | Keycloak 或 Zitadel（OIDC）+ Next.js 端用 Better Auth `genericOAuth` 或 Auth.js 作为 OIDC Client + Cerbos |
| 国内部署 / 国内社交登录 | Casdoor 或 Logto，或者 Better Auth 自定义 OAuth Provider（微信/钉钉/飞书） |
| 快速上线 | Clerk（Organizations + Permissions） |
| 协作类产品（文档/项目共享） | 以上任意认证方案 + OpenFGA / SpiceDB |

---

## 7. 关键实现示例（Better Auth + Next.js 16）

**共享权限定义** `packages/auth/permissions.ts`
```ts
import { createAccessControl } from 'better-auth/plugins/access';
import { defaultStatements, adminAc } from 'better-auth/plugins/organization/access';

export const statement = {
  ...defaultStatements,               // 保留 organization/member/invitation 内置动作
  project: ['create', 'read', 'update', 'delete'],
  billing: ['read', 'update'],
} as const;

export const ac = createAccessControl(statement);

export const member = ac.newRole({ project: ['read'] });
export const editor = ac.newRole({ project: ['create', 'read', 'update'] });
export const admin  = ac.newRole({ ...adminAc.statements, project: ['create', 'read', 'update', 'delete'], billing: ['read'] });
```

**服务端实例** `packages/auth/server.ts`
```ts
import { betterAuth } from 'better-auth';
import { organization, admin as adminPlugin, jwt } from 'better-auth/plugins';
import { ac, member, editor, admin } from './permissions';

export const auth = betterAuth({
  database: /* drizzleAdapter(db, { provider: 'pg' }) */ undefined as any,
  emailAndPassword: { enabled: true },
  plugins: [
    organization({ ac, roles: { member, editor, admin } }),
    adminPlugin(),          // 平台级用户管理：列表、封禁、模拟登录、设置角色
    jwt(),                  // 暴露 JWKS，供非 Next.js 服务做无状态校验
  ],
  // 如果各 zone 分布在不同子域名：
  // advanced: { crossSubDomainCookies: { enabled: true, domain: '.example.com' } },
});
```

**乐观检查** `apps/*/proxy.ts`（Next.js 16，原 middleware）
```ts
import { NextRequest, NextResponse } from 'next/server';
import { getSessionCookie } from 'better-auth/cookies';

export function proxy(req: NextRequest) {
  if (!getSessionCookie(req)) {
    return NextResponse.redirect(new URL(`/auth/sign-in?next=${req.nextUrl.pathname}`, req.url));
  }
  return NextResponse.next();
}
export const config = { matcher: ['/dashboard/:path*'] };
```

**真正的授权放在数据访问层（DAL）**
```ts
import 'server-only';
import { headers } from 'next/headers';
import { auth } from '@repo/auth/server';

export async function updateProject(id: string, data: unknown) {
  const ok = await auth.api.hasPermission({
    headers: await headers(),
    body: { permissions: { project: ['update'] } },
  });
  if (!ok?.success) throw new Error('FORBIDDEN');
  // ... 写数据库（建议同时用 tenant_id / RLS 做兜底隔离）
}
```

> [!WARNING]
> 以上 API 名称参照 Better Auth 当前文档，版本迭代很快（目前为 1.x），落地前请对照 [Organization 插件](https://better-auth.com/docs/plugins/organization)、[Admin 插件](https://better-auth.com/docs/plugins/admin)、[Next.js 集成](https://better-auth.com/docs/integrations/next) 文档核对。

---

## 8. 微前端特有的检查清单

| 问题 | 做法 |
|---|---|
| 跨 zone 登录态 | 同域 HttpOnly + Secure + SameSite=Lax 的 Cookie；登录、登出统一走 auth zone |
| 登出同步 | 服务端删除 session；其他标签页用 `BroadcastChannel` 通知刷新 |
| 权限定义一致 | `packages/auth` 作为唯一权威来源，前后端共用同一份 statement 类型 |
| 前端 UI 权限 | CASL / `hasPermission` 只控制"显示什么"，**不能替代**服务端校验 |
| Server Actions | 每个 action 内部都要重新鉴权；跨 zone 调用需配置 `serverActions.allowedOrigins` |
| 多租户隔离 | session 中带 `activeOrganizationId`，查询时强制加 `tenant_id`，再用 Postgres RLS 兜底 |
| 非 Next.js 服务 | 通过 JWKS 校验 JWT，或调用 auth zone 的 session 接口 |
| 审计 | 记录登录、角色变更、模拟登录、敏感操作日志；Zitadel/Keycloak 自带审计 |
| 企业客户 | SSO（SAML/OIDC）+ SCIM 自动开通/回收账号：Better Auth `sso` + `scim` 插件，或 WorkOS / Keycloak |

---

## 9. 参考链接
- [Better Auth](https://better-auth.com/) · [Auth.js 并入 Better Auth](https://better-auth.com/blog/authjs-joins-better-auth) · [从 Auth.js 迁移](https://better-auth.com/docs/guides/next-auth-migration-guide)
- [Next.js 官方认证指南](https://nextjs.org/docs/app/guides/authentication) · [proxy.ts](https://nextjs.org/docs/app/api-reference/file-conventions/proxy)
- [LogRocket：2026 Next.js 认证库实测](https://blog.logrocket.com/best-auth-library-nextjs-2026/) · [Supabase：2026 Next.js 认证方案](https://supabase.com/kb/guides/best-nextjs-authentication-providers)
- [Permit.io：何时在 Better Auth 之上加策略引擎](https://www.permit.io/blog/better-auth-fine-grained-authorization)
- [开源 IdP 对比 2026（Skycloak）](https://skycloak.io/blog/open-source-authentication-comparison-2026/) · [Self-hosted vs Managed（SSOJet）](https://ssojet.com/blog/self-hosted-vs-managed-identity)
- [Casbin vs CASL](https://casbin.apache.org/docs/casbin-vs-casl/)
