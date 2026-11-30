import { render } from 'ejs';
import { PAYMENT_METHOD, PAYMENT_METHOD_LABELS, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { variantCaption } from '@common/constants/variant-label.constant';
import { OrderInvoicePdfTcpRequest } from '@common/interfaces/tcp/pdf';
import { InvoiceShopInfo } from '@common/interfaces/tcp/settings';

export interface InvoiceItemView {
  index: number;
  name: string;
  /** "Dung tích: 50ml" (nhãn lúc đặt; đơn cũ: "Phân loại: 50ml"); rỗng với đơn cũ không mang biến thể. */
  variant: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
}

/** Dữ liệu đã định dạng sẵn cho template; template chỉ in, không tính toán. */
export interface InvoiceViewModel {
  /** Thông tin cửa hàng in ở đầu hoá đơn; trường trống thì template bỏ dòng đó. */
  shop: InvoiceShopInfo;
  orderCode: string;
  createdAt: string;
  customerName: string;
  customerEmail: string;
  shipping: { fullName: string; phone: string; address: string };
  items: InvoiceItemView[];
  totalQuantity: number;
  summary: { label: string; value: string }[];
  totalAmount: string;
  paymentMethod: string;
  paymentStatus: string;
  isPaid: boolean;
  /** Mã thanh toán (LB…) của đơn chuyển khoản; rỗng thì template bỏ dòng. */
  paymentCode: string;
  /** Mã tham chiếu ngân hàng của các khoản đã nhận, nối bằng dấu phẩy; rỗng thì template bỏ dòng. */
  bankReferences: string;
}

const PAYMENT_STATUS_LABELS: Record<PAYMENT_STATUS, string> = {
  [PAYMENT_STATUS.UNPAID]: 'Chưa thanh toán',
  [PAYMENT_STATUS.PENDING]: 'Chờ thanh toán',
  [PAYMENT_STATUS.PAID]: 'Đã thanh toán',
  [PAYMENT_STATUS.FAILED]: 'Thanh toán thất bại',
  [PAYMENT_STATUS.CANCELLED]: 'Đã huỷ',
};

/** Trên hoá đơn, COD ghi đầy đủ cho khách dễ hiểu; các phương thức khác dùng tên chung của hệ thống. */
const paymentMethodLabel = (method: string): string => {
  if (method === PAYMENT_METHOD.COD) return 'Thanh toán khi nhận hàng (COD)';
  return PAYMENT_METHOD_LABELS[method as PAYMENT_METHOD] ?? method;
};

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const pad = (value: number): string => String(value).padStart(2, '0');

/** 245000 -> "245.000 ₫". Tự ghép chuỗi thay vì Intl để kết quả không phụ thuộc bộ dữ liệu ngôn ngữ của Node trong container. */
export const formatVnd = (amount: number): string => {
  const rounded = Math.round(Number(amount) || 0);
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${rounded < 0 ? '-' : ''}${digits} ₫`;
};

/** Chuỗi ISO -> "dd/MM/yyyy HH:mm" theo giờ Việt Nam (UTC+7, không có giờ mùa hè), không phụ thuộc múi giờ máy chủ. */
export const formatDateTime = (iso: string): string => {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return '';
  const local = new Date(time + VIETNAM_OFFSET_MS);
  const date = `${pad(local.getUTCDate())}/${pad(local.getUTCMonth() + 1)}/${local.getUTCFullYear()}`;
  return `${date} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
};

const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/** @returns tên các trường thiếu hoặc sai; mảng rỗng là hợp lệ */
export const validateInvoiceRequest = (request: OrderInvoicePdfTcpRequest): string[] => {
  const errors: string[] = [];
  if (!request || typeof request !== 'object') return ['request'];
  if (!request.shop || typeof request.shop !== 'object' || !isText(request.shop.name)) errors.push('shop');
  if (!isText(request.orderCode)) errors.push('orderCode');
  if (!isText(request.createdAt) || Number.isNaN(new Date(request.createdAt).getTime())) errors.push('createdAt');
  if (!isText(request.customerName)) errors.push('customerName');
  if (!request.shipping || !isText(request.shipping.fullName) || !isText(request.shipping.address))
    errors.push('shipping');
  (['subtotal', 'itemDiscount', 'voucherDiscount', 'shippingFee', 'totalAmount'] as const).forEach((field) => {
    if (!isAmount(request[field])) errors.push(field);
  });

  if (!Array.isArray(request.items) || request.items.length === 0) {
    errors.push('items');
  } else {
    request.items.forEach((item, index) => {
      if (!isText(item?.name)) errors.push(`items[${index}].name`);
      if (!Number.isInteger(item?.quantity) || item.quantity <= 0) errors.push(`items[${index}].quantity`);
      if (!isAmount(item?.unitPrice)) errors.push(`items[${index}].unitPrice`);
      if (!isAmount(item?.lineTotal)) errors.push(`items[${index}].lineTotal`);
    });
  }
  return errors;
};

/** Chuỗi của cửa hàng; thiếu hoặc sai kiểu thì rỗng để template bỏ dòng đó, không in chữ "undefined". */
const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export const buildInvoiceViewModel = (request: OrderInvoicePdfTcpRequest): InvoiceViewModel => {
  const summary = [{ label: 'Tạm tính', value: formatVnd(request.subtotal) }];
  if (request.itemDiscount > 0) summary.push({ label: 'Giảm giá sản phẩm', value: formatVnd(-request.itemDiscount) });
  if (request.voucherDiscount > 0)
    summary.push({ label: 'Giảm giá voucher', value: formatVnd(-request.voucherDiscount) });
  summary.push({
    label: 'Phí vận chuyển',
    value: request.shippingFee > 0 ? formatVnd(request.shippingFee) : 'Miễn phí',
  });

  return {
    shop: {
      name: textOf(request.shop?.name),
      address: textOf(request.shop?.address),
      hotline: textOf(request.shop?.hotline),
      email: textOf(request.shop?.email),
      websiteUrl: textOf(request.shop?.websiteUrl),
    },
    orderCode: request.orderCode,
    createdAt: formatDateTime(request.createdAt),
    customerName: request.customerName,
    customerEmail: request.customerEmail ?? '',
    shipping: {
      fullName: request.shipping.fullName,
      phone: request.shipping.phone ?? '',
      address: request.shipping.address,
    },
    items: request.items.map((item, index) => ({
      index: index + 1,
      name: item.name,
      variant: item.variantTitle?.trim() ? variantCaption(item.variantTitle.trim(), item.variantLabel) : '',
      quantity: item.quantity,
      unitPrice: formatVnd(item.unitPrice),
      lineTotal: formatVnd(item.lineTotal),
    })),
    totalQuantity: request.items.reduce((sum, item) => sum + item.quantity, 0),
    summary,
    totalAmount: formatVnd(request.totalAmount),
    paymentMethod: paymentMethodLabel(request.paymentMethod),
    paymentStatus: PAYMENT_STATUS_LABELS[request.paymentStatus as PAYMENT_STATUS] ?? request.paymentStatus,
    isPaid: request.paymentStatus === PAYMENT_STATUS.PAID,
    paymentCode: textOf(request.paymentCode),
    bankReferences: (Array.isArray(request.bankReferences) ? request.bankReferences : [])
      .map(textOf)
      .filter(Boolean)
      .join(', '),
  };
};

/**
 * Dựng HTML hoá đơn từ nội dung template EJS. Hàm thuần: nhận chuỗi template thay vì tự đọc tệp,
 * nên chạy giống nhau trong test và trong bản đã đóng gói.
 * Template dùng `<%= %>` cho mọi dữ liệu, tức là EJS mã hoá ký tự HTML của tên khách, địa chỉ, tên sản phẩm.
 */
export const renderInvoiceHtml = (template: string, request: OrderInvoicePdfTcpRequest): string =>
  render(template, buildInvoiceViewModel(request), { async: false });
