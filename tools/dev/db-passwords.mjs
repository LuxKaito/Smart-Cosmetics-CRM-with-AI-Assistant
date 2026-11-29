// Đổi mật khẩu các tài khoản PostgreSQL cho khớp với .env của backend, trên các container ĐANG CHẠY.
//
// Vì sao cần: biến *_PASSWORD trong .env chỉ được PostgreSQL đọc MỘT LẦN, lúc tạo volume. Sửa .env rồi khởi động lại
// thì database vẫn giữ mật khẩu cũ và các dịch vụ báo "password authentication failed". Lệnh này chạy ALTER ROLE để
// mật khẩu trong database bằng đúng giá trị trong .env.
//
// Dùng:
//   npm run docker:db:passwords            đặt mật khẩu trong database theo các giá trị đang có trong .env
//   npm run docker:db:passwords -- --same  hỏi MỘT mật khẩu mới (gõ không hiện), ghi vào mọi biến mật khẩu database
//                                          trong .env rồi đổi trong database
// Sau đó: npm run docker:start:everything (khởi động lại dịch vụ với mật khẩu mới; tự chép sang chatbot).
//
// Kết nối vào PostgreSQL bằng socket bên trong container (docker exec, không cần mật khẩu cũ); câu lệnh SQL đi qua
// stdin nên mật khẩu không nằm trên dòng lệnh. Không in mật khẩu. Không xoá gì, không khởi động lại container.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

const ROOT = resolve(import.meta.dirname, '..', '..');
const ENV_FILE = resolve(ROOT, '.env');

/** Tài khoản cần đổi: container, biến tên tài khoản (và tên mặc định), biến mật khẩu. */
const ROLES = [
  { container: 'cosmetics-postgres', userVar: 'POSTGRES_SUPERUSER', user: 'postgres', passwordVar: 'POSTGRES_SUPERUSER_PASSWORD' },
  { container: 'cosmetics-postgres', userVar: 'CATALOG_DB_USERNAME', user: 'catalog', passwordVar: 'CATALOG_DB_PASSWORD' },
  { container: 'cosmetics-postgres', userVar: 'ORDER_DB_USERNAME', user: 'order_svc', passwordVar: 'ORDER_DB_PASSWORD' },
  { container: 'cosmetics-postgres', userVar: 'USER_ACCESS_DB_USERNAME', user: 'user_access', passwordVar: 'USER_ACCESS_DB_PASSWORD' },
  { container: 'cosmetics-postgres', userVar: 'KEYCLOAK_DB_USERNAME', user: 'keycloak', passwordVar: 'KEYCLOAK_DB_PASSWORD' },
  { container: 'cosmetics-postgres', userVar: 'BOOKING_DB_USERNAME', user: 'booking', passwordVar: 'BOOKING_DB_PASSWORD' },
  // Vai trò app_rw trên database của chatbot: ai-bridge ghi dữ liệu bằng tài khoản này.
  { container: 'cosmetics-chatbot-postgres', userVar: 'CHATBOT_DB_USERNAME', user: 'app_rw', passwordVar: 'CHATBOT_DB_PASSWORD' },
];

const readEnv = () => {
  const env = {};
  for (const line of readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m) env[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return env;
};

/** Hỏi mật khẩu, không hiện ký tự đã gõ. */
const askHidden = (question) =>
  new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (text) => {
      if (text.includes(question)) process.stdout.write(text);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      done(answer);
    });
  });

/** Ghi cùng một giá trị cho các biến trong .env (sửa đúng dòng của biến, thiếu thì thêm cuối tệp). */
const writePasswords = (value) => {
  const raw = readFileSync(ENV_FILE, 'utf8');
  const newline = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.split(/\r?\n/);
  for (const name of new Set(ROLES.map((role) => role.passwordVar))) {
    const index = lines.findIndex((line) => new RegExp(`^\\s*${name}\\s*=`).test(line));
    if (index >= 0) lines[index] = `${name}=${value}`;
    else lines.splice(lines.length - (lines.at(-1) === '' ? 1 : 0), 0, `${name}=${value}`);
  }
  writeFileSync(ENV_FILE, lines.join(newline));
};

const isRunning = (container) => {
  const result = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', container], { encoding: 'utf8' });
  return result.status === 0 && result.stdout.trim() === 'true';
};

const quoteIdent = (name) => `"${name.replace(/"/g, '""')}"`;
const quoteLiteral = (text) => `'${text.replace(/'/g, "''")}'`;

const main = async () => {
  if (!existsSync(ENV_FILE)) throw new Error(`Không thấy ${ENV_FILE}`);

  if (process.argv.includes('--same')) {
    const first = await askHidden('Mật khẩu mới cho mọi tài khoản database: ');
    const second = await askHidden('Nhập lại mật khẩu: ');
    if (first !== second) throw new Error('Hai lần nhập không giống nhau. Chưa đổi gì.');
    // Ký tự trắng, #, nháy và dấu \ dễ bị hiểu sai trong .env và trong chuỗi kết nối: chặn ngay.
    if (!/^[A-Za-z0-9!@$%^&*()_+\-=.,:;?~]{8,}$/.test(first)) {
      throw new Error('Mật khẩu cần ít nhất 8 ký tự, không có khoảng trắng, #, nháy hay dấu \\. Chưa đổi gì.');
    }
    writePasswords(first);
    console.log('✔ Đã ghi mật khẩu mới vào .env');
  }

  const env = readEnv();
  let failed = 0;
  for (const role of ROLES) {
    const user = env[role.userVar] || role.user;
    const password = env[role.passwordVar];
    const label = `${user} (${role.container})`;
    if (!password) {
      console.warn(`- bỏ qua ${label}: thiếu ${role.passwordVar} trong .env`);
      continue;
    }
    if (!isRunning(role.container)) {
      console.warn(`- bỏ qua ${label}: container chưa chạy`);
      failed += 1;
      continue;
    }
    const sql = `ALTER ROLE ${quoteIdent(user)} WITH PASSWORD ${quoteLiteral(password)};\n`;
    const result = spawnSync(
      'docker',
      ['exec', '-i', role.container, 'sh', '-c', 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d postgres'],
      { input: sql, encoding: 'utf8' },
    );
    if (result.status === 0) {
      console.log(`✔ đã đổi mật khẩu ${label}`);
    } else {
      failed += 1;
      console.error(`✗ chưa đổi được ${label}: ${(result.stderr || '').trim().split('\n').pop()}`);
    }
  }

  console.log(
    failed === 0
      ? '\nXong. Chạy tiếp: npm run docker:start:everything (khởi động lại dịch vụ với mật khẩu mới).'
      : '\nCó tài khoản chưa đổi được (xem dòng ✗). Bật container rồi chạy lại lệnh này.',
  );
  process.exit(failed === 0 ? 0 : 1);
};

main().catch((error) => {
  console.error(`✗ ${error.message}`);
  process.exit(1);
});
