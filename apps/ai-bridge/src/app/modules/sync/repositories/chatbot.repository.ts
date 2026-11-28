import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, PoolClient } from 'pg';
import { STATEMENT_TIMEOUT_MS } from '../../../../configuration/bridge.config';
import { SyncDataError } from '../utils/retry-policy.util';
import {
  CHATBOT_STATUS_COMPLETED,
  ChatbotCustomerRow,
  ChatbotOrderRow,
  ChatbotProductRow,
  DEFAULT_TIER,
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

  constructor(configService: ConfigService) {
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
   * - Không đụng các cột chatbot tự quản lý: giới tính, ngày sinh, địa chỉ, hạng, tổng chi, email thông báo.
   * - phone và email là UNIQUE: nếu trùng với một khách KHÁC thì bỏ riêng trường đó, không sửa dòng của khách kia.
   */
  async upsertCustomer(row: ChatbotCustomerRow): Promise<UpsertOutcome> {
    let { phone, email } = row;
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
          [row.customer_id, row.full_name, phone, email, DEFAULT_TIER],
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
   * Đặt email nhận thông báo lịch hẹn của chatbot khi khách vừa xác thực email ở cửa hàng (quyết định D1).
   * CHỈ ghi khi cột đang trống: không bao giờ đè email khách đã tự đổi hay tự xác minh bên chatbot. Lặp lại không ghi gì.
   * @returns true nếu vừa ghi
   */
  async setNotifyEmailIfEmpty(customerId: string, email: string): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE customers SET notify_email = $2, notify_email_verified_at = now()
       WHERE customer_id = $1 AND notify_email IS NULL`,
      [customerId, email],
    );
    return (result.rowCount ?? 0) > 0;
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
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await this.writeOrder(client, row);
      await client.query(result.outcome === 'stale' || result.outcome === 'mismatch' ? 'ROLLBACK' : 'COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async writeOrder(client: PoolClient, row: ChatbotOrderRow): Promise<OrderUpsertResult> {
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
        [row.customer_id, row.customer_name, DEFAULT_TIER],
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
    const aggregatesUpdated = touchesCompleted ? await this.refreshCustomerTotals(client, row.customer_id) : false;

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

  /** @returns true nếu dòng khách thật sự đổi */
  private async refreshCustomerTotals(client: PoolClient, customerId: string): Promise<boolean> {
    const totals = await client.query<{ spent: string; orders: number; last: string | null }>(
      `SELECT COALESCE(SUM(total), 0)::bigint AS spent, COUNT(*)::int AS orders, MAX(order_date)::text AS last
       FROM orders WHERE customer_id = $1 AND status = $2`,
      [customerId, CHATBOT_STATUS_COMPLETED],
    );
    const { spent, orders, last } = totals.rows[0];
    const updated = await client.query(
      `UPDATE customers
       SET total_spent = $2::bigint, order_count = $3::int, last_order_date = $4::date, membership_tier = $5
       WHERE customer_id = $1
         AND (total_spent, order_count, last_order_date, membership_tier) IS DISTINCT FROM ($2::bigint, $3::int, $4::date, $5::text)`,
      [customerId, spent, orders, last, tierOf(Number(spent))],
    );
    return (updated.rowCount ?? 0) > 0;
  }
}
