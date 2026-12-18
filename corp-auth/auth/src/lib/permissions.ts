// 权限模型：资源 -> 动作。auth 与客户端共用（客户端只用于 UI 提示，真正的校验始终在服务端）。
// 起步用 admin 插件的全局角色（user.role）；需要"按部门/项目"授权时升级到 organization 插件 + dynamicAccessControl。
import { createAccessControl } from 'better-auth/plugins/access';
import { defaultStatements, adminAc } from 'better-auth/plugins/admin/access';

export const statement = {
  ...defaultStatements, // user / session 管理相关（admin 插件内置）
  report: ['read', 'export'],
  order: ['read', 'refund'],
} as const;

export const ac = createAccessControl(statement);

export const member = ac.newRole({
  report: ['read'],
  order: ['read'],
});

export const finance = ac.newRole({
  report: ['read', 'export'],
  order: ['read', 'refund'],
});

export const admin = ac.newRole({
  ...adminAc.statements,
  report: ['read', 'export'],
  order: ['read', 'refund'],
});

export const roles = { admin, finance, member };
export type RoleName = keyof typeof roles;
