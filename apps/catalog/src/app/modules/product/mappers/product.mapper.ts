import { ProductResponseDto, ProductVariantResponseDto } from '@common/interfaces/gateway/product/product.dto';
import { ProductVariant } from '../entities/product-variant.entity';
import { Product } from '../entities/product.entity';
import {
  isSellableVariant,
  priceSourceOf,
  sortVariants,
  variantPriceRange,
  variantPricing,
} from '../utils/product-variant.util';

const discountPercent = (salePrice: number, originalPrice: number | null): number => {
  if (!originalPrice || originalPrice <= salePrice) return 0;
  return Math.round(((originalPrice - salePrice) / originalPrice) * 100);
};

/** Dữ liệu nguồn ghép các lựa chọn (màu, dung tích…) thành tên biến thể bằng dấu này. */
const VARIANT_OPTION_SEPARATOR = ' / ';

/**
 * Biến thể -> DTO theo tên trường frontend đọc. Biến thể không có giá riêng thì lấy giá của sản phẩm.
 * `stock_quantity` (và bản sao cũ `inventory_quantity`) là số CÒN BÁN ĐƯỢC của biến thể: giữ hàng khi đặt trừ đúng biến
 * thể (StockService). `flash_sale` = null ở đây; API công khai gắn suất flash vào đúng biến thể (applyFlashSale).
 */
export const toVariantResponse = (variant: ProductVariant, product: Product): ProductVariantResponseDto => {
  const [option1, option2, option3] = variant.title.split(VARIANT_OPTION_SEPARATOR).map((option) => option.trim());
  const { salePrice, originalPrice } = variantPricing(variant, product);
  const isSellable = isSellableVariant({ salePrice, isSellable: variant.isSellable });

  return {
    product_id: product.code,
    variant_id: String(variant.id),
    variant_title: variant.title,
    option1: option1 || null,
    option2: option2 || null,
    option3: option3 || null,
    sale_price: salePrice,
    original_price: originalPrice,
    available: isSellable && variant.stockQuantity > 0,
    is_sellable: isSellable,
    stock_quantity: variant.stockQuantity,
    inventory_quantity: variant.stockQuantity,
    sku: variant.sku,
    image_url: variant.imageUrl,
    flash_sale: null,
  };
};

/** Bỏ mảng biến thể khỏi phản hồi (API danh sách); price_min / price_max, default_variant_id vẫn giữ. */
export const withoutVariants = <T extends ProductResponseDto>(response: T): T => {
  if (!('variants' in response)) return response;
  const rest = { ...response };
  delete rest.variants;
  return rest;
};

/**
 * Entity của catalog -> DTO trả cho BFF. Tên trường theo frontend (`sale_price`, `soldCount`...), nên entity
 * đổi tên cột hay thêm bảng cũng không ảnh hưởng tới hợp đồng.
 *
 * @param categoryChain tên các cấp danh mục của sản phẩm, từ cấp 1 (lấy từ `CategoryIndex.chainOf`)
 * @param categorySlugs slug của cùng các cấp đó (`CategoryIndex.slugChainOf`), để frontend dựng link /collections/{slug}
 */
export const toProductResponse = (
  product: Product,
  categoryChain: string[],
  categorySlugs: string[] = [],
): ProductResponseDto => {
  const images = [...(product.images ?? [])]
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder)
    .map((image) => image.url);

  const hasDiscount = product.originalPrice !== null && product.originalPrice > product.salePrice;
  const variants = product.variants
    ? sortVariants(product.variants).map((variant) => toVariantResponse(variant, product))
    : null;
  const range = variantPriceRange(variants ?? [], product.salePrice);
  const skinTypes = (product.skinTypes ?? []).map((skinType) => skinType.name);
  const [level1, level2, level3, level4] = categoryChain;

  return {
    _id: product.code,
    name: product.name,
    product_name_vn: product.name,
    product_name_en: product.nameEn,
    slug: product.slug,
    sku: product.sku,
    brand: product.brand?.name ?? null,
    sale_price: product.salePrice,
    original_price: hasDiscount ? product.originalPrice : null,
    discount_percent: discountPercent(product.salePrice, product.originalPrice),
    // Biến thể trang chi tiết chọn sẵn = biến thể làm nguồn giá cấp sản phẩm (bán được và còn hàng trước, `priceSourceOf`):
    // giá thẻ (`sale_price`, cột đã đồng bộ theo cùng quy tắc) là giá của biến thể này.
    default_variant_id: product.variants ? (priceSourceOf(product.variants)?.id ?? null) : null,
    price_min: range.min,
    price_max: range.max,
    image_url: images[0] ?? null,
    images,
    category: level2 ?? level1,
    subcategory: level3,
    categories: categoryChain,
    category_slugs: categorySlugs,
    category_level_1: level1,
    category_level_2: level2,
    category_level_3: level3,
    category_level_4: level4,
    product_type: level4,
    benefits: product.benefits,
    description: product.description,
    shortDescription: product.shortDescription,
    ingredients: product.ingredients,
    usage_instructions: product.usageInstructions,
    usageInstructions: product.usageInstructions,
    skin_type: skinTypes.length > 0 ? skinTypes.join(', ') : null,
    volume: product.volume,
    variant_label: product.variantLabel ?? null,
    origin: product.origin,
    rating: product.ratingAvg,
    review_count: product.reviewCount,
    stock: product.stockQuantity,
    soldCount: product.soldCount,
    isActive: product.isActive,
    // Cột `select: false`, chỉ được nạp ở API chi tiết (xem `ProductRepository`); danh sách không có khoá này.
    ...(product.descriptionHtml !== undefined ? { descriptionHtml: product.descriptionHtml } : {}),
    // Có khi quan hệ được nạp; API danh sách bỏ mảng này (withoutVariants) để phản hồi gọn.
    ...(variants ? { variants } : {}),
  };
};
