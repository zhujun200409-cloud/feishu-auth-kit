import { requireSession } from '@org/auth-sdk/next-app';
import { getCurrentUser } from '@/lib/current-user';
import { Toolbar } from './toolbar';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const basePath = process.env.ZONE_BASE_PATH ?? '';
  const { user } = await requireSession(`${basePath}/`);
  const legacy = await getCurrentUser();
  return (
    <main style={{ maxWidth: 760, margin: '40px auto', background: '#fff', padding: 28, borderRadius: 14, boxShadow: '0 4px 20px rgba(0,0,0,.06)' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #e5e7eb', paddingBottom: 14, marginBottom: 20 }}>
        <div>
          <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, background: '#dcfce7', color: '#166534', fontSize: 12, fontWeight: 600 }}>dashboard zone · Next 16</span>
          <h1 style={{ margin: '8px 0 0', fontSize: 22 }}>业务看板</h1>
        </div>
        <nav style={{ display: 'flex', gap: 12, fontSize: 14 }}>
          <a href="/admin" style={{ color: '#2563eb', textDecoration: 'none', fontWeight: 500 }}>用户与角色管理（auth zone）→</a>
        </nav>
      </header>

      <section style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 10, padding: 16, marginBottom: 20 }}>
        <p data-testid="whoami" style={{ margin: 0, fontSize: 15 }}>
          {user.name} · 角色 <b data-testid="role" style={{ padding: '2px 8px', borderRadius: 6, background: '#dbeafe', color: '#1d4ed8' }}>{user.role}</b> · 飞书ID <code>{user.feishuUserId}</code>
        </p>
        <p style={{ margin: '8px 0 0', fontSize: 13, color: '#6b7280' }}>
          邮箱：{user.email} · 本地业务库用户：<code>{legacy?.id}</code>（JIT 自动建档）
        </p>
      </section>

      <Toolbar authPublicUrl={process.env.AUTH_SAME_ORIGIN === '1' ? '' : (process.env.AUTH_PUBLIC_URL ?? '')} returnTo={`${basePath}/`} />
    </main>
  );
}
