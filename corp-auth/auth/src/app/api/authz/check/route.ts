// 稳定契约：POST { permissions: { report: ['export'] } } -> { allowed: boolean }
import { auth } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const s = await auth.api.getSession({ headers: req.headers });
  if (!s) return Response.json({ allowed: false, error: 'UNAUTHORIZED' }, { status: 401 });

  let permissions: Record<string, string[]>;
  try {
    ({ permissions } = (await req.json()) as { permissions: Record<string, string[]> });
    if (!permissions || typeof permissions !== 'object') throw new Error();
  } catch {
    return Response.json({ allowed: false, error: 'BAD_REQUEST' }, { status: 400 });
  }

  try {
    const r = await auth.api.userHasPermission({ body: { userId: s.user.id, permissions } });
    return Response.json({ allowed: Boolean(r?.success) });
  } catch (e) {
    // 未知资源/动作等：一律拒绝
    console.warn('[authz] check 失败', (e as Error).message);
    return Response.json({ allowed: false });
  }
}
