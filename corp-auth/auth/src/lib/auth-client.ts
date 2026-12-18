'use client';
import { createAuthClient } from 'better-auth/react';
import { adminClient } from 'better-auth/client/plugins';
import { ac, roles } from './permissions';

// Better Auth 1.7：genericOAuth 注册的 provider 直接走 signIn.social，无需单独的客户端插件
export const authClient = createAuthClient({
  plugins: [adminClient({ ac, roles })],
});
