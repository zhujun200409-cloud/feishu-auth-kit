// 离职/停用处理：直接操作 auth 库（本 worker 与 auth zone 同属认证域，共享 DATABASE_URL）
// 1) 标记 banned  2) 删除所有会话（DB）  3) 清理 Valkey 中的会话缓存
// 注意：cookieCache（默认 5 分钟）内业务 zone 可能仍看到旧会话；权限校验 /api/authz/check 走 DB，立即生效。
import pg from 'pg';
import Redis from 'ioredis';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');

export async function offboard(feishuUserId: string, reason: string) {
  const { rows } = await pool.query<{ id: string }>(
    `UPDATE "user" SET banned = true, "banReason" = $2, "updatedAt" = now() WHERE "feishuUserId" = $1 RETURNING id`,
    [feishuUserId, reason],
  );
  if (!rows.length) return { found: false };
  const userId = rows[0].id;
  const { rows: sessions } = await pool.query<{ token: string }>(`DELETE FROM session WHERE "userId" = $1 RETURNING token`, [userId]);
  // Better Auth secondaryStorage 的 key 约定：会话按 token 存储，另有 active-sessions-<userId> 列表
  const keys = [...sessions.map((s) => s.token), `active-sessions-${userId}`];
  if (keys.length) await redis.del(...keys);
  console.log(`[offboard] ${feishuUserId} -> banned, revoked ${sessions.length} sessions`);
  return { found: true, revoked: sessions.length };
}

export async function close() {
  await pool.end();
  redis.disconnect();
}
