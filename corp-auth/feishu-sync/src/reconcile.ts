// 每日兜底对账（cron 触发）：长连接断线期间可能丢事件，用全量比对补齐。
// 逻辑：分页拉取飞书通讯录在职用户 -> 与本地未 banned 用户比对 -> 本地有、飞书无/离职 => offboard
import * as lark from '@larksuiteoapi/node-sdk';
import pg from 'pg';
import { offboard, close } from './offboard.ts';

const client = new lark.Client({ appId: process.env.FEISHU_APP_ID!, appSecret: process.env.FEISHU_APP_SECRET! });
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const active = new Set<string>();
for await (const page of await client.contact.user.findByDepartmentWithIterator({
  params: { department_id: '0', user_id_type: 'user_id', page_size: 50, fetch_child: true } as any,
})) {
  for (const u of page?.items ?? []) {
    if (!u.status?.is_resigned && !u.status?.is_frozen && u.user_id) active.add(u.user_id);
  }
}

// 安全阀：拉取结果异常偏少时（权限范围被改、接口故障）不要批量封禁
const { rows } = await pool.query<{ feishuUserId: string }>(`SELECT "feishuUserId" FROM "user" WHERE banned IS NOT TRUE AND "feishuUserId" IS NOT NULL`);
const toBan = rows.filter((r) => !active.has(r.feishuUserId));
if (active.size === 0 || toBan.length > Math.max(5, rows.length * 0.1)) {
  console.error(`[reconcile] 待封禁 ${toBan.length}/${rows.length}，超过阈值，停止并告警`);
  process.exit(2);
}
for (const r of toBan) await offboard(r.feishuUserId, '对账：飞书通讯录中已不存在或已离职');
console.log(`[reconcile] 在职 ${active.size}，本次封禁 ${toBan.length}`);
await pool.end();
await close();
