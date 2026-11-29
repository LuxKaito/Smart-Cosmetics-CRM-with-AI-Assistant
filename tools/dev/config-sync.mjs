// Cấu hình dùng chung của LuxBerry: các giá trị mà backend, chatbot và frontend BẮT BUỘC giống nhau nằm ở MỘT file
// `.env.shared` (thư mục gốc backend, không commit; mẫu: .env.shared.example). Lệnh này chép chúng vào .env của từng
// repo theo đúng tên biến repo đó dùng. Giá trị chỉ một bên dùng thì vẫn để ở .env của repo đó.
// Thông tin cửa hàng và giá trị nghiệp vụ (phí ship, giữ đơn, giờ nhận lịch) KHÔNG ở đây: trang Cài đặt của admin quản lý.
//
// Dùng:  npm run config:check   (so sánh, không ghi; lệch thì thoát mã 1)
//        npm run config:sync    (ghi .env.shared vào .env của 3 repo; npm run docker:start:everything tự chạy)
// Không in giá trị bí mật: chỉ in tên biến và trạng thái.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const CHATBOT_DIR = resolve(ROOT, process.env.CHATBOT_DIR ?? '../smart-cosmetics-chatbot');
const FRONTEND_DIR = resolve(ROOT, process.env.FRONTEND_DIR ?? '../Smart-Cosmetics-Frontend');
const SHARED_FILE = resolve(ROOT, '.env.shared');
const TARGETS = {
  backend: resolve(ROOT, '.env'),
  chatbot: resolve(CHATBOT_DIR, '.env'),
  frontend: resolve(FRONTEND_DIR, '.env'),
};

/** Biến dùng chung → tên biến ở từng repo (không có nghĩa là repo đó không dùng). */
export const SHARED = [
  { key: 'FRONTEND_URL', note: 'Địa chỉ cửa hàng mà khách mở', backend: 'FRONTEND_URL', chatbot: 'FRONTEND_URL' },
  {
    key: 'BFF_PUBLIC_URL',
    note: 'Địa chỉ BFF mà trình duyệt gọi',
    backend: 'BFF_PUBLIC_URL',
    frontend: { name: 'NEXT_PUBLIC_API_URL', from: (value) => `${value.replace(/\/+$/, '')}/api/v1` },
  },
  {
    key: 'INTERNAL_API_KEY',
    note: 'Khoá Next server → BFF (miễn giới hạn tần suất default cho lời gọi SSR)',
    secret: true,
    backend: 'INTERNAL_API_KEY',
    frontend: 'INTERNAL_API_KEY',
  },
  {
    key: 'CHATBOT_JWT_SECRET',
    note: 'Khoá ký token BFF → chatbot',
    secret: true,
    backend: 'CHATBOT_JWT_SECRET',
    chatbot: 'JWT_SECRET',
  },
  { key: 'CHATBOT_JWT_ISSUER', note: 'iss của token chatbot', backend: 'CHATBOT_JWT_ISSUER', chatbot: 'JWT_ISSUER' },
  {
    key: 'CHATBOT_JWT_AUDIENCE',
    note: 'aud của token chatbot',
    backend: 'CHATBOT_JWT_AUDIENCE',
    chatbot: 'JWT_AUDIENCE',
  },
  {
    key: 'R2_ACCOUNT_ID',
    note: 'Cloudflare R2 (bucket luxberry dùng chung)',
    backend: 'R2_ACCOUNT_ID',
    chatbot: 'R2_ACCOUNT_ID',
  },
  { key: 'R2_BUCKET', note: 'Tên bucket R2', backend: 'R2_BUCKET', chatbot: 'R2_BUCKET' },
  {
    key: 'R2_ACCESS_KEY_ID',
    note: 'Khoá R2 (Object Read & Write)',
    secret: true,
    backend: 'R2_ACCESS_KEY_ID',
    chatbot: 'R2_ACCESS_KEY_ID',
  },
  {
    key: 'R2_SECRET_ACCESS_KEY',
    note: 'Khoá bí mật R2',
    secret: true,
    backend: 'R2_SECRET_ACCESS_KEY',
    chatbot: 'R2_SECRET_ACCESS_KEY',
  },
];

/** Chỉ kiểm tra, không tự ghi: đổi giá trị cần đổi cả mật khẩu trong database. */
const CHECK_ONLY = [
  {
    note: 'Mật khẩu role app_rw của database chatbot',
    backend: 'CHATBOT_DB_PASSWORD',
    chatbot: 'POSTGRES_APP_PASSWORD',
    chatbotDefault: 'app_12345678',
  },
];

const parse = (file) => {
  const values = {};
  if (!existsSync(file)) return values;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m)
      values[m[1]] = m[2]
        .replace(/\s+#.*$/, '')
        .trim()
        .replace(/^["']|["']$/g, '');
  }
  return values;
};

const targetName = (spec) => (typeof spec === 'string' ? spec : spec.name);
const targetValue = (spec, value) => (typeof spec === 'string' ? value : spec.from(value));

/** Đặt `KEY=value` trong file .env: thay dòng đã có, chưa có thì thêm vào khối "dùng chung" ở cuối file. */
const setValues = (file, pairs) => {
  const raw = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const nl = raw.includes('\r\n') ? '\r\n' : '\n';
  let text = raw;
  const appended = [];
  for (const [name, value] of pairs) {
    const pattern = new RegExp(`^${name}=.*$`, 'm');
    if (pattern.test(text)) text = text.replace(pattern, () => `${name}=${value}`);
    else appended.push(`${name}=${value}`);
  }
  if (appended.length) {
    const header =
      '# --- Dùng chung: đồng bộ từ Smart-Cosmetics-Backend/.env.shared (npm run config:sync), đừng sửa ở đây';
    if (!text.includes(header)) text = `${text.replace(/\s*$/, '')}${nl}${nl}${header}${nl}`;
    text = `${text.replace(/\s*$/, '')}${nl}${appended.join(nl)}${nl}`;
  }
  if (text !== raw) writeFileSync(file, text);
};

const write = process.argv.includes('--write');
if (!existsSync(SHARED_FILE)) {
  console.error(`Chưa có ${SHARED_FILE}. Tạo từ mẫu: copy .env.shared.example .env.shared rồi điền giá trị.`);
  process.exit(1);
}
const shared = parse(SHARED_FILE);
const current = Object.fromEntries(Object.entries(TARGETS).map(([repo, file]) => [repo, parse(file)]));
let mismatches = 0;

for (const item of SHARED) {
  if (!(item.key in shared)) {
    console.log(`⚠ ${item.key}: thiếu trong .env.shared`);
    mismatches += 1;
    continue;
  }
  const value = shared[item.key];
  for (const repo of ['backend', 'chatbot', 'frontend']) {
    const spec = item[repo];
    if (!spec || !existsSync(TARGETS[repo])) continue;
    const name = targetName(spec);
    const expected = targetValue(spec, value);
    const actual = current[repo][name];
    if (actual === expected) continue;
    mismatches += 1;
    console.log(
      `${write ? '✎' : '✗'} ${repo}: ${name} ${actual === undefined ? 'chưa có' : 'khác .env.shared'}${write ? ' → đã đồng bộ' : ''}`,
    );
  }
  if (item.key && value === '') console.log(`… ${item.key} đang trống (${item.note})`);
}

for (const item of CHECK_ONLY) {
  const b = current.backend[item.backend];
  const c = current.chatbot[item.chatbot] ?? item.chatbotDefault;
  if (b !== c) {
    mismatches += 1;
    console.log(
      `✗ ${item.note}: backend ${item.backend} khác chatbot ${item.chatbot} (sửa tay cả hai và mật khẩu trong database)`,
    );
  }
}

if (write) {
  for (const repo of ['backend', 'chatbot', 'frontend']) {
    if (!existsSync(TARGETS[repo])) continue;
    const pairs = SHARED.filter((item) => item[repo] && item.key in shared).map((item) => [
      targetName(item[repo]),
      targetValue(item[repo], shared[item.key]),
    ]);
    setValues(TARGETS[repo], pairs);
  }
  console.log(
    mismatches ? `Đã đồng bộ ${mismatches} giá trị từ .env.shared.` : 'Cấu hình dùng chung đã khớp ở cả ba repo.',
  );
} else {
  console.log(
    mismatches ? `${mismatches} chỗ lệch. Chạy: npm run config:sync` : 'Cấu hình dùng chung đã khớp ở cả ba repo.',
  );
  process.exitCode = mismatches ? 1 : 0;
}
