'use client';
import { useEffect, useState, useTransition } from 'react';
import { Can, useSession, signOutUrl } from '@org/auth-sdk/react';
import { exportReport } from './actions';

export function Toolbar({ authPublicUrl, returnTo }: { authPublicUrl: string; returnTo: string }) {
  const session = useSession();
  const [result, setResult] = useState<string>('');
  const [pending, start] = useTransition();
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const run = () => start(async () => setResult(await exportReport()));
  const btn = { padding: '8px 14px', borderRadius: 8, border: '1px solid #d1d5db', background: '#fff', cursor: 'pointer', fontSize: 14 };
  return (
    <div data-testid="toolbar" data-hydrated={hydrated} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <Can grant="report:export" fallback={<span data-testid="no-export" style={{ fontSize: 13, color: '#6b7280' }}>（无导出权限，按钮已隐藏）</span>}>
          <button data-testid="export" onClick={run} disabled={pending} style={{ ...btn, background: '#2563eb', color: '#fff', borderColor: '#2563eb' }}>导出报表</button>
        </Can>
        {/* 故意绕过 UI 直接调用 server action，验证服务端仍会拒绝 */}
        <button data-testid="export-bypass" onClick={run} disabled={pending} style={btn}>（测试）绕过 UI 直接调用导出</button>
        <a href={signOutUrl(authPublicUrl, returnTo)} style={{ marginLeft: 'auto', fontSize: 14, color: '#dc2626', textDecoration: 'none' }}>退出 {session?.user.name}</a>
      </div>
      <output data-testid="export-result" style={{ minHeight: 22, fontSize: 14, color: result.startsWith('403') ? '#dc2626' : '#15803d', fontWeight: 500 }}>{result}</output>
    </div>
  );
}
