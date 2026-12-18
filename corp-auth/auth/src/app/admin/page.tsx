// 极简用户与角色管理（仅 admin 角色可见）。生产中可替换为完整后台。
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { roles } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

async function setRole(formData: FormData) {
  'use server';
  // server action 同样要鉴权：auth.api.setRole 内部会校验调用者是否具有 user:set-role 权限
  await auth.api.setRole({
    headers: await headers(),
    body: { userId: String(formData.get('userId')), role: String(formData.get('role')) as 'admin' | 'finance' | 'member' },
  });
  revalidatePath('/admin');
}

async function ban(formData: FormData) {
  'use server';
  await auth.api.banUser({ headers: await headers(), body: { userId: String(formData.get('userId')), banReason: '管理员手动禁用' } });
  revalidatePath('/admin');
}

export default async function AdminPage() {
  const h = await headers();
  const session = await auth.api.getSession({ headers: h });
  if (!session) redirect('/auth/sign-in?next=/admin');
  const { success: isAdmin } = await auth.api.userHasPermission({ body: { userId: session.user.id, permissions: { user: ['list'] } } });
  if (!isAdmin) {
    return (
      <main style={{ maxWidth: 520, margin: '80px auto', background: '#fff', padding: 28, borderRadius: 14, boxShadow: '0 4px 20px rgba(0,0,0,.06)', fontFamily: 'system-ui' }}>
        <p data-testid="forbidden" style={{ color: '#dc2626', fontWeight: 600, marginTop: 0 }}>403：需要管理员角色</p>
        <p style={{ fontSize: 14, color: '#6b7280' }}>当前登录：{session.user.name}</p>
        <a href="/dashboard" style={{ color: '#2563eb', textDecoration: 'none', fontSize: 14 }}>← 返回业务看板</a>
      </main>
    );
  }

  const { users } = await auth.api.listUsers({ headers: h, query: { limit: 200, sortBy: 'createdAt', sortDirection: 'desc' } });

  return (
    <main style={{ maxWidth: 920, margin: '40px auto', background: '#fff', padding: 28, borderRadius: 14, boxShadow: '0 4px 20px rgba(0,0,0,.06)', fontFamily: 'system-ui' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #e5e7eb', paddingBottom: 14, marginBottom: 20 }}>
        <div>
          <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, background: '#ede9fe', color: '#6d28d9', fontSize: 12, fontWeight: 600 }}>auth zone · Better Auth 1.7</span>
          <h1 style={{ margin: '8px 0 0', fontSize: 22 }}>用户与角色</h1>
        </div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', fontSize: 14 }}>
          <a href="/dashboard" style={{ color: '#2563eb', textDecoration: 'none' }}>← 返回业务看板</a>
          <span style={{ color: '#6b7280' }}>{session.user.name}</span>
          <a href="/auth/sign-out?next=/dashboard" style={{ color: '#dc2626', textDecoration: 'none' }}>退出</a>
        </div>
      </header>
      <table cellPadding={10} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <thead>
          <tr style={{ textAlign: 'left', color: '#6b7280', borderBottom: '1px solid #e5e7eb' }}>
            <th>姓名</th><th>邮箱</th><th>飞书 ID</th><th>角色</th><th>状态</th><th>操作</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => {
            const x = u as typeof u & { feishuUserId?: string; role?: string; banned?: boolean };
            return (
              <tr key={u.id} data-testid={`row-${x.feishuUserId ?? u.email}`} style={{ borderTop: '1px solid #f3f4f6' }}>
                <td style={{ fontWeight: 500 }}>{u.name}</td>
                <td>{u.email}</td>
                <td><code>{x.feishuUserId}</code></td>
                <td>
                  <form action={setRole} style={{ display: 'flex', gap: 6 }}>
                    <input type="hidden" name="userId" value={u.id} />
                    <select name="role" defaultValue={x.role ?? 'member'} data-testid={`role-${x.feishuUserId}`} style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #d1d5db' }}>
                      {Object.keys(roles).map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                    <button type="submit" data-testid={`save-${x.feishuUserId}`} style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #2563eb', background: '#2563eb', color: '#fff', cursor: 'pointer' }}>保存</button>
                  </form>
                </td>
                <td>{x.banned ? <span style={{ color: '#dc2626' }}>已禁用</span> : <span style={{ color: '#16a34a' }}>正常</span>}</td>
                <td>
                  {!x.banned && u.id !== session.user.id && (
                    <form action={ban}><input type="hidden" name="userId" value={u.id} /><button type="submit" style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #fca5a5', background: '#fef2f2', color: '#dc2626', cursor: 'pointer' }}>禁用</button></form>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </main>
  );
}
