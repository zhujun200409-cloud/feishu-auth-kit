# corp-auth（认证中心仓库）

企业内网微应用（Multi-Zones）的**唯一认证与权限中心**：集中持有 Better Auth 1.7、Postgres、Valkey、`BETTER_AUTH_SECRET` 与飞书自建应用密钥。下游业务仓库不直接依赖本仓，只通过 `@org/auth-sdk` 内网调用 `/api/authz/*`。

## 目录结构

- `auth/`：Next.js 16 + Better Auth 1.7.30（飞书 OAuth + PKCE、租户隔离、全局 RBAC、`/api/authz/session`、`/api/authz/check`、`/admin` 用户角色后台、破窗应急管理员脚本 `scripts/create-break-glass-admin.ts`、`Dockerfile`）
- `feishu-sync/`：基于 `@larksuiteoapi/node-sdk` 长连接的离职/冻结实时封禁 worker（**单副本部署**）与每日兜底对账脚本 `src/reconcile.ts`（`Dockerfile`）
- `mock-feishu/`：零依赖飞书 OAuth 模拟器（仅本地/CI 用）
- `e2e/`：13 项 Playwright 端到端与安全边界测试（退出防循环、开放重定向、破窗限流 429、越权/提权、角色持久化、后台禁用、离职踢人、PKCE 等）
- `deploy/`：`docker-compose.yml`（Postgres 17 + Valkey 8）、生产同域网关 `nginx.conf`、本地单端口网关 `dev-gateway.mjs`

## 本地启动（Mock 飞书）

```bash
docker compose -f deploy/docker-compose.yml up -d
cp auth/.env.example auth/.env.local   # 填 BETTER_AUTH_SECRET，并指向 http://localhost:4000（见 .env.example）

node mock-feishu/server.mjs &
cd auth && npm ci && npm run migrate && npm run build && npm run start &
node deploy/dev-gateway.mjs &

# 创建破窗应急管理员
cd auth && BREAK_GLASS_EMAIL=ops@corp.example.com BREAK_GLASS_PASSWORD='至少16位强密码' npm run break-glass
```

## 生产关键配置

1. 飞书开发者后台：开通 `contact:user.employee_id:readonly`；重定向 URL 填 `https://portal.<内网域名>/api/auth/callback/feishu`；事件订阅选「长连接」并订阅 `contact.user.deleted_v3`、`contact.user.updated_v3`。
2. `auth` 删除 `FEISHU_ACCOUNTS_BASE` / `FEISHU_OPEN_BASE` 即自动切到官方域名；防火墙仅放行 `auth` 与 `feishu-sync` 出网访问飞书。
3. 内网 CA 证书通过环境变量 `NODE_EXTRA_CA_CERTS=/certs/corp-ca.crt` 挂载进容器。
4. 网关层（`deploy/nginx.conf`）务必对浏览器屏蔽 `/api/authz/*`（返回 404），仅开放给内网服务调用。
