# 飞书 SSO + Better Auth 实测运行演示

以下 5 张截图均为刚才针对运行中的单端口 Multi-Zones 网关（`auth` + `dashboard` + `mock-feishu`）实拍的完整跳转与权限校验流程。

````carousel
### 1. 未登录自动跳转 → Mock 飞书 OAuth 授权页
访问首页 `/` → 重定向 `/dashboard` → `proxy.ts` 检测到无会话 Cookie 跳 `/auth/sign-in` → 自动发起 PKCE 飞书授权跳转：

![Mock 飞书授权页](./images/demo_1_feishu_auth.png)
<!-- slide -->
### 2. 管理员（张三）登录成功 → 回到 `dashboard zone` 并导出报表
回调换取 token + 校验 `tenant_key` + 命中 `ADMIN_FEISHU_IDS` 授予 `admin` 角色 → 自动回到 `/dashboard`，展示蓝色「导出报表」按钮，点击 Server Action 返回「已导出」：

![管理员业务看板](./images/demo_2_admin_dashboard.png)
<!-- slide -->
### 3. 跨 Zone 共享会话 → `auth zone` `/admin` 用户与角色管理
点击右上角链接同域切到 `auth zone`，无需重新登录即可管理全部用户（含飞书 ID、角色即时修改与禁用按钮）：

![用户与角色管理](./images/demo_3_auth_admin.png)
<!-- slide -->
### 4. 普通员工（李四）登录 → 隐藏按钮，绕过 UI 直调被服务端 403 拒绝
无企业邮箱自动回退占位邮箱 `ou_lisi@feishu.invalid`；`<Can grant="report:export">` 隐藏导出按钮；点击「绕过 UI 直接调用导出」触发 Server Action 内 `requirePermission`，服务端返回 `403 无权限`：

![普通员工 403](./images/demo_4_member_403.png)
<!-- slide -->
### 5. 外部租户用户 → `tenant_key` 不符被拒绝登录
`getUserInfo` 校验 `tenant_key !== FEISHU_TENANT_KEY` 直接拒绝，不签发会话 Cookie，停留在登录页提示错误：

![外部租户被拒绝](./images/demo_5_outsider_rejected.png)
````
