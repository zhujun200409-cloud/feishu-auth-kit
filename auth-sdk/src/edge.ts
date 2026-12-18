// middleware.ts（Next ≤15）/ proxy.ts（Next 16）入口：只做"乐观检查"（有没有 Cookie），
// 不访问网络、不判断权限；真正的校验在服务端 requireSession / requirePermission。
import { loadConfig, hasSessionCookie, signInUrl } from './core.js';

const cfg = loadConfig();

type ReqLike = { headers: Headers; url: string };

/**
 * 返回 null 表示放行；返回 Response 表示需要跳转登录。
 * 用法：
 *   export function proxy(req: NextRequest) { return authGuard(req) ?? NextResponse.next(); }
 */
export function authGuard(req: ReqLike, opts?: { publicPaths?: string[] }): Response | null {
  if (cfg.mode === 'dev-mock') return null;
  const url = new URL(req.url);
  if (opts?.publicPaths?.some((p) => url.pathname.startsWith(p))) return null;
  if (hasSessionCookie(req.headers.get('cookie'))) return null;
  return Response.redirect(signInUrl(cfg, url.toString()), 307);
}
