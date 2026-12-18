import { getSession, can } from '@org/auth-sdk/next-app';
import { AuthProvider } from '@org/auth-sdk/react';

export const metadata = { title: '业务看板（dashboard zone）' };

// 服务端算好 UI 需要的权限键，下发给客户端组件（只影响显示，不代替服务端校验）
const UI_GRANTS = { 'report:read': { report: ['read'] }, 'report:export': { report: ['export'] }, 'order:refund': { order: ['refund'] } };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  const grants = session
    ? (await Promise.all(Object.entries(UI_GRANTS).map(async ([k, p]) => ((await can(p)) ? k : null)))).filter((x): x is string => !!x)
    : [];
  return (
    <html lang="zh-CN">
      <body style={{ fontFamily: 'system-ui, -apple-system, sans-serif', margin: 0, background: '#f3f4f6', color: '#111827' }}>
        <AuthProvider session={session} grants={grants}>{children}</AuthProvider>
      </body>
    </html>
  );
}
