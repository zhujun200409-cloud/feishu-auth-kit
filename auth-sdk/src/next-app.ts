// App Router 入口（Next 13.4 – 16）。仅在服务端使用。
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { loadConfig, fetchSession, checkPermission, signInUrl, ForbiddenError, type Permissions } from './core.js';

export * from './core.js';

const cfg = loadConfig();

// Next 14 的 headers() 是同步的，15+ 是异步的；统一 await 两种都能用
async function cookieHeader(): Promise<string> {
  const h = await headers();
  return h.get('cookie') ?? '';
}

/** 同一次请求内多次调用只会请求 auth zone 一次 */
export const getSession = cache(async () => fetchSession(cfg, await cookieHeader()));

/** 未登录则跳转到 auth zone 登录页 */
export async function requireSession(returnTo?: string) {
  const s = await getSession();
  if (!s) redirect(signInUrl(cfg, returnTo));
  return s!;
}

/** 无权限抛出 ForbiddenError（在 Server Action / Route Handler 中捕获并返回 403） */
export async function requirePermission(permissions: Permissions) {
  await requireSession();
  if (!(await checkPermission(cfg, await cookieHeader(), permissions))) throw new ForbiddenError();
}

/** 只判断，不抛错（用于决定是否渲染某个按钮） */
export async function can(permissions: Permissions) {
  return checkPermission(cfg, await cookieHeader(), permissions);
}
