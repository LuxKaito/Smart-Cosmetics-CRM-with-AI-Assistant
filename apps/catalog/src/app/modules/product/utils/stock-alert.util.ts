import { LowStockProductTcpResponse } from '@common/interfaces/tcp/contracts/catalog.contract';

/**
 * Cảnh báo tồn kho tính theo PHÂN LOẠI (biến thể là đơn vị bán): một sản phẩm 15ml còn 2, 50ml còn 80 thì 15ml "sắp hết"
 * dù tổng sản phẩm còn 82. Chỉ xét phân loại BÁN ĐƯỢC (`is_sellable`, giá > 0) của sản phẩm đang bán: hàng tặng, tester
 * không bao giờ "sắp hết". "Sắp hết" = còn 1..ngưỡng (`inventory.lowStockThreshold`), "hết hàng" (<= 0) tính riêng.
 * Danh sách ở trang tổng quan, hai thẻ số liệu và bộ lọc `?stock=low|out` của trang sản phẩm dùng cùng điều kiện này.
 */
const SELLABLE_VARIANT = 'v.is_sellable AND coalesce(v.sale_price, p.sale_price) > 0';

export type StockState = 'low' | 'out';

/** Phân loại sắp hết, ít hàng nhất trước; cùng số thì sản phẩm bán chạy hơn trước. $1 = ngưỡng, $2 = số dòng. */
export const LOW_STOCK_VARIANTS_SQL = `SELECT p.code, p.name, p.sold_count, v.id AS variant_id, v.title AS variant_title,
       v.stock_quantity,
       coalesce(v.image_url, (SELECT i.url FROM product_images i WHERE i.product_id = p.id
                               ORDER BY i.is_primary DESC, i.sort_order, i.id LIMIT 1)) AS image
  FROM product_variants v
  JOIN products p ON p.id = v.product_id
 WHERE p.is_active AND ${SELLABLE_VARIANT} AND v.stock_quantity BETWEEN 1 AND $1
 ORDER BY v.stock_quantity ASC, p.sold_count DESC, v.id ASC
 LIMIT $2`;

/** Số phân loại sắp hết (1..$1) và đã hết của các sản phẩm đang bán. */
export const VARIANT_STOCK_STATS_SQL = `SELECT count(*) FILTER (WHERE v.stock_quantity BETWEEN 1 AND $1) AS low_stock,
       count(*) FILTER (WHERE v.stock_quantity <= 0) AS out_of_stock
  FROM product_variants v
  JOIN products p ON p.id = v.product_id
 WHERE p.is_active AND ${SELLABLE_VARIANT}`;

export const parseStockState = (value: unknown): StockState | undefined => {
  const state = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return state === 'low' || state === 'out' ? state : undefined;
};

/** Điều kiện của query builder (bí danh `p`; tham số `:lowStockThreshold` với `low`). */
export const stockStateCondition = (state: StockState): string =>
  `EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND ${SELLABLE_VARIANT} AND ${
    state === 'low' ? 'v.stock_quantity BETWEEN 1 AND :lowStockThreshold' : 'v.stock_quantity <= 0'
  })`;

export interface LowStockVariantRow {
  code: string;
  name: string;
  sold_count: number | string;
  variant_id: string | number;
  variant_title: string;
  stock_quantity: number | string;
  image: string | null;
}

export const toLowStockVariant = (row: LowStockVariantRow): LowStockProductTcpResponse => ({
  productId: row.code,
  name: row.name,
  image: row.image ?? null,
  variantId: String(row.variant_id),
  variantTitle: row.variant_title,
  stock: Number(row.stock_quantity),
  soldCount: Number(row.sold_count),
});
