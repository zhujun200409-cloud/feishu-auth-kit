// Pages Router 入口：getServerSideProps / API Routes
import type { IncomingMessage } from 'node:http';
import { loadConfig, fetchSession, checkPermission, signInUrl, type Permissions, type SessionPayload } from './core.js';

export * from './core.js';

const cfg = loadConfig();

export function getSessionFromReq(req: IncomingMessage) {
  return fetchSession(cfg, req.headers.cookie);
}

export function checkPermissionFromReq(req: IncomingMessage, permissions: Permissions) {
  return checkPermission(cfg, req.headers.cookie, permissions);
}

type GsspCtx = { req: IncomingMessage; resolvedUrl: string };

/** 包装 getServerSideProps：未登录跳转，登录后把 session 注入 props */
export function withAuth<P extends Record<string, unknown>>(
  gssp?: (ctx: GsspCtx, session: SessionPayload) => Promise<{ props: P } | { redirect: unknown } | { notFound: true }>,
  opts?: { permissions?: Permissions },
) {
  return async (ctx: GsspCtx) => {
    const session = await getSessionFromReq(ctx.req);
    if (!session) {
      return { redirect: { destination: signInUrl(cfg, ctx.resolvedUrl), permanent: false } };
    }
    if (opts?.permissions && !(await checkPermissionFromReq(ctx.req, opts.permissions))) {
      return { notFound: true as const };
    }
    if (!gssp) return { props: { session } };
    const r = await gssp(ctx, session);
    return 'props' in r ? { props: { ...r.props, session } } : r;
  };
}
