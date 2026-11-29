import { ProductUpsertedEvent } from '@common/interfaces/queue/events.interface';
import { Product } from '../entities/product.entity';
import { isSellableVariant, sortVariants, variantPricing } from '../utils/product-variant.util';
import { primaryImageUrl } from './product-snapshot.mapper';

/**
 * Sản phẩm -> nội dung sự kiện `product-upserted` (ai-bridge dùng để cập nhật bảng products của chatbot).
 * Gửi đủ mọi trường ở mỗi lần phát, nên bên nhận chỉ cần ghi đè theo mã và nhận lặp không gây sai.
 *
 * @param categoryChain tên các cấp danh mục của sản phẩm, từ cấp 1
 */
export const toProductUpsertedEvent = (product: Product, categoryChain: string[]): ProductUpsertedEvent => {
  const skinTypes = (product.skinTypes ?? []).map((skinType) => skinType.name);

  return {
    code: product.code,
    slug: product.slug,
    name: product.name,
    nameEn: product.nameEn,
    brand: product.brand?.name ?? null,
    origin: product.origin,
    categoryGroup: categoryChain[1] ?? categoryChain[0] ?? null,
    category: categoryChain[categoryChain.length - 1] ?? null,
    categoryLevels: categoryChain.slice(0, 4),
    skinType: skinTypes.length > 0 ? skinTypes.join(', ') : null,
    salePrice: product.salePrice,
    originalPrice: product.originalPrice,
    stockQuantity: product.stockQuantity,
    soldCount: product.soldCount,
    isActive: product.isActive,
    imageUrl: primaryImageUrl(product),
    description: product.description,
    usageInstructions: product.usageInstructions,
    benefits: product.benefits,
    shortDescription: product.shortDescription,
    variants: sortVariants(product.variants).map((variant) => {
      const pricing = variantPricing(variant, product);
      return {
        variantId: String(variant.id),
        title: variant.title,
        sku: variant.sku,
        salePrice: pricing.salePrice,
        originalPrice: pricing.originalPrice,
        stockQuantity: variant.stockQuantity,
        // Biến thể không bán (hàng tặng, tester) không bao giờ "còn bán", dù cột tồn kho còn số.
        available:
          variant.stockQuantity > 0 &&
          isSellableVariant({ salePrice: pricing.salePrice, isSellable: variant.isSellable }),
      };
    }),
  };
};
