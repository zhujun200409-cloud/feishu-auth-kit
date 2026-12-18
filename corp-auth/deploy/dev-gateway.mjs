// 本地单端口 Multi-Zones 预览网关（对应生产 infra/nginx.conf）：
// 将 auth(:3000)、dashboard(:3001, basePath=/dashboard)、mock-feishu(:4000) 统一收敛到单端口 :8080，
// 屏蔽浏览器对 /api/authz/* 的直接访问，改写跨端口重定向为相对路径，
// 并在 HTTPS / 跨站 iframe 预览场景下自动将 Set-Cookie 升级为 SameSite=None; Secure; Partitioned（防止浏览器静默丢弃会话与 state Cookie）。
import http from 'node:http';

const PORT = Number(process.env.GATEWAY_PORT ?? 8080);

function pickTarget(urlPath) {
  if (urlPath === '/api/authz' || urlPath.startsWith('/api/authz/')) return null;
  if (urlPath === '/dashboard' || urlPath.startsWith('/dashboard/')) {
    return { port: 3001, path: urlPath, origin: 'http://localhost:3001' };
  }
  if (urlPath.startsWith('/mock-feishu/')) {
    return { port: 4000, path: urlPath.slice('/mock-feishu'.length), origin: 'http://localhost:4000' };
  }
  return { port: 3000, path: urlPath, origin: 'http://localhost:3000' };
}

function rewriteLocation(loc) {
  if (!loc) return loc;
  let out = loc
    .replace(/^http:\/\/localhost:4000/, '/mock-feishu')
    .replace(/^http:\/\/localhost:(3000|3001|8080)/, '');
  out = out.replace(/([?&]next=)http%3A%2F%2Flocalhost%3A(3000|3001|8080)/gi, '$1');
  return out || '/';
}

function needsPartitionedCookies(req) {
  const host = String(req.headers.host ?? '');
  const proto = String(req.headers['x-forwarded-proto'] ?? '');
  const origin = String(req.headers.origin ?? '');
  const referer = String(req.headers.referer ?? '');
  const dest = String(req.headers['sec-fetch-dest'] ?? '');
  const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
  return (
    proto.includes('https') ||
    origin.startsWith('https://') ||
    referer.startsWith('https://') ||
    dest === 'iframe' ||
    (host !== '' && !isLocalHost)
  );
}

function rewriteSetCookie(setCookie, partitioned) {
  if (!setCookie || !partitioned) return setCookie;
  const fix = (c) => {
    let out = c.replace(/;\s*SameSite=(Lax|Strict)/i, '; SameSite=None');
    if (!/;\s*SameSite=/i.test(out)) out += '; SameSite=None';
    if (!/;\s*Secure\b/i.test(out)) out += '; Secure';
    if (!/;\s*Partitioned\b/i.test(out)) out += '; Partitioned';
    return out;
  };
  return Array.isArray(setCookie) ? setCookie.map(fix) : fix(setCookie);
}

http
  .createServer((req, res) => {
    const reqUrl = req.url ?? '/';
    const partitioned = needsPartitionedCookies(req);

    if (reqUrl === '/' || reqUrl === '') {
      console.log(`[gw] ${req.method} / -> 302 /dashboard (host=${req.headers.host} proto=${req.headers['x-forwarded-proto'] ?? '-'} dest=${req.headers['sec-fetch-dest'] ?? '-'})`);
      res.writeHead(302, { location: '/dashboard' });
      return res.end();
    }

    const target = pickTarget(reqUrl);
    if (!target) {
      res.writeHead(404, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'NOT_FOUND' }));
    }

    const headers = { ...req.headers };
    headers.host = `localhost:${target.port}`;
    if (headers.origin) headers.origin = target.origin;
    if (headers.referer) {
      try {
        const r = new URL(headers.referer);
        headers.referer = `${target.origin}${r.pathname}${r.search}`;
      } catch {
        delete headers.referer;
      }
    }
    const rewriteSocial = reqUrl.startsWith('/api/auth/sign-in/social');
    if (rewriteSocial) delete headers['accept-encoding'];

    const up = http.request(
      { hostname: '127.0.0.1', port: target.port, path: target.path, method: req.method, headers },
      (upRes) => {
        const outHeaders = { ...upRes.headers };
        if (typeof outHeaders.location === 'string') {
          outHeaders.location = rewriteLocation(outHeaders.location);
        }
        if (outHeaders['set-cookie']) {
          outHeaders['set-cookie'] = rewriteSetCookie(outHeaders['set-cookie'], partitioned);
        }
        const status = upRes.statusCode ?? 502;
        if (!reqUrl.includes('/_next/')) {
          console.log(`[gw] ${req.method} ${reqUrl.split('?')[0]} -> ${status}${outHeaders.location ? ' loc=' + outHeaders.location.split('?')[0] : ''}${partitioned && outHeaders['set-cookie'] ? ' [partitioned-cookie]' : ''}`);
        }
        if (rewriteSocial) {
          const chunks = [];
          upRes.on('data', (c) => chunks.push(c));
          upRes.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8').replaceAll('http://localhost:4000/', '/mock-feishu/');
            const buf = Buffer.from(text, 'utf8');
            outHeaders['content-length'] = String(buf.length);
            delete outHeaders['transfer-encoding'];
            res.writeHead(status, outHeaders);
            res.end(buf);
          });
          return;
        }
        res.writeHead(status, outHeaders);
        upRes.pipe(res);
      },
    );

    up.on('error', (err) => {
      console.error(`[gw] upstream error ${reqUrl}:`, err.message);
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(`Gateway upstream error: ${err.message}`);
    });
    req.pipe(up);
  })
  .listen(PORT, () => console.log(`[dev-gateway] http://localhost:${PORT} -> /dashboard(:3001), /auth+/admin(:3000), /mock-feishu(:4000)`));
