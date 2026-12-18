// 本地验证 offboard（无需飞书凭据）：node --env-file=.env.local --experimental-strip-types test-offboard.ts ou_lisi
import { offboard, close } from './src/offboard.ts';
console.log(JSON.stringify(await offboard(process.argv[2], '本地测试')));
await close();
