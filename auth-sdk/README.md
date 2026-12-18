# @org/auth-sdk（轻量认证 SDK 仓库）

供各业务微应用仓库安装的轻量 TypeScript SDK。**不引入 Better Auth 服务端**，只通过内网调用认证中心封装的稳定契约 `/api/authz/session` 与 `/api/authz/check`，默认**失败即拒绝（fail-closed）**。

> 发布前请把 `package.json` 中的 `@org/auth-sdk` 改为贵司自己的 npm scope（例如 `@acme/auth-sdk`）。

## 导出入口

| 入口 | 适用场景 | 主要 API |
|---|---|---|
| `@org/auth-sdk/core` | 运行时无关底层封装 | `loadConfig`, `fetchSession`, `checkPermission`, `signInUrl`, `UnauthorizedError`, `ForbiddenError` |
| `@org/auth-sdk/next-app` | Next.js App Router (13.4–16) | `getSession` (React `cache`), `requireSession`, `requirePermission`, `can` |
| `@org/auth-sdk/next-pages` | Next.js Pages Router | `getSessionFromReq`, `checkPermissionFromReq`, `withAuth` |
| `@org/auth-sdk/edge` | `proxy.ts` (Next 16) / `middleware.ts` | `authGuard(req, { publicPaths })`（仅做 Cookie 存在性乐观检查） |
| `@org/auth-sdk/node` | Express / Koa / 自定义 Node | `requireAuth({ permissions })` |
| `@org/auth-sdk/react` | 客户端组件 | `AuthProvider`, `useSession`, `<Can grant="...">`, `signOutUrl` |

## 构建与测试

```bash
npm ci
npm run build
npm test          # 7 项单测：fail-closed、超时、dev-mock 禁入生产、全入口覆盖
```

## 环境变量（业务仓库）

- `AUTH_INTERNAL_URL`：认证中心内网地址（如 `http://auth.corp.svc.cluster.local:3000`）
- `AUTH_PUBLIC_URL`：门户对外地址（同源网关下客户端 `signOutUrl` 可传空字符串）
- `AUTH_MODE`：`central`（默认）或 `dev-mock`（`NODE_ENV=production` 时强制抛错）
- `AUTH_TIMEOUT_MS`：内网调用超时毫秒数（默认 `1500`）
