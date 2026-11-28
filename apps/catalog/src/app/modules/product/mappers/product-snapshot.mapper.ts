import { LowStockProductTcpResponse } from '@common/interfaces/tcp/contracts/catalog.contract';
import { CatalogProductSnapshotTcpResponse } from '@common/interfaces/tcp/product';
import { Product } from '../entities/product.entity';

/** Ảnh đại diện: ảnh được đánh dấu chính, nếu không có thì ảnh đứng đầu theo thứ tự. */
export const primaryImageUrl = (product: Product): string | null => {
  const [first] = [...(product.images ?? [])].sort(
    (a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.sortOrder - b.sortOrder,
  );
  return first?.url ?? null;
};

/**
 * Thông tin hiện tại của sản phẩm cho dịch vụ order (giỏ hàng, đặt hàng). `stockQuantity` là số CÒN BÁN ĐƯỢC:
 * cột `stock_quantity` đã trừ phần đang giữ cho các đơn chưa giao (xem StockService).
 */
export const toProductSnapshot = (product: Product): CatalogProductSnapshotTcpResponse => ({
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
});

export const toLowStockProduct = (product: Product): LowStockProductTcpResponse => ({
  productId: product.code,
  name: product.name,
  image: primaryImageUrl(product),
  stock: product.stockQuantity,
  soldCount: product.soldCount,
});
