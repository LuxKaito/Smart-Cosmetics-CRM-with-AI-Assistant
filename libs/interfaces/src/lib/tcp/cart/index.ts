import { CartDto } from '../../gateway/cart/cart.dto';

// Hợp đồng TCP giữa BFF và order cho giỏ hàng. `cart.merge` nằm ở contracts/order.contract.ts vì nhóm xác thực cũng gọi.

/**
 * Chủ giỏ. Khách đã đăng nhập: `customerCode`. Khách vãng lai: giá trị gốc của cookie `cart_token`
 * (order tự băm trước khi tra). Có `customerCode` thì `cartToken` bị bỏ qua.
 */
export interface CartOwnerTcp {
  customerCode?: string | null;
  cartToken?: string | null;
}

export interface CartGetTcpRequest {
  owner: CartOwnerTcp;
}

export interface CartAddItemTcpRequest {
  owner: CartOwnerTcp;
  productCode: string;
  /** Biến thể; bỏ trống được khi sản phẩm chỉ có một biến thể (thêm) hoặc để chỉ biến thể mặc định (sửa, xoá). */
  variantId?: string | null;
  quantity: number;
}

export type CartUpdateItemTcpRequest = CartAddItemTcpRequest;

export interface CartRemoveItemTcpRequest {
  owner: CartOwnerTcp;
  productCode: string;
  variantId?: string | null;
}

export type CartClearTcpRequest = CartGetTcpRequest;

export interface CartTcpResponse {
  cart: CartDto;
}
