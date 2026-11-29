import { FavoriteProductDto } from '@common/interfaces/gateway/user/user.dto';
import { ProductSnapshotTcpResponse } from '@common/interfaces/tcp/contracts/catalog.contract';

/** Phần trăm giảm so với giá gốc, làm tròn; 0 khi không có giá gốc hoặc giá gốc không cao hơn giá bán. */
export const discountPercent = (salePrice: number, originalPrice: number | null): number => {
  if (!originalPrice || originalPrice <= salePrice) return 0;
  return Math.round(((originalPrice - salePrice) / originalPrice) * 100);
};

/** Thông tin sản phẩm của catalog → thẻ sản phẩm mà trang yêu thích của frontend đọc (`_id` là mã SP). */
export const toFavoriteProduct = (product: ProductSnapshotTcpResponse): FavoriteProductDto => ({
  _id: product.code,
  code: product.code,
  slug: product.slug ?? null,
  name: product.name,
  product_name_vn: product.name,
  brand: product.brand,
  image_url: product.imageUrl,
  sale_price: product.salePrice,
  original_price: product.originalPrice,
  discount_percent: discountPercent(product.salePrice, product.originalPrice),
  stock: product.stockQuantity,
  isActive: product.isActive,
});

/**
 * Ghép danh sách mã đã lưu với thông tin từ catalog, giữ thứ tự "mới lưu đứng trước". Mã mà catalog không còn
 * (sản phẩm bị xoá) thì bỏ khỏi `items` nhưng vẫn nằm trong `savedProductIds` để người dùng tự gỡ.
 */
export const orderFavorites = (
  savedProductIds: string[],
  products: ProductSnapshotTcpResponse[],
): FavoriteProductDto[] => {
  const byCode = new Map(products.map((product) => [product.code, product]));
  return savedProductIds.flatMap((code) => {
    const product = byCode.get(code);
    return product ? [toFavoriteProduct(product)] : [];
  });
};
