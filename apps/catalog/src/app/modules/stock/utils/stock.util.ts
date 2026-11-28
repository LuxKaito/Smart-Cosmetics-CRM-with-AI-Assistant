import { StockItem } from '@common/interfaces/tcp/contracts/catalog.contract';

export interface StockShortage {
  productCode: string;
  /** Số còn bán được lúc kiểm tra. */
  available: number;
  requested: number;
}

/**
 * Các dòng hàng bên gọi gửi -> danh sách đã chuẩn hoá: mã viết hoa, dòng trùng mã được gộp (bảng giữ hàng chỉ cho
 * một dòng cho mỗi cặp đơn + sản phẩm), sắp theo mã. Trả `null` khi đầu vào không hợp lệ.
 */
export const normalizeStockItems = (items: StockItem[] | undefined | null): StockItem[] | null => {
  if (!Array.isArray(items) || items.length === 0) return null;

  const quantities = new Map<string, number>();
  for (const item of items) {
    const productCode = typeof item?.productCode === 'string' ? item.productCode.trim().toUpperCase() : '';
    const quantity = item?.quantity;
    if (!productCode || typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity <= 0) return null;

    quantities.set(productCode, (quantities.get(productCode) ?? 0) + quantity);
  }

  return [...quantities.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([productCode, quantity]) => ({ productCode, quantity }));
};

/** Mã đơn dùng làm khoá của phần giữ hàng; `null` khi thiếu. */
export const normalizeOrderCode = (orderCode: unknown): string | null => {
  if (typeof orderCode !== 'string') return null;
  return orderCode.trim().toUpperCase() || null;
};

/**
 * Dòng đầu tiên không đủ tồn, hoặc `null` khi đủ cho MỌI dòng. Chỉ khi hàm này trả `null` mới được giữ hàng:
 * đơn hoặc được giữ trọn, hoặc không giữ gì.
 *
 * @param available mã sản phẩm -> số còn bán được (đã trừ phần đang giữ cho đơn khác)
 */
export const findShortage = (items: StockItem[], available: Map<string, number>): StockShortage | null => {
  for (const item of items) {
    const inStock = available.get(item.productCode) ?? 0;
    if (inStock < item.quantity) {
      return { productCode: item.productCode, available: inStock, requested: item.quantity };
    }
  }
  return null;
};
