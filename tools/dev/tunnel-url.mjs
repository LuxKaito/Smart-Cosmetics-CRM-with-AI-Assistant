// In địa chỉ công khai của tunnel Cloudflare (container cosmetics-tunnel) và URL webhook cần khai trên my.sepay.vn.
// Dùng:  npm run docker:tunnel:url
import { spawnSync } from 'node:child_process';

const logs = spawnSync('docker', ['logs', 'cosmetics-tunnel'], { encoding: 'utf8' });
if (logs.status !== 0) {
  console.error('Chưa có container cosmetics-tunnel. Chạy trước:  npm run docker:tunnel');
  process.exit(1);
}
const urls = `${logs.stdout}${logs.stderr}`.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g);
if (!urls) {
  console.error('Tunnel chưa sẵn sàng (thường mất vài giây). Chạy lại lệnh này sau giây lát.');
  process.exit(1);
}
const base = urls.at(-1);
console.log(`Địa chỉ công khai của BFF : ${base}`);
console.log(`URL webhook cho SePay     : ${base}/api/v1/webhooks/sepay`);
