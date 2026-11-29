import {
  AdminFlashSaleDetailDto,
  AdminFlashSaleItemDto,
  AdminFlashSaleSummaryDto,
} from '@common/interfaces/gateway/flash-sale/flash-sale.dto';
import { FlashInfoDto, FlashSaleStatus, ProductResponseDto } from '@common/interfaces/gateway/product/product.dto';
import { FlashSaleSnapshot } from '@common/interfaces/tcp/contracts/catalog.contract';
import { primaryImageUrl } from '../../product/mappers/product-snapshot.mapper';
import { Product } from '../../product/entities/product.entity';
import { FlashSale } from '../entities/flash-sale.entity';
import { FlashSaleItem } from '../entities/flash-sale-item.entity';
import { flashSaleStatus } from '../utils/flash-sale.util';

/** Một dòng flash sale kèm khung giờ của đợt: đúng những gì bộ nhớ đệm giữ và các hàm dưới đây cần. */
export interface FlashEntry {
  itemId: string;
  productId: string;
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

/** FlashInfo của hợp đồng (snake_case cho frontend). */
export const toFlashInfo = (entry: FlashEntry, regularPrice: number, now: Date): FlashInfoDto => ({
  item_id: entry.itemId,
  sale_code: entry.saleCode,
  flash_price: entry.flashPrice,
  regular_price: regularPrice,
  quota: entry.quota,
  sold: Math.min(entry.sold, entry.quota),
  remaining: remainingOf(entry),
  per_order_limit: entry.perOrderLimit,
  starts_at: entry.startsAt.toISOString(),
  ends_at: entry.endsAt.toISOString(),
  status: statusOf(entry, now),
});

const discountPercent = (salePrice: number, originalPrice: number): number =>
  originalPrice > salePrice ? Math.round(((originalPrice - salePrice) / originalPrice) * 100) : 0;

/**
 * Gắn flash sale vào một ProductResponse của API CÔNG KHAI (danh sách, chi tiết, đợt hiện tại). Không đặt trong
 * `toProductResponse` vì trang quản trị dùng chung hàm đó và phải luôn thấy giá thường.
 *
 * - Không có dòng flash có hiệu lực: `flash_sale` = null, giữ nguyên giá.
 * - Hết suất: gắn `flash_sale` (remaining 0), giữ giá thường.
 * - Còn suất: `sale_price` = giá flash, `original_price` = giá gốc (không có thì giá thường), % giảm tính lại. Biến thể
 *   cũng hiện giá flash: giỏ hàng và đơn tính theo sản phẩm, không theo biến thể.
 */
export const applyFlashSale = (
  response: ProductResponseDto,
  entry: FlashEntry | null | undefined,
  now: Date,
): ProductResponseDto => {
  const regularPrice = response.sale_price;
  if (!entry || !isFlashApplicable(entry, regularPrice, now)) return { ...response, flash_sale: null };

  const flash_sale = toFlashInfo(entry, regularPrice, now);
  if (flash_sale.remaining <= 0) return { ...response, flash_sale };

  const originalPrice = response.original_price ?? regularPrice;
  return {
    ...response,
    sale_price: entry.flashPrice,
    original_price: originalPrice,
    discount_percent: discountPercent(entry.flashPrice, originalPrice),
    ...(response.variants
      ? {
          variants: response.variants.map((variant) => {
            const variantOriginal = variant.original_price ?? variant.sale_price;
            return {
              ...variant,
              sale_price: entry.flashPrice,
              original_price: variantOriginal > entry.flashPrice ? variantOriginal : null,
            };
          }),
        }
      : {}),
    flash_sale,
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
    return {
      product_code: product?.code ?? '',
      name: product?.name ?? '',
      image_url: product ? primaryImageUrl(product) : null,
      regular_price: product?.salePrice ?? 0,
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
