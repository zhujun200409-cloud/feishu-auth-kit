'use client';
import { useEffect } from 'react';
import { authClient } from '@/lib/auth-client';

export function SignOutClient({ next }: { next: string }) {
  useEffect(() => {
    void authClient.signOut().finally(() => {
      // 退出后回到登录页并带上 error=signed_out，避免立即自动重新登录
      window.location.href = `/auth/sign-in?error=signed_out&next=${encodeURIComponent(next)}`;
    });
  }, [next]);
  return <p style={{ fontFamily: 'system-ui', margin: 80 }}>正在退出…</p>;
}
