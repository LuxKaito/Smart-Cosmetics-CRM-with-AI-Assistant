import { createHash } from 'crypto';
import { render } from 'ejs';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_METHOD_LABELS, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import {
  EmailVerificationRequestedEvent,
  OrderEvent,
  UserRegisteredEvent,
} from '@common/interfaces/queue/events.interface';

export type MailTemplateName =
  'verify-email' | 'welcome' | 'order-created' | 'order-paid' | 'order-confirmed' | 'order-status';

/** Một thư đã quyết định xong người nhận, tiêu đề, template và dữ liệu; chưa dựng HTML. */
export interface MailMessage {
  to: string;
  subject: string;
  template: MailTemplateName;
  data: Record<string, unknown>;
}

/** Thông tin chung của cửa hàng mà mọi template dùng. */
export interface MailContext {
  shopName: string;
  frontendUrl: string;
}

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const pad = (value: number): string => String(value).padStart(2, '0');

export const formatVnd = (amount: number): string => {
  const rounded = Math.round(Number(amount) || 0);
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${rounded < 0 ? '-' : ''}${digits} ₫`;
};

/** Chuỗi ISO -> "dd/MM/yyyy HH:mm" theo giờ Việt Nam, không phụ thuộc múi giờ của máy chủ. */
export const formatDateTime = (iso: string): string => {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return '';
  const local = new Date(time + VIETNAM_OFFSET_MS);
  const date = `${pad(local.getUTCDate())}/${pad(local.getUTCMonth() + 1)}/${local.getUTCFullYear()}`;
  return `${date} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
};

const paymentMethodLabel = (method: PAYMENT_METHOD): string =>
  method === PAYMENT_METHOD.COD ? 'Thanh toán khi nhận hàng (COD)' : (PAYMENT_METHOD_LABELS[method] ?? String(method));

const recipient = (email: string | null | undefined): string => (email ?? '').trim();

/** Phần đơn hàng dùng chung của mọi thư về đơn; tiền và ngày đã định dạng sẵn. */
const orderView = (event: OrderEvent) => ({
  code: event.orderCode,
  customerName: event.customerName,
  createdAt: formatDateTime(event.createdAt),
  paymentMethod: paymentMethodLabel(event.paymentMethod),
  items: (event.items ?? []).map((item) => ({
    name: item.name,
    quantity: item.quantity,
    unitPrice: formatVnd(item.unitPrice),
    lineTotal: formatVnd(item.lineTotal),
  })),
  subtotal: formatVnd(event.subtotal),
  // Chuỗi rỗng khi không giảm giá, để template ẩn dòng này.
  discount: event.discount > 0 ? formatVnd(-event.discount) : '',
  voucherCode: event.voucherCode ?? '',
  shippingFee: event.shippingFee > 0 ? formatVnd(event.shippingFee) : 'Miễn phí',
  totalAmount: formatVnd(event.totalAmount),
  shippingAddress: event.shippingAddress,
});

const verificationMail = (email: string, name: string, verifyUrl: string, isResend: boolean): MailMessage | null => {
  const to = recipient(email);
  if (!to || !verifyUrl) return null;
  return {
    to,
    subject: 'Xác thực email để kích hoạt tài khoản',
    template: 'verify-email',
    data: { name: name || to, verifyUrl, isResend },
  };
};

/**
 * user-registered: có liên kết xác thực thì gửi thư xác thực; tài khoản đã xác thực sẵn (đăng nhập Google) thì gửi thư chào mừng.
 * Tài khoản quản trị, nhân viên do quản trị tạo (không có mã khách, không cần xác thực) không nhận thư.
 */
export const buildUserRegisteredMail = (event: UserRegisteredEvent): MailMessage | null => {
  if (event.verifyUrl) return verificationMail(event.email, event.name, event.verifyUrl, false);
  const to = recipient(event.email);
  if (!to || !event.customerCode) return null;
  return { to, subject: 'Chào mừng bạn đến với cửa hàng', template: 'welcome', data: { name: event.name || to } };
};

/** email-verification-requested: khách bấm "gửi lại thư xác thực". */
export const buildEmailVerificationMail = (event: EmailVerificationRequestedEvent): MailMessage | null =>
  verificationMail(event.email, event.name, event.verifyUrl, true);

const orderMail = (
  event: OrderEvent,
  subject: string,
  template: MailTemplateName,
  extra: Record<string, unknown> = {},
): MailMessage | null => {
  const to = recipient(event.customerEmail);
  if (!to) return null;
  return { to, subject, template, data: { order: orderView(event), ...extra } };
};

/** order-created: thư "đã nhận đơn". Đơn chuyển khoản kèm thông tin thanh toán và hạn chuyển. */
export const buildOrderCreatedMail = (event: OrderEvent): MailMessage | null =>
  orderMail(event, `Đã nhận đơn hàng ${event.orderCode}`, 'order-created', {
    payment: event.payment
      ? {
          qrUrl: event.payment.qrUrl,
          transferContent: event.payment.transferContent,
          amount: formatVnd(event.payment.amount),
          dueAt: formatDateTime(event.payment.dueAt),
        }
      : null,
  });

/** order-paid: đã nhận đủ tiền chuyển khoản. */
export const buildOrderPaidMail = (event: OrderEvent): MailMessage | null =>
  orderMail(event, `Đã nhận thanh toán cho đơn hàng ${event.orderCode}`, 'order-paid');

/** order-confirmed: nhân viên đã xác nhận đơn; kèm đường dẫn hoá đơn PDF nếu có. */
export const buildOrderConfirmedMail = (event: OrderEvent): MailMessage | null =>
  orderMail(event, `Đơn hàng ${event.orderCode} đã được xác nhận`, 'order-confirmed', {
    invoiceUrl: event.invoiceFileUrl || '',
  });

/**
 * Trạng thái có thư riêng ở order-status-changed. Các trạng thái còn lại không gửi ở đây:
 * chờ thanh toán, chờ xác nhận, đã xác nhận đã có thư của order-created, order-paid, order-confirmed
 * (gửi nữa là trùng); INITIALIZING và ABORTED là trạng thái nội bộ của saga.
 */
const STATUS_MAILS: Partial<
  Record<ORDER_STATUS, { subject: (code: string) => string; message: (code: string) => string }>
> = {
  [ORDER_STATUS.SHIPPING]: {
    subject: (code) => `Đơn hàng ${code} đang được giao`,
    message: (code) => `Đơn hàng ${code} đã được bàn giao cho đơn vị vận chuyển và đang trên đường tới bạn.`,
  },
  [ORDER_STATUS.DELIVERED]: {
    subject: (code) => `Đơn hàng ${code} đã giao thành công`,
    message: (code) =>
      `Đơn hàng ${code} đã được giao thành công. Cảm ơn bạn đã mua hàng; bạn có thể đánh giá sản phẩm trong trang đơn hàng.`,
  },
  [ORDER_STATUS.CANCELLED]: {
    subject: (code) => `Đơn hàng ${code} đã bị huỷ`,
    message: (code) => `Đơn hàng ${code} đã bị huỷ.`,
  },
  [ORDER_STATUS.RETURNED]: {
    subject: (code) => `Đơn hàng ${code} đã được ghi nhận trả hàng`,
    message: (code) => `Chúng tôi đã ghi nhận việc trả hàng của đơn ${code}.`,
  },
};

/** order-status-changed: thư báo trạng thái cho đang giao, đã giao, đã huỷ, đã trả hàng. */
export const buildOrderStatusChangedMail = (event: OrderEvent): MailMessage | null => {
  const content = STATUS_MAILS[event.status];
  if (!content) return null;
  const isCancelled = event.status === ORDER_STATUS.CANCELLED;
  return orderMail(event, content.subject(event.orderCode), 'order-status', {
    message: content.message(event.orderCode),
    reason: isCancelled ? (event.reason ?? '') : '',
    refundNote: isCancelled && event.paymentStatus === PAYMENT_STATUS.PAID,
  });
};

/**
 * Khoá chống gửi trùng, đặt theo NGHĨA của sự kiện chứ không theo vị trí trong Kafka: tác vụ phát lại ban đêm của
 * bên phát tạo thông điệp mới (offset mới) với cùng nội dung, và vẫn phải bị nhận ra là trùng.
 * Liên kết xác thực được băm để khoá không chứa token.
 */
export const dedupKey = (topic: KAFKA_TOPIC, payload: object): string => {
  const event = payload as Partial<OrderEvent & UserRegisteredEvent & EmailVerificationRequestedEvent>;
  switch (topic) {
    case KAFKA_TOPIC.USER_REGISTERED:
      return `${topic}:${event.userId}`;
    case KAFKA_TOPIC.EMAIL_VERIFICATION_REQUESTED:
      return `${topic}:${createHash('sha256').update(`${event.email}|${event.verifyUrl}`).digest('hex').slice(0, 32)}`;
    case KAFKA_TOPIC.ORDER_STATUS_CHANGED:
      return `${topic}:${event.orderCode}:${event.status}`;
    default:
      return `${topic}:${event.orderCode}`;
  }
};

/**
 * Dựng HTML của một thư. Hàm thuần: nhận nội dung các template (tên -> chuỗi EJS) nên chạy giống nhau trong test
 * và trong bản đã đóng gói. Mọi dữ liệu in bằng `<%= %>` nên ký tự HTML trong tên khách, tên sản phẩm được mã hoá.
 */
export const renderMail = (templates: Record<string, string>, mail: MailMessage, context: MailContext): string => {
  const templateOf = (name: string): string => {
    const template = templates[name];
    if (template === undefined) throw new Error(`Thiếu template thư "${name}"`);
    return template;
  };
  const data = {
    ...mail.data,
    subject: mail.subject,
    shopName: context.shopName,
    frontendUrl: context.frontendUrl.replace(/\/+$/, ''),
  };
  // includer: template con (nút bấm, bảng đơn hàng) lấy từ cùng bảng template, không đọc ổ đĩa.
  const options = { async: false as const, includer: (name: string) => ({ template: templateOf(name) }) };
  const body = render(templateOf(mail.template), data, options);
  return render(templateOf('layout'), { ...data, body }, options);
};
