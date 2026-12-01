// Hợp đồng TCP mà order cung cấp cho dịch vụ khác.
import { OrderEvent } from '../../queue/events.interface';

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

/** order.get_sync_page: phân trang theo khoá (orders.id), ổn định khi có đơn mới giữa chừng. */
export interface OrderSyncPageTcpRequest {
  /** orders.id của đơn cuối trang trước; bỏ trống ở trang đầu. */
  afterId?: string | null;
  /** Mặc định 200, tối đa 500. */
  limit?: number;
}

export interface OrderSyncPageTcpResponse {
  /**
   * Mọi đơn khách và nhân viên nhìn thấy (VISIBLE_ORDER_STATUSES, không có trạng thái nội bộ của saga), ở đúng dạng
   * sự kiện đơn hàng (cùng bộ dựng toOrderEvent với lúc phát Kafka), kèm dòng hàng.
   */
  items: OrderEvent[];
  /** Truyền lại làm afterId để lấy trang kế; null khi đã hết. */
  nextAfterId: string | null;
}
