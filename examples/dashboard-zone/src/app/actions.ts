'use server';
import { requirePermission, ForbiddenError } from '@org/auth-sdk/next-app';

// Server Action 是公开的 POST 端点：必须在函数内部重新鉴权
export async function exportReport(): Promise<string> {
  try {
    await requirePermission({ report: ['export'] });
  } catch (e) {
    if (e instanceof ForbiddenError) return '403 无权限';
    throw e;
  }
  return `已导出 ${new Date().toISOString()}`;
}
