import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, PoolClient } from 'pg';
import { STATEMENT_TIMEOUT_MS } from '../../../../configuration/bridge.config';
import { LoyaltyTiersGateway } from '../services/loyalty-tiers.gateway';
import { SyncDataError } from '../utils/retry-policy.util';
import {
  CHATBOT_STATUS_COMPLETED,
  ChatbotCustomerRow,
  ChatbotOrderRow,
  ChatbotProductRow,
  defaultTierOf,
  LoyaltyTier,
  shouldApplyStatus,
  tierOf,
} from '../utils/chatbot-mapping.util';

export type UpsertOutcome = 'inserted' | 'updated' | 'unchanged';

export interface OrderUpsertResult {
  /** stale: sự kiện cũ hơn trạng thái đang có; mismatch: mã đơn đã thuộc về khách khác bên chatbot. */
  outcome: UpsertOutcome | 'stale' | 'mismatch';
  /** Dòng hàng bị bỏ vì sản phẩm chưa có bên chatbot (lần phát lại sau sẽ bổ sung). */
  missingProducts: string[];
  itemsAdded: number;
  aggregatesUpdated: boolean;
}

/** Một dòng `notification_outbox` của chatbot đang chờ phát (thư lịch hẹn). */
export interface OutboxNotificationRow {
  /** bigserial: pg trả về chuỗi, đã đổi sang số. */
  id: number;
  appointment_id: string;
  kind: string;
  /** Mọi trường của AppointmentNotificationEvent trừ outboxId (camelCase), do chatbot ghi. */
  payload: Record<string, unknown>;
  status: string;
}

/**
 * Một lô dòng outbox đã khoá (`FOR UPDATE SKIP LOCKED`) trong MỘT transaction đang mở. Nơi gọi phải kết thúc bằng
 * commit() hoặc rollback() (cả hai đều trả kết nối về pool; gọi lại lần hai không làm gì).
 */
export interface OutboxBatch {
  rows: OutboxNotificationRow[];
  /** Đánh dấu dòng đã phát (sau khi Kafka xác nhận) và đặt email_status = 'queued' cho lịch hẹn, trong cùng transaction. */
  markPublished(row: OutboxNotificationRow): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

/** Bảng chưa có (42P01): chatbot chưa chạy migration tạo bảng đó. */
export const isUndefinedTable = (error: unknown): boolean => (error as { code?: string })?.code === '42P01';

/** Giới hạn độ dài lỗi ghi vào notification_outbox.last_error. */
const LAST_ERROR_MAX = 1000;

/** Ngày hôm nay theo giờ Việt Nam, dùng cho cột joined_at của khách mới. */
const TODAY_VN = `(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;

const UNIQUE_VIOLATION = '23505';
const constraintOf = (error: unknown): string | undefined =>
  (error as { code?: string; constraint?: string })?.code === UNIQUE_VIOLATION
    ? (error as { constraint?: string }).constraint
    : undefined;

/**
 * Ghi vào PostgreSQL của smart-cosmetics-chatbot bằng vai trò app_rw. Chỉ INSERT và UPDATE theo khoá (KH, SP, DH), không bao giờ
 * đổi cấu trúc bảng và không xoá dòng nào. Mọi lệnh đều lặp lại được: chạy lại với cùng dữ liệu thì không ghi gì
 * (điều kiện IS DISTINCT FROM), nên trigger updated_at của chatbot cũng không bị kích hoạt vô ích.
 */
@Injectable()
export class ChatbotRepository implements OnModuleDestroy {
  private readonly logger = new Logger(ChatbotRepository.name);
  private readonly pool: Pool;

  constructor(
    configService: ConfigService,
    private readonly loyalty: LoyaltyTiersGateway,
  ) {
    this.pool = new Pool({
      host: configService.get<string>('CHATBOT_DB.HOST'),
      port: configService.get<number>('CHATBOT_DB.PORT'),
      database: configService.get<string>('CHATBOT_DB.DATABASE'),
      user: configService.get<string>('CHATBOT_DB.USERNAME'),
      password: configService.get<string>('CHATBOT_DB.PASSWORD'),
      max: configService.get<number>('CHATBOT_DB.POOL_MAX'),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: STATEMENT_TIMEOUT_MS,
      application_name: 'ai-bridge',
    });
    // Kết nối rảnh bị database ngắt phát sự kiện 'error'; không có người nghe thì Node dừng tiến trình.
    this.pool.on('error', (error) => this.logger.warn(`Kết nối rảnh tới database chatbot bị ngắt: ${error.message}`));
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  /**
   * Thêm khách mới hoặc cập nhật tên, điện thoại, email của khách đã có.
   * - Giá trị null trong sự kiện không xoá giá trị đang có (COALESCE).
   * - Không đụng các cột chatbot tự quản lý: giới tính, ngày sinh, địa chỉ, hạng, tổng chi.
   * - Khách mới nhận hạng có mức chi 0 của `loyalty.tiers` (Cài đặt); chưa từng đọc được cài đặt thì hạng null.
   * - phone và email là UNIQUE: nếu trùng với một khách KHÁC thì bỏ riêng trường đó, không sửa dòng của khách kia.
   */
  async upsertCustomer(row: ChatbotCustomerRow): Promise<UpsertOutcome> {
    let { phone, email } = row;
    const defaultTier = defaultTierOf(await this.loyalty.tiers());
    // Tối đa ba lượt: lượt đầu, rồi mỗi lượt bỏ một trường bị trùng.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const result = await this.pool.query<{ inserted: boolean }>(
          `INSERT INTO customers (customer_id, full_name, phone, email, joined_at, membership_tier)
           VALUES ($1, $2, $3, $4, ${TODAY_VN}, $5)
           ON CONFLICT (customer_id) DO UPDATE
             SET full_name = EXCLUDED.full_name,
                 phone = COALESCE(EXCLUDED.phone, customers.phone),
                 email = COALESCE(EXCLUDED.email, customers.email)
           WHERE (customers.full_name, customers.phone, customers.email)
             IS DISTINCT FROM (EXCLUDED.full_name, COALESCE(EXCLUDED.phone, customers.phone), COALESCE(EXCLUDED.email, customers.email))
           RETURNING (xmax = 0) AS inserted`,
          [row.customer_id, row.full_name, phone, email, defaultTier],
        );
        if (result.rowCount === 0) return 'unchanged';
        return result.rows[0].inserted ? 'inserted' : 'updated';
      } catch (error) {
        const constraint = constraintOf(error);
        if (constraint === 'customers_phone_key' && phone !== null) {
          this.logger.warn(`${row.customer_id}: số điện thoại đã thuộc về khách khác bên chatbot, bỏ qua trường này`);
          phone = null;
        } else if (constraint === 'customers_email_key' && email !== null) {
          this.logger.warn(`${row.customer_id}: email đã thuộc về khách khác bên chatbot, bỏ qua trường này`);
          email = null;
        } else {
          throw error;
        }
      }
    }
    throw new SyncDataError(`${row.customer_id}: không ghi được khách sau khi bỏ các trường trùng`);
  }

  /**
   * Mở transaction và khoá tối đa `limit` dòng outbox đang chờ phát, cũ nhất trước (transactional outbox).
   * SKIP LOCKED: hai bản ai-bridge chạy cùng lúc nhận hai lô khác nhau, không chờ nhau.
   * Dòng `skipped` (khách không có email) do chatbot ghi sẵn và tự đặt email_status: không đọc tới.
   * Bảng chưa có thì ném lỗi 42P01 (xem isUndefinedTable).
   */
  async claimPendingNotifications(limit: number): Promise<OutboxBatch> {
    const client = await this.pool.connect();
    let open = true;
    const finish = async (statement: 'COMMIT' | 'ROLLBACK'): Promise<void> => {
      if (!open) return;
      open = false;
      try {
        await client.query(statement);
      } finally {
        client.release();
      }
    };
    try {
      await client.query('BEGIN');
      const result = await client.query<Omit<OutboxNotificationRow, 'id'> & { id: string }>(
        `SELECT id, appointment_id, kind, payload, status FROM notification_outbox
         WHERE status = 'pending' ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,
        [limit],
      );
      return {
        rows: result.rows.map((row) => ({ ...row, id: Number(row.id), payload: row.payload ?? {} })),
        markPublished: async (row) => {
          await client.query(
            `UPDATE notification_outbox SET status = 'published', published_at = now() WHERE id = $1`,
            [row.id],
          );
          await client.query(
            `UPDATE appointments SET email_status = 'queued'
             WHERE appointment_id = $1 AND email_status IS DISTINCT FROM 'queued'`,
            [row.appointment_id],
          );
        },
        commit: () => finish('COMMIT'),
        rollback: () => finish('ROLLBACK').catch(() => undefined),
      };
    } catch (error) {
      await finish('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  /** Ghi một lần phát hỏng (transaction riêng, sau khi lô đã rollback): tăng attempts, lưu lỗi cuối. Dòng vẫn chờ phát. */
  async recordNotificationFailure(id: number, error: string): Promise<void> {
    await this.pool.query(
      `UPDATE notification_outbox SET attempts = attempts + 1, last_error = $2 WHERE id = $1 AND status = 'pending'`,
      [id, error.slice(0, LAST_ERROR_MAX)],
    );
  }

  /**
   * Thêm sản phẩm mới hoặc cập nhật sản phẩm đã có. Khi CẬP NHẬT:
   * - luôn ghi đè: tên, giá bán, tồn kho, số đã bán, còn kinh doanh hay không;
   * - ghi đè khi sự kiện có giá trị: tên tiếng Anh, thương hiệu, xuất xứ, giá gốc, ảnh;
   * - luôn ghi đè product_url bằng link trang sản phẩm của cửa hàng (dữ liệu gốc trỏ sang website khác);
   * - CHỈ ĐIỀN KHI CHATBOT CHƯA CÓ: category_group, category, skin_type. Chatbot tự ánh xạ ba cột này khi nạp dữ liệu
   *   (seeding/category_map.py) và dựng đồ thị tri thức từ chúng; catalog suy ra chúng từ cây danh mục theo cách khác,
   *   ghi đè sẽ làm đổi nghĩa phân loại của sản phẩm có sẵn;
   * - không đụng các cột mô tả dài (thành phần, công dụng, hướng dẫn...) mà sự kiện không mang.
   */
  async upsertProduct(row: ChatbotProductRow): Promise<UpsertOutcome> {
    try {
      return await this.writeProduct(row);
    } catch (error) {
      if (constraintOf(error) !== 'products_product_name_vn_key') throw error;
      // Tên sản phẩm là UNIQUE (đồ thị của chatbot dùng tên làm khoá). Trùng tên với sản phẩm KHÁC:
      // sản phẩm đã có thì giữ tên cũ, sản phẩm mới thì thêm mã vào tên cho khác nhau.
      const existing = await this.pool.query<{ product_name_vn: string }>(
        'SELECT product_name_vn FROM products WHERE product_id = $1',
        [row.product_id],
      );
      const fallbackName = existing.rows[0]?.product_name_vn ?? `${row.product_name_vn} (${row.product_id})`;
      this.logger.warn(`${row.product_id}: tên trùng với sản phẩm khác bên chatbot, dùng tên "${fallbackName}"`);
      return this.writeProduct({ ...row, product_name_vn: fallbackName });
    }
  }

  private async writeProduct(row: ChatbotProductRow): Promise<UpsertOutcome> {
    const result = await this.pool.query<{ inserted: boolean }>(
      `INSERT INTO products AS p (product_id, product_name_vn, product_name_en, brand, origin, category_group, category, skin_type,
                                 sale_price, original_price, stock_quantity, sold_count, is_active, image_url, product_url, discontinued_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::boolean, $14, $15, CASE WHEN $13::boolean THEN NULL ELSE now() END)
       ON CONFLICT (product_id) DO UPDATE
         SET product_name_vn = EXCLUDED.product_name_vn,
             product_name_en = COALESCE(EXCLUDED.product_name_en, p.product_name_en),
             brand = COALESCE(EXCLUDED.brand, p.brand),
             origin = COALESCE(EXCLUDED.origin, p.origin),
             category_group = COALESCE(p.category_group, EXCLUDED.category_group),
             category = COALESCE(p.category, EXCLUDED.category),
             skin_type = COALESCE(p.skin_type, EXCLUDED.skin_type),
             sale_price = EXCLUDED.sale_price,
             original_price = COALESCE(EXCLUDED.original_price, p.original_price),
             stock_quantity = EXCLUDED.stock_quantity,
             sold_count = EXCLUDED.sold_count,
             is_active = EXCLUDED.is_active,
             image_url = COALESCE(EXCLUDED.image_url, p.image_url),
             product_url = EXCLUDED.product_url,
             discontinued_at = CASE WHEN EXCLUDED.is_active THEN NULL ELSE COALESCE(p.discontinued_at, now()) END
       WHERE (p.product_name_vn, p.product_name_en, p.brand, p.origin, p.category_group, p.category, p.skin_type,
              p.sale_price, p.original_price, p.stock_quantity, p.sold_count, p.is_active, p.image_url, p.product_url)
         IS DISTINCT FROM
             (EXCLUDED.product_name_vn, COALESCE(EXCLUDED.product_name_en, p.product_name_en), COALESCE(EXCLUDED.brand, p.brand),
              COALESCE(EXCLUDED.origin, p.origin), COALESCE(p.category_group, EXCLUDED.category_group),
              COALESCE(p.category, EXCLUDED.category), COALESCE(p.skin_type, EXCLUDED.skin_type), EXCLUDED.sale_price,
              COALESCE(EXCLUDED.original_price, p.original_price), EXCLUDED.stock_quantity, EXCLUDED.sold_count,
              EXCLUDED.is_active, COALESCE(EXCLUDED.image_url, p.image_url), EXCLUDED.product_url)
       RETURNING (xmax = 0) AS inserted`,
      [
        row.product_id,
        row.product_name_vn,
        row.product_name_en,
        row.brand,
        row.origin,
        row.category_group,
        row.category,
        row.skin_type,
        row.sale_price,
        row.original_price,
        row.stock_quantity,
        row.sold_count,
        row.is_active,
        row.image_url,
        row.product_url,
      ],
    );
    if (result.rowCount === 0) return 'unchanged';
    return result.rows[0].inserted ? 'inserted' : 'updated';
  }

  /**
   * Ghi một đơn trong MỘT transaction:
   * 1. Đơn chưa có: tạo dòng khách tối thiểu nếu thiếu (đơn có thể tới trước sự kiện đăng ký), rồi thêm đơn.
   * 2. Đơn đã có: chỉ đổi cột status, và chỉ khi trạng thái mới đứng sau trạng thái đang có (sự kiện cũ không kéo lùi).
   *    Các cột khác của đơn đã có (ngày, kênh, tiền, địa chỉ) không bao giờ bị sửa, nên đơn lịch sử giữ nguyên nghĩa.
   * 3. Dòng hàng: chỉ THÊM dòng còn thiếu; dòng đã có giữ nguyên. Sản phẩm chưa có bên chatbot thì bỏ dòng đó.
   * 4. Khi đơn vào hoặc ra khỏi "Hoàn thành": tính lại tổng chi, số đơn, ngày mua gần nhất, hạng của khách,
   *    theo đúng công thức chatbot dùng lúc nạp dữ liệu (chỉ tính đơn "Hoàn thành").
   */
  async upsertOrder(row: ChatbotOrderRow): Promise<OrderUpsertResult> {
    // Đọc hạng (TCP catalog, có cache) TRƯỚC khi mở transaction: không giữ kết nối và khoá dòng trong lúc chờ mạng.
    const tiers = await this.loyalty.tiers();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await this.writeOrder(client, row, tiers);
      await client.query(result.outcome === 'stale' || result.outcome === 'mismatch' ? 'ROLLBACK' : 'COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async writeOrder(
    client: PoolClient,
    row: ChatbotOrderRow,
    tiers: LoyaltyTier[] | null,
  ): Promise<OrderUpsertResult> {
    const nothing = { missingProducts: [], itemsAdded: 0, aggregatesUpdated: false };
    // FOR UPDATE: hai sự kiện của cùng một đơn xử lý song song (hai phân vùng, hai bản dịch vụ) phải lần lượt.
    const existing = await client.query<{ status: string; customer_id: string }>(
      'SELECT status, customer_id FROM orders WHERE order_id = $1 FOR UPDATE',
      [row.order_id],
    );
    const current = existing.rows[0];
    let outcome: UpsertOutcome;

    if (!current) {
      await client.query(
        `INSERT INTO customers (customer_id, full_name, joined_at, membership_tier) VALUES ($1, $2, ${TODAY_VN}, $3) ON CONFLICT (customer_id) DO NOTHING`,
        [row.customer_id, row.customer_name, defaultTierOf(tiers)],
      );
      const inserted = await client.query(
        `INSERT INTO orders (order_id, customer_id, order_date, status, channel, payment_method, shipping_address,
                             item_count, subtotal, voucher_code, discount, shipping_fee, total)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (order_id) DO NOTHING`,
        [
          row.order_id,
          row.customer_id,
          row.order_date,
          row.status,
          row.channel,
          row.payment_method,
          row.shipping_address,
          row.item_count,
          row.subtotal,
          row.voucher_code,
          row.discount,
          row.shipping_fee,
          row.total,
        ],
      );
      // Một tiến trình khác vừa chèn đơn này: để sự kiện kế tiếp (hoặc lần phát lại) xử lý phần trạng thái.
      if (inserted.rowCount === 0) return { outcome: 'unchanged', ...nothing };
      outcome = 'inserted';
    } else if (current.customer_id !== row.customer_id) {
      return { outcome: 'mismatch', ...nothing };
    } else if (current.status === row.status) {
      outcome = 'unchanged';
    } else if (!shouldApplyStatus(current.status, row.status)) {
      return { outcome: 'stale', ...nothing };
    } else {
      await client.query('UPDATE orders SET status = $2 WHERE order_id = $1', [row.order_id, row.status]);
      outcome = 'updated';
    }

    const { itemsAdded, missingProducts } = await this.addMissingItems(client, row);

    const touchesCompleted =
      (outcome === 'inserted' && row.status === CHATBOT_STATUS_COMPLETED) ||
      (outcome === 'updated' &&
        (row.status === CHATBOT_STATUS_COMPLETED || current?.status === CHATBOT_STATUS_COMPLETED));
    const aggregatesUpdated = touchesCompleted
      ? await this.refreshCustomerTotals(client, row.customer_id, tiers)
      : false;

    return { outcome, missingProducts, itemsAdded, aggregatesUpdated };
  }

  private async addMissingItems(
    client: PoolClient,
    row: ChatbotOrderRow,
  ): Promise<{ itemsAdded: number; missingProducts: string[] }> {
    if (row.items.length === 0) return { itemsAdded: 0, missingProducts: [] };
    const productIds = row.items.map((item) => item.product_id);
    const known = await client.query<{ product_id: string }>(
      'SELECT product_id FROM products WHERE product_id = ANY($1::text[])',
      [productIds],
    );
    const knownIds = new Set(known.rows.map((product) => product.product_id));

    let itemsAdded = 0;
    for (const item of row.items) {
      // order_items.product_id là khoá ngoại tới products: sản phẩm chưa được đồng bộ thì chưa thêm được dòng này.
      if (!knownIds.has(item.product_id)) continue;
      const added = await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, line_total)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (order_id, product_id) DO NOTHING`,
        [row.order_id, item.product_id, item.product_name, item.quantity, item.unit_price, item.line_total],
      );
      itemsAdded += added.rowCount ?? 0;
    }
    return { itemsAdded, missingProducts: productIds.filter((id) => !knownIds.has(id)) };
  }

  /**
   * Tính lại tổng chi, số đơn, ngày mua gần nhất và hạng (theo `loyalty.tiers` của Cài đặt).
   * Chưa từng đọc được cài đặt (tiers null): GIỮ hạng đang có thay vì xoá thành null, vì tổng chi vẫn được cập nhật
   * và lần ghi đơn hoàn thành sau (khi đọc được cài đặt) sẽ tính lại đúng hạng.
   * @returns true nếu dòng khách thật sự đổi
   */
  private async refreshCustomerTotals(
    client: PoolClient,
    customerId: string,
    tiers: LoyaltyTier[] | null,
  ): Promise<boolean> {
    const totals = await client.query<{ spent: string; orders: number; last: string | null }>(
      `SELECT COALESCE(SUM(total), 0)::bigint AS spent, COUNT(*)::int AS orders, MAX(order_date)::text AS last
       FROM orders WHERE customer_id = $1 AND status = $2`,
      [customerId, CHATBOT_STATUS_COMPLETED],
    );
    const { spent, orders, last } = totals.rows[0];
    const updated = await client.query(
      `UPDATE customers
       SET total_spent = $2::bigint, order_count = $3::int, last_order_date = $4::date,
           membership_tier = CASE WHEN $6::boolean THEN $5::text ELSE membership_tier END
       WHERE customer_id = $1
         AND (total_spent, order_count, last_order_date, membership_tier)
             IS DISTINCT FROM ($2::bigint, $3::int, $4::date, CASE WHEN $6::boolean THEN $5::text ELSE membership_tier END)`,
      [customerId, spent, orders, last, tierOf(Number(spent), tiers), tiers !== null],
    );
    return (updated.rowCount ?? 0) > 0;
  }
}
