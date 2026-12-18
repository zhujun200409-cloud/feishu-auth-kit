// 覆盖 edge / node / next-pages / react 入口 + dev-mock 行为测试
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// 启动一个本地 stub auth zone，模拟 /api/authz/session 与 /api/authz/check
function startStubAuth() {
  return new Promise((resolve) => {
    const s = http.createServer(async (req, res) => {
      const cookie = req.headers.cookie ?? '';
      if (!cookie.includes('corp.session_token=valid-')) {
        res.writeHead(401, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: 'UNAUTHORIZED' }));
      }
      const isAdmin = cookie.includes('valid-admin');
      if (req.url === '/api/authz/session') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({
          user: { id: isAdmin ? 'u1' : 'u2', name: isAdmin ? '张三' : '李四', email: 'u@corp.local', feishuUserId: isAdmin ? 'ou_zhangsan' : 'ou_lisi', role: isAdmin ? 'admin' : 'member' },
          session: { id: 's1', expiresAt: new Date(Date.now() + 3600_000).toISOString() },
        }));
      }
      if (req.url === '/api/authz/check' && req.method === 'POST') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ allowed: isAdmin }));
      }
      res.writeHead(404); res.end();
    }).listen(0, () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` }));
  });
}

test('edge / node / next-pages / react 入口完整验证', async () => {
  const { s, url } = await startStubAuth();
  process.env.AUTH_INTERNAL_URL = url;
  process.env.AUTH_PUBLIC_URL = 'https://portal.corp.example.com';
  process.env.AUTH_MODE = 'central';

  try {
    const { authGuard } = await import('../dist/edge.js');
    const { requireAuth } = await import('../dist/node.js');
    const { withAuth, getSessionFromReq } = await import('../dist/next-pages.js');
    const { signOutUrl } = await import('../dist/react.js');

    // 1) edge authGuard
    const pubRes = authGuard({ url: 'https://portal.corp.example.com/healthz', headers: new Headers() }, { publicPaths: ['/healthz'] });
    assert.equal(pubRes, null);

    const noCookieRes = authGuard({ url: 'https://portal.corp.example.com/dashboard/orders?tab=1', headers: new Headers() });
    assert.equal(noCookieRes?.status, 307);
    assert.equal(
      noCookieRes?.headers.get('location'),
      'https://portal.corp.example.com/auth/sign-in?next=https%3A%2F%2Fportal.corp.example.com%2Fdashboard%2Forders%3Ftab%3D1',
    );

    const withCookieRes = authGuard({ url: 'https://portal.corp.example.com/dashboard', headers: new Headers({ cookie: 'corp.session_token=any' }) });
    assert.equal(withCookieRes, null);

    // 2) node Express 风格中间件
    const runMw = (mw, cookie) => new Promise((resolve) => {
      const req = { headers: cookie ? { cookie } : {} };
      const headers = {};
      let body = '';
      const res = {
        statusCode: 200,
        setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
        end: (chunk = '') => { body += chunk; resolve({ calledNext: false, status: res.statusCode, headers, body, req }); },
      };
      mw(req, res, () => resolve({ calledNext: true, status: 200, headers, body, req }));
    });

    const mwExport = requireAuth({ permissions: { report: ['export'] } });
    const r401 = await runMw(mwExport, '');
    assert.equal(r401.calledNext, false);
    assert.equal(r401.status, 401);
    assert.match(r401.headers['content-type'], /application\/json/);

    const r403 = await runMw(mwExport, 'corp.session_token=valid-member');
    assert.equal(r403.calledNext, false);
    assert.equal(r403.status, 403);
    assert.match(r403.headers['content-type'], /application\/json/);

    const r200 = await runMw(mwExport, 'corp.session_token=valid-admin');
    assert.equal(r200.calledNext, true);
    assert.equal(r200.req.auth.user.feishuUserId, 'ou_zhangsan');

    // 3) next-pages getServerSideProps 包装器
    const gssp = withAuth(async (_ctx, session) => ({ props: { greeting: `hi ${session.user.name}` } }), { permissions: { report: ['export'] } });
    const pUnauth = await gssp({ req: { headers: {} }, resolvedUrl: '/legacy/report' });
    assert.ok('redirect' in pUnauth);
    assert.equal(pUnauth.redirect.destination, 'https://portal.corp.example.com/auth/sign-in?next=%2Flegacy%2Freport');

    const pDenied = await gssp({ req: { headers: { cookie: 'corp.session_token=valid-member' } }, resolvedUrl: '/legacy/report' });
    assert.deepEqual(pDenied, { notFound: true });

    const pOk = await gssp({ req: { headers: { cookie: 'corp.session_token=valid-admin' } }, resolvedUrl: '/legacy/report' });
    assert.equal(pOk.props.greeting, 'hi 张三');
    assert.equal(pOk.props.session.user.role, 'admin');

    const directSession = await getSessionFromReq({ headers: { cookie: 'corp.session_token=valid-member' } });
    assert.equal(directSession?.user.feishuUserId, 'ou_lisi');

    // 4) react signOutUrl（绝对地址 + 同源相对地址）
    assert.equal(signOutUrl('https://portal.corp.example.com', '/dashboard'), 'https://portal.corp.example.com/auth/sign-out?next=%2Fdashboard');
    assert.equal(signOutUrl('', '/dashboard'), '/auth/sign-out?next=%2Fdashboard');
  } finally {
    s.close();
  }
});

test('dev-mock 模式在非生产环境下返回假用户并放行权限', async () => {
  const { loadConfig, fetchSession, checkPermission } = await import('../dist/core.js');
  const cfg = loadConfig({ AUTH_MODE: 'dev-mock', NODE_ENV: 'development' });
  const s = await fetchSession(cfg, '');
  assert.equal(s?.user.feishuUserId, 'ou_dev');
  assert.equal(await checkPermission(cfg, '', { anything: ['do'] }), true);
});
