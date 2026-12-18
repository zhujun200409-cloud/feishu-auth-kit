// Express / Koa / Nest / 自定义 Node 服务器入口
import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadConfig, fetchSession, checkPermission, type Permissions, type SessionPayload } from './core.js';

export * from './core.js';

const cfg = loadConfig();

export type AuthedRequest = IncomingMessage & { auth?: SessionPayload };
type Next = (err?: unknown) => void;

/** Express 风格中间件：未登录 401；可选权限校验，无权限 403 */
export function requireAuth(opts?: { permissions?: Permissions }) {
  return async (req: AuthedRequest, res: ServerResponse, next: Next) => {
    const session = await fetchSession(cfg, req.headers.cookie);
    if (!session) {
      res.statusCode = 401;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ error: 'UNAUTHORIZED' }));
    }
    if (opts?.permissions && !(await checkPermission(cfg, req.headers.cookie, opts.permissions))) {
      res.statusCode = 403;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ error: 'FORBIDDEN' }));
    }
    req.auth = session;
    next();
  };
}
