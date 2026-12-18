'use client';
import { useEffect, useRef, useState } from 'react';
import { authClient } from '@/lib/auth-client';

const ERRORS: Record<string, string> = {
  unable_to_get_user_info: '登录被拒绝：非本企业飞书账号，或飞书未返回用户信息。',
  user_info_is_missing: '登录被拒绝：非本企业飞书账号，或飞书未返回用户信息。',
  state_mismatch: '登录状态校验失败（Cookie 可能被浏览器拦截），请重试或在新标签页打开。',
  banned: '账号已被禁用，请联系管理员。',
  signup_disabled: '账号未开通，请联系管理员。',
  signed_out: '您已退出登录。',
};

export function SignInClient({ next, error }: { next: string; error: string | null }) {
  const started = useRef(false);
  const [showBreakGlass, setShowBreakGlass] = useState(false);
  const [msg, setMsg] = useState<string | null>(error ? ERRORS[error] ?? `登录失败：${error}` : null);

  const feishu = async () => {
    try {
      const r = await authClient.signIn.social({
        provider: 'feishu',
        callbackURL: next,
        errorCallbackURL: '/auth/sign-in',
      });
      if (r?.error) setMsg(r.error.message ?? `登录失败（${r.error.status ?? ''}）`);
    } catch (e) {
      setMsg(`跳转飞书失败：${(e as Error).message}`);
    }
  };

  // 没有错误时自动跳飞书：用户无感知（飞书客户端内打开时也走同一流程）
  useEffect(() => {
    if (!error && !started.current) {
      started.current = true;
      void feishu();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function breakGlass(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const r = await authClient.signIn.email({
      email: String(f.get('email')),
      password: String(f.get('password')),
      callbackURL: next,
    });
    if (r.error) setMsg(r.error.message ?? '登录失败');
    else window.location.href = next;
  }

  return (
    <main style={{ maxWidth: 420, margin: '80px auto', background: '#fff', padding: 28, borderRadius: 14, boxShadow: '0 4px 20px rgba(0,0,0,.06)' }}>
      <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, background: '#ede9fe', color: '#6d28d9', fontSize: 12, fontWeight: 600 }}>auth zone · 飞书 SSO</span>
      <h1 style={{ margin: '10px 0 8px', fontSize: 22 }}>企业门户登录</h1>
      {msg ? (
        <p data-testid="sign-in-error" style={{ color: '#dc2626', background: '#fef2f2', padding: '10px 12px', borderRadius: 8, fontSize: 13 }}>{msg}</p>
      ) : (
        <p style={{ color: '#6b7280', fontSize: 14 }}>正在跳转飞书登录…</p>
      )}
      <button
        data-testid="feishu-login"
        onClick={() => void feishu()}
        style={{ width: '100%', padding: '10px 14px', borderRadius: 8, border: 'none', background: '#2563eb', color: '#fff', fontSize: 15, fontWeight: 500, cursor: 'pointer', marginTop: 8 }}
      >
        使用飞书登录
      </button>
      <p style={{ marginTop: 36, fontSize: 12, color: '#6b7280' }}>
        <a href="#" onClick={(e) => { e.preventDefault(); setShowBreakGlass((v) => !v); }} style={{ color: '#6b7280' }}>飞书不可用？管理员应急登录</a>
      </p>
      {showBreakGlass && (
        <form onSubmit={breakGlass} style={{ display: 'grid', gap: 8, marginTop: 12 }}>
          <input name="email" type="email" placeholder="应急管理员邮箱" required style={{ padding: '8px 10px', borderRadius: 6, border: '1px solid #d1d5db' }} />
          <input name="password" type="password" placeholder="密码" required style={{ padding: '8px 10px', borderRadius: 6, border: '1px solid #d1d5db' }} />
          <button type="submit" style={{ padding: '8px 10px', borderRadius: 6, border: '1px solid #d1d5db', background: '#f9fafb', cursor: 'pointer' }}>应急登录</button>
        </form>
      )}
    </main>
  );
}
