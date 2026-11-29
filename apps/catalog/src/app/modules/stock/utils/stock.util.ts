import { StockItem } from '@common/interfaces/tcp/contracts/catalog.contract';

export interface StockShortage {
  productCode: string;
  /** Số còn bán được lúc kiểm tra. */
  available: number;
  requested: number;
}

/** Khoá chính bigint gửi qua TCP dạng chuỗi số. */
const FLASH_ITEM_ID_PATTERN = /^\d{1,19}$/;

/**
 * Các dòng hàng bên gọi gửi -> danh sách đã chuẩn hoá: mã viết hoa, dòng trùng mã được gộp (bảng giữ hàng chỉ cho
 * một dòng cho mỗi cặp đơn + sản phẩm), sắp theo mã. Trả `null` khi đầu vào không hợp lệ, kể cả khi `flashSaleItemId`
 * không phải chuỗi số hoặc hai dòng trùng mã mang hai dòng flash khác nhau.
 */
export const normalizeStockItems = (items: StockItem[] | undefined | null): StockItem[] | null => {
  if (!Array.isArray(items) || items.length === 0) return null;

  const merged = new Map<string, StockItem>();
  for (const item of items) {
    const productCode = typeof item?.productCode === 'string' ? item.productCode.trim().toUpperCase() : '';
    const quantity = item?.quantity;
    if (!productCode || typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity <= 0) return null;

    const rawFlashId = item.flashSaleItemId;
    if (rawFlashId !== undefined && rawFlashId !== null && !FLASH_ITEM_ID_PATTERN.test(String(rawFlashId))) return null;
    const flashSaleItemId = rawFlashId === undefined || rawFlashId === null ? undefined : String(rawFlashId);

    const existing = merged.get(productCode);
    if (existing && existing.flashSaleItemId !== flashSaleItemId) return null;
    merged.set(productCode, {
      productCode,
      quantity: (existing?.quantity ?? 0) + quantity,
      // Chỉ thêm khoá khi có, để dòng giá thường giữ đúng dạng { productCode, quantity } như trước.
      ...(flashSaleItemId ? { flashSaleItemId } : {}),
    });
  }

  return [...merged.values()].sort((a, b) =>
    a.productCode < b.productCode ? -1 : a.productCode > b.productCode ? 1 : 0,
  );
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
