# 飞书 SSO + 内网域名：Better Auth 落地方案

> 适用约束：200 人以下｜全部 Node / Next.js / TS｜多仓库｜**飞书单点登录**｜**内网域名**
> 前置文档：[better_auth_selfhost_guide.md](./better_auth_selfhost_guide.md)（多仓库"集中会话服务 + SDK"架构保持不变）

> [!IMPORTANT]
> **结论**
> 1. **身份源 = 飞书**，Better Auth 只负责会话、用户表、角色权限。用 Better Auth 的 `genericOAuth` 插件接入飞书（目前**没有内置的飞书 provider**，见 [issue #4051](https://github.com/better-auth/better-auth/issues/4051)）。
> 2. **关闭本地注册和密码登录**，只保留 1-2 个**应急管理员账号**（break-glass），用于飞书故障时登录。
> 3. **去掉 `twoFactor` 和 `passkey` 插件**：MFA 交给飞书；而且 Passkey 在内网域名下限制较多。
> 4. 内网部署的**唯一出网需求**：auth 服务需要能访问 `accounts.feishu.cn` 和 `open.feishu.cn`。浏览器跳转本身不需要飞书访问你们的内网。
> 5. **离职自动禁用**：用飞书 Node SDK 的**长连接（WebSocket）**订阅通讯录事件，**不需要公网回调地址**，正好适合内网。

---

## 1. 登录时序

```mermaid
sequenceDiagram
    participant U as 浏览器 / 飞书客户端
    participant Z as 业务 zone<br/>dashboard.corp.example.com
    participant A as auth zone<br/>Better Auth
    participant F as 飞书开放平台
    U->>Z: 访问 /dashboard
    Z->>Z: proxy.ts 发现没有 session cookie
    Z-->>U: 302 跳转 /auth/sign-in?next=/dashboard
    U->>A: signIn.social provider=feishu
    A-->>U: 302 跳转 accounts.feishu.cn/open-apis/authen/v1/authorize<br/>带 client_id, redirect_uri, state, PKCE
    U->>F: 飞书登录或授权（已登录飞书时无需再操作）
    F-->>U: 302 跳回 redirect_uri?code=xxx 内网地址
    U->>A: /api/auth/callback/feishu?code
    A->>F: 服务端用 code 换 token（出网）
    A->>F: 获取 user_info（出网）
    A->>A: 校验 tenant_key，创建或更新用户，创建 session
    A-->>U: Set-Cookie，302 跳回 /dashboard
```

> 重定向地址可以是**内网域名**：回调是由用户浏览器完成的，飞书服务器不会访问你们的内网。飞书后台的「安全设置 → 重定向 URL」需要填写完整的回调地址。

---

## 2. 网络与域名规划

```mermaid
flowchart LR
    subgraph 内网
        U["员工终端<br/>信任内部 CA"] --> GW["内网网关 Nginx/Ingress<br/>https://*.corp.example.com"]
        GW --> AZ["auth zone"] & Z1["各业务 zone"]
        AZ --> PG[("Postgres")] & VK[("Valkey")]
        EV["feishu-sync worker<br/>单副本"] --> PG
    end
    AZ -- "出网白名单 / 代理" --> FS["accounts.feishu.cn<br/>open.feishu.cn"]
    EV -- "WebSocket 长连接 出网" --> FS
```

| 项 | 建议 |
|---|---|
| 域名 | 用**公司已注册域名的子域名**，内网单独解析（split DNS），例如 `*.corp.example.com`。**不要用 `.local`**（会和 mDNS 冲突），也尽量不要用不存在的私有顶级域名 |
| 统一入口 | 推荐所有 zone 走**同一个主机名**，按路径区分（`portal.corp.example.com/dashboard`），Cookie 天然共享；如果每个 zone 一个子域名，就开启 `crossSubDomainCookies`，域设为 `.corp.example.com` |
| HTTPS | **必须使用 HTTPS**（Cookie 要带 `Secure`）。证书用内部 CA（cert-manager + 私有 CA / step-ca / AD CS），根证书通过 MDM 下发到员工终端；如果拥有该公网域名，也可以用 ACME DNS-01 签发公网证书，终端不需要额外配置 |
| 出网 | 只有 auth zone 和 sync worker 需要访问 `accounts.feishu.cn`、`open.feishu.cn`（443）。如果走出网代理，Node 22/24 下可用 `NODE_USE_ENV_PROXY=1` + `HTTPS_PROXY`，或者 undici 的 `EnvHttpProxyAgent`（视 Node 版本而定，**需要实测**） |
| 头像 | `avatar_url` 指向飞书 CDN，员工浏览器需要能访问外网；如果不能，就在同步时把头像转存到内网对象存储 |

---

## 3. 飞书开放平台配置

1. 创建**企业自建应用**，启用「网页应用」能力。
2. 「安全设置 → 重定向 URL」：`https://portal.corp.example.com/api/auth/callback/feishu`（测试和预发环境各配一条）。
3. 权限（按需申请）：
   - 获取用户基本信息（登录必需）
   - `contact:user.employee_id:readonly`：获取 `user_id`（**推荐**，作为稳定主键）
   - 获取用户邮箱（可选）
   - 通讯录只读、部门信息（同步用）
4. 「事件与回调」→ 订阅方式选择**使用长连接接收事件**，订阅：员工离职、员工信息变更、部门变更等通讯录事件。
5. 设置应用**可用范围**（哪些部门可以使用），这是第一道准入控制。

---

## 4. 用户 ID 怎么选（关键）

| 飞书 ID | 范围 | 建议 |
|---|---|---|
| `open_id` | **每个应用不同** | ❌ 不要作为主键：换了应用或开了多个应用，ID 就对不上 |
| `union_id` | 同一开发者（企业）下的所有应用一致 | ✅ 可以作为主键 |
| `user_id` | 企业内员工 ID，**需要额外权限** | ✅ **推荐**：可以直接和 HR、通讯录 API、事件数据对应 |

- Better Auth 的 `account.accountId` 存 `user_id`（或 `union_id`），并在 `user` 表上增加 `feishuUserId` 字段（`input: false`，防止用户自改），方便同步时查找。
- 实测：`input: false` 的字段 **`mapProfileToUser` 写不进去**，要在 `databaseHooks.account.create.after` 里用 `account.accountId` 写入。
- Better Auth 的 `user.email` **必填且唯一**，但飞书用户不一定有邮箱 → 依次取 `enterprise_email`、`email`，都没有时生成一个不可投递的占位邮箱 `${user_id}@feishu.invalid`。**不要用邮箱匹配身份。**

---

## 5. Better Auth 配置（auth 仓库）

```ts
// auth/src/lib/auth.ts —— API 以 Better Auth 1.7 文档为准，上线前务必实测
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { genericOAuth, admin, organization } from 'better-auth/plugins';

const FEISHU = {
  authorize: 'https://accounts.feishu.cn/open-apis/authen/v1/authorize',
  // v3 修正了 v2 的 PKCE 校验行为；v2 端点：https://open.feishu.cn/open-apis/authen/v2/oauth/token
  token: 'https://accounts.feishu.cn/oauth/v3/token',
  userInfo: 'https://open.feishu.cn/open-apis/authen/v1/user_info',
};

export const auth = betterAuth({
  baseURL: 'https://portal.corp.example.com',
  secret: process.env.BETTER_AUTH_SECRET!,
  database: drizzleAdapter(db, { provider: 'pg' }),
  secondaryStorage: valkeyStorage,
  trustedOrigins: ['https://portal.corp.example.com'],

  // 只给应急管理员用：不允许注册，账号由运维脚本预先创建
  emailAndPassword: { enabled: true, disableSignUp: true },

  session: {
    expiresIn: 60 * 60 * 12,          // 12 小时；过期后会跳转飞书重新登录，用户通常无感
    updateAge: 60 * 60,
    cookieCache: { enabled: false },   // 实测：开启会让 hook 写入的角色/封禁延迟生效，会话从 Valkey 读即可
  },

  plugins: [
    genericOAuth({
      config: [{
        providerId: 'feishu',
        clientId: process.env.FEISHU_APP_ID!,
        clientSecret: process.env.FEISHU_APP_SECRET!,
        authorizationUrl: FEISHU.authorize,
        tokenUrl: FEISHU.token,
        pkce: true,
        scopes: ['contact:user.employee_id:readonly'],
        // 飞书的 user_info 包在 { code, msg, data } 里，必须自定义解析
        // 实测：飞书 token 端点用 JSON body，需自定义 getToken（见参考实现 auth/src/lib/auth.ts）
        getToken: feishuGetTokenJson,
        getUserInfo: async (tokens) => {
          const res = await fetch(FEISHU.userInfo, {
            headers: { Authorization: `Bearer ${tokens.accessToken}` },
          });
          const body = await res.json();
          if (body.code !== 0) return null;
          const d = body.data;
          if (d.tenant_key !== process.env.FEISHU_TENANT_KEY) return null; // 只允许本企业用户
          const id = d.user_id ?? d.union_id;
          return {
            id,
            name: d.name,
            email: d.enterprise_email || d.email || `${id}@feishu.invalid`,
            emailVerified: true,
            image: d.avatar_url,
          };
        },
      }],
    }),
    admin(),           // 平台级角色、封禁、撤销会话（离职时使用）
    organization(),    // 可选：需要"部门/团队级角色"时再启用，见第 7 节
  ],
});
```

> [!WARNING]
> **必须实测的地方**（参考实现已在 mock 上验证 JSON token 交换与租户校验，真实飞书仍需联调）
> - 飞书 token 端点对请求体格式的要求（JSON 还是 form-urlencoded）以及返回字段，是否和 `genericOAuth` 的默认实现兼容。如果不兼容，就用插件提供的自定义 token 交换钩子，或在 auth zone 写一个小的适配层。
> - 授权地址要求的参数名（`client_id` / `app_id`、`scope` 的分隔符）。
> - 在飞书客户端的内置浏览器里，标准跳转流程是否能免确认登录（通常已登录飞书时会直接回调）。如果需要完全无跳转的体验，再考虑用 JSAPI `tt.requestAccess` 获取 code 的方案（实现成本更高）。

**前端登录按钮**（auth zone 的 `/auth/sign-in` 页面）
```ts
// Better Auth 1.7：genericOAuth 的 provider 走标准 social 流程，没有 signIn.oauth2 / genericOAuthClient
await authClient.signIn.social({ provider: 'feishu', callbackURL: next ?? '/' });
```
建议登录页**自动发起跳转**（没有 session 时直接跳飞书），用户基本看不到登录页；应急管理员入口放在隐藏路径，并且只允许运维网段访问。

---

## 6. 用户生命周期：离职、调岗同步

```mermaid
flowchart LR
    FS["飞书通讯录事件"] -- "长连接 WebSocket" --> W["feishu-sync worker<br/>@larksuiteoapi/node-sdk WSClient"]
    W -- "员工离职" --> D["admin.banUser + 撤销该用户所有 session"]
    W -- "信息变更" --> U["更新姓名、头像、部门"]
    W -- "部门变更" --> T["同步 team / 部门表"]
    CR["每日定时全量对账<br/>通讯录 API"] --> W
```

| 要点 | 说明 |
|---|---|
| 长连接 | 只有**企业自建应用**支持；服务器只需要出网，**不需要公网 IP 或回调地址** |
| 副本数 | 每个应用最多 50 个长连接；sync worker **只跑 1 个副本**（或者用 leader 选举），不要让每个 auth 副本都去连 |
| 幂等 | 按事件 ID 去重（存进 Valkey），防止重复处理 |
| 兜底 | 事件可能丢失 → **每晚全量对账**：拉取通讯录，把不在职的用户封禁 |
| 生效速度 | 封禁并删除该用户全部会话（DB + Valkey）；auth zone 未开 cookieCache，下游下一次请求即 401（参考实现已验证） |

---

## 7. 角色与权限映射

公司内部系统通常的需求是：**"谁可以使用哪个子系统、在子系统里是什么角色"**。

| 层 | 做法 |
|---|---|
| 准入 | 飞书应用的「可用范围」+ 校验 `tenant_key` |
| 平台角色 | `admin` 插件：`super_admin` / `user` |
| 子系统角色 | **方案一（推荐，简单）**：启用 `organization` 插件，只建**一个组织（公司）**，用 `createAccessControl` 定义 `dashboard:*`、`crm:*` 等权限声明，开启 dynamicAccessControl，由管理员在 admin zone 给成员分配角色<br/>**方案二**：每个子系统对应一个 organization（各自管理成员），适合子系统之间相互独立、由不同团队管理的情况 |
| 按部门自动授权 | sync worker 把飞书部门同步为 team，配置"部门 → 默认角色"的映射规则（例如：财务部默认拥有 `finance:read`） |
| 前端 | SDK 返回权限列表 → CASL 控制菜单和按钮显示 |
| 审计 | 记录登录、角色分配、封禁事件 |

---

## 8. 插件清单（更新后）

| 插件 | 状态 |
|---|---|
| `genericOAuth`（飞书） | ✅ 必选 |
| `admin` | ✅ 必选 |
| `organization` + dynamicAccessControl | ✅ 推荐 |
| `emailAndPassword` | ⚠️ 只给应急管理员用，`disableSignUp: true` |
| `twoFactor` / `passkey` | ❌ 去掉（交给飞书 MFA） |
| `jwt` | ⏸ 第二阶段（高 QPS 接口） |
| `sso` / `scim` / `oauth-provider` | ❌ 不需要 |

---

## 9. 风险清单

| 风险 | 对策 |
|---|---|
| 飞书故障或出网中断 → 所有人无法登录 | 已登录用户在 session 有效期内不受影响；准备应急管理员账号；监控出网连通性 |
| `FEISHU_APP_SECRET` 泄露 | 只放在 auth 仓库的密钥管理中，定期在飞书后台重置 |
| 用了 `open_id` 作为主键，后来换应用导致 ID 对不上 | 一开始就用 `user_id` / `union_id` |
| 内部 CA 证书没有下发到所有终端 | 通过 MDM 统一下发；或者使用公网域名的 ACME 证书 |
| 飞书接口版本变化（v2 → v3） | 封装在 auth zone 的一个模块里，订阅飞书开放平台的更新公告 |

---

## 参考
- [飞书：浏览器网页接入指南](https://open.feishu.cn/document/sso/web-application-end-user-consent/guide)
- [飞书：获取授权码](https://open.feishu.cn/document/authentication-management/access-token/obtain-oauth-code) · [获取 user_access_token（v3）](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/authentication-management/access-token/get-user-access-token-v3)
- [飞书：使用长连接接收事件](https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case?lang=zh-CN) · [Node SDK 处理事件](https://open.feishu.cn/document/server-side-sdk/nodejs-sdk/handling-events?lang=zh-CN)
- [Better Auth Generic OAuth](https://better-auth.com/docs/plugins/generic-oauth) · [Admin](https://better-auth.com/docs/plugins/admin) · [Organization](https://better-auth.com/docs/plugins/organization)
