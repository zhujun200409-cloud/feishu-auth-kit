// 迁移适配层：旧代码里到处调用的 getCurrentUser() 保持签名不变，内部换成 SDK。
// 首次见到的用户按飞书 ID 在本地业务库 JIT 建档（此处用内存 Map 代替业务库）。
import { getSession } from '@org/auth-sdk/next-app';

export interface LegacyUser {
  id: string; // 本地业务库主键
  feishuUserId: string;
  displayName: string;
  isAdmin: boolean;
}

const localUsers = new Map<string, LegacyUser>();

export async function getCurrentUser(): Promise<LegacyUser | null> {
  const s = await getSession();
  if (!s) return null;
  let u = localUsers.get(s.user.feishuUserId);
  if (!u) {
    // 真实项目：INSERT ... ON CONFLICT (feishu_user_id) DO UPDATE，并按旧 email/工号回填关联
    u = { id: `local_${localUsers.size + 1}`, feishuUserId: s.user.feishuUserId, displayName: s.user.name, isAdmin: false };
    localUsers.set(u.feishuUserId, u);
  }
  u.displayName = s.user.name;
  u.isAdmin = s.user.role === 'admin';
  return u;
}
