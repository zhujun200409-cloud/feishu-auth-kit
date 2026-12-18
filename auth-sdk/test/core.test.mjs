// 核心安全属性：失败即拒绝、超时拒绝、dev-mock 禁入生产
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadConfig, fetchSession, checkPermission } from '../dist/core.js';

const COOKIE = 'corp.session_token=abc';

function server(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler).listen(0, () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` }));
  });
}

test('dev-mock 在 production 下抛错', () => {
  assert.throws(() => loadConfig({ AUTH_MODE: 'dev-mock', NODE_ENV: 'production' }));
});

test('无会话 Cookie 时不发请求，直接返回 null / false', async () => {
  const cfg = loadConfig({ AUTH_INTERNAL_URL: 'http://127.0.0.1:1' });
  assert.equal(await fetchSession(cfg, 'other=1'), null);
  assert.equal(await checkPermission(cfg, '', { report: ['read'] }), false);
});

test('auth zone 不可达：拒绝', async () => {
  const cfg = loadConfig({ AUTH_INTERNAL_URL: 'http://127.0.0.1:1' });
  assert.equal(await fetchSession(cfg, COOKIE), null);
  assert.equal(await checkPermission(cfg, COOKIE, { report: ['read'] }), false);
});

test('auth zone 超时：拒绝', async () => {
  const { s, url } = await server(() => {}); // 永不响应
  const cfg = loadConfig({ AUTH_INTERNAL_URL: url, AUTH_TIMEOUT_MS: '200' });
  const t = Date.now();
  assert.equal(await checkPermission(cfg, COOKIE, { report: ['read'] }), false);
  assert.ok(Date.now() - t < 1500);
  s.closeAllConnections(); s.close();
});

test('auth zone 返回 500 或非 true：拒绝；返回 allowed:true：放行并转发 Cookie', async () => {
  let mode = 500;
  let seenCookie;
  const { s, url } = await server((req, res) => {
    seenCookie = req.headers.cookie;
    if (mode === 500) { res.writeHead(500); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ allowed: mode === 'yes' ? true : 'yes' }));
  });
  const cfg = loadConfig({ AUTH_INTERNAL_URL: url });
  assert.equal(await checkPermission(cfg, COOKIE, { report: ['read'] }), false);
  mode = 'weird';
  assert.equal(await checkPermission(cfg, COOKIE, { report: ['read'] }), false);
  mode = 'yes';
  assert.equal(await checkPermission(cfg, COOKIE, { report: ['read'] }), true);
  assert.equal(seenCookie, COOKIE);
  s.close();
});
