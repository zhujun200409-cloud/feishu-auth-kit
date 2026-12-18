// Next 16 proxy（原 middleware）：只做"有无 Cookie"的乐观检查，真正校验在服务端
import { NextResponse, type NextRequest } from 'next/server';
import { authGuard } from '@org/auth-sdk/edge';

export function proxy(req: NextRequest) {
  return authGuard(req, { publicPaths: ['/healthz', '/dashboard/healthz'] }) ?? NextResponse.next();
}

export const config = { matcher: ['/((?!_next/|favicon.ico).*)'] };
