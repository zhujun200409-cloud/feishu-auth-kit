// 稳定契约：供 @org/auth-sdk 调用。返回字段变更须走 SDK 主版本号。
import { auth } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const s = await auth.api.getSession({ headers: req.headers });
  if (!s) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  const u = s.user as typeof s.user & { role?: string | null; feishuUserId?: string | null; banned?: boolean | null };
  if (u.banned) return Response.json({ error: 'BANNED' }, { status: 401 });
  return Response.json({
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      image: u.image ?? null,
      feishuUserId: u.feishuUserId ?? '',
      role: u.role ?? 'member',
    },
    session: { id: s.session.id, expiresAt: new Date(s.session.expiresAt).toISOString() },
  });
}
