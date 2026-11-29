import { HttpStatus, Injectable } from '@nestjs/common';
import { DataSource, QueryRunner } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  ReleaseStockTcpRequest,
  ReserveStockTcpRequest,
  StockOperationTcpResponse,
} from '@common/interfaces/tcp/contracts/catalog.contract';
import { CommitStockTcpRequest } from '@common/interfaces/tcp/stock';
import { rpcError } from '@common/utils/rpc.util';
import { FlashSaleCacheService } from '../../flash-sale/services/flash-sale-cache.service';
import { Product } from '../../product/entities/product.entity';
import { ProductEventService } from '../../product/services/product-event.service';
import { RESERVATION_STATUS, StockReservation } from '../entities/stock-reservation.entity';
import { findShortage, normalizeOrderCode, normalizeStockItems } from '../utils/stock.util';

interface ClosedReservation {
  product_id: string;
  quantity: number;
  flash_sale_item_id: string | null;
  flash_quantity: number | null;
}

export interface StockOperationResult extends StockOperationTcpResponse {
  /** Khoá chính của các sản phẩm vừa đổi số tồn, để bên gọi phát sự kiện sau khi transaction đã xong. */
  productIds: string[];
  /** true khi số đã bán của một dòng flash sale vừa đổi: nạp lại bộ nhớ đệm flash sale sau khi transaction xong. */
  flashChanged?: boolean;
}

/**
 * Trừ suất flash của một dòng (quy tắc 5 của kế hoạch flash sale). Mọi điều kiện nằm trong câu lệnh: dòng thuộc đúng
 * sản phẩm, đợt chưa dừng và đang trong khung giờ, giá flash còn thấp hơn giá bán thường hiện tại (quy tắc 8), không quá
 * giới hạn mỗi đơn, còn đủ suất. Không khớp điều nào thì không dòng nào đổi.
 */
export const TAKE_FLASH_QUOTA_SQL = `UPDATE flash_sale_items i
    SET sold = i.sold + $1, updated_at = now()
   FROM flash_sales s
  WHERE i.id = $2
    AND i.product_id = $3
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

const compareIds = (a: string, b: string) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);

/**
 * Giữ, trả và chốt tồn kho theo mã đơn (mục 6.5, 7.4, 7.7 của tài liệu thiết kế).
 *
 * `products.stock_quantity` là số CÒN BÁN ĐƯỢC, `products.reserved_quantity` là số đang giữ cho đơn chưa giao;
 * tồn thật trong kho = hai số cộng lại. Mỗi thao tác đổi `products` và `stock_reservations` trong cùng một
 * transaction, và chỉ chuyển trạng thái từ RESERVED, nên gọi lặp không làm sai số.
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
        .where('p.code IN (:...codes)', { codes: items.map((item) => item.productCode) })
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

      const shortage = findShortage(items, new Map(products.map((product) => [product.code, product.stockQuantity])));
      if (shortage) throw rpcError(ERROR_CODE.INSUFFICIENT_STOCK, HttpStatus.BAD_REQUEST, shortage);

      for (const item of items) {
        const product = byCode.get(item.productCode) as Product;
        // Điều kiện "tồn kho đủ" nằm ngay trong câu lệnh: dù có lỗi ở bước kiểm tra phía trên thì cũng không bán âm.
        const updated = await queryRunner.query(
          `UPDATE products
              SET stock_quantity = stock_quantity - $1, reserved_quantity = reserved_quantity + $1, updated_at = now()
            WHERE id = $2 AND stock_quantity >= $1`,
          [item.quantity, product.id],
          true,
        );
        if (updated.affected !== 1) {
          throw rpcError(ERROR_CODE.INSUFFICIENT_STOCK, HttpStatus.BAD_REQUEST, {
            productCode: item.productCode,
            available: product.stockQuantity,
            requested: item.quantity,
          });
        }
      }

      // Trừ suất flash sau khi đã khoá mọi dòng sản phẩm, theo thứ tự id sản phẩm như lúc trả: hai đơn cùng sản phẩm đã
      // phải chờ nhau ở bước khoá trên, nên không khoá chéo nhau ở bảng flash_sale_items.
      const flashItems = items
        .filter((item) => item.flashSaleItemId)
        .map((item) => ({ item, product: byCode.get(item.productCode) as Product }))
        .sort((a, b) => compareIds(a.product.id, b.product.id));
      for (const { item, product } of flashItems) {
        const taken = await queryRunner.query(
          TAKE_FLASH_QUOTA_SQL,
          [item.quantity, item.flashSaleItemId, product.id, product.salePrice],
          true,
        );
        if (taken.affected !== 1) {
          throw rpcError(ERROR_CODE.FLASH_SALE_UNAVAILABLE, HttpStatus.CONFLICT, { productCode: item.productCode });
        }
      }

      await queryRunner.manager.insert(
        StockReservation,
        items.map((item) => ({
          productId: (byCode.get(item.productCode) as Product).id,
          orderCode,
          customerCode,
          quantity: item.quantity,
          status: RESERVATION_STATUS.RESERVED,
          flashSaleItemId: item.flashSaleItemId ?? null,
          flashQuantity: item.flashSaleItemId ? item.quantity : 0,
        })),
      );

      return {
        orderCode,
        affected: items.length,
        productIds: products.map((product) => product.id),
        flashChanged: flashItems.length > 0,
      };
    });
  }

  /**
   * Trả hàng đã giữ khi đơn bị huỷ, hết hạn thanh toán hoặc saga đặt hàng hoàn tác; trả cả suất flash đã trừ.
   * Chưa từng giữ hay đã trả rồi thì không làm gì.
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
   * Chốt hàng đã giữ thành đã bán khi đơn giao xong: hàng rời kho thật, nên giảm số đang giữ và tăng số đã bán.
   * Suất flash đã trừ lúc giữ hàng giữ nguyên (quy tắc 6).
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
   * Chuyển mọi bản ghi đang RESERVED của đơn sang trạng thái kết thúc rồi chỉnh số trên `products` (và trả suất flash
   * khi `returnFlashQuota`) đúng theo những dòng vừa chuyển, trong cùng transaction. Lời gọi lặp (saga hoàn tác rồi tác
   * vụ hết hạn thanh toán gọi thêm lần nữa) không còn dòng RESERVED nào nên không chỉnh gì, không trả suất hai lần.
   */
  private async close(
    rawOrderCode: unknown,
    status: RESERVATION_STATUS.RELEASED | RESERVATION_STATUS.COMMITTED,
    productUpdateSql: string,
    returnFlashQuota: boolean,
  ): Promise<StockOperationResult> {
    const orderCode = normalizeOrderCode(rawOrderCode);
    if (!orderCode) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, 'Cần orderCode.');

    return this.inOrderTransaction(orderCode, async (queryRunner) => {
      const closed = await queryRunner.query(
        `UPDATE stock_reservations SET status = $1, updated_at = now()
          WHERE order_code = $2 AND status = $3
        RETURNING product_id, quantity, flash_sale_item_id, flash_quantity`,
        [status, orderCode, RESERVATION_STATUS.RESERVED],
        true,
      );
      const rows = [...(closed.records as ClosedReservation[])].sort((a, b) =>
        compareIds(String(a.product_id), String(b.product_id)),
      );

      // Cập nhật theo thứ tự id, cùng thứ tự khoá với lúc giữ hàng.
      for (const row of rows) {
        await queryRunner.query(productUpdateSql, [row.quantity, row.product_id]);
      }

      // Trả suất theo đúng các dòng vừa chuyển khỏi RESERVED, sau phần sản phẩm (cùng thứ tự với lúc giữ hàng).
      const flashRows = returnFlashQuota
        ? rows.filter((row) => row.flash_sale_item_id !== null && Number(row.flash_quantity) > 0)
        : [];
      for (const row of flashRows) {
        await queryRunner.query(RETURN_FLASH_QUOTA_SQL, [Number(row.flash_quantity), row.flash_sale_item_id]);
      }

      return {
        orderCode,
        affected: rows.length,
        productIds: rows.map((row) => String(row.product_id)),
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
