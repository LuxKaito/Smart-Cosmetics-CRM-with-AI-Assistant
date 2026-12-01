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
  ChatbotVariantRow,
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

export interface OrderReplaceResult {
  /** mismatch: mã đơn đã thuộc về khách khác bên chatbot (không ghi gì). */
  outcome: UpsertOutcome | 'mismatch';
  /** Dòng hàng bị bỏ vì sản phẩm chưa có bên chatbot. */
  missingProducts: string[];
  /** Tổng chi, số đơn, ngày mua gần nhất hoặc hạng của khách thật sự đổi. */
  aggregatesUpdated: boolean;
}

/** Ngày hôm nay theo giờ Việt Nam, dùng cho cột joined_at của khách mới. */
const TODAY_VN = `(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;

/** Tên biến thể để khớp hai bên: dữ liệu gốc của chatbot còn khoảng trắng đôi mà catalog đã gộp ("09  Driftwood"). */
const titleKey = (title: string): string => title.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

const UNIQUE_VIOLATION = '23505';
const constraintOf = (error: unknown): string | undefined =>
  (error as { code?: string; constraint?: string })?.code === UNIQUE_VIOLATION
    ? (error as { constraint?: string }).constraint
    : undefined;

/**
 * Ghi vào PostgreSQL của smart-cosmetics-chatbot bằng vai trò app_rw. Chỉ INSERT và UPDATE theo khoá (KH, SP, DH), không bao giờ
 * đổi cấu trúc bảng. Không xoá dòng nào, trừ replaceOrder (lệnh resync-orders) xoá dòng hàng của một đơn mà đơn bên cửa
 * hàng không còn. Mọi lệnh đều lặp lại được: chạy lại với cùng dữ liệu thì không ghi gì (điều kiện IS DISTINCT FROM),
 * nên trigger updated_at của chatbot cũng không bị kích hoạt vô ích.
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
   * Thêm sản phẩm mới hoặc cập nhật sản phẩm đã có. Khi CẬP NHẬT:
   * - luôn ghi đè: tên, giá bán, tồn kho, số đã bán, còn kinh doanh hay không;
   * - ghi đè khi sự kiện có giá trị: tên tiếng Anh, thương hiệu, xuất xứ, giá gốc, ảnh;
   * - luôn ghi đè product_url bằng link trang sản phẩm của cửa hàng (dữ liệu gốc trỏ sang website khác);
   * - CHỈ ĐIỀN KHI CHATBOT CHƯA CÓ: category_group, category, skin_type. Chatbot tự ánh xạ ba cột này khi nạp dữ liệu
   *   (seeding/category_map.py) và dựng đồ thị tri thức từ chúng; catalog suy ra chúng từ cây danh mục theo cách khác,
   *   ghi đè sẽ làm đổi nghĩa phân loại của sản phẩm có sẵn;
   * - mô tả, hướng dẫn sử dụng, công dụng, điểm nổi bật (description, usage_instructions, benefits, highlights): ghi đè
   *   khi sự kiện có giá trị, sự kiện không mang (bên phát cũ) hay catalog để trống thì giữ nguyên;
   * - không đụng các cột mô tả dài khác (thành phần, ...) mà sự kiện không mang;
   * - category_level_1..4 là bản sao nguyên văn cây danh mục của cửa hàng (chatbot không tự suy ra, không dùng để dựng đồ
   *   thị): sự kiện có mang thì luôn ghi đè, để quản trị đổi danh mục thì hai bên vẫn khớp.
   */
  async upsertProduct(row: ChatbotProductRow): Promise<UpsertOutcome> {
    const outcome = await this.writeProductRow(row);
    if (!row.variants) return outcome;
    const variantsChanged = await this.syncVariants(row.product_id, row.variants);
    // Chỉ biến thể đổi (giá 50ml, còn hàng) cũng phải làm mới đồ thị tri thức của sản phẩm.
    return outcome === 'unchanged' && variantsChanged ? 'updated' : outcome;
  }

  private async writeProductRow(row: ChatbotProductRow): Promise<UpsertOutcome> {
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

  /**
   * Ghi biến thể của sản phẩm vào bảng `product_variants` CÓ SẴN của chatbot (không đổi cấu trúc bảng), trong một
   * transaction. Khoá `variant_id` của chatbot là id biến thể của web nguồn, khác id bên catalog, nên khớp theo TÊN biến
   * thể (bỏ qua khác biệt khoảng trắng, hoa thường; tên trùng thì ghép lần lượt theo thứ tự id):
   * - khớp: cập nhật giá bán, giá gốc, còn hàng, tồn kho, sku khi khác;
   * - biến thể mới của cửa hàng: thêm dòng với `variant_id` = id bên catalog;
   * - dòng của chatbot không còn bên cửa hàng: không xoá (quy tắc của repository), chỉ đánh dấu hết hàng.
   * `products.variant_names` ("15ml | 50ml") được ghi lại khi sản phẩm có từ hai biến thể.
   * @returns true khi có dòng nào đổi
   */
  private async syncVariants(productId: string, variants: ChatbotVariantRow[]): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query<{
        variant_id: string;
        variant_title: string;
        sale_price: number | null;
        original_price: number | null;
        available: boolean;
        inventory_quantity: number;
        sku?: string | null;
      }>(
        `SELECT variant_id, variant_title, sale_price, original_price, available, inventory_quantity, sku
           FROM product_variants WHERE product_id = $1 ORDER BY variant_id FOR UPDATE`,
        [productId],
      );
      const unmatched = [...(existing.rows ?? [])];
      let changed = false;

      for (const variant of variants) {
        const index = unmatched.findIndex(
          (current) => titleKey(current.variant_title) === titleKey(variant.variant_title),
        );
        if (index < 0) {
          const inserted = await client.query(
            `INSERT INTO product_variants (variant_id, product_id, variant_title, option1, option2, option3, sku,
                                           sale_price, original_price, available, inventory_quantity)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             ON CONFLICT (variant_id) DO NOTHING`,
            [
              variant.variant_id,
              productId,
              variant.variant_title,
              variant.option1,
              variant.option2,
              variant.option3,
              variant.sku,
              variant.sale_price,
              variant.original_price,
              variant.available,
              variant.inventory_quantity,
            ],
          );
          changed = changed || (inserted.rowCount ?? 0) > 0;
          continue;
        }
        const [current] = unmatched.splice(index, 1);
        const same =
          Number(current.sale_price) === variant.sale_price &&
          (current.original_price === null ? null : Number(current.original_price)) === variant.original_price &&
          current.available === variant.available &&
          Number(current.inventory_quantity) === variant.inventory_quantity &&
          (variant.sku === null || current.sku === variant.sku);
        if (same) continue;
        await client.query(
          `UPDATE product_variants
              SET sale_price = $2, original_price = $3, available = $4, inventory_quantity = $5, sku = COALESCE($6, sku)
            WHERE variant_id = $1`,
          [
            current.variant_id,
            variant.sale_price,
            variant.original_price,
            variant.available,
            variant.inventory_quantity,
            variant.sku,
          ],
        );
        changed = true;
      }

      const gone = unmatched.filter((current) => current.available || Number(current.inventory_quantity) !== 0);
      if (gone.length > 0) {
        await client.query(
          `UPDATE product_variants SET available = false, inventory_quantity = 0 WHERE variant_id = ANY($1::bigint[])`,
          [gone.map((current) => String(current.variant_id))],
        );
        changed = true;
      }

      if (variants.length > 1) {
        const names = await client.query(
          `UPDATE products SET variant_names = $2 WHERE product_id = $1 AND variant_names IS DISTINCT FROM $2`,
          [productId, variants.map((variant) => variant.variant_title).join(' | ')],
        );
        changed = changed || (names.rowCount ?? 0) > 0;
      }

      await client.query('COMMIT');
      return changed;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async writeProduct(row: ChatbotProductRow): Promise<UpsertOutcome> {
    const result = await this.pool.query<{ inserted: boolean }>(
      `INSERT INTO products AS p (product_id, product_name_vn, product_name_en, brand, origin, category_group, category, skin_type,
                                 sale_price, original_price, stock_quantity, sold_count, is_active, image_url, product_url, discontinued_at,
                                 category_level_1, category_level_2, category_level_3, category_level_4,
                                 description, usage_instructions, benefits, highlights)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::boolean, $14, $15, CASE WHEN $13::boolean THEN NULL ELSE now() END,
               $17, $18, $19, $20, $21, $22, $23, $24)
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
             discontinued_at = CASE WHEN EXCLUDED.is_active THEN NULL ELSE COALESCE(p.discontinued_at, now()) END,
             category_level_1 = CASE WHEN $16::boolean THEN EXCLUDED.category_level_1 ELSE p.category_level_1 END,
             category_level_2 = CASE WHEN $16::boolean THEN EXCLUDED.category_level_2 ELSE p.category_level_2 END,
             category_level_3 = CASE WHEN $16::boolean THEN EXCLUDED.category_level_3 ELSE p.category_level_3 END,
             category_level_4 = CASE WHEN $16::boolean THEN EXCLUDED.category_level_4 ELSE p.category_level_4 END,
             description = COALESCE(EXCLUDED.description, p.description),
             usage_instructions = COALESCE(EXCLUDED.usage_instructions, p.usage_instructions),
             benefits = COALESCE(EXCLUDED.benefits, p.benefits),
             highlights = COALESCE(EXCLUDED.highlights, p.highlights)
       WHERE (p.product_name_vn, p.product_name_en, p.brand, p.origin, p.category_group, p.category, p.skin_type,
              p.sale_price, p.original_price, p.stock_quantity, p.sold_count, p.is_active, p.image_url, p.product_url,
              p.category_level_1, p.category_level_2, p.category_level_3, p.category_level_4,
              p.description, p.usage_instructions, p.benefits, p.highlights)
         IS DISTINCT FROM
             (EXCLUDED.product_name_vn, COALESCE(EXCLUDED.product_name_en, p.product_name_en), COALESCE(EXCLUDED.brand, p.brand),
              COALESCE(EXCLUDED.origin, p.origin), COALESCE(p.category_group, EXCLUDED.category_group),
              COALESCE(p.category, EXCLUDED.category), COALESCE(p.skin_type, EXCLUDED.skin_type), EXCLUDED.sale_price,
              COALESCE(EXCLUDED.original_price, p.original_price), EXCLUDED.stock_quantity, EXCLUDED.sold_count,
              EXCLUDED.is_active, COALESCE(EXCLUDED.image_url, p.image_url), EXCLUDED.product_url,
              CASE WHEN $16::boolean THEN EXCLUDED.category_level_1 ELSE p.category_level_1 END,
              CASE WHEN $16::boolean THEN EXCLUDED.category_level_2 ELSE p.category_level_2 END,
              CASE WHEN $16::boolean THEN EXCLUDED.category_level_3 ELSE p.category_level_3 END,
              CASE WHEN $16::boolean THEN EXCLUDED.category_level_4 ELSE p.category_level_4 END,
              COALESCE(EXCLUDED.description, p.description), COALESCE(EXCLUDED.usage_instructions, p.usage_instructions),
              COALESCE(EXCLUDED.benefits, p.benefits), COALESCE(EXCLUDED.highlights, p.highlights))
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
        row.category_levels !== undefined,
        ...(row.category_levels ?? [null, null, null, null]),
        row.description,
        row.usage_instructions,
        row.benefits,
        row.highlights,
      ],
    );
    if (result.rowCount === 0) return 'unchanged';
    return result.rows[0].inserted ? 'inserted' : 'updated';
  }

  /**
   * Ghi một đơn trong MỘT transaction:
   * 1. Đơn chưa có: tạo dòng khách tối thiểu nếu thiếu (đơn có thể tới trước sự kiện đăng ký), rồi thêm đơn.
   * 2. Đơn đã có: đổi cột status chỉ khi trạng thái mới đứng sau trạng thái đang có (sự kiện cũ không kéo lùi). Hai cột thanh
   *    toán (payment_status, refund_required) theo sự kiện khi trạng thái tiến lên HOẶC giữ nguyên (đã thanh toán, cờ hoàn tiền
   *    đổi mà đơn chưa đổi trạng thái); sự kiện cũ (stale) không ghi gì. Các cột khác của đơn đã có (ngày, kênh, tiền, địa chỉ)
   *    không bao giờ bị sửa, nên đơn lịch sử giữ nguyên nghĩa.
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
                             item_count, subtotal, voucher_code, discount, shipping_fee, total, payment_status, refund_required)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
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
          row.payment_status,
          row.refund_required,
        ],
      );
      // Một tiến trình khác vừa chèn đơn này: để sự kiện kế tiếp (hoặc lần phát lại) xử lý phần trạng thái.
      if (inserted.rowCount === 0) return { outcome: 'unchanged', ...nothing };
      outcome = 'inserted';
    } else if (current.customer_id !== row.customer_id) {
      return { outcome: 'mismatch', ...nothing };
    } else if (current.status === row.status) {
      // Cùng trạng thái nhưng thanh toán có thể đã đổi (đã nhận tiền, bật / tắt cờ hoàn tiền): chỉ ghi khi thật sự khác.
      const paid = await client.query(
        `UPDATE orders SET payment_status = $2, refund_required = $3
         WHERE order_id = $1 AND (payment_status, refund_required) IS DISTINCT FROM ($2::text, $3::boolean)`,
        [row.order_id, row.payment_status, row.refund_required],
      );
      outcome = (paid.rowCount ?? 0) > 0 ? 'updated' : 'unchanged';
    } else if (!shouldApplyStatus(current.status, row.status)) {
      return { outcome: 'stale', ...nothing };
    } else {
      await client.query(
        'UPDATE orders SET status = $2, payment_status = $3, refund_required = $4 WHERE order_id = $1',
        [row.order_id, row.status, row.payment_status, row.refund_required],
      );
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

  /**
   * GHI ĐÈ một đơn theo dữ liệu của cửa hàng (lệnh resync-orders, sau khi lịch sử đơn bên cửa hàng được sửa hàng loạt), trong
   * MỘT transaction. Khác upsertOrder: không giữ ngày, tiền, địa chỉ, cách thanh toán cũ và trạng thái được phép đi lùi.
   * 1. Đơn chưa có: tạo dòng khách tối thiểu nếu thiếu (như upsertOrder), rồi thêm đơn.
   * 2. Đơn đã có: ghi đè order_date, status, payment_method, shipping_address, item_count, subtotal, voucher_code, discount,
   *    shipping_fee, total, payment_status, refund_required (chỉ khi khác). GIỮ channel: đơn của cửa hàng không có kênh
   *    bán, giá trị đang có ("App", "Cửa hàng") là của dữ liệu gốc chatbot. Đơn đã thuộc về khách khác: không ghi (mismatch).
   * 3. Dòng hàng thành đúng các dòng của đơn: xoá dòng không còn, thêm hoặc sửa dòng còn lại. Sản phẩm chưa có bên chatbot
   *    thì bỏ dòng đó.
   * 4. Luôn tính lại tổng chi, số đơn, ngày mua gần nhất, hạng của khách (cùng hàm với upsertOrder; chỉ ghi khi khác).
   */
  async replaceOrder(row: ChatbotOrderRow): Promise<OrderReplaceResult> {
    // Đọc hạng (TCP catalog, có cache) TRƯỚC khi mở transaction, như upsertOrder.
    const tiers = await this.loyalty.tiers();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // FOR UPDATE: consumer Kafka đang chạy có thể ghi cùng đơn này song song.
      const existing = await client.query<{ customer_id: string }>(
        'SELECT customer_id FROM orders WHERE order_id = $1 FOR UPDATE',
        [row.order_id],
      );
      const current = existing.rows[0];
      if (current && current.customer_id !== row.customer_id) {
        await client.query('ROLLBACK');
        return { outcome: 'mismatch', missingProducts: [], aggregatesUpdated: false };
      }
      if (!current) {
        await client.query(
          `INSERT INTO customers (customer_id, full_name, joined_at, membership_tier) VALUES ($1, $2, ${TODAY_VN}, $3) ON CONFLICT (customer_id) DO NOTHING`,
          [row.customer_id, row.customer_name, defaultTierOf(tiers)],
        );
      }
      const written = await client.query<{ inserted: boolean }>(
        `INSERT INTO orders AS o (order_id, customer_id, order_date, status, channel, payment_method, shipping_address,
                                  item_count, subtotal, voucher_code, discount, shipping_fee, total, payment_status, refund_required)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         ON CONFLICT (order_id) DO UPDATE
           SET order_date = EXCLUDED.order_date, status = EXCLUDED.status, payment_method = EXCLUDED.payment_method,
               shipping_address = EXCLUDED.shipping_address, item_count = EXCLUDED.item_count, subtotal = EXCLUDED.subtotal,
               voucher_code = EXCLUDED.voucher_code, discount = EXCLUDED.discount, shipping_fee = EXCLUDED.shipping_fee,
               total = EXCLUDED.total, payment_status = EXCLUDED.payment_status, refund_required = EXCLUDED.refund_required
         WHERE (o.order_date, o.status, o.payment_method, o.shipping_address, o.item_count, o.subtotal, o.voucher_code,
                o.discount, o.shipping_fee, o.total, o.payment_status, o.refund_required)
           IS DISTINCT FROM
               (EXCLUDED.order_date, EXCLUDED.status, EXCLUDED.payment_method, EXCLUDED.shipping_address, EXCLUDED.item_count,
                EXCLUDED.subtotal, EXCLUDED.voucher_code, EXCLUDED.discount, EXCLUDED.shipping_fee, EXCLUDED.total,
                EXCLUDED.payment_status, EXCLUDED.refund_required)
         RETURNING (xmax = 0) AS inserted`,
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
          row.payment_status,
          row.refund_required,
        ],
      );
      const { itemsChanged, missingProducts } = await this.replaceItems(client, row);
      const aggregatesUpdated = await this.refreshCustomerTotals(client, row.customer_id, tiers);
      await client.query('COMMIT');

      let outcome: UpsertOutcome = 'unchanged';
      if ((written.rowCount ?? 0) > 0) outcome = written.rows[0].inserted ? 'inserted' : 'updated';
      else if (itemsChanged) outcome = 'updated';
      return { outcome, missingProducts, aggregatesUpdated };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /** Mã của mọi đơn đang có bên chatbot (lệnh resync-orders đếm các đơn không còn bên cửa hàng). */
  async listOrderIds(): Promise<string[]> {
    const result = await this.pool.query<{ order_id: string }>('SELECT order_id FROM orders ORDER BY order_id');
    return result.rows.map((order) => order.order_id);
  }

  /**
   * Dòng hàng của đơn thành đúng `row.items` (bỏ sản phẩm chưa có bên chatbot): xoá dòng không còn, thêm dòng thiếu,
   * sửa dòng khác (tên, số lượng, đơn giá, thành tiền).
   */
  private async replaceItems(
    client: PoolClient,
    row: ChatbotOrderRow,
  ): Promise<{ itemsChanged: boolean; missingProducts: string[] }> {
    const knownIds = await this.knownProductIds(client, row.items);
    const wanted = row.items.filter((item) => knownIds.has(item.product_id));
    const removed = await client.query(
      'DELETE FROM order_items WHERE order_id = $1 AND NOT (product_id = ANY($2::text[]))',
      [row.order_id, wanted.map((item) => item.product_id)],
    );
    let itemsChanged = (removed.rowCount ?? 0) > 0;
    for (const item of wanted) {
      const written = await client.query(
        `INSERT INTO order_items AS i (order_id, product_id, product_name, quantity, unit_price, line_total)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (order_id, product_id) DO UPDATE
           SET product_name = EXCLUDED.product_name, quantity = EXCLUDED.quantity,
               unit_price = EXCLUDED.unit_price, line_total = EXCLUDED.line_total
         WHERE (i.product_name, i.quantity, i.unit_price, i.line_total)
           IS DISTINCT FROM (EXCLUDED.product_name, EXCLUDED.quantity, EXCLUDED.unit_price, EXCLUDED.line_total)`,
        [row.order_id, item.product_id, item.product_name, item.quantity, item.unit_price, item.line_total],
      );
      itemsChanged = itemsChanged || (written.rowCount ?? 0) > 0;
    }
    return {
      itemsChanged,
      missingProducts: row.items.filter((item) => !knownIds.has(item.product_id)).map((item) => item.product_id),
    };
  }

  /** Mã sản phẩm của các dòng hàng đã có bên chatbot (order_items.product_id là khoá ngoại tới products). */
  private async knownProductIds(client: PoolClient, items: ChatbotOrderRow['items']): Promise<Set<string>> {
    if (items.length === 0) return new Set();
    const known = await client.query<{ product_id: string }>(
      'SELECT product_id FROM products WHERE product_id = ANY($1::text[])',
      [items.map((item) => item.product_id)],
    );
    return new Set(known.rows.map((product) => product.product_id));
  }

  private async addMissingItems(
    client: PoolClient,
    row: ChatbotOrderRow,
  ): Promise<{ itemsAdded: number; missingProducts: string[] }> {
    if (row.items.length === 0) return { itemsAdded: 0, missingProducts: [] };
    const productIds = row.items.map((item) => item.product_id);
    const knownIds = await this.knownProductIds(client, row.items);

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
