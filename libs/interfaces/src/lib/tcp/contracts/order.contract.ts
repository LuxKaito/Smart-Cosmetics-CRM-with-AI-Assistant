// Hợp đồng TCP mà order cung cấp cho dịch vụ khác.

/** cart.merge: gọi khi khách đăng nhập và trình duyệt đang có cookie cart_token. */
export interface MergeCartTcpRequest {
  customerCode: string;
  /** Giá trị gốc của cookie cart_token (order tự băm trước khi tra). */
  cartToken: string;
}

export interface MergeCartTcpResponse {
  merged: boolean;
}

/** order.get_by_customer. */
export interface GetOrdersByCustomerTcpRequest {
  customerCode: string;
}
