import { OrderResponseDto } from '@common/interfaces/gateway/order/order.dto';
import { ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { OrderEvent } from '@common/interfaces/queue/events.interface';
import { OrderInvoicePdfTcpRequest } from '@common/interfaces/tcp/contracts/pdf.contract';
import { PAYMENT_METHOD_LABELS } from '@common/constants/enum/order.enum';
import { Order } from '../entities/order.entity';
import { formatShippingAddress, VISIBLE_ORDER_STATUSES } from '../utils/order-state.util';

const iso = (date: Date | null | undefined): string | null => (date ? date.toISOString() : null);

/**
 * Đơn hàng trả cho frontend; tên trường theo `smart-cosmetics-frontend/src/services/orderService.ts` và `types/staff.ts`.
 * `_id` là mã đơn để frontend gửi lại trong đường dẫn (mục 4.5 của thiết kế).
 * @param withHistory chỉ API chi tiết mới kèm lịch sử trạng thái (đơn phải được nạp kèm `statusHistory`)
 */
export const toOrderDto = (order: Order, withHistory = false): OrderResponseDto => ({
  _id: order.orderCode,
  id: order.orderCode,
  orderCode: order.orderCode,
  user: { _id: order.customerCode, name: order.customerName, email: order.customerEmail, role: 'customer' },
  items: (order.items ?? []).map((item) => ({
    productId: item.productCode,
    productNameSnapshot: item.nameSnapshot,
    imageSnapshot: item.imageSnapshot,
    quantity: item.quantity,
    priceSnapshot: item.unitPrice,
    originalPriceSnapshot: item.originalUnitPrice,
    lineTotal: item.lineTotal,
  })),
  shippingAddress: {
    fullName: order.shipFullName,
    phone: order.shipPhone,
    province: order.shipProvince,
    district: order.shipDistrict,
    ward: order.shipWard,
    addressLine: order.shipAddressLine,
  },
  note: order.note ?? '',
  voucherCode: order.voucherCode ?? '',
  subtotal: order.subtotal,
  discount: order.itemDiscount + order.voucherDiscount,
  itemDiscount: order.itemDiscount,
  voucherDiscount: order.voucherDiscount,
  shippingFee: order.shippingFee,
  totalAmount: order.totalAmount,
  paymentMethod: order.paymentMethod,
  paymentStatus: order.paymentStatus,
  orderStatus: order.orderStatus,
  paymentFailureReason: order.paymentFailureReason,
  refundRequired: order.refundRequired,
  invoiceUrl: order.invoiceFileUrl,
  handledBy: order.handledBy,
  paidAt: iso(order.paidAt),
  cancelledAt: iso(order.cancelledAt),
  cancelReason: order.cancelReason,
  createdAt: order.createdAt.toISOString(),
  updatedAt: order.updatedAt.toISOString(),
  ...(withHistory
    ? {
        // INITIALIZING và ABORTED là việc nội bộ của saga, không trả ra API (order.enum.ts).
        statusHistory: [...(order.statusHistory ?? [])]
          .filter((entry) => VISIBLE_ORDER_STATUSES.includes(entry.status))
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || Number(a.id) - Number(b.id))
          .map((entry) => ({
            status: entry.status,
            changedBy: entry.changedBy,
            reason: entry.reason,
            createdAt: entry.createdAt.toISOString(),
          })),
      }
    : {}),
});

/** Nội dung sự kiện Kafka của đơn (order-created, order-paid, order-confirmed, order-status-changed). */
export const toOrderEvent = (
  order: Order,
  extras: Pick<OrderEvent, 'invoiceFileUrl' | 'reason' | 'payment'> = {},
): OrderEvent => ({
  orderCode: order.orderCode,
  customerCode: order.customerCode,
  customerName: order.customerName,
  customerEmail: order.customerEmail,
  status: order.orderStatus,
  paymentMethod: order.paymentMethod,
  paymentStatus: order.paymentStatus,
  refundRequired: order.refundRequired === true,
  items: (order.items ?? []).map((item) => ({
    productCode: item.productCode,
    name: item.nameSnapshot,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
  })),
  subtotal: order.subtotal,
  discount: order.itemDiscount + order.voucherDiscount,
  shippingFee: order.shippingFee,
  totalAmount: order.totalAmount,
  voucherCode: order.voucherCode,
  shippingAddress: formatShippingAddress(order),
  createdAt: order.createdAt.toISOString(),
  ...extras,
});

/**
 * Dữ liệu gửi pdf-generator để dựng hoá đơn (contracts/pdf.contract.ts).
 * @param shop thông tin cửa hàng của cài đặt hiện tại (pdf-generator không giữ bản nào)
 */
export const toInvoiceRequest = (order: Order, shop: ShopSettingsDto['shop']): OrderInvoicePdfTcpRequest => ({
  shop: {
    name: shop.name,
    address: shop.address,
    hotline: shop.hotline,
    email: shop.email,
    websiteUrl: shop.websiteUrl,
  },
  orderCode: order.orderCode,
  createdAt: order.createdAt.toISOString(),
  customerName: order.customerName,
  customerEmail: order.customerEmail,
  shipping: { fullName: order.shipFullName, phone: order.shipPhone, address: formatShippingAddress(order) },
  items: (order.items ?? []).map((item) => ({
    name: item.nameSnapshot,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
  })),
  subtotal: order.subtotal,
  itemDiscount: order.itemDiscount,
  voucherDiscount: order.voucherDiscount,
  shippingFee: order.shippingFee,
  totalAmount: order.totalAmount,
  paymentMethod: PAYMENT_METHOD_LABELS[order.paymentMethod] ?? order.paymentMethod,
  paymentStatus: order.paymentStatus,
});
