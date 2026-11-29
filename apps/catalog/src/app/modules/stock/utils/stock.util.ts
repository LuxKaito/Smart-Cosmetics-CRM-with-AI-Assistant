import { StockItem } from '@common/interfaces/tcp/contracts/catalog.contract';

/** Khoá chính bigint gửi qua TCP dạng chuỗi số. */
const NUMERIC_ID_PATTERN = /^\d{1,19}$/;

const optionalId = (raw: unknown): string | undefined | null => {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const value = String(raw).trim();
  return NUMERIC_ID_PATTERN.test(value) ? value : null;
};

/** Khoá của một dòng giữ hàng: sản phẩm + biến thể (dòng không mang biến thể = biến thể mặc định do catalog chọn). */
export const stockLineKey = (item: { productCode: string; variantId?: string | null }): string =>
  `${item.productCode}#${item.variantId ?? ''}`;

/**
 * Các dòng hàng bên gọi gửi -> danh sách đã chuẩn hoá: mã viết hoa, dòng trùng (cùng sản phẩm VÀ cùng biến thể) được
 * gộp, sắp theo mã rồi theo biến thể. Hai biến thể của cùng sản phẩm là hai dòng. Trả `null` khi đầu vào không hợp lệ,
 * kể cả khi `variantId` / `flashSaleItemId` không phải chuỗi số hoặc hai dòng trùng nhau mang hai dòng flash khác nhau.
 */
export const normalizeStockItems = (items: StockItem[] | undefined | null): StockItem[] | null => {
  if (!Array.isArray(items) || items.length === 0) return null;

  const merged = new Map<string, StockItem>();
  for (const item of items) {
    const productCode = typeof item?.productCode === 'string' ? item.productCode.trim().toUpperCase() : '';
    const quantity = item?.quantity;
    if (!productCode || typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity <= 0) return null;

    const flashSaleItemId = optionalId(item.flashSaleItemId);
    const variantId = optionalId(item.variantId);
    if (flashSaleItemId === null || variantId === null) return null;

    const key = stockLineKey({ productCode, variantId });
    const existing = merged.get(key);
    if (existing && existing.flashSaleItemId !== flashSaleItemId) return null;
    merged.set(key, {
      productCode,
      // Chỉ thêm khoá khi có, để dòng giá thường của đơn cũ giữ đúng dạng { productCode, quantity } như trước.
      ...(variantId ? { variantId } : {}),
      quantity: (existing?.quantity ?? 0) + quantity,
      ...(flashSaleItemId ? { flashSaleItemId } : {}),
    });
  }

  return [...merged.values()].sort((a, b) => {
    if (a.productCode !== b.productCode) return a.productCode < b.productCode ? -1 : 1;
    const left = a.variantId ? BigInt(a.variantId) : BigInt(-1);
    const right = b.variantId ? BigInt(b.variantId) : BigInt(-1);
    return left < right ? -1 : left > right ? 1 : 0;
  });
};

/** Mã đơn dùng làm khoá của phần giữ hàng; `null` khi thiếu. */
export const normalizeOrderCode = (orderCode: unknown): string | null => {
  if (typeof orderCode !== 'string') return null;
  return orderCode.trim().toUpperCase() || null;
};
