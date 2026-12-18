# 微前端（微应用）架构调研：面向 Node / Next.js / TypeScript

> 调研时间：2026-12 ｜ 资料来源：GitHub 仓库/Issue、Next.js 与 Vercel 官方文档、Module Federation 官方、Thoughtworks 技术雷达

> [!IMPORTANT]
> **核心结论（2026 年底）**
> 1. **Next.js App Router 的官方推荐方案是 Multi-Zones（按路由拆分）**，可配合 `@vercel/microfrontends` 使用。
> 2. **`@module-federation/nextjs-mf` 已进入维护/EOL 阶段**：从未支持 App Router，维护者预计只能用到 2026 年中至年底，届时会从 CI 移除测试（[core#3153](https://github.com/module-federation/core/issues/3153)）。**新项目不要再基于它构建。**
> 3. 如果确实需要**运行时组件级联邦（Module Federation）+ SSR/RSC**，MF 核心团队目前推荐 **Modern.js + Rspack**，而不是 Next.js。
> 4. 如果要把多技术栈（Vue/React/老系统）**嵌入同一页面**，应使用 qiankun 3 / wujie / micro-app / single-spa 这类**运行时容器**，Next.js 适合当“基座”或独立 zone，不太适合当被嵌入的子应用。

---

## 1. 方案分类（按“在哪里组合”划分）

```mermaid
flowchart TD
    A["微前端组合方式"] --> B["构建时组合"]
    A --> C["服务端 / 边缘组合"]
    A --> D["客户端运行时组合"]
    B --> B1["Monorepo + 共享包<br/>Turborepo / Nx / pnpm workspace"]
    B --> B2["npm 包发布<br/>按版本集成"]
    C --> C1["路由级拆分<br/>Next.js Multi-Zones / 反向代理 / CDN 路由"]
    C --> C2["页面片段拼装<br/>SSI / ESI / Podium / Tailor"]
    D --> D1["模块联邦<br/>Module Federation 2.0 / Native Federation"]
    D --> D2["应用容器<br/>single-spa / qiankun / micro-app / wujie / garfish"]
    D --> D3["Web Components / iframe"]
```

| 方式 | 独立部署 | 技术栈异构 | SSR/SEO | 隔离性 | 复杂度 | 典型场景 |
|---|---|---|---|---|---|---|
| Monorepo 共享包 | ❌（需重新构建宿主） | ❌ | ✅ | 低 | 低 | 团队不多、只是想拆代码 |
| **Multi-Zones / 路由拆分** | ✅ | ✅（每个 zone 可不同框架） | ✅ | 高（进程级） | 低-中 | **Next.js 首选**，按业务域拆分 |
| 服务端片段拼装（ESI/Podium） | ✅ | ✅ | ✅ | 中 | 中-高 | 电商页面多团队共建 |
| Module Federation | ✅ | ⚠️（同框架为主） | ⚠️ 依赖框架支持 | 低（共享运行时） | 高 | 同页面多团队组件、共享依赖 |
| 应用容器（qiankun 等） | ✅ | ✅ | ❌（主要 CSR） | 中（JS 沙箱 + CSS 隔离） | 中 | 中后台、遗留系统整合 |
| iframe | ✅ | ✅ | ❌ | 最高 | 低 | 第三方/强隔离 |
| Web Components | ✅ | ✅ | ⚠️（Declarative Shadow DOM） | 中 | 中 | 跨框架小部件 |

---

## 2. Next.js 生态专项

### 2.1 Multi-Zones（官方，App Router 支持）✅ 推荐
- 文档：[Next.js Multi-Zones Guide](https://nextjs.org/docs/app/guides/multi-zones)
- 原理：一个域名下多个独立 Next.js 应用，各自负责一组路径（如 `/blog/*`、`/dashboard/*`），通过 `rewrites` 或边缘路由转发。
- 关键配置：

```ts
// apps/blog/next.config.ts —— 子 zone
import type { NextConfig } from 'next';
const config: NextConfig = {
  assetPrefix: '/blog-static',          // 避免 /_next 静态资源冲突
};
export default config;

// apps/web/next.config.ts —— 主 zone（入口）
const config: NextConfig = {
  async rewrites() {
    return [
      { source: '/blog', destination: `${process.env.BLOG_DOMAIN}/blog` },
      { source: '/blog/:path+', destination: `${process.env.BLOG_DOMAIN}/blog/:path+` },
      { source: '/blog-static/:path+', destination: `${process.env.BLOG_DOMAIN}/blog-static/:path+` },
    ];
  },
};
```

- 注意事项：
  - 跨 zone 跳转是**硬导航**，要用 `<a>` 而不是 `<Link>`（或用 `@vercel/microfrontends` 的预取能力缓解）。
  - Server Actions 跨域需配置 `experimental.serverActions.allowedOrigins`。
  - 共享登录态：用同域 Cookie（同一顶级域名）+ 统一鉴权中间件。
  - 共享 UI：通过 monorepo 内的 `packages/ui` 在构建时共享。

### 2.2 Vercel Microfrontends（`@vercel/microfrontends`）
- 仓库：[vercel/microfrontends](https://github.com/vercel/microfrontends) ｜ 示例：[microfrontends-nextjs-app-multi-zone](https://github.com/vercel-labs/microfrontends-nextjs-app-multi-zone) ｜ [文档](https://vercel.com/docs/microfrontends)
- 在 Multi-Zones 基础上提供：`microfrontends.json` 声明路由归属、CDN 层路由、本地开发代理、跨应用 Link 预取/预渲染、支持 Next.js / SvelteKit / Vite。
- ⚠️ 平台绑定 Vercel；有第三方文章提到 Pro 计划超过免费额度后按项目收费，选型前请核实最新价格。自托管可用 Nginx / Cloudflare Workers / API Gateway 自己实现同样的路由规则。

### 2.3 Module Federation 与 Next.js（⚠️ 不推荐新项目使用）
| 项目 | 状态 |
|---|---|
| [`@module-federation/nextjs-mf`](https://module-federation.io/integrations/framework/nextjs/) | 仅支持 Pages Router，已进入维护/EOL（[#3153](https://github.com/module-federation/core/issues/3153)） |
| Turbopack | **不支持** webpack Module Federation（[讨论 #69836](https://github.com/vercel/next.js/discussions/69836)）；Next.js 16 默认使用 Turbopack |
| Rspack + Next.js | Rspack 官方表示正在和 Next.js 讨论 MF 支持（[博客](https://rspack.rs/blog/rspack-next-partner)），尚无正式结论 |

**替代方案**：需要 MF + SSR 时用 [Modern.js](https://modernjs.dev/guides/topic-detail/module-federation/introduce.html)（`@module-federation/modern-js-v3`，Thoughtworks 雷达 2026-04 评为 *Trial*）；纯 CSR 场景用 Rspack/Vite + MF 2.0。

### 2.4 Next.js 作为“基座”嵌入其他微应用
- Next.js（基座）+ 客户端组件中通过 `'use client'` + `useEffect` 加载 qiankun / wujie / micro-app 子应用。
- 子应用最好是 CSR 的 Vite/React/Vue 应用；Next.js 作为**被嵌入**的子应用时，SSR、`/_next` 资源路径、路由劫持都会带来麻烦，通常改用 **wujie（iframe 沙箱）** 或直接 **iframe**。

---

## 3. GitHub 主流项目清单

### 3.1 模块联邦类
| 项目 | 说明 | TS/Node 适配 |
|---|---|---|
| [module-federation/core](https://github.com/module-federation/core) | MF 2.0 官方运行时，支持 webpack / Rspack，含类型提示（dts 插件）、manifest、Devtools、Bridge | ✅ 自动生成远程模块类型 |
| [module-federation/vite](https://github.com/module-federation/vite) | Vite 官方 MF 插件，支持原生 import map 模式 | ✅ |
| [originjs/vite-plugin-federation](https://github.com/originjs/vite-plugin-federation) | 社区较早的 Vite MF 插件 | ✅ |
| [native-federation](https://native-federation.com/) | 基于 ESM + Import Maps 的“标准化 MF”，与构建工具无关（Angular 支持最好） | ✅ |
| [module-federation/module-federation-examples](https://github.com/module-federation/module-federation-examples) | 大量示例集合 | — |

### 3.2 应用容器 / 运行时框架
| 项目 | 维护方 | 特点 |
|---|---|---|
| [single-spa/single-spa](https://github.com/single-spa/single-spa) | 社区 | 鼻祖级，生命周期 + 路由编排，配合 SystemJS / import-map |
| [umijs/qiankun](https://github.com/umijs/qiankun) | 蚂蚁 | **3.0 已于 2026-12 发布**：原生 ESM 沙箱、支持 Vite、CSS `@scope` 样式隔离、客户端流式渲染（[发布说明](https://www.qiankunjs.com/blog/qiankun-3.0)） |
| [Tencent/wujie](https://github.com/Tencent/wujie) | 腾讯 | iframe 做 JS 沙箱 + WebComponent 渲染，隔离性强，接入成本低 |
| [jd-opensource/micro-app](https://github.com/jd-opensource/micro-app) | 京东 | 类 WebComponent `<micro-app>` 标签，接入简单 |
| [web-infra-dev/garfish](https://github.com/web-infra-dev/garfish) | 字节 | 沙箱 + 路由 + 通信全家桶 |
| [ice-lab/icestark](https://github.com/ice-lab/icestark) | 阿里飞冰 | 中后台场景 |
| [smapiot/piral](https://github.com/smapiot/piral) | 社区 | “Pilet” 插件化微前端，TS 优先，带 Feed 服务 |
| [SAP/luigi](https://github.com/SAP/luigi) | SAP | 企业门户型 |

### 3.3 服务端组合 / Node 层
| 项目 | 说明 |
|---|---|
| [podium-lib/podium](https://github.com/podium-lib/podium) | Node.js 服务端片段（podlet）组合，Finn.no 出品 |
| [zalando/tailor](https://github.com/zalando/tailor) | 流式布局服务（Project Mosaic，较老） |
| [opencomponents/oc](https://github.com/opencomponents/oc) | 开源组件注册中心 + SSR 片段 |
| Nginx SSI / CDN ESI / Cloudflare Workers | 边缘拼装或路由 |

### 3.4 工程化（Monorepo）
- [vercel/turborepo](https://github.com/vercel/turborepo)：与 Next.js 结合最紧密，Vercel 微前端示例均基于它。
- [nrwl/nx](https://github.com/nrwl/nx)：内置 Module Federation 生成器、依赖图、受影响构建。
- pnpm workspace + Changesets：共享包版本管理。

---

## 4. 选型决策

```mermaid
flowchart TD
    S["需求起点"] --> Q1{"需要独立部署吗?"}
    Q1 -- "否" --> R1["Monorepo + 共享包<br/>Turborepo / Nx"]
    Q1 -- "是" --> Q2{"可以按 URL 路由切分吗?"}
    Q2 -- "可以" --> R2["Next.js Multi-Zones<br/>+ @vercel/microfrontends 或自建网关"]
    Q2 -- "不行, 同一页面多团队" --> Q3{"需要 SSR / SEO 吗?"}
    Q3 -- "需要" --> Q4{"必须用 Next.js 吗?"}
    Q4 -- "是" --> R3["服务端片段拼装<br/>RSC 中 fetch 远程 HTML / Podium<br/>或退回 Multi-Zones"]
    Q4 -- "否" --> R4["Modern.js + Module Federation 2.0"]
    Q3 -- "不需要, 纯 CSR" --> Q5{"技术栈异构 / 遗留系统?"}
    Q5 -- "是" --> R5["qiankun 3 / wujie / micro-app"]
    Q5 -- "否, 都是 React" --> R6["Rspack 或 Vite + Module Federation 2.0"]
```

---

## 5. 推荐参考架构（Next.js + TypeScript）

```mermaid
flowchart LR
    U["浏览器"] --> G["边缘网关<br/>Vercel 路由 / Nginx / Cloudflare"]
    G -- "/" --> Z1["shell zone<br/>Next.js App Router"]
    G -- "/dashboard/*" --> Z2["dashboard zone<br/>Next.js"]
    G -- "/docs/*" --> Z3["docs zone<br/>Next.js 或 Astro"]
    G -- "/legacy/*" --> Z4["遗留 Vue 应用"]
    Z1 & Z2 & Z3 --> P["packages/<br/>ui, auth, config, types, telemetry"]
    Z1 & Z2 & Z3 --> BFF["Node BFF / API<br/>tRPC / GraphQL / REST"]
```

**目录结构示例**
```
repo/
├─ apps/
│  ├─ shell/        # 主 zone：首页、导航、登录
│  ├─ dashboard/    # 业务 zone（assetPrefix: /dashboard-static）
│  └─ docs/
├─ packages/
│  ├─ ui/           # 设计系统（React + Tailwind/CSS Modules）
│  ├─ auth/         # 统一 session 校验（middleware 复用）
│  ├─ types/        # 共享 TS 类型 / zod schema / API 契约
│  ├─ config/       # tsconfig / eslint / tailwind preset
│  └─ telemetry/    # 日志、埋点、OpenTelemetry
├─ microfrontends.json   # 若使用 Vercel Microfrontends
└─ turbo.json
```

---

## 6. 横切关注点清单

| 关注点 | 推荐做法 |
|---|---|
| **共享依赖** | Zone 方案：构建时共享（monorepo），统一 React/Next 版本（用 `syncpack` 或 pnpm catalog 管理）。MF 方案：`react`/`react-dom` 设为 `singleton`。 |
| **类型安全** | MF 2.0 的 `dts` 插件自动拉取远程类型；Zone 方案用 `packages/types` + zod 定义契约。 |
| **通信** | 优先 URL/查询参数 → 自定义事件 `CustomEvent` / `BroadcastChannel` → 共享轻量 store。避免跨应用共享 Redux 全局状态。 |
| **鉴权** | 同顶级域 HttpOnly Cookie + 各 zone `middleware.ts` 复用 `packages/auth` 校验。 |
| **样式隔离** | CSS Modules / Tailwind 前缀；容器方案用 Shadow DOM 或 qiankun 3 的 `@scope`。 |
| **路由与导航** | 跨 zone 用 `<a>`；共享导航组件来自 `packages/ui`；用预取减少硬跳转延迟。 |
| **CI/CD** | Turborepo/Nx 受影响构建；每个 zone 独立 pipeline；远程 manifest 带 `buildId` 便于回滚。 |
| **可观测性** | 统一 trace header、按 zone 打标签的 Sentry/OTel；容器方案需要捕获子应用错误边界。 |
| **性能** | 控制重复依赖体积；关键路径避免运行时串行加载远程模块；边缘缓存。 |

---

## 7. 参考链接
- [Next.js Multi-Zones 文档](https://nextjs.org/docs/app/guides/multi-zones)
- [Vercel Microfrontends 文档](https://vercel.com/docs/microfrontends) · [Vercel Academy 课程](https://vercel.com/academy/microfrontends-on-vercel)
- [nextjs-mf 维护模式说明 #3153](https://github.com/module-federation/core/issues/3153)
- [Module Federation 2.0 稳定版](https://module-federation.io/blog/v2-stable-version.html)
- [Thoughtworks 技术雷达：Modern.js](https://www.thoughtworks.com/radar/languages-and-frameworks/modern-js)
- [qiankun 3.0 发布说明](https://www.qiankunjs.com/blog/qiankun-3.0)
- [Native Federation](https://native-federation.com/)
- [Atyantik：2026 年 Next.js 微前端选型](https://atyantik.com/blog/next-js-micro-frontends/)
