/**
 * Quy tắc chọn biến thể làm nguồn giá cấp sản phẩm (`products.sale_price / original_price`), viết một lần cho mọi câu
 * SQL đồng bộ giá. Cùng quy tắc với `priceSourceOf` (product-variant.util.ts) và RESYNC_PRICES_SQL của
 * tools/seed/variants-sellable.js (script chạy riêng, không import được file này: sửa ở đây thì sửa cả ở đó):
 *
 *  1. biến thể BÁN ĐƯỢC (`is_sellable` và giá > 0, như `isSellableVariant`) và CÒN HÀNG (tồn kho > 0, như `available`
 *     của mapper) có id nhỏ nhất;
 *  2. không biến thể bán được nào còn hàng: biến thể bán được có id nhỏ nhất;
 *  3. không biến thể nào bán được: biến thể có id nhỏ nhất.
 *
 * Nhờ vậy giá thẻ sản phẩm luôn nằm trong [price_min, price_max] của API và bằng giá biến thể trang chi tiết chọn sẵn
 * (`default_variant_id`), không phải giá của một biến thể đã hết hàng.
 */
export const PRICE_SOURCE_ORDER_SQL = `(is_sellable AND coalesce(sale_price, 0) > 0) DESC, (stock_quantity > 0) DESC, id`;

/**
 * Chỉ đồng bộ giá cấp sản phẩm theo biến thể làm nguồn giá, cho nhiều sản phẩm một lần ($1 = mảng id sản phẩm). Dùng ở
 * các đường đổi tồn kho biến thể (giữ hàng, trả hàng): tồn kho đổi thì biến thể làm nguồn giá có thể đổi. Không đụng
 * `stock_quantity` (đường đó trừ / cộng theo số lượng). Sản phẩm không có biến thể (dữ liệu cũ) không bị đổi (JOIN
 * rỗng); sản phẩm giá đã đúng cũng không bị ghi lại. Chạy trong transaction đã khoá dòng sản phẩm.
 */
export const SYNC_PRODUCT_PRICES_SQL = `UPDATE products p
    SET sale_price = coalesce(d.sale_price, p.sale_price),
        -- Giá gốc chỉ giữ khi cao hơn giá bán (null = không giảm giá), như mapper và variantPricing.
        original_price = CASE WHEN d.original_price > coalesce(d.sale_price, p.sale_price) THEN d.original_price END,
        updated_at = now()
   FROM (SELECT DISTINCT ON (product_id) product_id, sale_price, original_price
           FROM product_variants
          WHERE product_id = ANY($1::bigint[])
          ORDER BY product_id, ${PRICE_SOURCE_ORDER_SQL}) d
  WHERE p.id = d.product_id
    AND (p.sale_price IS DISTINCT FROM coalesce(d.sale_price, p.sale_price)
         OR p.original_price IS DISTINCT FROM
            (CASE WHEN d.original_price > coalesce(d.sale_price, p.sale_price) THEN d.original_price END))`;
