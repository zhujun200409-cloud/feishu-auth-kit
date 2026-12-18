// 安全边界与完整链路回归测试：
// 1. 退出登录无死循环 + 旧会话彻底作废
// 2. 开放重定向防护（Open Redirect）
// 3. 破窗应急管理员登录 + 密码爆破 429 限流（且不误伤飞书登录）
// 4. 越权 / 提权防护（直调 admin API、篡改 feishuUserId/role、畸形 authz 请求）
// 5. 重复登录不覆盖管理员已授予的角色（overrideUserInfo 回归）
// 6. 管理后台 UI 禁用按钮实时踢人
// 7. 远程反向代理 Host/Origin 归一化 + Mock PKCE 防篡改 + feishu-sync 幂等性
import { test, expect, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';

const GW = 'http://localhost:8080';
const AUTH_INTERNAL = 'http://localhost:3000';
const MOCK_FEISHU = 'http://localhost:4000';

async function loginAs(page: Page, who: 'zhangsan' | 'lisi' | 'outsider') {
  await page.goto(GW + '/');
  await page.getByTestId(`user-${who}`).click();
}

function resetLisi() {
  execSync(
    `docker exec infra-postgres-1 psql -U auth -qc "update \\"user\\" set role='member', banned=false, \\"banReason\\"=null where \\"feishuUserId\\"='ou_lisi'"`,
  );
}

test('退出登录：清空会话且停留在登录页，不会自动重跳飞书死循环，旧 Cookie 失效', async ({ page, request }) => {
  await loginAs(page, 'zhangsan');
  await expect(page).toHaveURL(new RegExp(`^${GW}/dashboard/?$`));
  const oldCookie = (await page.context().cookies()).find((c) => c.name.includes('session_token'));
  expect(oldCookie).toBeTruthy();

  // 点击退出
  await page.getByRole('link', { name: /退出/ }).click();
  await expect(page).toHaveURL(new RegExp(`^${GW}/auth/sign-in\\?error=signed_out`));
  await expect(page.getByTestId('sign-in-error')).toContainText('已退出');

  // 停留 1.5s 确认没有自动跳回 mock-feishu
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(new RegExp(`^${GW}/auth/sign-in`));

  // 旧 Cookie 直接请求内网 /api/authz/session 必须返回 401（服务端已销毁会话）
  const r = await request.get(AUTH_INTERNAL + '/api/authz/session', {
    headers: { cookie: `${oldCookie!.name}=${oldCookie!.value}` },
  });
  expect(r.status()).toBe(401);
});

test('开放重定向防护：恶意 next 参数（外域 / 协议相对 / javascript）被安全回退', async ({ page }) => {
  for (const evil of ['https://evil.example.com/phish', '//evil.example.com', 'javascript:alert(1)']) {
    const ctx = await page.context().browser()!.newContext();
    try {
      const p = await ctx.newPage();
      await p.goto(`${GW}/auth/sign-in?next=${encodeURIComponent(evil)}`);
      await p.getByTestId('user-zhangsan').click();
      // 登录后必须留在同源（回退到 / -> /dashboard），绝不跳到 evil.example.com
      await expect(p).toHaveURL(new RegExp(`^${GW}/dashboard/?$`));
    } finally {
      await ctx.close();
    }
  }
});

test('破窗应急管理员登录成功；且密码爆破触发 429 限流，不误伤飞书登录', async ({ page, request }) => {
  try {
    // 1) 正常应急登录
    await page.goto(`${GW}/auth/sign-in?error=signed_out&next=%2Fdashboard`);
    await page.getByRole('link', { name: /管理员应急登录/ }).click();
    await page.locator('input[name="email"]').fill('ops@corp.example.com');
    await page.locator('input[name="password"]').fill('DemoBreakGlass!2026');
    await page.getByRole('button', { name: '应急登录' }).click();
    await expect(page).toHaveURL(new RegExp(`^${GW}/dashboard/?$`));
    await expect(page.getByTestId('role')).toHaveText('admin');
    await page.goto(`${GW}/admin`);
    await expect(page.getByRole('heading', { name: '用户与角色' })).toBeVisible();

    // 2) 连续错误密码尝试：规则为 5次/60秒（含上面 1 次成功，共第 6 次起必须 429）
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await request.post(`${GW}/api/auth/sign-in/email`, {
        headers: { origin: GW },
        data: { email: 'ops@corp.example.com', password: 'wrong-password-123456' },
      });
      statuses.push(r.status());
    }
    expect(statuses).toContain(429);

    // 3) 此时飞书登录 /api/auth/sign-in/social 不受 /sign-in/email 限流影响，仍为 200
    const socialRes = await request.post(`${GW}/api/auth/sign-in/social`, {
      headers: { origin: GW },
      data: { provider: 'feishu', callbackURL: '/dashboard' },
    });
    expect(socialRes.status()).toBe(200);
  } finally {
    // 清理限流计数，避免影响后续测试或预览体验
    execSync(`docker exec infra-valkey-1 valkey-cli --scan --pattern '*rate-limit*' | xargs -r docker exec -i infra-valkey-1 valkey-cli del >/dev/null || true`);
    execSync(`docker exec infra-valkey-1 valkey-cli --scan --pattern '*sign-in/email*' | xargs -r docker exec -i infra-valkey-1 valkey-cli del >/dev/null || true`);
  }
});

test('越权与提权防护：普通员工直调 admin API 被 403，无法通过 update-user 篡改 feishuUserId 或 role', async ({ page, request }) => {
  await loginAs(page, 'lisi');
  await expect(page.getByTestId('role')).toHaveText('member');
  const cookieHeader = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ');

  // 1) 直调 Better Auth admin 接口必须被 403 拒绝
  const listRes = await request.get(`${GW}/api/auth/admin/list-users`, { headers: { cookie: cookieHeader } });
  expect(listRes.status()).toBe(403);

  const setRoleRes = await request.post(`${GW}/api/auth/admin/set-role`, {
    headers: { cookie: cookieHeader, origin: GW },
    data: { userId: 'any', role: 'admin' },
  });
  expect(setRoleRes.status()).toBe(403);

  // 2) 尝试通过 update-user 篡改 feishuUserId（input:false）与 role
  await request.post(`${GW}/api/auth/update-user`, {
    headers: { cookie: cookieHeader, origin: GW },
    data: { feishuUserId: 'ou_zhangsan', role: 'admin' },
  });

  // 查 authz/session 确认身份与角色均未被篡改
  const sRes = await request.get(`${AUTH_INTERNAL}/api/authz/session`, { headers: { cookie: cookieHeader } });
  expect(sRes.status()).toBe(200);
  const sJson = await sRes.json();
  expect(sJson.user.feishuUserId).toBe('ou_lisi');
  expect(sJson.user.role).toBe('member');

  // 3) 畸形 JSON / 未知资源权限请求 -> fail-closed，不 500
  const badJson = await request.post(`${AUTH_INTERNAL}/api/authz/check`, {
    headers: { cookie: cookieHeader, 'content-type': 'application/json' },
    data: '{not-json',
  });
  expect(badJson.status()).toBe(400);
  expect((await badJson.json()).allowed).toBe(false);

  const unknownPerm = await request.post(`${AUTH_INTERNAL}/api/authz/check`, {
    headers: { cookie: cookieHeader },
    data: { permissions: { nonexistent_resource: ['delete_everything'] } },
  });
  expect(unknownPerm.status()).toBe(200);
  expect((await unknownPerm.json()).allowed).toBe(false);
});

test('重复登录保留已授予角色（overrideUserInfo 不会把 finance 重置为 member）', async ({ browser }) => {
  const adminCtx = await browser.newContext();
  const lisiCtx1 = await browser.newContext();
  const lisiCtx2 = await browser.newContext();
  try {
    const admin = await adminCtx.newPage();
    await loginAs(admin, 'zhangsan');
    await admin.goto(`${GW}/admin`);
    await admin.getByTestId('role-ou_lisi').selectOption('finance');
    await Promise.all([
      admin.waitForResponse((r) => r.url().includes('/admin') && r.request().method() === 'POST' && r.ok()),
      admin.getByTestId('save-ou_lisi').click(),
    ]);

    // 李四第一次登录
    const p1 = await lisiCtx1.newPage();
    await loginAs(p1, 'lisi');
    await expect(p1.getByTestId('role')).toHaveText('finance');

    // 全新浏览器再次走飞书 OAuth 登录，触发 overrideUserInfo
    const p2 = await lisiCtx2.newPage();
    await loginAs(p2, 'lisi');
    await expect(p2.getByTestId('role')).toHaveText('finance');
  } finally {
    resetLisi();
    await adminCtx.close();
    await lisiCtx1.close();
    await lisiCtx2.close();
  }
});

test('管理后台「禁用」按钮：实时踢出已登录用户并阻止重新登录', async ({ browser }) => {
  const adminCtx = await browser.newContext();
  const lisiCtx = await browser.newContext();
  try {
    const lisi = await lisiCtx.newPage();
    await loginAs(lisi, 'lisi');
    await expect(lisi.getByTestId('role')).toHaveText('member');

    const admin = await adminCtx.newPage();
    await loginAs(admin, 'zhangsan');
    await admin.goto(`${GW}/admin`);
    await Promise.all([
      admin.waitForResponse((r) => r.url().includes('/admin') && r.request().method() === 'POST' && r.ok()),
      admin.getByTestId('row-ou_lisi').getByRole('button', { name: '禁用' }).click(),
    ]);
    await expect(admin.getByTestId('row-ou_lisi')).toContainText('已禁用');

    // 李四刷新 dashboard：立即被踢到登录页 -> mock-feishu
    await lisi.goto(`${GW}/dashboard`);
    await expect(lisi.getByTestId('user-lisi')).toBeVisible();
    // 再次点击登录：被拒
    await lisi.getByTestId('user-lisi').click();
    await expect(lisi).toHaveURL(new RegExp(`^${GW}/auth/sign-in`));
    await expect(lisi.getByTestId('sign-in-error')).toBeVisible();
  } finally {
    resetLisi();
    await adminCtx.close();
    await lisiCtx.close();
  }
});

test('网关反代域名兼容 + Mock PKCE 防篡改 + feishu-sync 幂等性', async ({ request }) => {
  // 1) 模拟远程预览或内网域名反代：异源 Host/Origin/Referer 发到网关，响应不泄露 localhost:4000
  const proxyRes = await request.post(`${GW}/api/auth/sign-in/social`, {
    headers: {
      host: 'portal.corp.example.com',
      origin: 'https://portal.corp.example.com',
      referer: 'https://portal.corp.example.com/auth/sign-in',
    },
    data: { provider: 'feishu', callbackURL: '/dashboard' },
  });
  expect(proxyRes.status()).toBe(200);
  const proxyBody = await proxyRes.json();
  expect(proxyBody.url).toMatch(/^\/mock-feishu\/open-apis\/authen\/v1\/authorize/);
  expect(proxyBody.url).not.toContain('localhost:4000');

  // 2) Mock 飞书 PKCE 校验：先拿到合法 code，再用错误的 code_verifier 换 token，必须 400
  const authzRes = await request.get(
    `${MOCK_FEISHU}/open-apis/authen/v1/authorize?client_id=cli_mock_app&redirect_uri=http://localhost:3000/api/auth/callback/feishu&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&mock_user=zhangsan`,
    { maxRedirects: 0 },
  );
  expect(authzRes.status()).toBe(302);
  const code = new URL(authzRes.headers()['location']).searchParams.get('code');
  expect(code).toBeTruthy();

  const badPkce = await request.post(`${MOCK_FEISHU}/oauth/v3/token`, {
    data: { grant_type: 'authorization_code', code, code_verifier: 'tampered-verifier' },
  });
  expect(badPkce.status()).toBe(400);
  expect((await badPkce.json()).error).toBe('invalid_grant');

  // 3) feishu-sync offboard 幂等性：不存在的用户不抛错
  const out = execSync('node --env-file=.env.local --experimental-strip-types test-offboard.ts ou_not_exist', {
    cwd: '../feishu-sync',
    encoding: 'utf8',
  });
  expect(JSON.parse(out.trim())).toEqual({ found: false });
});
