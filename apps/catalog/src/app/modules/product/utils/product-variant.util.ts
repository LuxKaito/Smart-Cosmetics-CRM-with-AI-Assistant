/** Phần của biến thể đủ để chọn biến thể mặc định và tính giá. */
export interface VariantPriceRef {
  id: string;
  salePrice: number | null;
  originalPrice: number | null;
}

/** So hai khoá chính bigint dạng chuỗi số (không so chuỗi: '9' < '10'). */
export const compareIds = (a: string, b: string): number => {
  const left = BigInt(a);
  const right = BigInt(b);
  return left < right ? -1 : left > right ? 1 : 0;
};

/** Các biến thể theo id tăng dần (bản sao, không đổi mảng gốc). */
export const sortVariants = <T extends { id: string }>(variants: readonly T[] | null | undefined): T[] =>
  [...(variants ?? [])].sort((a, b) => compareIds(String(a.id), String(b.id)));

/**
 * Biến thể mặc định = biến thể đầu tiên theo id (quy tắc đã chốt): dòng giỏ, đơn, bản ghi giữ hàng và dòng flash cũ
 * không mang biến thể thì hiểu là biến thể này (không đổi theo tồn kho). Giá cấp sản phẩm và biến thể chọn sẵn ở trang
 * chi tiết theo `priceSourceOf`.
 */
export const defaultVariantOf = <T extends { id: string }>(variants: readonly T[] | null | undefined): T | null =>
  sortVariants(variants)[0] ?? null;

/**
 * Giá của một biến thể: biến thể không có giá riêng (dữ liệu cũ) thì bán theo giá sản phẩm; giá gốc chỉ giữ khi cao
 * hơn giá bán.
 */
export const variantPricing = (
  variant: Pick<VariantPriceRef, 'salePrice' | 'originalPrice'>,
  product: { salePrice: number; originalPrice: number | null },
): { salePrice: number; originalPrice: number | null } => {
  const salePrice = variant.salePrice ?? product.salePrice;
  const original = variant.salePrice === null ? product.originalPrice : variant.originalPrice;
  return { salePrice, originalPrice: original !== null && original > salePrice ? original : null };
};

/** Biến thể có giá bán > 0 mới bán được (dữ liệu nguồn có tester, hàng tặng giá 0đ ghi "KHÔNG BÁN"). */
export const isSellablePrice = (salePrice: number | null | undefined): boolean =>
  typeof salePrice === 'number' && salePrice > 0;

/**
 * Biến thể bán được: quản trị để "Đang bán" (`is_sellable`, hàng tặng / tester / mã chưa giá là false) VÀ giá > 0.
 * Không xét tồn kho. Mọi nơi kiểm "bán được không" (mapper, giỏ, đặt hàng, giữ hàng, flash) dùng cùng quy tắc này.
 * Biến thể không có giá riêng (dữ liệu cũ) xét theo giá sản phẩm.
 */
export const isSellableVariant = (
  variant: { salePrice: number | null; isSellable?: boolean | null },
  product?: { salePrice: number } | null,
): boolean => variant.isSellable !== false && isSellablePrice(variant.salePrice ?? product?.salePrice);

/** Số còn bán được của biến thể: biến thể không bán thì 0 (số trong cột chỉ là hàng tặng kèm, không bán lẻ). */
export const sellableStock = (variant: {
  salePrice: number | null;
  isSellable?: boolean | null;
  stockQuantity: number;
}): number => (isSellableVariant(variant) ? Math.max(0, variant.stockQuantity) : 0);

/**
 * Biến thể quyết định giá cấp sản phẩm (`products.sale_price / original_price`, giá lọc, sắp xếp, % giảm của thẻ) và
 * biến thể trang chi tiết chọn sẵn (`default_variant_id` của API):
 *  1. biến thể BÁN ĐƯỢC và CÒN HÀNG (như `available` của mapper) đầu tiên theo id;
 *  2. không biến thể bán được nào còn hàng: biến thể bán được đầu tiên theo id;
 *  3. không biến thể nào bán được: biến thể đầu (id nhỏ nhất).
 * Nhờ vậy giá thẻ luôn nằm trong [price_min, price_max] (`variantPriceRange` cũng ưu tiên biến thể còn hàng) chứ không là
 * giá của một biến thể khách không mua được. Cùng quy tắc với `PRICE_SOURCE_ORDER_SQL` (các câu SQL đồng bộ giá).
 *
 * Khác `defaultVariantOf` (luôn id nhỏ nhất, không đổi theo tồn kho): dòng giỏ, bản ghi giữ hàng, dòng flash cũ không
 * mang biến thể vẫn hiểu là biến thể id nhỏ nhất, để giữ / trả hàng không lệch biến thể khi tồn kho đổi.
 */
export const priceSourceOf = <
  T extends { id: string; salePrice: number | null; isSellable?: boolean | null; stockQuantity: number },
>(
  variants: readonly T[] | null | undefined,
): T | null => {
  const sorted = sortVariants(variants);
  const sellable = sorted.filter((variant) => isSellableVariant(variant));
  return sellable.find((variant) => variant.stockQuantity > 0) ?? sellable[0] ?? sorted[0] ?? null;
};

/**
 * Khoảng giá của các biến thể ĐANG BÁN (bán được và còn hàng); hết hàng cả thì xét mọi biến thể bán được, để thẻ sản
 * phẩm không ghi "từ 1đ" theo hàng tặng hay "từ 189.000đ" theo một biến thể không mua được.
 */
export const variantPriceRange = (
  variants: readonly { sale_price: number; available: boolean; is_sellable?: boolean }[],
  fallback: number,
): { min: number; max: number } => {
  const sellable = variants.filter((variant) => variant.is_sellable !== false && isSellablePrice(variant.sale_price));
  const onSale = sellable.filter((variant) => variant.available);
  return priceRangeOf(
    (onSale.length > 0 ? onSale : sellable).map((variant) => variant.sale_price),
    fallback,
  );
};

/**
 * Giá thấp nhất, cao nhất trong các giá bán được (> 0); không có giá nào bán được thì dùng `fallback` cho cả hai.
 */
export const priceRangeOf = (prices: readonly number[], fallback: number): { min: number; max: number } => {
  const sellable = prices.filter((price) => isSellablePrice(price));
  if (sellable.length === 0) return { min: fallback, max: fallback };
  return { min: Math.min(...sellable), max: Math.max(...sellable) };
};
