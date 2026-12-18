// 飞书事件长连接 worker：只部署 1 个副本（长连接每应用上限 50，且事件只投递给其中一个连接）。
// 只有出站连接，无需公网回调地址 —— 适合内网部署。
// 需在飞书开发者后台：事件与回调 → 订阅方式选"使用长连接接收事件"，并订阅下列事件 + 开通通讯录权限。
import * as lark from '@larksuiteoapi/node-sdk';
import { offboard } from './offboard.ts';

const appId = process.env.FEISHU_APP_ID!;
const appSecret = process.env.FEISHU_APP_SECRET!;

const dispatcher = new lark.EventDispatcher({}).register({
  // 员工离职（删除）
  'contact.user.deleted_v3': async (data: any) => {
    const u = data?.object;
    await offboard(u?.user_id || u?.union_id, '飞书：员工已离职');
  },
  // 员工被冻结/恢复等状态变化
  'contact.user.updated_v3': async (data: any) => {
    const u = data?.object;
    if (u?.status?.is_frozen || u?.status?.is_resigned) {
      await offboard(u.user_id || u.union_id, '飞书：账号冻结/离职');
    }
  },
});

const ws = new lark.WSClient({ appId, appSecret, loggerLevel: lark.LoggerLevel.info });
ws.start({ eventDispatcher: dispatcher });
console.log('[feishu-sync] 长连接已启动');
