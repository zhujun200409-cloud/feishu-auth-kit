// 端到端：经单端口 Multi-Zones 网关(:8080) 访问 dashboard zone → auth zone → (mock) 飞书 → 回到 dashboard
// 运行前需启动：mock-feishu(:4000)、auth(:3000)、dashboard(:3001)、dev-gateway(:8080)
import { test, expect, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';

const GW = 'http://localhost:8080';
const AUTH_INTERNAL = 'http://localhost:3000';

async function loginAs(page: Page, who: 'zhangsan' | 'lisi' | 'outsider') {
  await page.goto(GW + '/');
  // 未登录：/ → /dashboard → proxy 跳 /auth/sign-in → 自动跳 /mock-feishu 授权页
  await page.getByTestId(`user-${who}`).click();
}

/** 等待客户端组件水合完成再点击 */
async function hydrated(page: Page) {
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-hydrated', 'true');
}

test('管理员（张三）：飞书登录后回到 dashboard，拥有导出权限', async ({ page }) => {
  await loginAs(page, 'zhangsan');
  await expect(page).toHaveURL(new RegExp(`^${GW}/dashboard/?$`));
  await expect(page.getByTestId('role')).toHaveText('admin');
  await hydrated(page);
  await page.getByTestId('export').click();
  await expect(page.getByTestId('export-result')).toContainText('已导出');

  // auth zone 管理页可见
  await page.goto(GW + '/admin');
  await expect(page.getByRole('heading', { name: '用户与角色' })).toBeVisible();
});

test('普通员工（李四）：无导出按钮；绕过 UI 调用 server action 被服务端拒绝', async ({ page }) => {
  await loginAs(page, 'lisi');
  await expect(page).toHaveURL(new RegExp(`^${GW}/dashboard/?$`));
  await expect(page.getByTestId('role')).toHaveText('member');
  await hydrated(page);
  await expect(page.getByTestId('export')).toHaveCount(0);
  await expect(page.getByTestId('no-export')).toBeVisible();
  await page.getByTestId('export-bypass').click();
  await expect(page.getByTestId('export-result')).toHaveText('403 无权限');

  await page.goto(GW + '/admin');
  await expect(page.getByTestId('forbidden')).toBeVisible();
});

test('管理员给李四授予 finance 角色后，李四立即获得导出权限', async ({ browser }) => {
  const adminCtx = await browser.newContext();
  const lisiCtx = await browser.newContext();
  try {
    const admin = await adminCtx.newPage();
    await loginAs(admin, 'zhangsan');
    await admin.goto(GW + '/admin');
    await admin.getByTestId('role-ou_lisi').selectOption('finance');
    await Promise.all([
      admin.waitForResponse((r) => r.url().includes('/admin') && r.request().method() === 'POST' && r.ok()),
      admin.getByTestId('save-ou_lisi').click(),
    ]);

    const lisi = await lisiCtx.newPage();
    await loginAs(lisi, 'lisi');
    await expect(lisi.getByTestId('role')).toHaveText('finance');
    await hydrated(lisi);
    await lisi.getByTestId('export').click();
    await expect(lisi.getByTestId('export-result')).toContainText('已导出');

    // 还原
    await admin.reload();
    await admin.getByTestId('role-ou_lisi').selectOption('member');
    await Promise.all([
      admin.waitForResponse((r) => r.url().includes('/admin') && r.request().method() === 'POST' && r.ok()),
      admin.getByTestId('save-ou_lisi').click(),
    ]);
  } finally {
    await adminCtx.close();
    await lisiCtx.close();
  }
});

test('外部租户用户：登录被拒绝，停留在 auth 登录页并显示错误', async ({ page }) => {
  await loginAs(page, 'outsider');
  await expect(page).toHaveURL(new RegExp('^' + GW + '/auth/sign-in'));
  await expect(page.getByTestId('sign-in-error')).toBeVisible();
  const cookies = await page.context().cookies();
  expect(cookies.find((c) => c.name.includes('session_token'))).toBeUndefined();
});

test('网关屏蔽 /api/authz/*（404）；内网未登录调用返回 401 / allowed=false', async ({ request }) => {
  expect((await request.get(GW + '/api/authz/session')).status()).toBe(404);
  expect((await request.get(AUTH_INTERNAL + '/api/authz/session')).status()).toBe(401);
  const r = await request.post(AUTH_INTERNAL + '/api/authz/check', { data: { permissions: { report: ['read'] } } });
  expect((await r.json()).allowed).toBe(false);
});

test('离职：feishu-sync offboard 后，已登录的会话立即失效，且无法再次登录', async ({ page }) => {
  await loginAs(page, 'lisi');
  await expect(page.getByTestId('role')).toHaveText('member');

  // 模拟收到飞书 contact.user.deleted_v3 事件
  execSync('node --env-file=.env.local --experimental-strip-types test-offboard.ts ou_lisi', { cwd: '../feishu-sync' });

  // 同一浏览器（仍带旧 Cookie）刷新：被踢回登录 → 飞书授权页
  await page.goto(GW + '/dashboard');
  await expect(page.getByTestId('user-lisi')).toBeVisible();
  // 再次飞书登录：被封禁用户无法建立会话
  await page.getByTestId('user-lisi').click();
  await expect(page).toHaveURL(new RegExp('^' + GW + '/auth/sign-in'));
  await expect(page.getByTestId('sign-in-error')).toBeVisible();

  // 还原测试数据
  execSync(`docker exec infra-postgres-1 psql -U auth -qc "update \\"user\\" set banned=false, \\"banReason\\"=null where \\"feishuUserId\\"='ou_lisi'"`);
});
