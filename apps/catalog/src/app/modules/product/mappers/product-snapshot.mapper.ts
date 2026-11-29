import { VariantSnapshot } from '@common/interfaces/tcp/contracts/catalog.contract';
import { CatalogProductSnapshotTcpResponse } from '@common/interfaces/tcp/product';
import { FlashEntry, toFlashSnapshot } from '../../flash-sale/mappers/flash-sale.mapper';
import { Product } from '../entities/product.entity';
import {
  defaultVariantOf,
  isSellableVariant,
  priceSourceOf,
  sortVariants,
  variantPricing,
} from '../utils/product-variant.util';

/** Ảnh đại diện: ảnh được đánh dấu chính, nếu không có thì ảnh đứng đầu theo thứ tự. */
export const primaryImageUrl = (product: Product): string | null => {
  const [first] = [...(product.images ?? [])].sort(
    (a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder,
  );
  return first?.url ?? null;
};

/**
 * Thông tin hiện tại của sản phẩm cho dịch vụ order (giỏ hàng, đặt hàng). `stockQuantity` là số CÒN BÁN ĐƯỢC:
 * cột `stock_quantity` đã trừ phần đang giữ cho các đơn chưa giao (xem StockService), bằng tổng các biến thể.
 *
 * Giá, tồn kho, flash của từng biến thể nằm ở `variants` (order tính tiền theo biến thể). Dòng flash đang chạy của sản
 * phẩm (`flash`, tối đa một dòng vì các đợt của một sản phẩm không chồng giờ) gắn vào ĐÚNG biến thể của nó (dòng cũ chưa
 * gắn = biến thể mặc định), so với giá của biến thể đó; `flashSale` cấp sản phẩm chỉ có khi suất thuộc biến thể làm nguồn
 * giá (`priceSourceOf`). `isSellable` false: biến thể không bán (order từ chối VARIANT_INVALID).
 */
export const toProductSnapshot = (
  product: Product,
  flash: FlashEntry | null = null,
  now: Date = new Date(),
): CatalogProductSnapshotTcpResponse => {
  const sorted = sortVariants(product.variants);
  const defaultVariant = defaultVariantOf(sorted);
  const boundId = flash ? (flash.variantId ?? defaultVariant?.id ?? null) : null;
  const variants: VariantSnapshot[] = sorted.map((variant) => {
    const pricing = variantPricing(variant, product);
    return {
      variantId: String(variant.id),
      title: variant.title,
      sku: variant.sku,
      salePrice: pricing.salePrice,
      originalPrice: pricing.originalPrice,
      stockQuantity: variant.stockQuantity,
      isSellable: isSellableVariant({ salePrice: pricing.salePrice, isSellable: variant.isSellable }),
      imageUrl: variant.imageUrl,
      flashSale:
        boundId !== null && String(variant.id) === String(boundId)
          ? toFlashSnapshot(flash, pricing.salePrice, now)
          : null,
    };
  });
  const defaultSnapshot = variants[0] ?? null;
  // Flash cấp sản phẩm đi cùng giá cấp sản phẩm: của biến thể làm nguồn giá (bán được và còn hàng đầu tiên theo id,
  // `priceSourceOf`). `defaultVariantId` thì vẫn là biến thể id nhỏ nhất: order hiểu dòng giỏ cũ không mang biến thể
  // là biến thể đó, không được đổi theo tồn kho.
  const priceSource = priceSourceOf(sorted);
  const priceSnapshot = priceSource
    ? (variants.find((variant) => variant.variantId === String(priceSource.id)) ?? defaultSnapshot)
    : null;

  return {
    code: product.code,
    name: product.name,
    slug: product.slug,
    brand: product.brand?.name ?? null,
    imageUrl: primaryImageUrl(product),
    salePrice: product.salePrice,
    originalPrice:
      product.originalPrice !== null && product.originalPrice > product.salePrice ? product.originalPrice : null,
    stockQuantity: product.stockQuantity,
    isActive: product.isActive,
    variantLabel: product.variantLabel ?? null,
    // Không có biến thể (dữ liệu cũ): flash so với giá sản phẩm như trước.
    flashSale: priceSnapshot ? priceSnapshot.flashSale : toFlashSnapshot(flash, product.salePrice, now),
    defaultVariantId: defaultSnapshot?.variantId ?? null,
    variants,
  };
};
