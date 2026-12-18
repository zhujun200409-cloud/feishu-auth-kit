# 遗漏项检查 + 现有应用快速迁移手册

> 背景：200 人以下｜全部 Node / Next.js / TS｜多仓库｜飞书 SSO｜内网域名｜Better Auth 集中部署 + `@org/auth-sdk`
> 相关文档：[better_auth_selfhost_guide.md](./better_auth_selfhost_guide.md) · [feishu_sso_intranet.md](./feishu_sso_intranet.md)

---

# 第一部分：之前没讨论到的点（按优先级）

## 🔴 高优先级（不做会出问题）

| # | 遗漏项 | 为什么重要 | 建议 |
|---|---|---|---|
| 1 | **数据权限（行级 / 字段级）** | 企业内部系统真正的难点往往不是"能不能进这个菜单"，而是"能看到哪些数据"：本人、本部门、下属部门、全部 | 功能权限放在 Better Auth（RBAC）；数据权限由**各业务服务自己负责**，SDK 统一提供 `user.feishuUserId`、`departmentIds`、`dataScope`，SQL 层加过滤条件或用 Postgres RLS |
| 2 | **服务间调用与后台任务的身份** | 定时任务、消息队列消费者、服务之间调用时没有用户 Cookie | 用 Better Auth `apiKey` 插件给每个服务签发 key；或内部签发短期 JWT（此时第二阶段的 `jwt` 插件要提前启用） |
| 3 | **已有应用的用户 ID 映射** | 各应用已有自己的 `users` 表和外键；如果以前用不同的飞书应用登录，存下来的 `open_id` **彼此对不上** | 见第二部分第 5 节 |
| 4 | **E2E 测试没法走飞书登录** | 飞书登录页没法自动化（可能有风控或验证码） | 非生产环境启用 Better Auth [`testUtils` 插件](https://better-auth.com/docs/plugins/test-utils) 直接创建 session，配合 Playwright 的 `storageState` 复用登录态；**生产配置中绝不能启用** |
| 5 | **本地开发怎么登录** | 每个开发者都跑一套 auth zone 成本高；飞书回调地址也不能填每个人的 IP | SDK 提供 `AUTH_MODE=dev-mock`：本地用假用户（可选择角色）；或共用一套开发环境的 auth zone，本地通过 dev 网关接入 |
| 6 | **审计日志与合规** | 内部系统通常要满足等保要求；《网络安全法》要求网络日志**至少保存 6 个月** | auth zone 记录登录、登出、角色变更、封禁、模拟登录；网关保留访问日志；统一采集到 ELK / Loki，保存 ≥ 180 天 |

## 🟡 中优先级（影响体验和效率）

| # | 遗漏项 | 建议 |
|---|---|---|
| 7 | **统一门户和导航** | 一个 portal zone 根据用户权限展示"我能用的系统"；顶栏导航做成 `@org/ui` 的 `<AppShell>` 组件，各 zone 共用（菜单数据由 auth zone 接口返回） |
| 8 | **飞书工作台入口** | 每个子系统在飞书工作台配一个入口，指向对应 zone 的地址；登录统一使用**同一个飞书应用**（工作台入口只是链接） |
| 9 | **飞书消息通知** | 审批、告警等通知用飞书机器人；做成 `@org/notify` 共享包或一个通知服务，不要每个应用各接一遍 |
| 10 | **可观测性** | OpenTelemetry 打通 traceId（网关 → zone → auth zone → DB）；错误监控用自托管的 Sentry 或 GlitchTip；auth zone 的 P99 延迟和错误率要配告警 |
| 11 | **安全响应头和 CSP** | 在网关统一下发 HSTS、X-Frame-Options（飞书工作台如果用 iframe 打开，需要放行对应来源）、CSP |
| 12 | **会话空闲超时** | 敏感系统（财务、HR）可以要求更短的会话：在 SDK 中按 zone 配置 `maxAge`，超时后重新走飞书登录（用户通常无感） |
| 13 | **CI/CD 和镜像模板** | 统一的 Dockerfile（Next.js `output: 'standalone'`）、Helm/K8s 模板、Renovate、私有 npm 配置，打包成仓库脚手架 |

## 🟢 低优先级（以后再说）

- 统一搜索、跨系统收藏
- 多语言
- 管理员"模拟登录"的审批流程（`admin` 插件支持模拟登录，需要配审计）
- 飞书审批和权限申请联动（员工在飞书发起"申请某系统权限"，审批通过后自动授予角色）

---

# 第二部分：现有应用快速迁移手册

## 1. 三条迁移原则

> [!IMPORTANT]
> 1. **只换认证，别顺手升级框架。** 不要同时升级 Next.js 大版本、Pages Router 改 App Router、加 basePath。每多改一项，风险和工作量都会成倍增加。
> 2. **URL 先不动。** 应用原来在 `crm.corp.example.com`，迁移后还在原地址。用 `crossSubDomainCookies`（`.corp.example.com`）共享登录态，**不需要立即改成按路径的 Multi-Zones**。
> 3. **适配层优先。** 保留每个应用里原来的 `getCurrentUser()` 函数签名，只替换内部实现，业务代码基本不用改。

## 2. 四阶段路线

```mermaid
flowchart LR
    P0["阶段 0 盘点<br/>1 周"] --> P1["阶段 1 搭基础设施<br/>2-3 周<br/>auth zone + SDK + 飞书 + 网关"]
    P1 --> P2["阶段 2 逐个迁移应用<br/>每个应用 1-3 天<br/>先挑一个试点"]
    P2 --> P3["阶段 3 收敛<br/>权限集中 + 统一导航<br/>可选：统一域名和路径"]
```

## 3. 阶段 0：应用盘点表（每个应用填一行）

| 字段 | 示例 | 用途 |
|---|---|---|
| 应用 / 仓库 / 负责人 | crm / git/crm / 张三 | 排期 |
| Next.js 版本 | 13.5 / 14 / 15 / 16 | 决定 SDK 用哪个入口 |
| 路由类型 | Pages / App / 混合 | 同上 |
| 自定义服务器 | 无 / Express / Nest | 是否需要 node 入口 |
| **现有认证方式** | 飞书（自建）/ NextAuth / 自研 JWT / 网关 Basic / 无 | 决定迁移方式（见第 4 节） |
| 飞书应用 ID（如有） | cli_xxx | **判断 open_id 能否对上** |
| 用户表与主键 | `users.id` (uuid)，存的是 `open_id` | 决定数据映射方式 |
| 角色和权限存放位置 | 本地 `roles` 表 / 写死在代码里 | 决定阶段 3 的工作量 |
| 访问地址 | crm.corp.example.com | 决定 Cookie 域 |
| 被其他服务调用的接口 | 有 / 无 | 决定是否需要 apiKey |

**迁移顺序**：先迁**用户少、已经接了飞书登录、没有复杂权限**的应用做试点，最后迁核心系统。

## 4. 按现有认证方式选择迁移办法

| 现有方式 | 迁移办法 | 难度 |
|---|---|---|
| **已经自己接了飞书登录** | 删掉自己的 OAuth 回调；登录入口改为跳转 auth zone；`getCurrentUser()` 改为调用 SDK；用 `feishu_user_id` 关联本地用户 | ⭐ |
| **NextAuth / Auth.js** | 移除 NextAuth 路由和 Provider；把 `getServerSession()` / `auth()` 封装成适配函数，内部调用 SDK；`useSession()` 换成 SDK 的 hook | ⭐⭐ |
| **自研 JWT / Session** | 保留原有中间件结构，把"校验 JWT"换成"调用 SDK 的 getSession"；过渡期两种方式都接受（见第 7 节） | ⭐⭐ |
| **网关 Basic Auth / IP 白名单** | 加上 `proxy.ts`（或 `middleware.ts`）守卫 + SDK；网关上的限制可以暂时保留作为第二道防线 | ⭐ |
| **完全没有认证** | 同上 | ⭐ |

## 5. 用户数据映射（最容易踩坑）

```mermaid
flowchart LR
    BA["Better Auth user<br/>id, feishuUserId"] -- "feishu_user_id 关联" --> L["应用本地 users 表<br/>id 不变, 新增 feishu_user_id 和 auth_user_id"]
    L --> B["业务表外键<br/>继续指向本地 users.id"]
```

- **不迁移业务外键**：本地 `users.id` 保持不变，只新增 `feishu_user_id` 和 `auth_user_id` 两列。
- **首次访问时自动关联（JIT）**：SDK 拿到 session 后，适配层用 `feishu_user_id` 查本地用户，查不到就新建一条或进行绑定。
- ⚠️ **`open_id` 陷阱**：`open_id` 是**每个飞书应用各自独立**的。如果老应用用的是另一个飞书应用、存的是 `open_id`，那么需要：
  1. 用**老应用的凭证**调用通讯录接口，把 `open_id` 批量换成 `user_id` / `union_id`；
  2. 写入本地表的 `feishu_user_id` 列；
  3. 换完之后，老的飞书应用才能下线。
- 如果老应用存的是 `union_id` 或 `user_id`，就可以直接关联。

## 6. SDK 必须适配多种运行环境（迁移的关键）

现有应用版本不一，`@org/auth-sdk` 应该提供**多个入口**：

| 入口 | 适用 | 提供的能力 |
|---|---|---|
| `@org/auth-sdk/next-app` | App Router（Next 13.4–16） | `getSession()`、`requirePermission()`（内部统一 `await headers()`，在 14 的同步 API 上也能用） |
| `@org/auth-sdk/next-pages` | Pages Router | `getSessionFromReq(req)`，用于 `getServerSideProps` / API Routes；`withAuth()` 高阶函数 |
| `@org/auth-sdk/edge` | `middleware.ts`（≤15）/ `proxy.ts`（16） | `authGuard(req)`：只检查 Cookie 是否存在，然后跳转到登录页 |
| `@org/auth-sdk/node` | Express / Koa / Nest / 自定义服务器 | `requireAuth()` 中间件，从 `req.headers.cookie` 读取 |
| `@org/auth-sdk/react` | 客户端 | `useSession()`、`<Can>`（CASL）、`signOut()` |

```ts
// 适配层示例：应用里原来的 lib/current-user.ts —— 函数签名不变
import { getSession } from '@org/auth-sdk/next-app';
import { db } from './db';

export async function getCurrentUser() {
  const s = await getSession();
  if (!s) return null;
  const feishuId = s.user.feishuUserId;
  // JIT：按 feishu_user_id 关联或创建本地用户，业务代码继续使用本地 user.id
  return db.user.upsert({
    where: { feishuUserId: feishuId },
    update: { name: s.user.name, authUserId: s.user.id },
    create: { feishuUserId: feishuId, name: s.user.name, authUserId: s.user.id },
  });
}
```

> `peerDependencies` 声明 `next: ">=13.4"`、`react: ">=18"`，SDK 内部**不要**依赖特定的 Next.js 版本。

## 7. 切换与回滚

| 步骤 | 做法 |
|---|---|
| 开关 | 每个应用加一个环境变量 `AUTH_MODE=legacy|central`，适配层根据它选择实现 |
| 过渡期 | 可选：`central` 模式下，如果拿不到中心 session，再尝试读老 session（最多保留 2 周） |
| 切换 | 发布后**让老 session 全部失效**，让用户重新登录。走飞书登录基本无感，**不需要迁移会话数据** |
| 回滚 | 把 `AUTH_MODE` 改回 `legacy` 并重新部署，老代码在过渡期内不删除 |
| 清理 | 稳定运行 2–4 周后，删除老的认证代码和老飞书应用的回调配置 |

## 8. 阶段 3：权限集中（迁移完之后再做）

1. 先**保留各应用自己的角色表**，迁移期只换"认证"。
2. 在 auth zone 的权限声明里给每个应用加一个命名空间（如 `crm:*`、`erp:*`）。
3. 写脚本把各应用本地的角色分配导入 Better Auth 的 member role。
4. 应用把权限判断从本地查表改为调用 `requirePermission({ crm: ['read'] })`，按页面或接口逐步替换。
5. 本地角色表改为只读，最后删除。

## 9. 单个应用迁移 checklist（每个应用 1–3 天）

- [ ] 安装 `@org/auth-sdk`，配置 `AUTH_INTERNAL_URL`、`PUBLIC_ORIGIN`、`AUTH_MODE`
- [ ] 添加守卫：`middleware.ts`（≤15）或 `proxy.ts`（16），未登录跳转 `https://portal.corp.example.com/auth/sign-in?next=<当前地址>`
- [ ] 替换 `getCurrentUser()` 的实现（适配层），本地用户表增加 `feishu_user_id` / `auth_user_id` 列并迁移数据
- [ ] 如有 `open_id`：执行 ID 转换脚本
- [ ] 登出按钮改为调用 SDK 的 `signOut()`（统一由 auth zone 处理）
- [ ] 服务端每个 Server Action / API 都要确认经过 `requireSession()`
- [ ] 被其他服务调用的接口：改为接受 apiKey 或内部 JWT
- [ ] auth zone 的 `trustedOrigins` 加上该应用的 origin；网关 / DNS 确认在 `.corp.example.com` 下
- [ ] E2E：用 testUtils 生成登录态，覆盖登录、越权访问、登出
- [ ] 预发环境验证 → 生产灰度发布 → 观察 auth zone 的延迟和错误率
- [ ] 2–4 周后删除老的认证代码

## 10. 工作量粗估

| 项 | 人力 |
|---|---|
| 阶段 1：auth zone + 飞书 + SDK（五个入口）+ 网关 + 测试工具 | 平台组 2 人 × 2–3 周 |
| 阶段 2：每个应用 | 应用负责人 1 人 × 1–3 天（有 `open_id` 转换的额外加 1 天） |
| 阶段 3：权限集中 | 每个应用 2–5 天，可以穿插在日常迭代里 |

---

## 参考
- [Better Auth Test Utils](https://better-auth.com/docs/plugins/test-utils) · [Playwright 认证状态复用](https://playwright.dev/docs/auth)
- [Next.js 16 升级指南](https://nextjs.org/docs/app/guides/upgrading/version-16) · [Codemods](https://nextjs.org/docs/app/guides/upgrading/codemods)（升级框架请**单独排期**，不要和认证迁移混在一起）
- [Next.js Multi-Zones](https://nextjs.org/docs/app/guides/multi-zones) · [basePath](https://nextjs.org/docs/app/api-reference/config/next-config-js/basePath)
- [从 Auth.js 迁移到 Better Auth](https://better-auth.com/docs/guides/next-auth-migration-guide)
