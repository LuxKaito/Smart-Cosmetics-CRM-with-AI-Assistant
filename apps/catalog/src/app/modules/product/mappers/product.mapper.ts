import { ProductResponseDto, ProductVariantResponseDto } from '@common/interfaces/gateway/product/product.dto';
import { ProductVariant } from '../entities/product-variant.entity';
import { Product } from '../entities/product.entity';

const discountPercent = (salePrice: number, originalPrice: number | null): number => {
  if (!originalPrice || originalPrice <= salePrice) return 0;
  return Math.round(((originalPrice - salePrice) / originalPrice) * 100);
};

/** Dữ liệu nguồn ghép các lựa chọn (màu, dung tích…) thành tên biến thể bằng dấu này. */
const VARIANT_OPTION_SEPARATOR = ' / ';

const byId = (a: { id: string }, b: { id: string }) =>
  BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0;

/**
 * Biến thể -> DTO theo tên trường frontend đọc. Biến thể không có giá riêng thì lấy giá của sản phẩm.
 * `available` và `inventory_quantity` là số của riêng biến thể trong dữ liệu đã nạp; hệ thống giữ tồn kho theo sản phẩm
 * (mục 7.4 của tài liệu thiết kế) nên các số này chỉ để hiển thị.
 */
export const toVariantResponse = (variant: ProductVariant, product: Product): ProductVariantResponseDto => {
  const [option1, option2, option3] = variant.title.split(VARIANT_OPTION_SEPARATOR).map((option) => option.trim());
  const salePrice = variant.salePrice ?? product.salePrice;
  const originalPrice = variant.salePrice === null ? product.originalPrice : variant.originalPrice;

  return {
    product_id: product.code,
    variant_id: variant.id,
    variant_title: variant.title,
    option1: option1 || null,
    option2: option2 || null,
    option3: option3 || null,
    sale_price: salePrice,
    original_price: originalPrice !== null && originalPrice > salePrice ? originalPrice : null,
    available: variant.stockQuantity > 0,
    inventory_quantity: variant.stockQuantity,
    sku: variant.sku,
    image_url: variant.imageUrl,
  };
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
    origin: product.origin,
    rating: product.ratingAvg,
    review_count: product.reviewCount,
    stock: product.stockQuantity,
    soldCount: product.soldCount,
    isActive: product.isActive,
    // Cột `select: false`, chỉ được nạp ở API chi tiết (xem `ProductRepository`); danh sách không có khoá này.
    ...(product.descriptionHtml !== undefined ? { descriptionHtml: product.descriptionHtml } : {}),
    // Quan hệ chỉ được nạp ở API chi tiết; API danh sách không trả trường này để phản hồi gọn.
    ...(product.variants
      ? { variants: [...product.variants].sort(byId).map((variant) => toVariantResponse(variant, product)) }
      : {}),
  };
};
