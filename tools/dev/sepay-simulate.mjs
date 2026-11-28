// Giả lập SePay gửi webhook "có tiền vào" có chữ ký HMAC-SHA256 hợp lệ tới BFF, để thử luồng thanh toán chuyển khoản trên máy.
// Dùng:  node tools/dev/sepay-simulate.mjs <mã đơn> [số tiền] [--id <mã giao dịch>] [--content "<nội dung>"] [--url <địa chỉ webhook>]
//   vd.  node tools/dev/sepay-simulate.mjs DH001430                 (số tiền = số còn thiếu của đơn, đọc từ order_db)
//        Nội dung chuyển khoản là mã thanh toán LB… cùng chữ số với mã đơn (DH001430 → LB001430), như trên mã QR.
//        node tools/dev/sepay-simulate.mjs DH001430 100000 --id 777  (gửi lại cùng --id để thử chống ghi trùng)
//        node tools/dev/sepay-simulate.mjs - 50000 --content "chuyen tien"   (không có mã đơn: thành khoản chưa khớp)
//        node tools/dev/sepay-simulate.mjs DH001430 --content "MBVCB.123456LB001430.CT"  (số dán liền trước mã: vẫn khớp)
//        node tools/dev/sepay-simulate.mjs DH001430 --content "XLB001430"             (chữ dính trước mã: chưa khớp)
//        node tools/dev/sepay-simulate.mjs DH001430 --account 9999999999   (sai tài khoản nhận, có mã: chưa khớp OTHER_ACCOUNT)
//        node tools/dev/sepay-simulate.mjs DH001430 0                      (số tiền 0: bỏ qua ZERO_AMOUNT)
//        node tools/dev/sepay-simulate.mjs DH001430 --type none            (không gửi transferType: coi là tiền vào)
//        node tools/dev/sepay-simulate.mjs DH001430 --type out             (tiền ra: bỏ qua OUTGOING)
// Địa chỉ mặc định: SEPAY_WEBHOOK_URL hoặc http://localhost:3300/api/v1/webhooks/sepay (BFF chạy trong Docker).
// Khoá ký lấy từ SEPAY_WEBHOOK_KEY trong .env; không bao giờ in ra màn hình.
import { createHmac, randomInt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
const envFile = resolve(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return undefined;
  const [, value] = args.splice(index, 2);
  return value;
};
const id = option('id') ?? String(randomInt(100_000_000, 999_999_999));
const contentOption = option('content');
const accountOption = option('account');
// in (mặc định) | out | none (bỏ hẳn trường transferType khỏi bản tin).
const typeOption = (option('type') ?? 'in').toLowerCase();
const url = option('url') ?? process.env.SEPAY_WEBHOOK_URL ?? 'http://localhost:3300/api/v1/webhooks/sepay';
const [orderArg, amountArg] = args;

if (!orderArg) {
  console.error(
    'Dùng: node tools/dev/sepay-simulate.mjs <mã đơn | -> [số tiền] [--id <mã giao dịch>] [--content "<nội dung>"]' +
      ' [--account <số tài khoản nhận>] [--type in|out|none] [--url <địa chỉ>]',
  );
  process.exit(1);
}
const key = (process.env.SEPAY_WEBHOOK_KEY ?? '').trim();
if (!key) {
  console.error('Thiếu SEPAY_WEBHOOK_KEY trong .env: BFF sẽ từ chối mọi webhook.');
  process.exit(1);
}
const orderCode = orderArg === '-' ? null : orderArg.toUpperCase();
const paymentCode = orderCode ? 'LB' + orderCode.replace(/^(DH|LB)/, '') : null;

/** Số còn thiếu của đơn, đọc thẳng order_db, khi không truyền số tiền. */
const remainingOf = async (code) => {
  const require = createRequire(resolve(root, 'package.json'));
  const { Client } = require('pg');
  const client = new Client({
    host: process.env.ORDER_DB_HOST,
    port: Number(process.env.ORDER_DB_PORT),
    user: process.env.ORDER_DB_USERNAME,
    password: process.env.ORDER_DB_PASSWORD,
    database: process.env.ORDER_DB_NAME,
  });
  await client.connect();
  try {
    const { rows } = await client.query(
      'SELECT amount - paid_amount AS remaining FROM payments WHERE transfer_content = $1',
      [code],
    );
    if (!rows[0]) throw new Error(`Không thấy thanh toán của đơn ${code}; hãy truyền số tiền`);
    return Number(rows[0].remaining);
  } finally {
    await client.end();
  }
};

const amount = amountArg !== undefined ? Number(amountArg) : await remainingOf(paymentCode);
if (!Number.isFinite(amount) || amount < 0) {
  console.error('Số tiền không hợp lệ');
  process.exit(1);
}

// Ngày giờ theo giờ Việt Nam, đúng dạng "YYYY-MM-DD HH:mm:ss" của SePay.
const vnNow = new Date(Date.now() + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
const payload = {
  id: Number(id),
  gateway: process.env.PAYMENT_BANK_CODE || 'MBBank',
  transactionDate: vnNow,
  accountNumber: accountOption ?? (process.env.PAYMENT_ACCOUNT_NUMBER || '0000000000'),
  subAccount: null,
  code: null,
  content: contentOption ?? `${paymentCode ?? ''} thanh toan don hang`.trim(),
  ...(typeOption === 'none' ? {} : { transferType: typeOption }),
  description: `BankAPINotify ${contentOption ?? paymentCode ?? ''}`.trim(),
  transferAmount: amount,
  referenceCode: `FT${id}`,
  accumulated: 0,
};

// Ký đúng chuỗi byte sẽ gửi đi.
const body = JSON.stringify(payload);
const timestamp = String(Math.floor(Date.now() / 1000));
const signature = createHmac('sha256', key).update(`${timestamp}.${body}`).digest('hex');

const response = await fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-sepay-signature': signature, 'x-sepay-timestamp': timestamp },
  body,
});
console.log(
  `POST ${url}  id=${id}  đơn=${orderCode ?? '-'}  số tiền=${amount}  loại=${typeOption}  tài khoản=${payload.accountNumber}`,
);
console.log(response.status, await response.text());
process.exitCode = response.ok ? 0 : 1;
