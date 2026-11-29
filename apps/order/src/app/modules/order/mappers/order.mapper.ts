import {
  OrderPaymentDto,
  OrderResponseDto,
  StaffOrderPaymentDto,
  StaffOrderResponseDto,
} from '@common/interfaces/gateway/order/order.dto';
import { ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { OrderEvent } from '@common/interfaces/queue/events.interface';
import { OrderInvoicePdfTcpRequest } from '@common/interfaces/tcp/contracts/pdf.contract';
import { PAYMENT_METHOD, PAYMENT_METHOD_LABELS } from '@common/constants/enum/order.enum';
import { BankTransfer } from '../../payment/entities/bank-transfer.entity';
import { Payment } from '../../payment/entities/payment.entity';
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
    // Đơn đặt trước khi bán theo biến thể không có hai cột này: null.
    variant_id: item.variantId ?? null,
    variant_title: item.variantTitle ?? null,
    variant_label: item.variantLabel ?? null,
    productNameSnapshot: item.nameSnapshot,
    imageSnapshot: item.imageSnapshot,
    quantity: item.quantity,
    priceSnapshot: item.unitPrice,
    originalPriceSnapshot: item.originalUnitPrice,
    lineTotal: item.lineTotal,
    flash_sale: !!item.flashSaleItemId,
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
  refundedAt: iso(order.refundedAt),
  refundReference: order.refundReference ?? null,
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

/** Các khoản tiền đã ghi vào thanh toán, theo giờ giao dịch (khoản thiếu trước, khoản bù sau). */
const sortTransfers = (transfers: BankTransfer[]): BankTransfer[] =>
  [...transfers].sort(
    (a, b) =>
      (a.transactionDate ?? a.createdAt).getTime() - (b.transactionDate ?? b.createdAt).getTime() ||
      Number(a.id) - Number(b.id),
  );

/** Mã thanh toán LB… chỉ có nghĩa với đơn chuyển khoản; đơn COD cũng có dòng payments nhưng không ai chuyển theo mã. */
const transferContentOf = (payment: Payment): string | null =>
  payment.method === PAYMENT_METHOD.SEPAY ? payment.transferContent : null;

/**
 * Khối thanh toán ở chi tiết đơn của KHÁCH: liệt kê từng trường được xem (không có id SePay, ghi chú nội bộ),
 * không dựng từ khối của nhân viên rồi xoá bớt.
 */
export const toOrderPaymentDto = (payment: Payment, transfers: BankTransfer[]): OrderPaymentDto => ({
  transferContent: transferContentOf(payment),
  paidAmount: payment.paidAmount,
  remaining: Math.max(payment.amount - payment.paidAmount, 0),
  transfers: sortTransfers(transfers).map((transfer) => ({
    referenceCode: transfer.referenceCode,
    amount: transfer.transferAmount,
    transactionDate: iso(transfer.transactionDate),
  })),
});

/** Khối thanh toán ở chi tiết đơn của nhân viên. */
export const toStaffOrderPaymentDto = (payment: Payment, transfers: BankTransfer[]): StaffOrderPaymentDto => ({
  method: payment.method,
  status: payment.status,
  transferContent: transferContentOf(payment),
  amount: payment.amount,
  paidAmount: payment.paidAmount,
  remaining: Math.max(payment.amount - payment.paidAmount, 0),
  dueAt: iso(payment.dueAt),
  transfers: sortTransfers(transfers).map((transfer) => ({
    sepayId: transfer.sepayId,
    referenceCode: transfer.referenceCode,
    gateway: transfer.gateway,
    amount: transfer.transferAmount,
    transactionDate: iso(transfer.transactionDate),
    status: transfer.status,
    issue: transfer.issue,
  })),
});

/**
 * Đơn trên màn hình nhân viên: thêm người hoàn, ghi chú hoàn tiền, và khối thanh toán khi đã nạp (API chi tiết).
 * @param payment undefined: không trả khối thanh toán (danh sách, kết quả thao tác); null: đơn không có bản ghi thanh toán
 */
export const toStaffOrderDto = (
  order: Order,
  withHistory = false,
  payment?: { payment: Payment | null; transfers: BankTransfer[] },
): StaffOrderResponseDto => ({
  ...toOrderDto(order, withHistory),
  refundedBy: order.refundedBy ?? null,
  refundNote: order.refundNote ?? null,
  ...(payment ? { payment: payment.payment ? toStaffOrderPaymentDto(payment.payment, payment.transfers) : null } : {}),
});

/** Biên nhận chuyển khoản cho thư "đã nhận thanh toán" và hoá đơn: mã thanh toán và các mã tham chiếu ngân hàng. */
export const toPaymentReceipt = (
  payment: Payment | null,
  transfers: BankTransfer[],
): { transferContent: string; bankReferences: string[] } | null => {
  const transferContent = payment ? transferContentOf(payment) : null;
  if (!transferContent) return null;
  const bankReferences = sortTransfers(transfers)
    .map((transfer) => transfer.referenceCode?.trim())
    .filter((reference): reference is string => Boolean(reference));
  return { transferContent, bankReferences: [...new Set(bankReferences)] };
};

/** Nội dung sự kiện Kafka của đơn (order-created, order-paid, order-confirmed, order-status-changed). */
export const toOrderEvent = (
  order: Order,
  extras: Pick<OrderEvent, 'invoiceFileUrl' | 'reason' | 'payment' | 'paymentReceipt'> = {},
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
    ...(item.variantId
      ? { variantId: item.variantId, variantTitle: item.variantTitle ?? null, variantLabel: item.variantLabel ?? null }
      : {}),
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
  updatedAt: order.updatedAt?.toISOString(),
  refundedAt: iso(order.refundedAt),
  ...extras,
});

/**
 * Dữ liệu gửi pdf-generator để dựng hoá đơn (contracts/pdf.contract.ts).
 * @param shop thông tin cửa hàng của cài đặt hiện tại (pdf-generator không giữ bản nào)
 * @param receipt mã thanh toán và mã tham chiếu ngân hàng (đơn SePay); null với COD
 */
export const toInvoiceRequest = (
  order: Order,
  shop: ShopSettingsDto['shop'],
  receipt: { transferContent: string; bankReferences: string[] } | null = null,
): OrderInvoicePdfTcpRequest => ({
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
    variantTitle: item.variantTitle ?? null,
    variantLabel: item.variantLabel ?? null,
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
  paymentCode: receipt?.transferContent ?? null,
  bankReferences: receipt?.bankReferences ?? [],
});
