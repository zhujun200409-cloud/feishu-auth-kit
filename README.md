# 飞书 SSO + Better Auth 多仓库微应用完整交付包

面向 **<200 人团队 · 全栈 Node/Next.js/TS · 多仓库 · 飞书 SSO · 内网域名** 的调研资料、架构文档、迁移手册与可运行生产级参考代码。

## 目录总览

```text
feishu-auth-kit/
├── docs/                          # 全部调研报告、架构设计、迁移手册与实测截图
│   ├── 01_micro_frontend_research.md     # 微前端调研与 Next.js Multi-Zones 选型结论
│   ├── 02_auth_rbac_research.md          # 用户管理与权限方案对比
│   ├── 03_better_auth_selfhost_guide.md  # Better Auth 自部署与多仓库「方案 B」指南
│   ├── 04_feishu_sso_intranet.md         # 飞书 SSO + 内网域名 + 长连接离职同步方案
│   ├── 05_migration_playbook.md          # 存量 Node/Next.js 应用 4 阶段平滑迁移手册
│   ├── 06_live_demo_walkthrough.md       # 实拍运行截图演示（配 ./images/*.png）
│   └── images/
├── corp-auth/                     # 【建议仓库 1】认证中心 + 飞书同步 + Mock + E2E + 网关/Docker
├── auth-sdk/                      # 【建议仓库 2】@org/auth-sdk（发往内网 npm 私服）
└── examples/
    └── dashboard-zone/            # 现有业务仓库接入样例（Next 16 + JIT 适配层 + Dockerfile）
```

## 快速在本地跑通（含全部 20 项自动化测试）

```bash
# 1. 启动 Postgres + Valkey
docker compose -f corp-auth/deploy/docker-compose.yml up -d

# 2. 构建并打包 SDK（7 项单测）
cd auth-sdk && npm i && npm run build && npm test && npm pack --pack-destination ../examples/dashboard-zone

# 3. 准备 auth（建表 + 生产构建）
cd ../corp-auth/auth && cp .env.example .env.local
# 编辑 .env.local：填 BETTER_AUTH_SECRET，取消注释 FEISHU_ACCOUNTS_BASE/FEISHU_OPEN_BASE 指向 http://localhost:4000
npm i && npm run migrate && npm run build

# 4. 准备示例业务 zone
cd ../../examples/dashboard-zone && cp .env.example .env.local
npm i ./org-auth-sdk-0.1.0.tgz && npm run build

# 5. 启动 4 个进程（分别在不同终端）
node corp-auth/mock-feishu/server.mjs          # :4000
npm --prefix corp-auth/auth run start          # :3000
npm --prefix examples/dashboard-zone run start # :3001
node corp-auth/deploy/dev-gateway.mjs          # :8080（统一入口）

# 6. 运行 13 项 E2E + 安全边界测试
cd corp-auth/e2e && npm i && npx playwright install chromium && npx playwright test
```

## 拆成正式仓库步骤

1. 将 `corp-auth/` 作为独立仓库推送（权限仅开放给平台/运维组）。
2. 将 `auth-sdk/` 修改 `name` 为贵司 scope 后作为独立仓库推送，配置 Changesets 发往内网 npm 私服。
3. 参考 `examples/dashboard-zone/` 与 `docs/05_migration_playbook.md` 逐个迁移现有业务仓库。
