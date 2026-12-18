// 防开放重定向：next 只能是相对路径或受信任来源（与 Better Auth trustedOrigins 一致）
export function safeNext(next: string | undefined | null, fallback = '/'): string {
  if (!next) return fallback;
  if (next.startsWith('/') && !next.startsWith('//')) return next;
  try {
    const u = new URL(next);
    const trusted = (process.env.TRUSTED_ORIGINS ?? '').split(',').filter(Boolean);
    return trusted.includes(u.origin) ? u.toString() : fallback;
  } catch {
    return fallback;
  }
}
