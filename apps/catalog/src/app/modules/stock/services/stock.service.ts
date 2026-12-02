import { HttpStatus, Injectable } from '@nestjs/common';
import { DataSource, QueryRunner } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  ReleaseStockTcpRequest,
  ReserveStockTcpRequest,
  StockItem,
  StockOperationTcpResponse,
} from '@common/interfaces/tcp/contracts/catalog.contract';
import { CommitStockTcpRequest } from '@common/interfaces/tcp/stock';
import { rpcError } from '@common/utils/rpc.util';
import { FlashSaleCacheService } from '../../flash-sale/services/flash-sale-cache.service';
import { Product } from '../../product/entities/product.entity';
import { ProductEventService } from '../../product/services/product-event.service';
import { SYNC_PRODUCT_PRICES_SQL } from '../../product/utils/price-source.sql';
import { compareIds, isSellableVariant } from '../../product/utils/product-variant.util';
import { RESERVATION_STATUS, StockReservation } from '../entities/stock-reservation.entity';
import { normalizeOrderCode, normalizeStockItems, stockLineKey } from '../utils/stock.util';

interface ClosedReservation {
  product_id: string;
  variant_id: string | null;
  quantity: number;
  flash_sale_item_id: string | null;
  flash_quantity: number | null;
}

interface VariantRow {
  id: string;
  product_id: string;
  title: string;
  sale_price: number | null;
  stock_quantity: number;
  is_sellable?: boolean;
}

/** Một dòng giữ hàng đã quy về đúng biến thể (null khi sản phẩm không có biến thể: dữ liệu cũ, giữ theo sản phẩm). */
interface ResolvedLine {
  item: StockItem;
  product: Product;
  variant: VariantRow | null;
  defaultVariantId: string | null;
}

export interface StockOperationResult extends StockOperationTcpResponse {
  /** Khoá chính của các sản phẩm vừa đổi số tồn, để bên gọi phát sự kiện sau khi transaction đã xong. */
  productIds: string[];
  /** true khi số đã bán của một dòng flash sale vừa đổi: nạp lại bộ nhớ đệm flash sale sau khi transaction xong. */
  flashChanged?: boolean;
}

/**
 * Khoá các biến thể của những sản phẩm trong đơn, theo thứ tự id, SAU khi đã khoá dòng sản phẩm. Mọi transaction đổi
 * tồn kho (giữ, trả hàng, quản trị sửa biến thể, quản trị flash sale) khoá theo cùng thứ tự: sản phẩm, biến thể, dòng
 * flash, nên không khoá chéo nhau.
 */
export const LOCK_VARIANTS_SQL = `SELECT id, product_id, title, sale_price, stock_quantity, is_sellable
   FROM product_variants
  WHERE product_id = ANY($1::bigint[])
  ORDER BY id
  FOR UPDATE`;

/** Khoá dòng sản phẩm theo thứ tự id trước khi trả hàng về biến thể (cùng thứ tự khoá với lúc giữ hàng). */
export const LOCK_PRODUCTS_SQL = `SELECT id FROM products WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`;

/** Trừ tồn kho thật của biến thể; điều kiện "đủ hàng" nằm ngay trong câu lệnh nên không bao giờ bán âm. */
export const TAKE_VARIANT_STOCK_SQL = `UPDATE product_variants
    SET stock_quantity = stock_quantity - $1, updated_at = now()
  WHERE id = $2 AND stock_quantity >= $1`;

/**
 * Trừ phần còn bán được của sản phẩm (= tổng các biến thể) và cộng phần đang giữ, cùng transaction với biến thể. Trừ
 * theo số lượng (không tính lại tổng) để một sản phẩm còn lệch số (tồn sản phẩm khác tổng biến thể) không bị đẩy tồn lên.
 */
export const TAKE_PRODUCT_STOCK_SQL = `UPDATE products
    SET stock_quantity = stock_quantity - $1, reserved_quantity = reserved_quantity + $1, updated_at = now()
  WHERE id = $2 AND stock_quantity >= $1`;

/** Cộng lại tồn kho biến thể khi trả hàng; bản ghi giữ hàng cũ không có biến thể thì cộng vào biến thể mặc định. */
export const RETURN_VARIANT_STOCK_SQL = `UPDATE product_variants
    SET stock_quantity = stock_quantity + $1, updated_at = now()
  WHERE id = COALESCE($2::bigint, (SELECT min(id) FROM product_variants WHERE product_id = $3))`;

/**
 * Trừ suất flash của một dòng (quy tắc 5 của kế hoạch flash sale). Mọi điều kiện nằm trong câu lệnh: dòng thuộc đúng
 * sản phẩm VÀ đúng biến thể đang mua (dòng cũ chưa gắn biến thể thuộc biến thể mặc định $6), đợt chưa dừng và đang trong
 * khung giờ, giá flash còn thấp hơn giá bán thường hiện tại của biến thể (quy tắc 8), không quá giới hạn mỗi đơn, còn
 * đủ suất. Không khớp điều nào thì không dòng nào đổi.
 */
export const TAKE_FLASH_QUOTA_SQL = `UPDATE flash_sale_items i
    SET sold = i.sold + $1, updated_at = now()
   FROM flash_sales s
  WHERE i.id = $2
    AND i.product_id = $3
    AND COALESCE(i.variant_id, $6::bigint) IS NOT DISTINCT FROM $5::bigint
    AND s.id = i.flash_sale_id
    AND s.is_active
    AND s.starts_at <= now()
    AND s.ends_at > now()
    AND $1 <= i.per_order_limit
    AND i.sold + $1 <= i.quota
    AND i.flash_price < $4`;

/** Trả suất flash (quy tắc 6); không xuống dưới 0 dù dữ liệu có lệch. */
export const RETURN_FLASH_QUOTA_SQL = `UPDATE flash_sale_items
    SET sold = GREATEST(sold - $1, 0), updated_at = now()
  WHERE id = $2`;

/** Thứ tự xử lý các dòng: theo id sản phẩm rồi id biến thể (null cuối), cùng thứ tự khoá. */
const compareLines = (
  a: { productId: string; variantId: string | null },
  b: { productId: string; variantId: string | null },
): number => {
  const byProduct = compareIds(a.productId, b.productId);
  if (byProduct !== 0) return byProduct;
  if (a.variantId === b.variantId) return 0;
  if (a.variantId === null) return 1;
  if (b.variantId === null) return -1;
  return compareIds(a.variantId, b.variantId);
};

/**
 * Giữ, trả và chốt tồn kho theo mã đơn (mục 6.5, 7.4, 7.7 của tài liệu thiết kế). Biến thể là đơn vị bán:
 *
 * - `product_variants.stock_quantity` là số CÒN BÁN ĐƯỢC của từng biến thể (tồn kho thật nằm ở đây);
 * - `products.stock_quantity` = tổng các biến thể, `products.reserved_quantity` là số đang giữ cho đơn chưa giao; tồn
 *   thật trong kho = hai số cộng lại.
 *
 * Mỗi thao tác đổi biến thể, `products` và `stock_reservations` trong cùng một transaction, và chỉ chuyển trạng thái từ
 * RESERVED, nên gọi lặp không làm sai số.
 */
@Injectable()
export class StockService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly productEventService: ProductEventService,
    private readonly flashSaleCache: FlashSaleCacheService,
  ) {}

  /**
   * Giữ hàng cho một đơn: đủ tồn cho MỌI dòng thì giữ hết, thiếu một dòng thì không giữ gì.
   * Gọi lại với cùng mã đơn không giữ thêm (`affected = 0`).
   */
  async reserve(request: ReserveStockTcpRequest): Promise<StockOperationResult> {
    const orderCode = normalizeOrderCode(request?.orderCode);
    const customerCode = normalizeOrderCode(request?.customerCode);
    const items = normalizeStockItems(request?.items);
    if (!orderCode || !customerCode || !items) {
      throw rpcError(
        ERROR_CODE.VALIDATION_ERROR,
        HttpStatus.BAD_REQUEST,
        'Cần orderCode, customerCode và items hợp lệ.',
      );
    }

    return this.inOrderTransaction(orderCode, async (queryRunner) => {
      // Đơn đã có bản ghi giữ hàng (dù đang giữ, đã trả hay đã chốt) thì đây là lời gọi lặp: không giữ lần nữa.
      const existing = await queryRunner.manager.count(StockReservation, { where: { orderCode } });
      if (existing > 0) return { orderCode, affected: 0, productIds: [] };

      // Khoá các dòng sản phẩm theo thứ tự id. Đơn khác muốn giữ cùng sản phẩm phải chờ tới khi transaction này xong,
      // rồi mới đọc được số tồn đã trừ; mọi transaction khoá theo cùng một thứ tự nên không khoá chéo nhau.
      const products = await queryRunner.manager
        .createQueryBuilder(Product, 'p')
        .select(['p.id', 'p.code', 'p.stockQuantity', 'p.isActive', 'p.salePrice'])
        .where('p.code IN (:...codes)', { codes: [...new Set(items.map((item) => item.productCode))] })
        .orderBy('p.id', 'ASC')
        .setLock('pessimistic_write')
        .getMany();
      const byCode = new Map(products.map((product) => [product.code, product]));

      for (const item of items) {
        const product = byCode.get(item.productCode);
        if (!product) {
          throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND, { productCode: item.productCode });
        }
        if (!product.isActive) {
          throw rpcError(ERROR_CODE.PRODUCT_INACTIVE, HttpStatus.BAD_REQUEST, { productCode: item.productCode });
        }
      }

      // Rồi khoá các biến thể của những sản phẩm đó, theo thứ tự id.
      const locked = await queryRunner.query(LOCK_VARIANTS_SQL, [products.map((product) => String(product.id))], true);
      const variantRows = (locked.records ?? []) as VariantRow[];
      const lines = this.resolveLines(items, byCode, variantRows);

      // Biến thể không bán (hàng tặng, tester, mã chưa giá) không giữ hàng được dù cột tồn kho còn số.
      for (const line of lines) {
        if (
          line.variant &&
          !isSellableVariant({ salePrice: line.variant.sale_price, isSellable: line.variant.is_sellable }, line.product)
        ) {
          throw rpcError(ERROR_CODE.VARIANT_INVALID, HttpStatus.BAD_REQUEST, {
            productId: line.item.productCode,
            productCode: line.item.productCode,
            variantId: line.variant.id,
          });
        }
      }

      // Kiểm đủ hàng cho MỌI dòng trước khi trừ: đơn hoặc được giữ trọn, hoặc không giữ gì.
      for (const line of lines) {
        const available = line.variant ? Number(line.variant.stock_quantity) : line.product.stockQuantity;
        if (available < line.item.quantity) throw this.outOfStock(line, available);
      }

      for (const line of lines) {
        // Điều kiện "tồn kho đủ" nằm ngay trong câu lệnh: dù có lỗi ở bước kiểm tra phía trên thì cũng không bán âm.
        if (line.variant) {
          const taken = await queryRunner.query(TAKE_VARIANT_STOCK_SQL, [line.item.quantity, line.variant.id], true);
          if (taken.affected !== 1) throw this.outOfStock(line, Number(line.variant.stock_quantity));
        }
        const updated = await queryRunner.query(TAKE_PRODUCT_STOCK_SQL, [line.item.quantity, line.product.id], true);
        if (updated.affected !== 1) throw this.outOfStock(line, line.product.stockQuantity);
      }
      // Biến thể làm nguồn giá vừa hết hàng thì giá cấp sản phẩm chuyển sang biến thể còn hàng (cùng transaction).
      await this.syncProductPrices(
        queryRunner,
        lines.filter((line) => line.variant).map((line) => line.product.id),
      );

      // Trừ suất flash sau khi đã khoá mọi dòng sản phẩm và biến thể, cùng thứ tự với lúc trả: hai đơn cùng sản phẩm đã
      // phải chờ nhau ở bước khoá trên, nên không khoá chéo nhau ở bảng flash_sale_items.
      const flashLines = lines.filter((line) => line.item.flashSaleItemId);
      for (const line of flashLines) {
        const regularPrice = line.variant
          ? (line.variant.sale_price ?? line.product.salePrice)
          : line.product.salePrice;
        const taken = await queryRunner.query(
          TAKE_FLASH_QUOTA_SQL,
          [
            line.item.quantity,
            line.item.flashSaleItemId,
            line.product.id,
            regularPrice,
            line.variant?.id ?? null,
            line.defaultVariantId,
          ],
          true,
        );
        if (taken.affected !== 1) {
          throw rpcError(ERROR_CODE.FLASH_SALE_UNAVAILABLE, HttpStatus.CONFLICT, {
            productCode: line.item.productCode,
            variantId: line.variant?.id ?? null,
          });
        }
      }

      await queryRunner.manager.insert(
        StockReservation,
        lines.map((line) => ({
          productId: line.product.id,
          variantId: line.variant?.id ?? null,
          orderCode,
          customerCode,
          quantity: line.item.quantity,
          status: RESERVATION_STATUS.RESERVED,
          flashSaleItemId: line.item.flashSaleItemId ?? null,
          flashQuantity: line.item.flashSaleItemId ? line.item.quantity : 0,
        })),
      );

      return {
        orderCode,
        affected: lines.length,
        productIds: products.map((product) => product.id),
        flashChanged: flashLines.length > 0,
      };
    });
  }

  /**
   * Trả hàng đã giữ khi đơn bị huỷ, hết hạn thanh toán hoặc saga đặt hàng hoàn tác: cộng lại đúng biến thể (bản ghi cũ
   * chưa có biến thể: biến thể mặc định), trả cả suất flash đã trừ. Chưa từng giữ hay đã trả rồi thì không làm gì.
   */
  release(request: ReleaseStockTcpRequest): Promise<StockOperationResult> {
    return this.close(
      request?.orderCode,
      RESERVATION_STATUS.RELEASED,
      `UPDATE products
          SET stock_quantity = stock_quantity + $1, reserved_quantity = reserved_quantity - $1, updated_at = now()
        WHERE id = $2`,
      true,
    );
  }

  /**
   * Chốt hàng đã giữ thành đã bán khi đơn giao xong: hàng rời kho thật, nên giảm số đang giữ và tăng số đã bán. Tồn kho
   * biến thể đã trừ lúc giữ hàng, không đổi nữa. Suất flash đã trừ lúc giữ hàng giữ nguyên (quy tắc 6).
   */
  commit(request: CommitStockTcpRequest): Promise<StockOperationResult> {
    return this.close(
      request?.orderCode,
      RESERVATION_STATUS.COMMITTED,
      `UPDATE products
          SET reserved_quantity = reserved_quantity - $1, sold_count = sold_count + $1, updated_at = now()
        WHERE id = $2`,
      false,
    );
  }

  /**
   * Mỗi dòng -> đúng biến thể: `variantId` gửi lên (phải thuộc sản phẩm, VARIANT_INVALID), bỏ trống thì biến thể mặc
   * định (id nhỏ nhất). Sản phẩm không có biến thể (dữ liệu cũ) giữ theo sản phẩm. Dòng không mang biến thể và dòng mang
   * đúng biến thể mặc định được gộp làm một (bảng giữ hàng chỉ cho một dòng mỗi biến thể của đơn).
   */
  private resolveLines(items: StockItem[], byCode: Map<string, Product>, variantRows: VariantRow[]): ResolvedLine[] {
    const variantsOf = new Map<string, VariantRow[]>();
    for (const row of [...variantRows].sort((a, b) => compareIds(String(a.id), String(b.id)))) {
      const productId = String(row.product_id);
      variantsOf.set(productId, [...(variantsOf.get(productId) ?? []), { ...row, id: String(row.id) }]);
    }

    const merged = new Map<string, ResolvedLine>();
    for (const item of items) {
      const product = byCode.get(item.productCode) as Product;
      const variants = variantsOf.get(String(product.id)) ?? [];
      const defaultVariant = variants[0] ?? null;
      const variant = item.variantId ? (variants.find((row) => row.id === item.variantId) ?? null) : defaultVariant;
      if (item.variantId && !variant) {
        throw rpcError(ERROR_CODE.VARIANT_INVALID, HttpStatus.BAD_REQUEST, {
          productId: item.productCode,
          productCode: item.productCode,
          variantId: item.variantId,
        });
      }

      const key = stockLineKey({ productCode: item.productCode, variantId: variant?.id ?? null });
      const existing = merged.get(key);
      if (existing && existing.item.flashSaleItemId !== item.flashSaleItemId) {
        throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, {
          reason: 'Hai dòng cùng biến thể mang hai dòng flash khác nhau.',
          productCode: item.productCode,
        });
      }
      merged.set(key, {
        item: { ...item, quantity: (existing?.item.quantity ?? 0) + item.quantity },
        product,
        variant,
        defaultVariantId: defaultVariant?.id ?? null,
      });
    }

    return [...merged.values()].sort((a, b) =>
      compareLines(
        { productId: String(a.product.id), variantId: a.variant?.id ?? null },
        { productId: String(b.product.id), variantId: b.variant?.id ?? null },
      ),
    );
  }

  /**
   * Giá cấp sản phẩm theo biến thể làm nguồn giá (`SYNC_PRODUCT_PRICES_SQL`, như `priceSourceOf`) sau khi tồn kho biến
   * thể đổi: một câu lệnh cho mọi sản phẩm của đơn, trên các dòng sản phẩm đã khoá. Chatbot nhận giá mới qua sự kiện
   * sản phẩm phát sau khi transaction xong (`inOrderTransaction`).
   */
  private async syncProductPrices(queryRunner: QueryRunner, productIds: string[]): Promise<void> {
    const ids = [...new Set(productIds.map(String))];
    if (ids.length > 0) await queryRunner.query(SYNC_PRODUCT_PRICES_SQL, [ids]);
  }

  private outOfStock(line: ResolvedLine, available: number) {
    return rpcError(ERROR_CODE.OUT_OF_STOCK, HttpStatus.BAD_REQUEST, {
      productId: line.item.productCode,
      productCode: line.item.productCode,
      variantId: line.variant?.id ?? null,
      variantTitle: line.variant?.title ?? null,
      available: Math.max(available, 0),
      requested: line.item.quantity,
    });
  }

  /**
   * Chuyển mọi bản ghi đang RESERVED của đơn sang trạng thái kết thúc rồi chỉnh số trên biến thể (khi trả hàng),
   * `products` (và trả suất flash khi `returnFlashQuota`) đúng theo những dòng vừa chuyển, trong cùng transaction. Lời gọi
   * lặp (saga hoàn tác rồi tác vụ hết hạn thanh toán gọi thêm lần nữa) không còn dòng RESERVED nào nên không chỉnh gì,
   * không trả hàng hay suất hai lần.
   */
  private async close(
    rawOrderCode: unknown,
    status: RESERVATION_STATUS.RELEASED | RESERVATION_STATUS.COMMITTED,
    productUpdateSql: string,
    returnStock: boolean,
  ): Promise<StockOperationResult> {
    const orderCode = normalizeOrderCode(rawOrderCode);
    if (!orderCode) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, 'Cần orderCode.');

    return this.inOrderTransaction(orderCode, async (queryRunner) => {
      const closed = await queryRunner.query(
        `UPDATE stock_reservations SET status = $1, updated_at = now()
          WHERE order_code = $2 AND status = $3
        RETURNING product_id, variant_id, quantity, flash_sale_item_id, flash_quantity`,
        [status, orderCode, RESERVATION_STATUS.RESERVED],
        true,
      );
      const rows = [...(closed.records as ClosedReservation[])]
        .map((row) => ({
          ...row,
          product_id: String(row.product_id),
          variant_id: row.variant_id === null || row.variant_id === undefined ? null : String(row.variant_id),
        }))
        .sort((a, b) =>
          compareLines(
            { productId: a.product_id, variantId: a.variant_id },
            { productId: b.product_id, variantId: b.variant_id },
          ),
        );
      const productIds = [...new Set(rows.map((row) => row.product_id))];

      if (returnStock && rows.length > 0) {
        // Cùng thứ tự khoá với lúc giữ hàng: sản phẩm trước, rồi mới tới biến thể.
        await queryRunner.query(LOCK_PRODUCTS_SQL, [productIds]);
        for (const row of rows) {
          await queryRunner.query(RETURN_VARIANT_STOCK_SQL, [row.quantity, row.variant_id, row.product_id]);
        }
      }

      // Cập nhật theo thứ tự id, cùng thứ tự khoá với lúc giữ hàng.
      for (const row of rows) {
        await queryRunner.query(productUpdateSql, [row.quantity, row.product_id]);
      }
      // Hàng trả về biến thể có thể làm biến thể bán được đầu tiên có hàng lại: giá cấp sản phẩm theo lại biến thể đó.
      if (returnStock) await this.syncProductPrices(queryRunner, productIds);

      // Trả suất theo đúng các dòng vừa chuyển khỏi RESERVED, sau phần sản phẩm (cùng thứ tự với lúc giữ hàng).
      const flashRows = returnStock
        ? rows.filter((row) => row.flash_sale_item_id !== null && Number(row.flash_quantity) > 0)
        : [];
      for (const row of flashRows) {
        await queryRunner.query(RETURN_FLASH_QUOTA_SQL, [Number(row.flash_quantity), row.flash_sale_item_id]);
      }

      return {
        orderCode,
        affected: rows.length,
        productIds,
        flashChanged: flashRows.length > 0,
      };
    });
  }

  /**
   * Chạy `work` trong một transaction (QueryRunner, như tài liệu NestJS hướng dẫn) có khoá theo mã đơn:
   * các thao tác giữ, trả, chốt của CÙNG một đơn chạy lần lượt. Nhờ vậy lời gọi giữ hàng lặp lại nhìn thấy kết quả
   * của lần trước, và lời gọi trả hàng tới trong lúc đang giữ sẽ chờ giữ xong rồi mới trả.
   */
  private async inOrderTransaction(
    orderCode: string,
    work: (queryRunner: QueryRunner) => Promise<StockOperationResult>,
  ): Promise<StockOperationResult> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      // Khoá mức transaction, tự nhả khi commit hoặc rollback.
      await queryRunner.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [orderCode]);
      const result = await work(queryRunner);
      await queryRunner.commitTransaction();
      // Số tồn, số đã bán vừa đổi: báo cho chatbot sau khi dữ liệu đã được lưu.
      this.productEventService.emitUpserted(result.productIds);
      // Thanh "Đã bán x/y" và số suất còn lại order đọc: nạp lại ngay, không chờ lượt nạp 15 giây.
      if (result.flashChanged) void this.flashSaleCache.refresh();
      return result;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }
}
