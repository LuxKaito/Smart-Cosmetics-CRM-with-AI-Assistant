import { ProductUpsertedEvent } from '@common/interfaces/queue/events.interface';
import { Product } from '../entities/product.entity';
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
  };
};
