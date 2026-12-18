// Mock 飞书开放平台：仅用于本地开发 / CI。模拟 authorize、v3 token、user_info 三个端点。
// 真实环境替换为 accounts.feishu.cn / open.feishu.cn。
import http from 'node:http';
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT ?? 4000);
const TENANT_KEY = process.env.FEISHU_TENANT_KEY ?? 'tenant_demo';

const USERS = {
  zhangsan: { user_id: 'ou_zhangsan', union_id: 'on_zhangsan', open_id: 'oo_zhangsan', name: '张三（管理员）', enterprise_email: 'zhangsan@corp.example.com' },
  lisi: { user_id: 'ou_lisi', union_id: 'on_lisi', open_id: 'oo_lisi', name: '李四（普通员工）', enterprise_email: '' },
  outsider: { user_id: 'ou_x', union_id: 'on_x', open_id: 'oo_x', name: '外部租户用户', enterprise_email: 'x@other.com', tenant_key: 'tenant_other' },
};

const codes = new Map();   // code -> { user, codeChallenge }
const tokens = new Map();  // access_token -> user

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      const ct = req.headers['content-type'] ?? '';
      if (ct.includes('application/json')) resolve(JSON.parse(data || '{}'));
      else resolve(Object.fromEntries(new URLSearchParams(data)));
    });
  });

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    // 1) 授权页：列出测试用户，点击即"同意授权"
    if (url.pathname === '/open-apis/authen/v1/authorize') {
      const p = url.searchParams;
      const pick = p.get('mock_user');
      if (pick && USERS[pick]) {
        const code = crypto.randomUUID();
        codes.set(code, { user: pick, codeChallenge: p.get('code_challenge') });
        const redirect = new URL(p.get('redirect_uri'));
        redirect.searchParams.set('code', code);
        if (p.get('state')) redirect.searchParams.set('state', p.get('state'));
        res.writeHead(302, { location: redirect.toString() });
        return res.end();
      }
      const DESC = {
        zhangsan: '管理员（ADMIN_FEISHU_IDS 命中，有报表导出与 /admin 权限）',
        lisi: '普通员工（无企业邮箱 → 占位邮箱，无导出权限；可在 /admin 改角色）',
        outsider: '外部租户（tenant_key=tenant_other，登录将被 auth zone 拒绝）',
      };
      const links = Object.entries(USERS)
        .map(([k, u]) => {
          const q = new URLSearchParams(p);
          q.set('mock_user', k);
          return `<a data-testid="user-${k}" href="?${q}" style="display:block;padding:14px 16px;border:1px solid #e5e7eb;border-radius:10px;text-decoration:none;color:#111827;margin-bottom:10px;background:#fff"><div style="font-weight:600;font-size:15px">${u.name}</div><div style="font-size:12px;color:#6b7280;margin-top:4px">${DESC[k] ?? ''}</div></a>`;
        })
        .join('');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mock 飞书授权</title></head><body style="margin:0;background:#f3f4f6;font-family:system-ui,-apple-system,sans-serif;color:#111827"><main style="max-width:460px;margin:64px auto;background:#fff;padding:28px;border-radius:14px;box-shadow:0 4px 20px rgba(0,0,0,.06)"><div style="display:inline-block;padding:2px 8px;border-radius:999px;background:#e0f2fe;color:#0369a1;font-size:12px;font-weight:600">Mock 飞书开放平台 · OAuth 2.0 + PKCE</div><h2 style="margin:12px 0 6px;font-size:20px">选择测试账号授权登录</h2><p style="margin:0 0 18px;font-size:13px;color:#6b7280">client_id=${p.get('client_id')} · 点击任意账号模拟飞书同意授权</p>${links}</main></body></html>`);
    }

    // 2) 换 token（模拟 v3：标准 OAuth 2.0 响应 + PKCE 校验）
    if (url.pathname === '/oauth/v3/token' && req.method === 'POST') {
      const body = await readBody(req);
      const entry = codes.get(body.code);
      if (!entry) return send(res, 400, { error: 'invalid_grant' });
      if (entry.codeChallenge) {
        const expected = b64url(crypto.createHash('sha256').update(body.code_verifier ?? '').digest());
        if (expected !== entry.codeChallenge) return send(res, 400, { error: 'invalid_grant', error_description: 'PKCE failed' });
      }
      codes.delete(body.code);
      const access_token = 'u-' + crypto.randomUUID();
      tokens.set(access_token, entry.user);
      return send(res, 200, { access_token, token_type: 'Bearer', expires_in: 7200, refresh_token: 'r-' + crypto.randomUUID(), scope: '' });
    }

    // 3) 用户信息：飞书风格 { code, msg, data }
    if (url.pathname === '/open-apis/authen/v1/user_info') {
      const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      const key = tokens.get(token);
      if (!key) return send(res, 401, { code: 99991663, msg: 'invalid access token' });
      const u = USERS[key];
      return send(res, 200, {
        code: 0,
        msg: 'success',
        data: { ...u, tenant_key: u.tenant_key ?? TENANT_KEY, avatar_url: `https://api.dicebear.com/9.x/initials/svg?seed=${key}` },
      });
    }

    send(res, 404, { error: 'not_found' });
  })
  .listen(PORT, () => console.log(`[mock-feishu] http://localhost:${PORT}`));
