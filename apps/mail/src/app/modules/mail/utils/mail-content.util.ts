import { createHash } from 'crypto';
import { render } from 'ejs';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_METHOD_LABELS, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { variantCaption } from '@common/constants/variant-label.constant';
import type { ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import {
  AppointmentNotificationEvent,
  EmailVerificationRequestedEvent,
  OrderEvent,
  PasswordResetRequestedEvent,
  UserRegisteredEvent,
} from '@common/interfaces/queue/events.interface';

export type MailTemplateName =
  | 'verify-email'
  | 'reset-password'
  | 'welcome'
  | 'order-created'
  | 'order-paid'
  | 'order-confirmed'
  | 'order-status'
  | 'appointment';

/** Một thư đã quyết định xong người nhận, tiêu đề, template và dữ liệu; chưa dựng HTML. */
export interface MailMessage {
  to: string;
  subject: string;
  template: MailTemplateName;
  data: Record<string, unknown>;
}

/**
 * Thông tin cửa hàng mà mọi thư dùng (người gửi, chân thư, liên kết), lấy từ cài đặt cửa hàng của catalog.
 * Chưa đọc được cài đặt thì chỉ có tên mặc định (MAIL_SENDER_NAME) và FRONTEND_URL; các trường còn lại là null
 * để thư bỏ hẳn phần đó chứ không in địa chỉ, hotline tự đoán.
 */
export interface MailContext {
  shopName: string;
  /** Địa chỉ website, không có dấu / cuối. */
  frontendUrl: string;
  shopAddress: string | null;
  shopHotline: string | null;
  /** Email liên hệ của cửa hàng: Reply-To của mọi thư. */
  shopEmail: string | null;
  /** Link Google Maps (nút "Chỉ đường"). */
  mapsUrl: string | null;
}

/** Giá trị dùng khi chưa đọc được cài đặt: tên người gửi mặc định và FRONTEND_URL trong cấu hình của mail. */
export interface MailContextFallback {
  shopName: string;
  frontendUrl: string;
}

/** cid của logo đính kèm inline (thư lịch hẹn). */
export const LOGO_CID = 'luxberry-logo';

const blankToNull = (value: string | null | undefined): string | null => (value ?? '').trim() || null;
const trimUrl = (url: string): string => url.replace(/\/+$/, '');

/** Ghép cài đặt cửa hàng (có thể null) với giá trị mặc định thành thông tin dùng cho một thư. Hàm thuần. */
export const mailContextOf = (settings: ShopSettingsDto | null, fallback: MailContextFallback): MailContext => {
  const shop = settings?.shop;
  return {
    shopName: blankToNull(shop?.name) ?? fallback.shopName,
    frontendUrl: trimUrl(blankToNull(shop?.websiteUrl) ?? fallback.frontendUrl),
    shopAddress: blankToNull(shop?.address),
    shopHotline: blankToNull(shop?.hotline),
    shopEmail: blankToNull(shop?.email),
    mapsUrl: blankToNull(shop?.mapsUrl),
  };
};

const VIETNAM_TIME_ZONE = 'Asia/Ho_Chi_Minh';

/**
 * Định dạng ngày giờ theo giờ Việt Nam, không phụ thuộc múi giờ của máy chủ (container chạy UTC).
 * Lấy từng phần bằng formatToParts rồi tự ghép, để thứ tự các phần không đổi theo phiên bản ICU của Node.
 */
const VN_DATE_TIME = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VIETNAM_TIME_ZONE,
  weekday: 'long',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

interface VnDateParts {
  /** "Thứ Hai" ... "Chủ Nhật". */
  weekday: string;
  day: string;
  month: string;
  year: string;
  hour: string;
  minute: string;
}

const vnPartsOf = (iso: string | null | undefined): VnDateParts | null => {
  const date = new Date(iso ?? '');
  if (!iso || Number.isNaN(date.getTime())) return null;
  const parts = Object.fromEntries(VN_DATE_TIME.formatToParts(date).map((part) => [part.type, part.value]));
  return {
    weekday: parts['weekday'] ?? '',
    day: parts['day'] ?? '',
    month: parts['month'] ?? '',
    year: parts['year'] ?? '',
    hour: parts['hour'] ?? '',
    minute: parts['minute'] ?? '',
  };
};

export const formatVnd = (amount: number): string => {
  const rounded = Math.round(Number(amount) || 0);
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${rounded < 0 ? '-' : ''}${digits} ₫`;
};

/** Chuỗi ISO -> "dd/MM/yyyy HH:mm" theo giờ Việt Nam. */
export const formatDateTime = (iso: string): string => {
  const parts = vnPartsOf(iso);
  if (!parts) return '';
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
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
    // "Dung tích: 50ml" (nhãn phân loại lúc đặt; đơn cũ, sản phẩm chưa chọn nhãn: "Phân loại: 50ml"); chuỗi rỗng với
    // đơn cũ không mang biến thể (template bỏ dòng).
    variant: item.variantTitle?.trim() ? variantCaption(item.variantTitle.trim(), item.variantLabel) : '',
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

/**
 * password-reset-requested: khách bấm "Quên mật khẩu". Thời hạn in trong thư tính từ `expiresAt` lúc dựng thư (bình thường
 * là 30 phút); liên kết đã hết hạn (sự kiện tới quá trễ) thì không gửi nữa. `now`: lúc dựng thư.
 */
export const buildPasswordResetMail = (
  event: PasswordResetRequestedEvent,
  _context?: MailContext,
  now: Date = new Date(),
): MailMessage | null => {
  const to = recipient(event.email);
  const expiresAt = new Date(event.expiresAt ?? '');
  if (!to || !event.resetUrl || Number.isNaN(expiresAt.getTime())) return null;
  // Làm tròn lên: thư dựng chậm vài giây sau khi phát vẫn ghi đúng "30 phút".
  const minutesLeft = Math.ceil((expiresAt.getTime() - now.getTime()) / 60_000);
  if (minutesLeft <= 0) return null;
  return {
    to,
    subject: 'Đặt lại mật khẩu tài khoản của bạn',
    template: 'reset-password',
    data: {
      name: event.name || to,
      resetUrl: event.resetUrl,
      ttlMinutes: minutesLeft,
      expiresAtLabel: formatDateTime(event.expiresAt),
      preheader: `Liên kết đặt lại mật khẩu, hết hạn sau ${minutesLeft} phút. Nếu không phải bạn yêu cầu, hãy bỏ qua thư này.`,
    },
  };
};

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

/**
 * order-paid: đã nhận đủ tiền chuyển khoản. Kèm mã thanh toán (LB…) và mã tham chiếu ngân hàng của các khoản đã nhận,
 * để khách tra soát với sao kê; sự kiện cũ (chưa có `paymentReceipt`) thì thư bỏ phần này.
 */
export const buildOrderPaidMail = (event: OrderEvent): MailMessage | null => {
  const receipt = event.paymentReceipt;
  const bankReferences = (receipt?.bankReferences ?? []).map((reference) => String(reference).trim()).filter(Boolean);
  return orderMail(event, `Đã nhận thanh toán cho đơn hàng ${event.orderCode}`, 'order-paid', {
    receipt: receipt?.transferContent ? { transferContent: receipt.transferContent, bankReferences } : null,
  });
};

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

/** Hai mốc cùng một lần ghi (order đặt cùng một giá trị); chừa 1 giây cho sai lệch làm tròn. */
const SAME_WRITE_TOLERANCE_MS = 1000;

/**
 * Lần ghi cuối của đơn là "Đã hoàn tiền" (order đặt `updatedAt` = `refundedAt`): sự kiện chỉ để ai-bridge tắt cờ hoàn
 * tiền bên chatbot (tác vụ phát lại ban đêm cũng phát lại nó), trạng thái đơn không đổi, nên thư trạng thái (đã huỷ, đã
 * giao...) đã gửi trước đó không gửi lại. Đơn đổi trạng thái sau khi hoàn (hoàn phần thừa rồi mới giao / huỷ) có
 * `updatedAt` mới hơn: thư gửi bình thường.
 */
const isRefundOnlyUpdate = (event: OrderEvent): boolean => {
  if (!event.refundedAt || !event.updatedAt) return false;
  const refundedAt = new Date(event.refundedAt).getTime();
  const updatedAt = new Date(event.updatedAt).getTime();
  return (
    Number.isFinite(refundedAt) &&
    Number.isFinite(updatedAt) &&
    Math.abs(updatedAt - refundedAt) <= SAME_WRITE_TOLERANCE_MS
  );
};

/** order-status-changed: thư báo trạng thái cho đang giao, đã giao, đã huỷ, đã trả hàng. */
export const buildOrderStatusChangedMail = (event: OrderEvent): MailMessage | null => {
  const content = STATUS_MAILS[event.status];
  if (!content || isRefundOnlyUpdate(event)) return null;
  const isCancelled = event.status === ORDER_STATUS.CANCELLED;
  return orderMail(event, content.subject(event.orderCode), 'order-status', {
    message: content.message(event.orderCode),
    reason: isCancelled ? (event.reason ?? '') : '',
    refundNote: isCancelled && event.paymentStatus === PAYMENT_STATUS.PAID,
  });
};

type AppointmentKind = AppointmentNotificationEvent['kind'];

/** Phần khác nhau giữa ba loại thư lịch hẹn (giống mẫu thư cũ của chatbot). */
const APPOINTMENT_KINDS: Record<
  AppointmentKind,
  {
    subject: string;
    statusLabel: string;
    /** Màu chữ, màu nền của nhãn trạng thái; màu và ký tự của chấm tròn bên trái nhãn. */
    pillFg: string;
    pillBg: string;
    dotBg: string;
    dot: string;
    /** Tiêu đề lớn, mỗi phần tử một dòng. */
    headline: (shopName: string) => string[];
    intro: string;
    /** "Bạn nhận thư này vì vừa ..." */
    footerReason: string;
  }
> = {
  confirmed: {
    subject: 'Xác nhận lịch hẹn',
    statusLabel: 'Đã xác nhận lịch tư vấn',
    pillFg: '#C2386A',
    pillBg: '#FDE6EE',
    dotBg: '#E0457B',
    dot: '✓',
    headline: (shopName) => ['Hẹn bạn tại buổi tư vấn', `chăm sóc da cùng ${shopName}`],
    intro: 'lịch hẹn của bạn đã được ghi nhận thành công.',
    footerReason: 'đặt lịch tư vấn',
  },
  rescheduled: {
    subject: 'Lịch hẹn đã đổi',
    statusLabel: 'Đã đổi lịch tư vấn',
    pillFg: '#A5522F',
    pillBg: '#FDEBDD',
    dotBg: '#E58A4E',
    dot: '↻',
    headline: () => ['Lịch tư vấn của bạn đã được đổi sang giờ mới'],
    intro: 'lịch hẹn của bạn đã được cập nhật sang thời gian mới.',
    footerReason: 'đổi lịch tư vấn',
  },
  cancelled: {
    subject: 'Đã huỷ lịch hẹn',
    statusLabel: 'Đã huỷ lịch tư vấn',
    pillFg: '#7A6370',
    pillBg: '#F1E8EC',
    dotBg: '#9C8793',
    dot: '✕',
    headline: () => ['Lịch tư vấn của bạn đã được huỷ'],
    intro: 'lịch hẹn của bạn đã được huỷ theo yêu cầu.',
    footerReason: 'huỷ lịch tư vấn',
  },
  // Thư nhắc của dịch vụ booking (cron 15 phút, khoảng 24 giờ trước giờ hẹn); tiêu đề do buildAppointmentMail dựng.
  reminder: {
    subject: 'Nhắc lịch hẹn',
    statusLabel: 'Sắp tới lịch tư vấn',
    pillFg: '#C2386A',
    pillBg: '#FDE6EE',
    dotBg: '#E0457B',
    dot: '◷',
    headline: () => ['Hẹn gặp bạn tại buổi tư vấn sắp tới'],
    intro: 'cửa hàng xin nhắc lịch hẹn tư vấn sắp tới của bạn.',
    footerReason: 'đặt lịch tư vấn',
  },
};

/**
 * Thư huỷ do NHÂN VIÊN huỷ (`cancelledBy = 'staff'`): nói rõ cửa hàng huỷ, nêu lý do, xin lỗi và mời đặt lại; còn lại
 * giống thư huỷ của khách.
 */
const STAFF_CANCELLED = {
  headline: (shopName: string) => [`${shopName} đã huỷ lịch tư vấn của bạn`],
  intro: (shopName: string, reason: string | null) =>
    `${shopName} đã huỷ lịch hẹn của bạn${reason ? ` vì lý do: ${reason}` : ''}. ` +
    'Rất xin lỗi vì sự bất tiện này, mời bạn đặt lại lịch vào thời gian phù hợp.',
  footerReason: 'đặt lịch tư vấn',
};

/**
 * Thư xác nhận của lịch NHÂN VIÊN đặt hộ (`source = 'staff'`, khách gọi điện / ghé cửa hàng): mở đầu bằng "{cửa hàng} đã
 * đặt lịch tư vấn cho bạn theo yêu cầu", vì khách không tự thao tác trên web. Sự kiện cũ không có `source`: thư như cũ.
 */
const STAFF_BOOKED = {
  intro: (shopName: string) =>
    `${shopName} đã đặt lịch tư vấn cho bạn theo yêu cầu. ` +
    'Nếu bạn không yêu cầu lịch này, vui lòng liên hệ cửa hàng để được hỗ trợ.',
  footer: (shopName: string, code: string) =>
    `Bạn nhận thư này vì ${shopName} đã đặt lịch tư vấn theo yêu cầu của bạn (mã lịch ${code}). `,
};

/** Ngày yyyy-mm-dd theo giờ Việt Nam của các phần ngày giờ. */
const dayKeyOf = (parts: VnDateParts): string => `${parts.year}-${parts.month}-${parts.day}`;

/** "ngày mai" / "hôm nay" / "ngày dd/MM" của giờ hẹn, so với lúc dựng thư (giờ Việt Nam). */
const reminderDayLabel = (start: VnDateParts, now: Date): string => {
  const today = vnPartsOf(now.toISOString());
  const tomorrow = vnPartsOf(new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString());
  if (tomorrow && dayKeyOf(start) === dayKeyOf(tomorrow)) return 'ngày mai';
  if (today && dayKeyOf(start) === dayKeyOf(today)) return 'hôm nay';
  return `ngày ${start.day}/${start.month}`;
};

/** Một dòng của bảng thông tin lịch hẹn; `struck`: gạch ngang (giờ cũ, giờ đã huỷ). */
interface AppointmentRow {
  label: string;
  value: string;
  /** Ký tự trong ô tròn bên trái: vẫn hiện khi trình đọc thư chặn ảnh. */
  icon: string;
  struck: boolean;
}

const dayLabelOf = (parts: VnDateParts): string => `${parts.weekday}, ${parts.day}/${parts.month}/${parts.year}`;
const timeLabelOf = (start: VnDateParts, end: VnDateParts | null): string =>
  `${start.hour}:${start.minute}${end ? ` – ${end.hour}:${end.minute}` : ''}`;

/** Thời điểm dạng 20261206T020000Z (UTC) cho tham số `dates` của Google Calendar. */
const calendarUtc = (iso: string): string =>
  new Date(iso)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/[-:]/g, '');

/** Link "Thêm vào Google Calendar": trang tạo sự kiện điền sẵn (action=TEMPLATE), không cần gọi API của Google. */
export const googleCalendarUrl = (
  event: Pick<AppointmentNotificationEvent, 'appointmentId' | 'serviceName' | 'startsAt' | 'endsAt'>,
  context: MailContext,
): string => {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `${event.serviceName} — ${context.shopName}`,
    dates: `${calendarUtc(event.startsAt)}/${calendarUtc(event.endsAt)}`,
    details: `${event.serviceName} tại ${context.shopName}. Mã lịch hẹn: ${event.appointmentId}.`,
  });
  if (context.shopAddress) params.set('location', `${context.shopName}, ${context.shopAddress}`);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
};

/**
 * appointment-notification: thư đặt / đổi / huỷ / nhắc lịch tư vấn (mẫu `appointment`), nội dung như mẫu thư cũ của chatbot.
 * Tiêu đề: "{Xác nhận lịch hẹn|Lịch hẹn đã đổi|Đã huỷ lịch hẹn} · HH:mm {Thứ} dd/MM · {tên cửa hàng}", theo giờ Việt Nam;
 * thư nhắc: "Nhắc lịch hẹn ngày mai · HH:mm {Thứ} dd/MM · {tên cửa hàng}" ("hôm nay" khi relay phát trễ sang ngày hẹn).
 * Nhân viên huỷ (`cancelledBy = 'staff'`): "{cửa hàng} đã huỷ lịch… vì lý do…", kèm nút mời đặt lại.
 * Nhân viên đặt hộ (`source = 'staff'`, thư xác nhận): "{cửa hàng} đã đặt lịch tư vấn cho bạn theo yêu cầu".
 * Có `roomName` (thư xác nhận, đổi giờ, nhắc): dòng "Phòng: …".
 * Chưa đọc được cài đặt cửa hàng: bỏ dòng Địa điểm, link "Chỉ đường" và hotline chứ không tự đoán.
 * `now`: lúc dựng thư, chỉ dùng để chọn "ngày mai" / "hôm nay" cho thư nhắc.
 */
export const buildAppointmentMail = (
  event: AppointmentNotificationEvent,
  shop: MailContext,
  now: Date = new Date(),
): MailMessage | null => {
  const to = recipient(event.email);
  const kind = APPOINTMENT_KINDS[event.kind];
  const start = vnPartsOf(event.startsAt);
  const end = vnPartsOf(event.endsAt);
  if (!to || !kind || !start || !end || !event.appointmentId) return null;
  const cancelled = event.kind === 'cancelled';
  const byStaff = cancelled && event.cancelledBy === 'staff';
  const bookedByStaff = event.kind === 'confirmed' && event.source === 'staff';
  const roomName = cancelled ? null : blankToNull(event.roomName);
  const code = event.appointmentId;
  const serviceName = event.serviceName || 'Tư vấn chăm sóc da';
  const dayLabel = dayLabelOf(start);

  const rows: AppointmentRow[] = [
    { label: 'Dịch vụ', value: serviceName, icon: '✿', struck: false },
    { label: 'Ngày', value: dayLabel, icon: '▦', struck: cancelled },
    { label: 'Giờ', value: timeLabelOf(start, end), icon: '◷', struck: cancelled },
  ];
  // Phòng tư vấn (booking ghi tên phòng lúc ghi thư); thư huỷ và sự kiện cũ không có tên phòng thì không có dòng này.
  if (roomName) rows.push({ label: 'Phòng', value: roomName, icon: '▣', struck: false });
  if (shop.shopAddress) {
    rows.push({ label: 'Địa điểm', value: `${shop.shopName}, ${shop.shopAddress}`, icon: '⌂', struck: false });
  }
  rows.push({ label: 'Mã lịch', value: code, icon: '#', struck: false });
  const previous = event.kind === 'rescheduled' ? vnPartsOf(event.previousStartsAt) : null;
  if (previous) {
    rows.push({
      label: 'Lịch cũ',
      value: `${dayLabelOf(previous)} · ${timeLabelOf(previous, vnPartsOf(event.previousEndsAt))}`,
      icon: '↺',
      struck: true,
    });
  }
  if (event.note && !cancelled) rows.push({ label: 'Ghi chú', value: event.note, icon: '✎', struck: false });
  if (cancelled && event.cancelReason) {
    rows.push({ label: 'Lý do huỷ', value: event.cancelReason, icon: '✕', struck: false });
  }

  const contacts = [shop.shopHotline ? `gọi hotline ${shop.shopHotline}` : '', shop.shopEmail ? 'trả lời thư này' : '']
    .filter(Boolean)
    .join(' hoặc ');
  const startTime = `${start.hour}:${start.minute}`;
  const subject = event.kind === 'reminder' ? `${kind.subject} ${reminderDayLabel(start, now)}` : kind.subject;
  const reason = blankToNull(event.cancelReason);
  // Thư nhắc và thư cửa hàng huỷ không do khách vừa thao tác: "vì đã đặt lịch", các thư khác "vì vừa đặt / đổi / huỷ".
  const footerReason = byStaff
    ? `đã ${STAFF_CANCELLED.footerReason}`
    : `${event.kind === 'reminder' ? 'đã' : 'vừa'} ${kind.footerReason}`;
  return {
    to,
    subject: `${subject} · ${startTime} ${start.weekday} ${start.day}/${start.month} · ${shop.shopName}`,
    template: 'appointment',
    data: {
      cancelled,
      logoCid: LOGO_CID,
      statusLabel: kind.statusLabel,
      pillFg: kind.pillFg,
      pillBg: kind.pillBg,
      dotBg: kind.dotBg,
      dot: kind.dot,
      headline: byStaff ? STAFF_CANCELLED.headline(shop.shopName) : kind.headline(shop.shopName),
      greeting: `Xin chào ${event.customerName || to}, ${
        byStaff
          ? STAFF_CANCELLED.intro(shop.shopName, reason)
          : bookedByStaff
            ? STAFF_BOOKED.intro(shop.shopName)
            : kind.intro
      }`,
      rows,
      detailUrl: `${shop.frontendUrl}/appointments/${encodeURIComponent(code)}`,
      // Lịch đã huỷ thì không mời thêm vào lịch hay chỉ đường nữa.
      calendarUrl: cancelled ? '' : googleCalendarUrl({ ...event, serviceName }, shop),
      mapsUrl: cancelled ? '' : (shop.mapsUrl ?? ''),
      // Cửa hàng huỷ lịch: mời khách đặt lại (trang đặt lịch /appointments/new của frontend).
      rebookUrl: byStaff ? `${shop.frontendUrl}/appointments/new` : '',
      support: `Nếu cần hỗ trợ hoặc đổi lịch, vui lòng liên hệ ${shop.shopName}${contacts ? ` (${contacts})` : ''}.`,
      footerReason:
        (bookedByStaff
          ? STAFF_BOOKED.footer(shop.shopName, code)
          : `Bạn nhận thư này vì ${footerReason} bằng tài khoản ${shop.shopName} của mình (mã lịch ${code}). `) +
        'Đây là thư giao dịch, không phải thư quảng cáo.',
      preheader: `${serviceName} · ${dayLabel} lúc ${startTime} tại ${shop.shopName}. Mã lịch ${code}.`,
    },
  };
};

/**
 * Khoá chống gửi trùng, đặt theo NGHĨA của sự kiện chứ không theo vị trí trong Kafka: tác vụ phát lại ban đêm của
 * bên phát tạo thông điệp mới (offset mới) với cùng nội dung, và vẫn phải bị nhận ra là trùng.
 * Liên kết xác thực được băm để khoá không chứa token.
 */
export const dedupKey = (topic: KAFKA_TOPIC, payload: object): string => {
  const event = payload as Partial<
    OrderEvent &
      UserRegisteredEvent &
      EmailVerificationRequestedEvent &
      PasswordResetRequestedEvent &
      AppointmentNotificationEvent
  >;
  switch (topic) {
    case KAFKA_TOPIC.USER_REGISTERED:
      return `${topic}:${event.userId}`;
    case KAFKA_TOPIC.EMAIL_VERIFICATION_REQUESTED:
      return `${topic}:${createHash('sha256').update(`${event.email}|${event.verifyUrl}`).digest('hex').slice(0, 32)}`;
    // Mỗi lần bấm "Quên mật khẩu" là một mã mới nên một thư mới; giao lại cùng thông điệp thì cùng khoá. Băm để khoá không chứa mã.
    case KAFKA_TOPIC.PASSWORD_RESET_REQUESTED:
      return `${topic}:${createHash('sha256').update(`${event.email}|${event.resetUrl}`).digest('hex').slice(0, 32)}`;
    case KAFKA_TOPIC.ORDER_STATUS_CHANGED:
      return `${topic}:${event.orderCode}:${event.status}`;
    // Một dòng outbox = một thư; phát lại cùng dòng (lỗi giữa chừng) vẫn ra cùng khoá. Nguồn phát duy nhất là outbox của
    // booking (đánh số lại từ 1), nên khoá luôn có namespace `:booking:` — không trùng khoá cũ `appointment-notification:<id>`
    // của outbox chatbot đã gỡ (Task B4) còn nằm trong Redis tới hết TTL.
    case KAFKA_TOPIC.APPOINTMENT_NOTIFICATION:
      return `${topic}:booking:${event.outboxId}`;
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
    frontendUrl: trimUrl(context.frontendUrl),
    shopAddress: context.shopAddress,
    shopHotline: context.shopHotline,
    shopEmail: context.shopEmail,
  };
  // includer: template con (nút bấm, bảng đơn hàng) lấy từ cùng bảng template, không đọc ổ đĩa.
  const options = { async: false as const, includer: (name: string) => ({ template: templateOf(name) }) };
  const body = render(templateOf(mail.template), data, options);
  return render(templateOf('layout'), { ...data, body }, options);
};
