'use client';
// 客户端入口：会话数据由服务端组件获取后通过 Provider 下发，客户端不直接跨域请求 auth zone。
import { createContext, useContext, type ReactNode } from 'react';
import type { SessionPayload } from './core.js';

const Ctx = createContext<{ session: SessionPayload | null; grants: string[] }>({ session: null, grants: [] });

/**
 * grants：服务端预先算好的权限键，如 ["report:read", "report:export"]，
 * 只用于决定 UI 是否显示，真正的校验仍在服务端。
 */
export function AuthProvider(props: { session: SessionPayload | null; grants?: string[]; children: ReactNode }) {
  return <Ctx.Provider value={{ session: props.session, grants: props.grants ?? [] }}>{props.children}</Ctx.Provider>;
}

export function useSession() {
  return useContext(Ctx).session;
}

export function Can(props: { grant: string; children: ReactNode; fallback?: ReactNode }) {
  const { grants } = useContext(Ctx);
  return <>{grants.includes(props.grant) ? props.children : (props.fallback ?? null)}</>;
}

/** 登出：交给 auth zone 统一处理，然后回到指定页面（同源网关下 authPublicUrl 可传空字符串） */
export function signOutUrl(authPublicUrl: string, returnTo?: string) {
  const qs = returnTo ? `?next=${encodeURIComponent(returnTo)}` : '';
  if (!authPublicUrl) return `/auth/sign-out${qs}`;
  const u = new URL('/auth/sign-out', authPublicUrl);
  if (returnTo) u.searchParams.set('next', returnTo);
  return u.toString();
}
