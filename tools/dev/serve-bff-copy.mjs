// Build và chạy một bản BFF riêng trên cổng khác để nhiều người cùng thử API mà không tranh thư mục dist và cổng 3300.
// Dùng:  node tools/dev/serve-bff-copy.mjs <tên> <cổng>      (vd. node tools/dev/serve-bff-copy.mjs order 3220)
// Bản này dùng Guard thật: đăng nhập qua /api/v1/auth/login (cần authorizer và user-access đang chạy).
// Dừng:  taskkill //PID <pid in ra ở dòng đầu> //T //F
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [name, port] = process.argv.slice(2);
if (!name || !Number(port)) {
  console.error('Dùng: node tools/dev/serve-bff-copy.mjs <tên> <cổng>');
  process.exit(1);
}
const root = resolve(import.meta.dirname, '..', '..');
const outDir = resolve(root, 'dist', 'dev', name, 'bff');

// Nạp .env như Nx vẫn làm khi chạy target.
const env = { ...process.env };
const envFile = resolve(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
Object.assign(env, { NODE_ENV: 'development', BFF_OUT_DIR: outDir, PORT: String(port) });
// NxAppWebpackPlugin đọc các biến này (Nx tự đặt khi chạy target); chạy webpack-cli trực tiếp thì phải tự đặt.
Object.assign(env, { NX_TASK_TARGET_PROJECT: 'bff', NX_TASK_TARGET_TARGET: 'build', NX_TASK_TARGET_CONFIGURATION: 'development' });

console.log('pid', process.pid, '| build ->', outDir);
const build = spawnSync('npx', ['webpack-cli', 'build'], { cwd: resolve(root, 'apps', 'bff'), env, stdio: 'inherit', shell: true });
if (build.status !== 0) process.exit(build.status ?? 1);

writeFileSync(resolve(outDir, '..', 'bff.pid'), String(process.pid));
const child = spawn(process.execPath, [resolve(outDir, 'main.js')], { cwd: root, env, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill());
