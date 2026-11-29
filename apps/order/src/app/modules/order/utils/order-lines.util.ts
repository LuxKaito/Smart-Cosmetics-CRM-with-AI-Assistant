import { StockItem } from '@common/interfaces/tcp/contracts/catalog.contract';
import { PricedLine } from '../../checkout/utils/pricing.util';
import { OrderItem } from '../entities/order-item.entity';

/** Dòng đơn ghi vào order_items: giá, biến thể (id + tên lúc đặt) đều lấy từ lần tính tiền ở máy chủ. */
export const toOrderItemRows = (
  orderId: string,
  items: PricedLine[],
): Omit<OrderItem, 'id' | 'order' | 'createdAt' | 'updatedAt'>[] =>
  items.map((item) => ({
    orderId,
    productCode: item.productId,
    variantId: item.variantId ?? null,
    variantTitle: item.variantTitle ?? null,
    variantLabel: item.variantLabel ?? null,
    nameSnapshot: item.name,
    imageSnapshot: item.image,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    originalUnitPrice: item.originalUnitPrice,
    lineTotal: item.lineTotal,
    flashSaleItemId: item.flashSaleItemId ?? null,
  }));

/**
 * Hàng cần giữ ở catalog: mỗi dòng một biến thể; dòng giá flash mang khoá dòng flash để catalog trừ suất trong cùng
 * transaction (quy tắc 5). Sản phẩm không có biến thể giữ dạng cũ `{ productCode, quantity }`.
 */
export const toStockItems = (items: PricedLine[]): StockItem[] =>
  items.map((item) => ({
    productCode: item.productId,
    ...(item.variantId ? { variantId: item.variantId } : {}),
    quantity: item.quantity,
    ...(item.flashSaleItemId ? { flashSaleItemId: item.flashSaleItemId } : {}),
  }));
