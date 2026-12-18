import { SignOutClient } from './sign-out-client';
import { safeNext } from '@/lib/safe-next';

export default async function SignOutPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return <SignOutClient next={safeNext(sp.next)} />;
}
