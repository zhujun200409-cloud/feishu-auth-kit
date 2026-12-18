// 运维脚本：创建/重置"破窗"应急管理员（飞书不可用时使用）。
// 用法：BREAK_GLASS_EMAIL=ops@corp.example.com BREAK_GLASS_PASSWORD='...' npm run break-glass
// 注意：密码存入密码管理器 / 保险柜；登录行为应告警。
import { auth } from '../src/lib/auth';

const email = process.env.BREAK_GLASS_EMAIL;
const password = process.env.BREAK_GLASS_PASSWORD;
if (!email || !password || password.length < 16) {
  console.error('需要 BREAK_GLASS_EMAIL 与至少 16 位的 BREAK_GLASS_PASSWORD');
  process.exit(1);
}

const ctx = await auth.$context;
const existing = await ctx.internalAdapter.findUserByEmail(email);
if (existing) {
  await ctx.internalAdapter.updatePassword(existing.user.id, await ctx.password.hash(password));
  await ctx.internalAdapter.updateUser(existing.user.id, { role: 'admin', banned: false });
  console.log('已重置应急管理员密码', email);
} else {
  // admin 插件的 createUser 在服务端无 headers 调用时允许（只存在于运维脚本中）
  await auth.api.createUser({ body: { email, password, name: '应急管理员', role: 'admin' } });
  console.log('已创建应急管理员', email);
}
process.exit(0);
