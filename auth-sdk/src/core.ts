// 与运行环境无关的核心逻辑：所有入口都复用这里。
// 设计原则：失败即拒绝（fail-closed）；只调用 auth zone 自己封装的稳定接口 /api/authz/*，
// 不直接依赖 Better Auth 的内部路由，这样 auth 仓库升级 Better Auth 不会影响下游。

export type Permissions = Record<string, string[]>;

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  feishuUserId: string;
  role: string;
}

export interface SessionPayload {
  user: SessionUser;
  session: { id: string; expiresAt: string };
}

export interface AuthSdkConfig {
  /** auth zone 内网地址，如 http://auth.svc.cluster.local:3000 */
  internalUrl: string;
  /** auth zone 对外地址（浏览器跳转用），如 https://portal.corp.example.com */
  publicUrl: string;
  /** central: 调用 auth zone；dev-mock: 本地开发用假用户，不发请求 */
  mode: 'central' | 'dev-mock';
  timeoutMs: number;
  /** 本 zone 对外地址，用于把相对 returnTo 补全为绝对地址（各 zone 不同源时需要，如本地多端口） */
  appUrl?: string;
  devMockUser?: SessionUser;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AuthSdkConfig {
  const mode = (env.AUTH_MODE ?? 'central') as AuthSdkConfig['mode'];
  if (mode === 'dev-mock' && env.NODE_ENV === 'production') {
    throw new Error('[auth-sdk] AUTH_MODE=dev-mock 禁止在生产环境使用');
  }
  return {
    internalUrl: env.AUTH_INTERNAL_URL ?? 'http://localhost:3000',
    publicUrl: env.AUTH_PUBLIC_URL ?? env.AUTH_INTERNAL_URL ?? 'http://localhost:3000',
    mode,
    timeoutMs: Number(env.AUTH_TIMEOUT_MS ?? 1500),
    appUrl: env.APP_PUBLIC_URL,
    devMockUser: env.AUTH_DEV_MOCK_USER
      ? JSON.parse(env.AUTH_DEV_MOCK_USER)
      : { id: 'dev', name: '本地开发用户', email: 'dev@local', feishuUserId: 'ou_dev', role: 'admin' },
  };
}

/** Better Auth 会话 Cookie 名（auth zone 配置了 cookiePrefix: 'corp'） */
export const SESSION_COOKIE_NAMES = ['corp.session_token', '__Secure-corp.session_token'];

export function hasSessionCookie(cookieHeader: string | null | undefined): boolean {
  if (!cookieHeader) return false;
  return SESSION_COOKIE_NAMES.some((n) => cookieHeader.includes(`${n}=`));
}

export function signInUrl(cfg: AuthSdkConfig, returnTo?: string): string {
  const u = new URL('/auth/sign-in', cfg.publicUrl);
  if (returnTo) {
    const abs = returnTo.startsWith('/') && cfg.appUrl ? new URL(returnTo, cfg.appUrl).toString() : returnTo;
    u.searchParams.set('next', abs);
  }
  return u.toString();
}

async function call<T>(cfg: AuthSdkConfig, path: string, cookie: string, init?: RequestInit): Promise<T | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  try {
    const res = await fetch(new URL(path, cfg.internalUrl), {
      ...init,
      headers: { cookie, 'content-type': 'application/json', ...(init?.headers ?? {}) },
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch (err) {
    // 超时 / 网络错误：拒绝访问，而不是放行
    console.error('[auth-sdk] auth zone 调用失败', path, (err as Error).message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchSession(cfg: AuthSdkConfig, cookie: string | null | undefined): Promise<SessionPayload | null> {
  if (cfg.mode === 'dev-mock') {
    return { user: cfg.devMockUser!, session: { id: 'dev', expiresAt: new Date(Date.now() + 864e5).toISOString() } };
  }
  if (!hasSessionCookie(cookie)) return null;
  return call<SessionPayload>(cfg, '/api/authz/session', cookie!);
}

export async function checkPermission(
  cfg: AuthSdkConfig,
  cookie: string | null | undefined,
  permissions: Permissions,
): Promise<boolean> {
  if (cfg.mode === 'dev-mock') return true;
  if (!hasSessionCookie(cookie)) return false;
  const r = await call<{ allowed: boolean }>(cfg, '/api/authz/check', cookie!, {
    method: 'POST',
    body: JSON.stringify({ permissions }),
  });
  return r?.allowed === true;
}

export class UnauthorizedError extends Error {
  status = 401;
  constructor() {
    super('UNAUTHORIZED');
  }
}
export class ForbiddenError extends Error {
  status = 403;
  constructor() {
    super('FORBIDDEN');
  }
}
