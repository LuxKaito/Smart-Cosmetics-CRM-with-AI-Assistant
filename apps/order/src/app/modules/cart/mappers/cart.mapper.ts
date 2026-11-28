import { CartDto, CartItemResponseDto } from '@common/interfaces/gateway/cart/cart.dto';
import { ProductSnapshotTcpResponse } from '@common/interfaces/tcp/contracts/catalog.contract';
import { CartItem } from '../entities/cart-item.entity';
import { CART_STATUS, Cart } from '../entities/cart.entity';

/**
 * Một dòng giỏ trả cho frontend.
 * @param products thông tin hiện tại từ catalog; null khi catalog không trả lời, khi đó dùng số liệu đã chụp
 *   để khách vẫn xem được giỏ (tiền vẫn được tính lại từ catalog lúc thanh toán).
 */
const toCartItemDto = (
  item: CartItem,
  products: Map<string, ProductSnapshotTcpResponse> | null,
): CartItemResponseDto => {
  const product = products?.get(item.productCode);
  // Có kết quả từ catalog mà không thấy mã này nghĩa là sản phẩm đã bị gỡ.
  const removed = products !== null && !product;
  const isActive = product ? product.isActive : !removed;
  const price = product?.salePrice ?? item.priceSnapshot;
  const image = product?.imageUrl ?? item.imageSnapshot;
  // Không hỏi được catalog thì tạm coi tồn kho bằng số đang có trong giỏ, để giao diện không báo hết hàng oan.
  const stock = product ? (product.isActive ? product.stockQuantity : 0) : removed ? 0 : item.quantity;

  return {
    productId: {
      _id: item.productCode,
      name: product?.name ?? item.nameSnapshot,
      brand: product?.brand ?? null,
      price,
      sale_price: price,
      original_price: product?.originalPrice ?? null,
      images: image ? [image] : [],
      image_url: image,
      stock,
      isActive,
    },
    quantity: item.quantity,
    priceSnapshot: price,
    productNameSnapshot: product?.name ?? item.nameSnapshot,
    imageSnapshot: image,
    selectedVariant: null,
  };
};

/** Giỏ trả cho frontend; khách chưa có giỏ thì trả giỏ rỗng. Không bao giờ trả băm của cart_token. */
export const toCartDto = (cart: Cart | null, products: Map<string, ProductSnapshotTcpResponse> | null): CartDto => {
  if (!cart) return { _id: null, status: CART_STATUS.ACTIVE, expiresAt: null, items: [] };
  return {
    _id: cart.id,
    status: cart.status,
    expiresAt: cart.expiresAt ? cart.expiresAt.toISOString() : null,
    items: (cart.items ?? []).map((item) => toCartItemDto(item, products)),
  };
};
