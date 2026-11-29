import {
  AdminFlashSaleDetailDto,
  AdminFlashSaleItemDto,
  AdminFlashSaleSummaryDto,
} from '@common/interfaces/gateway/flash-sale/flash-sale.dto';
import { FlashInfoDto, FlashSaleStatus, ProductResponseDto } from '@common/interfaces/gateway/product/product.dto';
import { FlashSaleSnapshot } from '@common/interfaces/tcp/contracts/catalog.contract';
import { primaryImageUrl } from '../../product/mappers/product-snapshot.mapper';
import { Product } from '../../product/entities/product.entity';
import {
  compareIds,
  defaultVariantOf,
  sortVariants,
  variantPriceRange,
  variantPricing,
} from '../../product/utils/product-variant.util';
import { FlashSale } from '../entities/flash-sale.entity';
import { FlashSaleItem } from '../entities/flash-sale-item.entity';
import { flashSaleStatus } from '../utils/flash-sale.util';

/** Một dòng flash sale kèm khung giờ của đợt: đúng những gì bộ nhớ đệm giữ và các hàm dưới đây cần. */
export interface FlashEntry {
  itemId: string;
  productId: string;
  /** Biến thể được gắn suất; null ở dòng cũ = biến thể mặc định của sản phẩm. */
  variantId: string | null;
  saleCode: string;
  flashPrice: number;
  quota: number;
  sold: number;
  perOrderLimit: number;
  sortOrder: number;
  startsAt: Date;
  endsAt: Date;
  /** false khi đợt đã bị dừng. */
  saleIsActive: boolean;
}

const statusOf = (entry: FlashEntry, now: Date): FlashSaleStatus =>
  flashSaleStatus({ isActive: entry.saleIsActive, startsAt: entry.startsAt, endsAt: entry.endsAt }, now);

/**
 * Dòng flash có hiệu lực với sản phẩm lúc `now` hay không: đợt ACTIVE (quy tắc 3) và giá flash còn thấp hơn giá bán
 * thường hiện tại (quy tắc 8). Không xét suất: dòng hết suất vẫn "thuộc đợt", chỉ không được giá flash.
 * Xét lúc ĐỌC chứ không lúc nạp bộ nhớ đệm, vì giờ kết thúc và giá thường có thể đổi giữa hai lần nạp.
 */
export const isFlashApplicable = (entry: FlashEntry | null | undefined, regularPrice: number, now: Date): boolean =>
  !!entry && statusOf(entry, now) === 'ACTIVE' && entry.flashPrice < regularPrice;

export const remainingOf = (entry: Pick<FlashEntry, 'quota' | 'sold'>): number => Math.max(0, entry.quota - entry.sold);

/**
 * FlashInfo của hợp đồng (snake_case cho frontend).
 * @param variant biến thể được gắn suất (đã quy dòng cũ về biến thể mặc định); thiếu khi sản phẩm không có biến thể
 * @param variantStock số còn bán được của biến thể được gắn suất (0 khi biến thể không bán); thiếu = không giới hạn thêm.
 *   `remaining` = min(quota − sold, variantStock): suất không vượt số hàng thật sự mua được.
 */
export const toFlashInfo = (
  entry: FlashEntry,
  regularPrice: number,
  now: Date,
  variant?: { variant_id: string; variant_title: string } | null,
  variantStock?: number,
): FlashInfoDto => ({
  item_id: entry.itemId,
  sale_code: entry.saleCode,
  flash_price: entry.flashPrice,
  regular_price: regularPrice,
  quota: entry.quota,
  sold: Math.min(entry.sold, entry.quota),
  remaining: variantStock === undefined ? remainingOf(entry) : Math.min(remainingOf(entry), Math.max(0, variantStock)),
  ...(variantStock === undefined ? {} : { variant_stock: Math.max(0, variantStock) }),
  per_order_limit: entry.perOrderLimit,
  starts_at: entry.startsAt.toISOString(),
  ends_at: entry.endsAt.toISOString(),
  status: statusOf(entry, now),
  ...(variant ? { variant_id: variant.variant_id, variant_title: variant.variant_title } : {}),
});

type VariantDto = NonNullable<ProductResponseDto['variants']>[number];

const byVariantId = (variants: readonly VariantDto[]): VariantDto[] =>
  [...variants].sort((a, b) => compareIds(a.variant_id, b.variant_id));

/**
 * Biến thể làm nguồn giá cấp sản phẩm trong DTO, cùng quy tắc với `priceSourceOf`: bán được và còn hàng (`available`)
 * đầu tiên theo id; hết hàng cả thì bán được đầu tiên; không có biến thể bán được thì biến thể đầu (id nhỏ nhất).
 */
const priceSourceIdOf = (variants: readonly VariantDto[]): string | null => {
  const sorted = byVariantId(variants);
  const sellable = sorted.filter((variant) => variant.is_sellable !== false && variant.sale_price > 0);
  return (sellable.find((variant) => variant.available) ?? sellable[0] ?? sorted[0])?.variant_id ?? null;
};

/** Số còn bán được của biến thể được gắn suất: biến thể không bán = 0; DTO cũ thiếu tồn kho thì không giới hạn thêm. */
const boundStockOf = (variant: VariantDto): number | undefined => {
  if (variant.is_sellable === false || !(variant.sale_price > 0)) return 0;
  return typeof variant.stock_quantity === 'number' ? variant.stock_quantity : undefined;
};

const discountPercent = (salePrice: number, originalPrice: number): number =>
  originalPrice > salePrice ? Math.round(((originalPrice - salePrice) / originalPrice) * 100) : 0;

/**
 * Gắn flash sale vào một ProductResponse của API CÔNG KHAI (danh sách, chi tiết, đợt hiện tại). Không đặt trong
 * `toProductResponse` vì trang quản trị dùng chung hàm đó và phải luôn thấy giá thường. Phản hồi phải còn mảng
 * `variants` (bên gọi bỏ mảng này sau, ở API danh sách) để biết giá của biến thể được gắn suất.
 *
 * Suất gắn với MỘT biến thể (`entry.variantId`, null = biến thể id nhỏ nhất); giá flash so với giá của biến thể đó.
 * - Không có dòng flash có hiệu lực, hoặc biến thể được gắn suất không còn: `flash_sale` = null, giữ nguyên giá.
 * - Suất còn lại = min(quota − sold, số còn bán được của biến thể; biến thể không bán = 0), báo kèm `variant_stock`.
 * - Hết suất hoặc biến thể được gắn suất hết hàng: gắn `flash_sale` (remaining 0) ở cấp sản phẩm và ở biến thể, giữ giá
 *   thường (thẻ hiện "Hết suất" / "Hết hàng", không quảng cáo giá flash).
 * - Còn suất: biến thể được gắn suất có `sale_price` = giá flash, `original_price` = giá gốc (không có thì giá thường).
 *   Giá cấp sản phẩm chỉ đổi khi suất gắn với biến thể làm nguồn giá của sản phẩm (bán được và còn hàng đầu tiên theo
 *   id, `priceSourceOf`; cũng là `default_variant_id`). price_min / price_max tính lại.
 */
export const applyFlashSale = (
  response: ProductResponseDto,
  entry: FlashEntry | null | undefined,
  now: Date,
): ProductResponseDto => {
  const variants = response.variants?.map((variant) => ({ ...variant, flash_sale: null }));
  const base: ProductResponseDto = { ...response, ...(variants ? { variants } : {}), flash_sale: null };
  if (!entry) return base;

  // Dòng cũ chưa gắn biến thể thuộc biến thể id nhỏ nhất (`defaultVariantOf`, như lúc trừ suất ở StockService), không
  // theo `default_variant_id` (biến thể chọn sẵn, đổi theo tồn kho).
  const boundId = entry.variantId ?? (variants ? (byVariantId(variants)[0]?.variant_id ?? null) : null);
  const bound = variants && boundId ? variants.find((variant) => variant.variant_id === boundId) : undefined;
  // Sản phẩm có biến thể mà biến thể được gắn suất đã bị xoá: dòng flash không còn áp dụng.
  if (variants && variants.length > 0 && !bound) return base;

  const priceSourceId = variants ? priceSourceIdOf(variants) : null;
  const isPriceSource = !bound || bound.variant_id === priceSourceId;
  const regularPrice = bound ? bound.sale_price : response.sale_price;
  if (!isFlashApplicable(entry, regularPrice, now)) return base;

  const stock = bound ? boundStockOf(bound) : typeof response.stock === 'number' ? response.stock : undefined;
  const flash_sale = toFlashInfo(entry, regularPrice, now, bound ?? null, stock);
  const hasQuota = flash_sale.remaining > 0;
  const nextVariants = variants?.map((variant) => {
    if (variant !== bound) return variant;
    const variantOriginal = variant.original_price ?? variant.sale_price;
    return hasQuota
      ? {
          ...variant,
          sale_price: entry.flashPrice,
          original_price: variantOriginal > entry.flashPrice ? variantOriginal : null,
          flash_sale,
        }
      : { ...variant, flash_sale };
  });
  const range = nextVariants
    ? variantPriceRange(nextVariants, hasQuota && isPriceSource ? entry.flashPrice : response.sale_price)
    : null;
  const priced: ProductResponseDto = {
    ...base,
    ...(nextVariants ? { variants: nextVariants } : {}),
    ...(range ? { price_min: range.min, price_max: range.max } : {}),
    flash_sale,
  };
  if (!hasQuota || !isPriceSource) return priced;

  const originalPrice = response.original_price ?? regularPrice;
  return {
    ...priced,
    sale_price: entry.flashPrice,
    original_price: originalPrice,
    discount_percent: discountPercent(entry.flashPrice, originalPrice),
    // Sản phẩm không có biến thể (dữ liệu cũ): một giá duy nhất là giá flash.
    ...(range ? {} : { price_min: entry.flashPrice, price_max: entry.flashPrice }),
  };
};

/**
 * Phần flash của ảnh chụp sản phẩm gửi order. Chỉ có khi dòng có hiệu lực (ACTIVE, giá flash < giá thường); dòng hết
 * suất vẫn được gửi (`remaining` 0) để order biết và tính giá thường.
 */
export const toFlashSnapshot = (
  entry: FlashEntry | null | undefined,
  regularPrice: number,
  now: Date,
): FlashSaleSnapshot | null => {
  if (!entry || !isFlashApplicable(entry, regularPrice, now)) return null;
  return {
    itemId: entry.itemId,
    flashPrice: entry.flashPrice,
    remaining: remainingOf(entry),
    perOrderLimit: entry.perOrderLimit,
    endsAt: entry.endsAt.toISOString(),
  };
};

/** Dòng của bảng -> FlashEntry (đợt phải được nạp kèm hoặc truyền vào). */
export const toFlashEntry = (item: FlashSaleItem, sale: FlashSale): FlashEntry => ({
  itemId: String(item.id),
  productId: String(item.productId),
  variantId: item.variantId === null || item.variantId === undefined ? null : String(item.variantId),
  saleCode: sale.code,
  flashPrice: item.flashPrice,
  quota: item.quota,
  sold: item.sold,
  perOrderLimit: item.perOrderLimit,
  sortOrder: item.sortOrder,
  startsAt: sale.startsAt,
  endsAt: sale.endsAt,
  saleIsActive: sale.isActive,
});

/** Số liệu gộp của các dòng một đợt. */
export interface FlashSaleTotals {
  itemCount: number;
  totalQuota: number;
  totalSold: number;
}

export const toAdminSummary = (sale: FlashSale, totals: FlashSaleTotals, now: Date): AdminFlashSaleSummaryDto => ({
  code: sale.code,
  name: sale.name,
  status: flashSaleStatus(sale, now),
  starts_at: sale.startsAt.toISOString(),
  ends_at: sale.endsAt.toISOString(),
  is_active: sale.isActive,
  item_count: totals.itemCount,
  total_quota: totals.totalQuota,
  total_sold: totals.totalSold,
  created_at: sale.createdAt.toISOString(),
  updated_at: sale.updatedAt.toISOString(),
});

/**
 * Đợt kèm các dòng cho trang quản trị. `regular_price` là giá bán thường hiện tại để form hiện % giảm.
 * @param products khoá chính sản phẩm -> sản phẩm (nạp kèm ảnh)
 */
export const toAdminDetail = (
  sale: FlashSale,
  items: FlashSaleItem[],
  products: Map<string, Product>,
  now: Date,
): AdminFlashSaleDetailDto => {
  const sorted = [...items].sort((a, b) => a.sortOrder - b.sortOrder || Number(a.id) - Number(b.id));
  const rows: AdminFlashSaleItemDto[] = sorted.map((item) => {
    const product = products.get(String(item.productId));
    const variants = sortVariants(product?.variants);
    const variant = item.variantId
      ? (variants.find((candidate) => String(candidate.id) === String(item.variantId)) ?? null)
      : defaultVariantOf(variants);
    const regularPrice = product ? (variant ? variantPricing(variant, product).salePrice : product.salePrice) : 0;
    return {
      product_code: product?.code ?? '',
      name: product?.name ?? '',
      image_url: product ? primaryImageUrl(product) : null,
      variant_id: variant ? String(variant.id) : item.variantId ? String(item.variantId) : null,
      variant_title: variant?.title ?? null,
      variant_label: product?.variantLabel ?? null,
      variant_stock: variant ? variant.stockQuantity : (product?.stockQuantity ?? 0),
      regular_price: regularPrice,
      flash_price: item.flashPrice,
      quota: item.quota,
      sold: item.sold,
      per_order_limit: item.perOrderLimit,
      sort_order: item.sortOrder,
    };
  });

  return {
    ...toAdminSummary(
      sale,
      {
        itemCount: items.length,
        totalQuota: items.reduce((sum, item) => sum + item.quota, 0),
        totalSold: items.reduce((sum, item) => sum + item.sold, 0),
      },
      now,
    ),
    items: rows,
  };
};
