import { safeNext } from '@/lib/safe-next';
import { SignInClient } from './sign-in-client';

export const dynamic = 'force-dynamic';

export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return <SignInClient next={safeNext(sp.next)} error={sp.error ?? null} />;
}
