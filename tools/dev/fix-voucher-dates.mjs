// Sửa ngày hiệu lực của các voucher tạo trước khi backend hiểu ngày theo giờ Việt Nam.
//
// Trước đây trang quản trị gửi ngày dạng yyyy-mm-dd và order lưu `new Date('2026-12-31')` = 00:00 UTC = 07:00 sáng giờ
// Việt Nam, nên voucher hết hạn từ 07:00 ngày cuối và bắt đầu từ 07:00 ngày đầu. Mốc đúng (mục ngày hiệu lực tính cả
// hai đầu theo giờ Việt Nam):
//   - end_date   đúng 00:00:00.000Z ngày D  → 16:59:59.999Z ngày D        (= 23:59:59.999 giờ Việt Nam ngày D)
//   - start_date đúng 00:00:00.000Z ngày D  → 17:00:00.000Z ngày D - 1    (= 00:00:00.000 giờ Việt Nam ngày D)
// Chỉ đụng các mốc rơi ĐÚNG 00:00:00.000 UTC: mốc đã sửa (16:59:59.999Z / 17:00:00Z) hay giờ khác đều giữ nguyên, nên
// chạy lại nhiều lần không đổi thêm gì. Không đụng used_count hay cột nào khác.
//
// Chạy thử (mặc định, hoặc --dry-run): in danh sách và số dòng, không ghi. Ghi thật: --apply.
//   node tools/dev/fix-voucher-dates.mjs [--dry-run | --apply]
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

const ROOT = resolve(import.meta.dirname, '..', '..');
const APPLY = process.argv.includes('--apply') && !process.argv.includes('--dry-run');

const readEnv = (file) => {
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
const env = { ...readEnv(resolve(ROOT, '.env')), ...process.env };

// So bằng giờ UTC để không phụ thuộc TimeZone của phiên PostgreSQL.
const START_AT_UTC_MIDNIGHT = `start_date = date_trunc('day', start_date AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;
const END_AT_UTC_MIDNIGHT = `end_date = date_trunc('day', end_date AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;

const main = async () => {
  console.log(
    APPLY ? '⚠ GHI THẬT: ngày hiệu lực voucher sẽ được sửa.' : 'Chạy thử: không ghi gì (thêm --apply để ghi).',
  );
  const db = new pg.Client({
    host: 'localhost',
    port: Number(env.ORDER_DB_PORT),
    user: env.ORDER_DB_USERNAME,
    password: env.ORDER_DB_PASSWORD,
    database: env.ORDER_DB_NAME,
  });
  await db.connect();
  try {
    const { rows } = await db.query(
      `SELECT id, code, start_date, end_date, ${START_AT_UTC_MIDNIGHT} AS fix_start, ${END_AT_UTC_MIDNIGHT} AS fix_end
         FROM vouchers
        WHERE ${START_AT_UTC_MIDNIGHT} OR ${END_AT_UTC_MIDNIGHT}
        ORDER BY id`,
    );
    const total = (await db.query('SELECT count(*)::int AS n FROM vouchers')).rows[0].n;
    const starts = rows.filter((row) => row.fix_start).length;
    const ends = rows.filter((row) => row.fix_end).length;
    console.log(`Tổng voucher: ${total}; cần sửa: ${rows.length} (start_date: ${starts}, end_date: ${ends}).`);
    for (const row of rows) {
      const start = row.fix_start
        ? `${row.start_date.toISOString()} → ${new Date(row.start_date.getTime() - 7 * 3600_000).toISOString()}`
        : 'giữ nguyên';
      const end = row.fix_end
        ? `${row.end_date.toISOString()} → ${new Date(row.end_date.getTime() + 17 * 3600_000 - 1).toISOString()}`
        : 'giữ nguyên';
      console.log(`  #${row.id} ${row.code}: bắt đầu ${start}; kết thúc ${end}`);
    }
    if (!APPLY || rows.length === 0) return;

    await db.query('BEGIN');
    try {
      const fixedStart = await db.query(
        `UPDATE vouchers SET start_date = start_date - interval '7 hours', updated_at = now() WHERE ${START_AT_UTC_MIDNIGHT}`,
      );
      const fixedEnd = await db.query(
        `UPDATE vouchers SET end_date = end_date + interval '17 hours' - interval '1 millisecond', updated_at = now()
          WHERE ${END_AT_UTC_MIDNIGHT}`,
      );
      await db.query('COMMIT');
      console.log(`Đã sửa start_date: ${fixedStart.rowCount}, end_date: ${fixedEnd.rowCount}.`);
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  } finally {
    await db.end();
  }
};

main().catch((error) => {
  console.error('Lỗi:', error.message);
  process.exitCode = 1;
});
