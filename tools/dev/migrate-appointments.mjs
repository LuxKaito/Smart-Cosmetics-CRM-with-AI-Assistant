// Chép lịch hẹn cũ của chatbot (bảng `appointments` trong Postgres của smart-cosmetics-chatbot) sang booking_db của dịch vụ
// booking. Chạy TRƯỚC migration 0014 của chatbot (migration đó bỏ bảng appointments, notification_outbox).
//
// Dùng:  node tools/dev/migrate-appointments.mjs            (chạy thử: in số lượng, mọi thay đổi bị ROLLBACK)
//        node tools/dev/migrate-appointments.mjs --apply    (ghi thật)
//        thêm --allow-unknown-service: vẫn ghi khi có lịch mà dịch vụ không tìm thấy trong Cài đặt (tên lưu = mã dịch vụ)
//
// Cách chép từng lịch:
// - Giữ nguyên mã lịch (`LB-…` / `LH-…`), ghế (`seat`), giờ hẹn, trạng thái (confirmed | cancelled | completed | no_show),
//   ghi chú, lý do huỷ; `source = chatbot`. Lịch huỷ: `cancelled_by = customer` (chatbot không cho nhân viên huỷ).
// - Tên dịch vụ, câu dặn chuẩn bị: theo `booking.services` của Cài đặt (đọc qua TCP `catalog.settings.get`, có giá trị
//   mặc định), không được thì BFF `GET /shop`, rồi cột booking_services của catalog_db. Có lịch mà dịch vụ không tìm thấy
//   thì `--apply` DỪNG (không ghi gì), vì mã lịch đã chép sẽ bị bỏ qua ở lần chạy sau nên tên sai không tự sửa được;
//   cố ý chấp nhận tên = mã dịch vụ thì thêm --allow-unknown-service. Thời lượng: ảnh chụp `ends_at − starts_at`.
// - Thông tin khách (tên, email, điện thoại): theo user-access (users.customer_code); khách không có ở user-access thì
//   lấy dòng customers của chatbot (có cảnh báo).
// - `scheduled_at = created_at` (luật nhắc lịch của booking), `reminder_sent_at = NULL`, `calendar_status` = synced nếu
//   đã có sự kiện Google Calendar, ngược lại skipped (không để booking tạo lại sự kiện).
// - Mã lịch đã có trong booking_db thì BỎ QUA (không cập nhật): chạy lại nhiều lần không tạo dòng trùng.
// - Lịch confirmed chưa kết thúc mà ghế đó đã bị một lịch confirmed khác của booking_db chiếm cùng giờ: KHÔNG chép, in ra
//   để xử lý tay (chép vào sẽ thành hai khách một ghế).
// Không gửi thư, không ghi outbox. Không in giá trị bí mật.
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { firstValueFrom, timeout } from 'rxjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const CHATBOT_DIR = resolve(ROOT, process.env.CHATBOT_DIR ?? '../smart-cosmetics-chatbot');
const APPLY = process.argv.includes('--apply');
const ALLOW_UNKNOWN_SERVICE = process.argv.includes('--allow-unknown-service');

const STATUSES = new Set(['confirmed', 'cancelled', 'completed', 'no_show']);
/** Độ dài cột của bảng appointments bên booking (appointment.entity.ts). */
const LIMITS = { code: 20, customerCode: 16, customerName: 255, email: 255, phone: 32, serviceCode: 40, serviceName: 120, note: 500, reason: 300 };

const readEnv = (file) => {
  const values = {};
  if (!existsSync(file)) return values;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m) values[m[1]] = m[2].replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '');
  }
  return values;
};
const env = { ...readEnv(resolve(ROOT, '.env')), ...process.env };
const botEnv = readEnv(resolve(CHATBOT_DIR, '.env'));

const shopDb = (prefix) =>
  new pg.Client({
    host: 'localhost',
    port: Number(env[`${prefix}_DB_PORT`]),
    user: env[`${prefix}_DB_USERNAME`],
    password: env[`${prefix}_DB_PASSWORD`],
    database: env[`${prefix}_DB_NAME`],
  });

const log = (...args) => console.log(...args);
const cut = (value, max) => {
  const text = (value ?? '').toString().trim();
  return text ? text.slice(0, max) : null;
};

// Node gộp lỗi kết nối IPv4 / IPv6 của localhost vào AggregateError có message rỗng.
const reasonOf = (error) =>
  error?.message || error?.code || error?.errors?.map((item) => item?.code || item?.message).join(', ') || String(error);

/**
 * `booking.services` của Cài đặt, thử lần lượt:
 * 1. TCP `catalog.settings.get` (catalog chạy bằng `nx serve`: cổng TCP mở trên máy; trả cả dịch vụ đã tạm ngừng);
 * 2. BFF `GET /shop` (chạy bằng Docker: chỉ BFF mở cổng ra máy; chỉ có dịch vụ đang nhận lịch);
 * 3. cột booking_services của catalog_db (NULL cho tới khi admin lưu trang Cài đặt lần đầu).
 * Nguồn nào lỗi thì in lý do; không nguồn nào được thì danh sách rỗng.
 */
const loadServices = async () => {
  const port = Number(env.TCP_CATALOG_SERVICE_PORT) || 4402;
  const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: 'localhost', port } });
  try {
    const response = await firstValueFrom(
      client.send('catalog.settings.get', { data: {}, processId: `migrate-appointments-${Date.now()}` }).pipe(timeout(5000)),
    );
    const services = response?.data?.booking?.services;
    if (Array.isArray(services) && services.length) return { services, source: `catalog.settings.get (TCP :${port})` };
    log(`  … catalog.settings.get (TCP :${port}) không có booking.services`);
  } catch (error) {
    log(`  … catalog.settings.get (TCP :${port}) lỗi: ${reasonOf(error)}`);
  } finally {
    try {
      await client.close();
    } catch {
      // đóng client TCP lỗi thì thôi
    }
  }

  const bff = `${(env.BFF_PUBLIC_URL || `http://localhost:${env.PORT || 3300}`).replace(/\/+$/, '')}/${env.GLOBAL_PREFIX || 'api/v1'}/shop`;
  try {
    const response = await fetch(bff, { signal: AbortSignal.timeout(5000) });
    const services = (await response.json())?.data?.booking?.services;
    if (response.ok && Array.isArray(services) && services.length) return { services, source: `GET ${bff}` };
    log(`  … GET ${bff}: HTTP ${response.status}, ${Array.isArray(services) ? services.length : 0} dịch vụ`);
  } catch (error) {
    log(`  … GET ${bff} lỗi: ${reasonOf(error)}`);
  }

  const catalog = shopDb('CATALOG');
  try {
    await catalog.connect();
    const row = (await catalog.query('SELECT booking_services FROM shop_settings WHERE id = 1')).rows[0];
    if (Array.isArray(row?.booking_services) && row.booking_services.length) {
      return { services: row.booking_services, source: 'catalog_db.shop_settings.booking_services' };
    }
    log('  … catalog_db.shop_settings.booking_services trống (admin chưa lưu trang Cài đặt)');
  } catch (error) {
    log(`  … catalog_db lỗi: ${reasonOf(error)}`);
  } finally {
    await catalog.end().catch(() => undefined);
  }
  return { services: [], source: 'không đọc được' };
};

const columnsOf = async (client, table) =>
  new Set(
    (await client.query(`SELECT column_name FROM information_schema.columns WHERE table_name = $1`, [table])).rows.map(
      (row) => row.column_name,
    ),
  );

const main = async () => {
  log(APPLY ? '⚠ CHẠY THẬT: lịch hẹn sẽ được ghi vào booking_db.' : 'Chạy thử: không ghi gì (thêm --apply để ghi thật).');
  if (!botEnv.POSTGRES_URI) throw new Error(`Không thấy POSTGRES_URI trong ${resolve(CHATBOT_DIR, '.env')}`);

  // ---------- đọc lịch của chatbot ----------
  const bot = new pg.Client({ connectionString: botEnv.POSTGRES_URI });
  await bot.connect();
  let source;
  let botCustomers;
  try {
    const columns = await columnsOf(bot, 'appointments');
    if (!columns.size) {
      log('Chatbot không có bảng appointments (đã chạy migration 0014?). Không có gì để chép.');
      return;
    }
    const calendar = columns.has('calendar_status') ? 'calendar_status' : 'NULL::text AS calendar_status';
    source = (
      await bot.query(
        `SELECT appointment_id, customer_id, service_code, seat, starts_at, ends_at, status, note, cancel_reason,
                google_event_id, ${calendar}, created_at, updated_at, cancelled_at
           FROM appointments ORDER BY starts_at, appointment_id`,
      )
    ).rows;
    const ids = [...new Set(source.map((row) => row.customer_id))];
    botCustomers = new Map(
      (await bot.query(`SELECT customer_id, full_name, email, phone FROM customers WHERE customer_id = ANY($1)`, [ids])).rows.map(
        (row) => [row.customer_id, row],
      ),
    );
  } finally {
    await bot.end();
  }
  log(`Lịch hẹn của chatbot: ${source.length}`);
  if (!source.length) return;

  // ---------- dịch vụ và khách ----------
  const { services, source: servicesSource } = await loadServices();
  const serviceByCode = new Map(services.map((service) => [service.code, service]));
  log(`Dịch vụ tư vấn: ${services.length} (${servicesSource})`);

  const users = shopDb('USER_ACCESS');
  await users.connect();
  const codes = [...new Set(source.map((row) => row.customer_id))];
  const shopCustomers = new Map(
    (await users.query(`SELECT customer_code, name, email, phone FROM users WHERE customer_code = ANY($1)`, [codes])).rows.map(
      (row) => [row.customer_code, row],
    ),
  );
  await users.end();

  // ---------- ghi booking_db ----------
  const booking = shopDb('BOOKING');
  await booking.connect();
  const stats = { inserted: 0, existing: 0, badStatus: 0, seatTaken: 0, customerFromChatbot: 0, unknownService: 0 };
  const seatConflicts = [];
  const unknownServices = new Set();
  try {
    if (!(await columnsOf(booking, 'appointments')).size) {
      throw new Error('booking_db chưa có bảng appointments: khởi động dịch vụ booking một lần để tạo bảng.');
    }
    await booking.query('BEGIN');
    const existing = new Set(
      (await booking.query(`SELECT code FROM appointments WHERE code = ANY($1)`, [source.map((row) => row.appointment_id)])).rows.map(
        (row) => row.code,
      ),
    );
    const now = Date.now();

    for (const row of source) {
      const code = cut(row.appointment_id, LIMITS.code);
      if (existing.has(code)) {
        stats.existing += 1;
        continue;
      }
      if (!STATUSES.has(row.status)) {
        stats.badStatus += 1;
        log(`  ⚠ ${code}: trạng thái lạ "${row.status}", bỏ qua`);
        continue;
      }
      const startsAt = new Date(row.starts_at);
      const endsAt = new Date(row.ends_at);

      // Lịch còn hiệu lực: ghế đó không được đang bị một lịch confirmed khác của booking chiếm cùng giờ.
      if (row.status === 'confirmed' && endsAt.getTime() > now) {
        const taken = await booking.query(
          `SELECT code FROM appointments
            WHERE status = 'confirmed' AND seat = $1 AND starts_at < $3 AND ends_at > $2 LIMIT 1`,
          [row.seat, startsAt, endsAt],
        );
        if (taken.rowCount) {
          stats.seatTaken += 1;
          seatConflicts.push(`${code} (ghế ${row.seat}, trùng ${taken.rows[0].code})`);
          continue;
        }
      }

      const service = serviceByCode.get(row.service_code);
      if (!service) {
        stats.unknownService += 1;
        unknownServices.add(row.service_code);
      }
      const shop = shopCustomers.get(row.customer_id);
      const fallback = botCustomers.get(row.customer_id);
      if (!shop) stats.customerFromChatbot += 1;
      const customer = shop
        ? { name: shop.name, email: shop.email, phone: shop.phone }
        : { name: fallback?.full_name, email: fallback?.email, phone: fallback?.phone };
      const minutes = Math.max(1, Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000));
      const cancelled = row.status === 'cancelled';

      const result = await booking.query(
        `INSERT INTO appointments (code, customer_code, customer_name, customer_email, customer_phone, service_code,
                                   service_name, duration_minutes, service_prepare, seat, starts_at, ends_at, status, note,
                                   cancel_reason, cancelled_by, cancelled_at, source, google_event_id, calendar_status,
                                   reminder_sent_at, scheduled_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, 'chatbot', $18, $19,
                 NULL, $20, $20, $21)
         ON CONFLICT (code) DO NOTHING`,
        [
          code,
          cut(row.customer_id, LIMITS.customerCode),
          cut(customer.name, LIMITS.customerName) ?? row.customer_id,
          cut(customer.email, LIMITS.email),
          cut(customer.phone, LIMITS.phone),
          cut(row.service_code, LIMITS.serviceCode),
          cut(service?.name, LIMITS.serviceName) ?? cut(row.service_code, LIMITS.serviceName),
          minutes,
          JSON.stringify(Array.isArray(service?.prepare) ? service.prepare : []),
          row.seat,
          startsAt,
          endsAt,
          row.status,
          cut(row.note, LIMITS.note),
          cancelled ? cut(row.cancel_reason, LIMITS.reason) : null,
          cancelled ? 'customer' : null,
          cancelled ? (row.cancelled_at ?? row.updated_at) : null,
          cut(row.google_event_id, 255),
          row.google_event_id ? 'synced' : 'skipped',
          row.created_at,
          row.updated_at ?? row.created_at,
        ],
      );
      if (result.rowCount) stats.inserted += 1;
      else stats.existing += 1;
    }

    const blocked = APPLY && stats.unknownService > 0 && !ALLOW_UNKNOWN_SERVICE;
    await booking.query(APPLY && !blocked ? 'COMMIT' : 'ROLLBACK');
    if (blocked) {
      throw new Error(
        `${stats.unknownService} lịch có dịch vụ không tìm thấy trong Cài đặt (${[...unknownServices].join(', ')}); ` +
          'đã ROLLBACK, không ghi gì. Bật catalog / BFF để đọc được booking.services, hoặc thêm --allow-unknown-service.',
      );
    }
  } catch (error) {
    await booking.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await booking.end();
  }

  log(`\n${APPLY ? 'Đã chép' : 'Sẽ chép'}: ${stats.inserted}`);
  log(`Bỏ qua vì mã lịch đã có trong booking_db: ${stats.existing}`);
  if (stats.badStatus) log(`Bỏ qua vì trạng thái lạ: ${stats.badStatus}`);
  if (stats.seatTaken) {
    log(`⚠ Không chép vì ghế đã bị lịch khác của booking chiếm (xử lý tay): ${stats.seatTaken}`);
    for (const line of seatConflicts) log(`  - ${line}`);
  }
  if (stats.customerFromChatbot) log(`⚠ Khách không có ở user-access, lấy tên / email / điện thoại từ chatbot: ${stats.customerFromChatbot}`);
  if (stats.unknownService) log(`⚠ Dịch vụ không còn trong Cài đặt (tên = mã): ${stats.unknownService} lịch (${[...unknownServices].join(', ')})`);
  log(APPLY ? '\n✓ Xong.' : '\nChạy thử xong (đã ROLLBACK). Ghi thật: node tools/dev/migrate-appointments.mjs --apply');
};

main().catch((error) => {
  console.error(`✗ ${error.message}`);
  process.exit(1);
});
