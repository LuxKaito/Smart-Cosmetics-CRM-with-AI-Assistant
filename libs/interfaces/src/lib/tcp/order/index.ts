import { ORDER_STATUS, PAYMENT_METHOD } from '@common/constants/enum/order.enum';
import { CheckoutSummaryResponseDto } from '../../gateway/checkout/checkout.dto';
import {
  CreateOrderResponseDto,
  MarkRefundedDto,
  MyOrdersResponseDto,
  OrderDetailResponseDto,
  ShippingAddressDto,
  StaffOrderDetailResponseDto,
  StaffOrderListQueryDto,
  StaffOrderListResponseDto,
  StaffOrderStatsDto,
} from '../../gateway/order/order.dto';

// Hợp đồng TCP giữa BFF và order cho tóm tắt thanh toán và đơn hàng.
// Các thông điệp mà dịch vụ khác gọi (cart.merge, order.get_by_customer) có kiểu yêu cầu ở contracts/order.contract.ts.

export interface CheckoutSummaryTcpRequest {
  customerCode: string;
  province?: string;
  voucherCode?: string;
}
export type CheckoutSummaryTcpResponse = CheckoutSummaryResponseDto;

/** order.create. Tên và email lấy từ người dùng đã xác thực ở BFF, được chụp lại vào đơn. */
export interface OrderCreateTcpRequest {
  customerCode: string;
  customerName: string;
  customerEmail: string | null;
  shippingAddress: ShippingAddressDto;
  paymentMethod: PAYMENT_METHOD;
  note?: string;
  voucherCode?: string;
  /**
   * Tổng tiền khách vừa thấy ở tóm tắt thanh toán. Có mà khác tổng máy chủ tính lại thì 409 PRICE_CHANGED kèm tóm tắt
   * mới (`details.summary`), trước khi giữ hàng. Bỏ trống: không so (client cũ).
   */
  expectedTotal?: number;
}
export type OrderCreateTcpResponse = CreateOrderResponseDto;

export interface OrderMyListTcpRequest {
  customerCode: string;
}
export type OrderListTcpResponse = MyOrdersResponseDto;

/** order.get_by_customer trả cùng dạng `{ orders }`. */
export type GetOrdersByCustomerTcpResponse = MyOrdersResponseDto;

export interface OrderGetOneTcpRequest {
  customerCode: string;
  orderCode: string;
}
export type OrderDetailTcpResponse = OrderDetailResponseDto;

export interface OrderCancelByCustomerTcpRequest {
  customerCode: string;
  orderCode: string;
  reason?: string;
}

export type StaffOrderListTcpRequest = StaffOrderListQueryDto;
export type StaffOrderListTcpResponse = StaffOrderListResponseDto;

/** Mã đơn. */
export type StaffOrderGetOneTcpRequest = string;

export interface StaffOrderConfirmTcpRequest {
  orderCode: string;
  /** users.id của nhân viên thao tác. */
  staffId: string;
}

export interface StaffOrderUpdateStatusTcpRequest extends StaffOrderConfirmTcpRequest {
  orderStatus: ORDER_STATUS;
}

export interface StaffOrderCancelTcpRequest extends StaffOrderConfirmTcpRequest {
  reason: string;
  /** true với đường "từ chối": chỉ áp dụng cho đơn đang chờ xác nhận. */
  rejectOnly?: boolean;
}

/** `order.staff.mark_refunded`: trả chi tiết đơn của nhân viên sau khi ghi. */
export interface StaffOrderMarkRefundedTcpRequest extends StaffOrderConfirmTcpRequest, MarkRefundedDto {
  /** Email của nhân viên thao tác: lưu vào orders.refunded_by. */
  staffEmail: string;
}

/** Chi tiết đơn của nhân viên kèm thông tin hoàn tiền (`order.staff.get_one` chuyển sang kiểu này cùng Đợt 2). */
export type StaffOrderDetailTcpResponse = StaffOrderDetailResponseDto;

export interface OrderStatusCountsTcpRequest {
  dateFrom?: string;
  dateTo?: string;
}
export type OrderStatusCountsTcpResponse = StaffOrderStatsDto;

export interface HasPurchasedProductTcpRequest {
  customerCode: string;
  productCode: string;
}
export interface HasPurchasedProductTcpResponse {
  purchased: boolean;
  /** Mã đơn đã giao gần nhất chứa sản phẩm; null khi chưa mua. */
  orderCode: string | null;
}
