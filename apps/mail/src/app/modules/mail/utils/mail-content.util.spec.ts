import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { AppointmentNotificationEvent, OrderEvent } from '@common/interfaces/queue/events.interface';
import {
  buildAppointmentMail,
  buildEmailVerificationMail,
  buildOrderConfirmedMail,
  buildOrderCreatedMail,
  buildOrderPaidMail,
  buildOrderStatusChangedMail,
  buildPasswordResetMail,
  buildUserRegisteredMail,
  dedupKey,
  formatDateTime,
  MailContext,
  MailMessage,
  mailContextOf,
  renderMail,
} from './mail-content.util';

const TEMPLATE_DIR = join(__dirname, '..', '..', '..', '..', 'assets', 'templates');
const TEMPLATES = Object.fromEntries(
  readdirSync(TEMPLATE_DIR)
    .filter((file) => file.endsWith('.ejs'))
    .map((file) => [file.replace(/\.ejs$/, ''), readFileSync(join(TEMPLATE_DIR, file), 'utf8')]),
);

/** Cài đặt cửa hàng như catalog trả về (`catalog.settings.get`). */
const SETTINGS = {
  shop: {
    name: 'LuxBerry Beauty',
    address: '225 Đường Phạm Văn Chiêu, An Hội Tây, Hồ Chí Minh, Vietnam',
    hotline: '19006750',
    email: 'luxberry.shop168@gmail.com',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=LuxBerry',
    openingHours: '08:00 - 22:00 hằng ngày',
    websiteUrl: 'http://localhost:3000/',
  },
} as ShopSettingsDto;
const FALLBACK = { shopName: 'Tên mặc định', frontendUrl: 'http://shop.local/' };

const CONTEXT: MailContext = mailContextOf(SETTINGS, FALLBACK);
/** Chưa đọc được cài đặt: chỉ có tên mặc định và FRONTEND_URL. */
const BARE_CONTEXT: MailContext = mailContextOf(null, FALLBACK);

const order = (overrides: Partial<OrderEvent> = {}): OrderEvent => ({
  orderCode: 'DH001430',
  customerCode: 'KH0401',
  customerName: 'Trần Thị Ánh Nguyệt',
  customerEmail: 'nguyet@example.com',
  status: ORDER_STATUS.PENDING_CONFIRMATION,
  paymentMethod: PAYMENT_METHOD.COD,
  paymentStatus: PAYMENT_STATUS.UNPAID,
  refundRequired: false,
  items: [
    { productCode: 'SP000001', name: 'Phấn Bắt Sáng Cheeryep', quantity: 2, unitPrice: 245000, lineTotal: 490000 },
    { productCode: 'SP000002', name: 'Son Dưỡng Môi <Hồng>', quantity: 1, unitPrice: 99000, lineTotal: 99000 },
  ],
  subtotal: 589000,
  discount: 50000,
  shippingFee: 30000,
  totalAmount: 569000,
  voucherCode: 'CHAO50',
  shippingAddress: '12 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
  createdAt: '2026-11-26T17:30:00.000Z',
  ...overrides,
});

const html = (mail: MailMessage | null, context: MailContext = CONTEXT) => {
  if (!mail) throw new Error('Không có thư');
  return renderMail(TEMPLATES, mail, context);
};

describe('thư xác thực tài khoản', () => {
  const event = {
    userId: '17',
    customerCode: 'KH0401',
    email: 'nguyet@example.com',
    name: 'Trần Thị Ánh Nguyệt',
    phone: null,
    verifyUrl: 'http://localhost:3300/api/v1/auth/verify-email?token=abc&x=1',
  };

  it('user-registered có liên kết thì gửi thư xác thực', () => {
    const mail = buildUserRegisteredMail(event);
    expect(mail).toMatchObject({ to: 'nguyet@example.com', template: 'verify-email' });
    expect(mail?.subject).toContain('Xác thực email');
    const body = html(mail);
    expect(body).toContain('Trần Thị Ánh Nguyệt');
    expect(body).toContain('href="http://localhost:3300/api/v1/auth/verify-email?token=abc&amp;x=1"');
    expect(body).toContain('60 phút');
    expect(body).toContain('LuxBerry Beauty');
  });

  it('user-registered không có liên kết (đã xác thực sẵn) thì gửi thư chào mừng cho khách hàng', () => {
    const mail = buildUserRegisteredMail({ ...event, verifyUrl: null });
    expect(mail).toMatchObject({ template: 'welcome' });
    expect(html(mail)).toContain('href="http://localhost:3000/products"');
  });

  it('tài khoản quản trị, nhân viên do quản trị tạo (không có mã khách, không cần xác thực) thì không gửi thư', () => {
    expect(buildUserRegisteredMail({ ...event, customerCode: null, verifyUrl: null })).toBeNull();
  });

  it('email-verification-requested gửi lại thư xác thực với lời dẫn khác', () => {
    const mail = buildEmailVerificationMail({
      email: 'a@example.com',
      name: 'An',
      verifyUrl: 'http://x/verify?token=1',
    });
    expect(mail).toMatchObject({ to: 'a@example.com', template: 'verify-email' });
    expect(html(mail)).toContain('gửi lại');
  });

  it('không có địa chỉ nhận thì không gửi', () => {
    expect(buildEmailVerificationMail({ email: '', name: 'An', verifyUrl: 'http://x' })).toBeNull();
  });
});

describe('thư đặt lại mật khẩu', () => {
  const now = new Date('2026-11-29T03:00:00.000Z');
  const event = {
    email: 'nguyet@example.com',
    name: 'Trần Thị Ánh Nguyệt',
    resetUrl: 'http://localhost:3000/reset-password?token=Abc-_123',
    expiresAt: '2026-11-29T03:30:00.000Z',
  };

  it('có nút "Đặt lại mật khẩu", hạn 30 phút, câu "nếu không phải bạn", layout và thông tin cửa hàng', () => {
    const mail = buildPasswordResetMail(event, CONTEXT, now);
    expect(mail).toMatchObject({ to: 'nguyet@example.com', template: 'reset-password' });
    expect(mail?.subject).toContain('Đặt lại mật khẩu');
    const body = html(mail);
    expect(body).toContain('href="http://localhost:3000/reset-password?token=Abc-_123"');
    expect(body).toContain('>Đặt lại mật khẩu</a>');
    expect(body).toContain('30 phút');
    expect(body).toContain('10:30'); // giờ Việt Nam của expiresAt
    expect(body).toContain('Nếu không phải bạn yêu cầu, hãy bỏ qua thư này');
    expect(body).toContain('LuxBerry Beauty');
    expect(body).toContain('Hotline: 19006750');
  });

  it('chưa đọc được cài đặt thì chân thư chỉ có tên mặc định', () => {
    const body = html(buildPasswordResetMail(event, BARE_CONTEXT, now), BARE_CONTEXT);
    expect(body).toContain('Tên mặc định');
    expect(body).not.toContain('Hotline');
  });

  it('liên kết đã hết hạn (sự kiện tới quá trễ), thiếu người nhận hay liên kết thì không gửi', () => {
    expect(buildPasswordResetMail(event, CONTEXT, new Date('2026-11-29T03:31:00.000Z'))).toBeNull();
    expect(buildPasswordResetMail({ ...event, email: ' ' }, CONTEXT, now)).toBeNull();
    expect(buildPasswordResetMail({ ...event, resetUrl: '' }, CONTEXT, now)).toBeNull();
    expect(buildPasswordResetMail({ ...event, expiresAt: 'không phải ngày' }, CONTEXT, now)).toBeNull();
  });
});

describe('thư đơn hàng', () => {
  it('order-created (COD): nêu mã đơn, từng món, các khoản tiền, địa chỉ và cách thanh toán', () => {
    const mail = buildOrderCreatedMail(order());
    expect(mail?.subject).toBe('Đã nhận đơn hàng DH001430');
    const body = html(mail);
    [
      'Trần Thị Ánh Nguyệt',
      'DH001430',
      'Phấn Bắt Sáng Cheeryep',
      '490.000 ₫',
      '-50.000 ₫',
      'CHAO50',
      '569.000 ₫',
      '12 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
      'Thanh toán khi nhận hàng (COD)',
      '27/11/2026 00:30',
    ].forEach((text) => expect(body).toContain(text));
    expect(body).toContain('href="http://localhost:3000/account/orders/DH001430"');
    expect(body).not.toContain('Nội dung chuyển khoản');
  });

  it('order-created (chuyển khoản): kèm thông tin chuyển khoản, hạn thanh toán và trang thanh toán', () => {
    const mail = buildOrderCreatedMail(
      order({
        status: ORDER_STATUS.PENDING_PAYMENT,
        paymentMethod: PAYMENT_METHOD.SEPAY,
        paymentStatus: PAYMENT_STATUS.PENDING,
        payment: {
          qrUrl: 'https://qr.sepay.vn/img?acc=1&des=LB001430',
          transferContent: 'LB001430',
          amount: 569000,
          dueAt: '2026-11-26T18:00:00.000Z',
        },
      }),
    );
    const body = html(mail);
    expect(body).toContain('Nội dung chuyển khoản');
    expect(body).toContain('27/11/2026 01:00');
    expect(body).toContain('src="https://qr.sepay.vn/img?acc=1&amp;des=LB001430"');
    expect(body).toContain('href="http://localhost:3000/checkout/payment?orderId=DH001430"');
  });

  it('mã hoá ký tự HTML trong tên sản phẩm và tên khách', () => {
    const body = html(buildOrderCreatedMail(order({ customerName: '<script>alert(1)</script>' })));
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).toContain('Son Dưỡng Môi &lt;Hồng&gt;');
  });

  it('dòng có biến thể in "Phân loại: …"; đơn cũ không có biến thể thì không in', () => {
    const withVariant = order({
      items: [
        {
          productCode: 'SP002126',
          variantId: '15132',
          variantTitle: '50ml',
          name: 'Sữa chống nắng',
          quantity: 1,
          unitPrice: 354000,
          lineTotal: 354000,
        },
      ],
    });
    expect(html(buildOrderCreatedMail(withVariant))).toContain('Phân loại: 50ml');
    expect(html(buildOrderCreatedMail(order()))).not.toContain('Phân loại:');
  });

  it('dòng có nhãn phân loại lúc đặt in "{nhãn}: …" ("Dung tích: 50ml", "Màu sắc: Đỏ Gạch")', () => {
    const line = (variantTitle: string, variantLabel: string | null) => ({
      productCode: 'SP002126',
      variantId: '15132',
      variantTitle,
      variantLabel,
      name: 'Sữa chống nắng',
      quantity: 1,
      unitPrice: 354000,
      lineTotal: 354000,
    });
    const body = html(
      buildOrderCreatedMail(order({ items: [line('50ml', 'Dung tích'), line('Brick Red (Đỏ Gạch)', 'Màu sắc')] })),
    );
    expect(body).toContain('Dung tích: 50ml');
    expect(body).toContain('Màu sắc: Brick Red (Đỏ Gạch)');
    expect(body).not.toContain('Phân loại:');
    expect(html(buildOrderCreatedMail(order({ items: [line('50ml', '  ')] })))).toContain('Phân loại: 50ml');
  });

  it('order-paid: xác nhận đã nhận tiền', () => {
    const mail = buildOrderPaidMail(order({ paymentMethod: PAYMENT_METHOD.SEPAY, paymentStatus: PAYMENT_STATUS.PAID }));
    expect(mail?.subject).toBe('Đã nhận thanh toán cho đơn hàng DH001430');
    expect(html(mail)).toContain('569.000 ₫');
  });

  it('order-paid: in mã thanh toán và mã tham chiếu ngân hàng khi sự kiện có biên nhận', () => {
    const mail = buildOrderPaidMail(
      order({
        paymentMethod: PAYMENT_METHOD.SEPAY,
        paymentStatus: PAYMENT_STATUS.PAID,
        paymentReceipt: { transferContent: 'LB001430', bankReferences: ['FT26333000001', 'FT26333000002'] },
      }),
    );
    const body = html(mail);
    expect(body).toContain('Mã thanh toán');
    expect(body).toContain('LB001430');
    expect(body).toContain('FT26333000001, FT26333000002');
  });

  it('order-paid: sự kiện cũ không có biên nhận thì bỏ phần mã thanh toán', () => {
    const body = html(buildOrderPaidMail(order({ paymentMethod: PAYMENT_METHOD.SEPAY })));
    expect(body).not.toContain('Mã thanh toán');
    const noReference = html(
      buildOrderPaidMail(order({ paymentReceipt: { transferContent: 'LB001430', bankReferences: [] } })),
    );
    expect(noReference).toContain('LB001430');
    expect(noReference).not.toContain('Mã tham chiếu ngân hàng');
  });

  it('order-status-changed: lần ghi cuối là "Đã hoàn tiền" thì không gửi lại thư trạng thái (đã huỷ, đã giao)', () => {
    const refundedAt = '2026-11-29T03:00:00.000Z';
    expect(
      buildOrderStatusChangedMail(order({ status: ORDER_STATUS.CANCELLED, refundedAt, updatedAt: refundedAt })),
    ).toBeNull();
    // Hoàn phần chuyển thừa của đơn đã giao: không gửi lại thư "đã giao".
    expect(
      buildOrderStatusChangedMail(order({ status: ORDER_STATUS.DELIVERED, refundedAt, updatedAt: refundedAt })),
    ).toBeNull();
  });

  it('order-status-changed: đơn đổi trạng thái SAU khi hoàn (hoàn phần thừa rồi mới huỷ / giao) vẫn gửi thư', () => {
    const refundedAt = '2026-11-19T03:00:00.000Z';
    const updatedAt = '2026-11-20T03:00:00.000Z';
    expect(buildOrderStatusChangedMail(order({ status: ORDER_STATUS.CANCELLED, refundedAt, updatedAt }))?.subject).toBe(
      'Đơn hàng DH001430 đã bị huỷ',
    );
    expect(buildOrderStatusChangedMail(order({ status: ORDER_STATUS.DELIVERED, refundedAt, updatedAt }))?.subject).toBe(
      'Đơn hàng DH001430 đã giao thành công',
    );
    expect(
      buildOrderStatusChangedMail(order({ status: ORDER_STATUS.CANCELLED, refundedAt: null, updatedAt }))?.subject,
    ).toBe('Đơn hàng DH001430 đã bị huỷ');
  });

  it('order-confirmed: kèm đường dẫn hoá đơn khi có', () => {
    const invoice = 'http://localhost:3300/api/v1/files/invoices/dh001430-abc.pdf';
    const mail = buildOrderConfirmedMail(order({ status: ORDER_STATUS.CONFIRMED, invoiceFileUrl: invoice }));
    expect(mail?.subject).toBe('Đơn hàng DH001430 đã được xác nhận');
    expect(html(mail)).toContain(`href="${invoice}"`);
    expect(
      html(buildOrderConfirmedMail(order({ status: ORDER_STATUS.CONFIRMED, invoiceFileUrl: null }))),
    ).not.toContain('Tải hoá đơn');
  });

  it('order-status-changed: gửi cho đang giao, đã giao, đã huỷ (kèm lý do), đã trả hàng', () => {
    expect(buildOrderStatusChangedMail(order({ status: ORDER_STATUS.SHIPPING }))?.subject).toBe(
      'Đơn hàng DH001430 đang được giao',
    );
    expect(buildOrderStatusChangedMail(order({ status: ORDER_STATUS.DELIVERED }))?.subject).toBe(
      'Đơn hàng DH001430 đã giao thành công',
    );
    const cancelled = buildOrderStatusChangedMail(
      order({ status: ORDER_STATUS.CANCELLED, reason: 'Hết hàng <tạm thời>' }),
    );
    expect(cancelled?.subject).toBe('Đơn hàng DH001430 đã bị huỷ');
    expect(html(cancelled)).toContain('Hết hàng &lt;tạm thời&gt;');
    expect(buildOrderStatusChangedMail(order({ status: ORDER_STATUS.RETURNED }))?.subject).toBe(
      'Đơn hàng DH001430 đã được ghi nhận trả hàng',
    );
  });

  it('đơn đã thanh toán bị huỷ thì báo về việc hoàn tiền', () => {
    const paid = buildOrderStatusChangedMail(
      order({ status: ORDER_STATUS.CANCELLED, paymentStatus: PAYMENT_STATUS.PAID }),
    );
    expect(html(paid)).toContain('hoàn tiền');
    const unpaid = buildOrderStatusChangedMail(order({ status: ORDER_STATUS.CANCELLED }));
    expect(html(unpaid)).not.toContain('hoàn tiền');
  });

  it('order-status-changed: không gửi cho trạng thái đã có thư riêng hoặc trạng thái nội bộ', () => {
    [
      ORDER_STATUS.PENDING_PAYMENT,
      ORDER_STATUS.PENDING_CONFIRMATION,
      ORDER_STATUS.CONFIRMED,
      ORDER_STATUS.INITIALIZING,
      ORDER_STATUS.ABORTED,
    ].forEach((status) => expect(buildOrderStatusChangedMail(order({ status }))).toBeNull());
  });

  it('đơn không có email khách thì không gửi', () => {
    expect(buildOrderCreatedMail(order({ customerEmail: null }))).toBeNull();
    expect(buildOrderStatusChangedMail(order({ customerEmail: null, status: ORDER_STATUS.SHIPPING }))).toBeNull();
  });
});

describe('dedupKey', () => {
  it('khoá theo nghĩa của sự kiện, nên phát lại cùng nội dung cho ra cùng khoá', () => {
    expect(dedupKey(KAFKA_TOPIC.ORDER_CREATED, order())).toBe('order-created:DH001430');
    expect(dedupKey(KAFKA_TOPIC.ORDER_PAID, order())).toBe('order-paid:DH001430');
    expect(dedupKey(KAFKA_TOPIC.ORDER_CONFIRMED, order())).toBe('order-confirmed:DH001430');
    expect(dedupKey(KAFKA_TOPIC.USER_REGISTERED, { userId: '17' })).toBe('user-registered:17');
  });

  it('mỗi trạng thái của một đơn là một thư riêng', () => {
    expect(dedupKey(KAFKA_TOPIC.ORDER_STATUS_CHANGED, order({ status: ORDER_STATUS.SHIPPING }))).toBe(
      'order-status-changed:DH001430:SHIPPING',
    );
    expect(dedupKey(KAFKA_TOPIC.ORDER_STATUS_CHANGED, order({ status: ORDER_STATUS.DELIVERED }))).toBe(
      'order-status-changed:DH001430:DELIVERED',
    );
  });

  it('gửi lại thư xác thực với liên kết mới là thư mới; cùng liên kết là trùng', () => {
    const first = dedupKey(KAFKA_TOPIC.EMAIL_VERIFICATION_REQUESTED, {
      email: 'a@example.com',
      verifyUrl: 'http://x?token=1',
    });
    const same = dedupKey(KAFKA_TOPIC.EMAIL_VERIFICATION_REQUESTED, {
      email: 'a@example.com',
      verifyUrl: 'http://x?token=1',
    });
    const next = dedupKey(KAFKA_TOPIC.EMAIL_VERIFICATION_REQUESTED, {
      email: 'a@example.com',
      verifyUrl: 'http://x?token=2',
    });
    expect(first).toBe(same);
    expect(first).not.toBe(next);
    expect(first).not.toContain('token=1');
  });

  it('mỗi liên kết đặt lại mật khẩu là một thư; giao lại cùng thông điệp là trùng; khoá không chứa mã', () => {
    const event = (token: string) => ({ email: 'a@example.com', resetUrl: `http://x/reset-password?token=${token}` });
    const first = dedupKey(KAFKA_TOPIC.PASSWORD_RESET_REQUESTED, event('t1'));
    expect(first).toMatch(/^password-reset-requested:[0-9a-f]{32}$/);
    expect(dedupKey(KAFKA_TOPIC.PASSWORD_RESET_REQUESTED, event('t1'))).toBe(first);
    expect(dedupKey(KAFKA_TOPIC.PASSWORD_RESET_REQUESTED, event('t2'))).not.toBe(first);
    expect(first).not.toContain('t1');
  });
});

describe('chân thư lấy thông tin cửa hàng từ cài đặt', () => {
  it('có cài đặt: in tên, địa chỉ, hotline, website và mời trả lời thư', () => {
    const body = html(buildOrderPaidMail(order()));
    expect(body).toContain('LuxBerry Beauty');
    expect(body).toContain('225 Đường Phạm Văn Chiêu, An Hội Tây, Hồ Chí Minh, Vietnam');
    expect(body).toContain('Hotline: 19006750');
    expect(body).toContain('href="http://localhost:3000"');
    expect(body).toContain('trả lời thư này');
  });

  it('chưa đọc được cài đặt: chỉ in tên mặc định, không có địa chỉ, hotline', () => {
    const body = html(buildOrderPaidMail(order()), BARE_CONTEXT);
    expect(body).toContain('Tên mặc định');
    expect(body).not.toContain('Phạm Văn Chiêu');
    expect(body).not.toContain('Hotline');
    expect(body).not.toContain('trả lời thư này');
    expect(body).toContain('href="http://shop.local/account/orders/DH001430"');
  });

  it('mailContextOf: lấy tên, website, email liên hệ từ cài đặt; thiếu cài đặt thì dùng giá trị mặc định', () => {
    expect(CONTEXT).toEqual({
      shopName: 'LuxBerry Beauty',
      frontendUrl: 'http://localhost:3000',
      shopAddress: '225 Đường Phạm Văn Chiêu, An Hội Tây, Hồ Chí Minh, Vietnam',
      shopHotline: '19006750',
      shopEmail: 'luxberry.shop168@gmail.com',
      mapsUrl: 'https://www.google.com/maps/search/?api=1&query=LuxBerry',
    });
    expect(BARE_CONTEXT).toEqual({
      shopName: 'Tên mặc định',
      frontendUrl: 'http://shop.local',
      shopAddress: null,
      shopHotline: null,
      shopEmail: null,
      mapsUrl: null,
    });
  });
});

describe('thư lịch hẹn tư vấn', () => {
  const appointment = (overrides: Partial<AppointmentNotificationEvent> = {}): AppointmentNotificationEvent => ({
    outboxId: 42,
    kind: 'confirmed',
    appointmentId: 'LH-20261206-001',
    customerCode: 'KH0401',
    customerName: 'Trần Thị Ánh Nguyệt',
    email: 'nguyet@example.com',
    serviceName: 'Soi da và tư vấn chăm sóc da',
    startsAt: '2026-12-06T09:00:00+07:00',
    endsAt: '2026-12-06T09:30:00+07:00',
    previousStartsAt: null,
    previousEndsAt: null,
    note: 'Da dầu, hay nổi mụn <vùng chữ T>',
    cancelReason: null,
    cancelledBy: null,
    ...overrides,
  });

  it('confirmed: tiêu đề theo giờ Việt Nam, bảng thông tin, logo inline, các liên kết', () => {
    const mail = buildAppointmentMail(appointment(), CONTEXT);
    expect(mail).toMatchObject({ to: 'nguyet@example.com', template: 'appointment' });
    expect(mail?.subject).toBe('Xác nhận lịch hẹn · 09:00 Chủ Nhật 06/12 · LuxBerry Beauty');
    const body = html(mail);
    [
      'Đã xác nhận lịch tư vấn',
      'chăm sóc da cùng LuxBerry Beauty',
      'Xin chào Trần Thị Ánh Nguyệt',
      'Soi da và tư vấn chăm sóc da',
      'Chủ Nhật, 06/12/2026',
      '09:00 – 09:30',
      'LuxBerry Beauty, 225 Đường Phạm Văn Chiêu, An Hội Tây, Hồ Chí Minh, Vietnam',
      'LH-20261206-001',
      'Da dầu, hay nổi mụn &lt;vùng chữ T&gt;',
      'Đến sớm 5–10 phút',
      'gọi hotline 19006750',
    ].forEach((text) => expect(body).toContain(text));
    expect(body).toContain('src="cid:luxberry-logo"');
    expect(body).toContain('href="http://localhost:3000/appointments/LH-20261206-001"');
    expect(body).toContain('href="https://www.google.com/maps/search/?api=1&amp;query=LuxBerry"');
    expect(body).toContain('href="https://calendar.google.com/calendar/render?action=TEMPLATE&amp;');
    // Google Calendar nhận giờ UTC.
    expect(body).toContain('dates=20261206T020000Z%2F20261206T023000Z');
    expect(body).not.toContain('line-through');
  });

  it('rescheduled: có dòng Lịch cũ (gạch ngang) với giờ cũ', () => {
    const mail = buildAppointmentMail(
      appointment({
        kind: 'rescheduled',
        startsAt: '2026-12-07T14:00:00+07:00',
        endsAt: '2026-12-07T14:30:00+07:00',
        previousStartsAt: '2026-12-06T09:00:00+07:00',
        previousEndsAt: '2026-12-06T09:30:00+07:00',
      }),
      CONTEXT,
    );
    expect(mail?.subject).toBe('Lịch hẹn đã đổi · 14:00 Thứ Hai 07/12 · LuxBerry Beauty');
    const body = html(mail);
    expect(body).toContain('Đã đổi lịch tư vấn');
    expect(body).toContain('Thứ Hai, 07/12/2026');
    expect(body).toContain('Lịch cũ');
    expect(body).toMatch(/line-through;">Chủ Nhật, 06\/12\/2026 · 09:00 – 09:30</);
    expect(body).toContain('Thêm vào Google Calendar');
  });

  it('cancelled: gạch ngày giờ đã huỷ, có lý do huỷ, không mời thêm vào lịch hay chỉ đường', () => {
    const mail = buildAppointmentMail(appointment({ kind: 'cancelled', cancelReason: 'Bận việc đột xuất' }), CONTEXT);
    expect(mail?.subject).toBe('Đã huỷ lịch hẹn · 09:00 Chủ Nhật 06/12 · LuxBerry Beauty');
    const body = html(mail);
    expect(body).toContain('Đã huỷ lịch tư vấn');
    expect(body).toMatch(/line-through;">Chủ Nhật, 06\/12\/2026</);
    expect(body).toMatch(/line-through;">09:00 – 09:30</);
    expect(body).toContain('Lý do huỷ');
    expect(body).toContain('Bận việc đột xuất');
    expect(body).toContain('href="http://localhost:3000/appointments/LH-20261206-001"');
    expect(body).not.toContain('Thêm vào Google Calendar');
    expect(body).not.toContain('Chỉ đường');
    expect(body).not.toContain('Đến sớm 5–10 phút');
    expect(body).not.toContain('vùng chữ T');
  });

  it('chưa đọc được cài đặt: tên mặc định, không có địa điểm, chỉ đường, hotline tự đoán', () => {
    const mail = buildAppointmentMail(appointment(), BARE_CONTEXT);
    expect(mail?.subject).toBe('Xác nhận lịch hẹn · 09:00 Chủ Nhật 06/12 · Tên mặc định');
    const body = html(mail, BARE_CONTEXT);
    expect(body).not.toContain('Địa điểm');
    expect(body).not.toContain('Chỉ đường');
    expect(body).not.toContain('hotline');
    expect(body).not.toContain('location=');
    expect(body).toContain('href="http://shop.local/appointments/LH-20261206-001"');
    expect(body).toContain('Thêm vào Google Calendar');
  });

  it('không có email, loại thư lạ hoặc giờ hỏng thì không gửi', () => {
    expect(buildAppointmentMail(appointment({ email: ' ' }), CONTEXT)).toBeNull();
    expect(buildAppointmentMail(appointment({ kind: 'noshow' as never }), CONTEXT)).toBeNull();
    expect(buildAppointmentMail(appointment({ startsAt: 'không phải ngày' }), CONTEXT)).toBeNull();
  });

  it('dedupKey theo dòng outbox: phát lại cùng dòng là trùng, mỗi dòng là một thư', () => {
    const booking = appointment({ outboxSource: 'booking' });
    expect(dedupKey(KAFKA_TOPIC.APPOINTMENT_NOTIFICATION, booking)).toBe('appointment-notification:booking:42');
    expect(dedupKey(KAFKA_TOPIC.APPOINTMENT_NOTIFICATION, appointment({ outboxSource: 'booking', outboxId: 43 }))).toBe(
      'appointment-notification:booking:43',
    );
  });

  it('dedupKey luôn có namespace booking, không bao giờ là khoá cũ của outbox chatbot (đã gỡ)', () => {
    expect(dedupKey(KAFKA_TOPIC.APPOINTMENT_NOTIFICATION, appointment())).toBe('appointment-notification:booking:42');
    expect(dedupKey(KAFKA_TOPIC.APPOINTMENT_NOTIFICATION, appointment())).not.toBe('appointment-notification:42');
  });

  describe('reminder: thư nhắc lịch', () => {
    // Cron của booking chạy khoảng 24 giờ trước giờ hẹn (09:00 Chủ Nhật 06/12).
    const NOW = new Date('2026-12-05T09:15:00+07:00');

    it('tiêu đề "Nhắc lịch hẹn ngày mai · HH:mm …", bảng thông tin, vẫn mời thêm vào lịch và chỉ đường', () => {
      const mail = buildAppointmentMail(appointment({ kind: 'reminder', outboxSource: 'booking' }), CONTEXT, NOW);
      expect(mail?.subject).toBe('Nhắc lịch hẹn ngày mai · 09:00 Chủ Nhật 06/12 · LuxBerry Beauty');
      const body = html(mail);
      [
        'Sắp tới lịch tư vấn',
        'Hẹn gặp bạn tại buổi tư vấn sắp tới',
        'cửa hàng xin nhắc lịch hẹn tư vấn sắp tới của bạn.',
        'Chủ Nhật, 06/12/2026',
        '09:00 – 09:30',
        'LH-20261206-001',
        'Thêm vào Google Calendar',
        'Chỉ đường',
        'Đến sớm 5–10 phút',
        'vì đã đặt lịch tư vấn',
      ].forEach((text) => expect(body).toContain(text));
      expect(body).not.toContain('line-through');
      expect(body).not.toContain('Đặt lịch hẹn mới');
    });

    it('relay phát trễ sang chính ngày hẹn: "hôm nay"; xa hơn: in ngày', () => {
      const late = buildAppointmentMail(
        appointment({ kind: 'reminder' }),
        CONTEXT,
        new Date('2026-12-06T07:00:00+07:00'),
      );
      expect(late?.subject).toBe('Nhắc lịch hẹn hôm nay · 09:00 Chủ Nhật 06/12 · LuxBerry Beauty');
      const early = buildAppointmentMail(
        appointment({ kind: 'reminder' }),
        CONTEXT,
        new Date('2026-12-04T09:00:00+07:00'),
      );
      expect(early?.subject).toBe('Nhắc lịch hẹn ngày 06/12 · 09:00 Chủ Nhật 06/12 · LuxBerry Beauty');
    });
  });

  describe('cancelled do nhân viên huỷ (cancelledBy = staff)', () => {
    const staffCancelled = appointment({
      kind: 'cancelled',
      cancelReason: 'Chuyên viên nghỉ ốm',
      cancelledBy: 'staff',
      outboxSource: 'booking',
    });

    it('nói rõ cửa hàng huỷ, nêu lý do, xin lỗi và mời đặt lại', () => {
      const mail = buildAppointmentMail(staffCancelled, CONTEXT);
      expect(mail?.subject).toBe('Đã huỷ lịch hẹn · 09:00 Chủ Nhật 06/12 · LuxBerry Beauty');
      const body = html(mail);
      [
        'LuxBerry Beauty đã huỷ lịch tư vấn của bạn',
        'LuxBerry Beauty đã huỷ lịch hẹn của bạn vì lý do: Chuyên viên nghỉ ốm.',
        'mời bạn đặt lại lịch vào thời gian phù hợp',
        'Lý do huỷ',
        'Đặt lịch hẹn mới',
        'href="http://localhost:3000/appointments/new"',
      ].forEach((text) => expect(body).toContain(text));
      expect(body).toMatch(/line-through;">09:00 – 09:30</);
      expect(body).not.toContain('theo yêu cầu');
      expect(body).not.toContain('Thêm vào Google Calendar');
    });

    it('khách tự huỷ: vẫn là thư "theo yêu cầu", không có nút đặt lại', () => {
      const body = html(
        buildAppointmentMail(appointment({ kind: 'cancelled', cancelReason: 'Bận', cancelledBy: 'customer' }), CONTEXT),
      );
      expect(body).toContain('đã được huỷ theo yêu cầu');
      expect(body).not.toContain('Đặt lịch hẹn mới');
      expect(body).not.toContain('/appointments/new');
    });
  });

  describe('phòng tư vấn và lịch nhân viên đặt hộ', () => {
    const PREVIOUS = { previousStartsAt: '2026-12-05T09:00:00+07:00', previousEndsAt: '2026-12-05T09:30:00+07:00' };

    it('dòng "Phòng" có trong thư xác nhận, đổi giờ, nhắc lịch; không có trong thư huỷ', () => {
      const withRoom = (overrides: Partial<AppointmentNotificationEvent>) =>
        html(buildAppointmentMail(appointment({ roomName: 'Phòng tư vấn 2', ...overrides }), CONTEXT));
      for (const body of [
        withRoom({}),
        withRoom({ kind: 'rescheduled', ...PREVIOUS }),
        withRoom({ kind: 'reminder' }),
      ]) {
        expect(body).toMatch(/>Phòng<\/td>/);
        expect(body).toContain('Phòng tư vấn 2');
      }
      expect(withRoom({ kind: 'cancelled', cancelReason: 'Bận' })).not.toContain('Phòng tư vấn 2');
    });

    it('sự kiện cũ (không có roomName, source): thư như trước, không có dòng Phòng', () => {
      const body = html(buildAppointmentMail(appointment(), CONTEXT));
      expect(body).not.toMatch(/>Phòng<\/td>/);
      expect(body).toContain('lịch hẹn của bạn đã được ghi nhận thành công.');
      expect(body).toContain('vì vừa đặt lịch tư vấn');
    });

    it('nhân viên đặt hộ (source = staff): mở đầu "{cửa hàng} đã đặt lịch tư vấn cho bạn theo yêu cầu"', () => {
      const mail = buildAppointmentMail(appointment({ source: 'staff', roomName: 'Phòng tư vấn 1' }), CONTEXT);
      expect(mail?.subject).toBe('Xác nhận lịch hẹn · 09:00 Chủ Nhật 06/12 · LuxBerry Beauty');
      const body = html(mail);
      expect(body).toContain('Xin chào Trần Thị Ánh Nguyệt, LuxBerry Beauty đã đặt lịch tư vấn cho bạn theo yêu cầu.');
      expect(body).toContain('LuxBerry Beauty đã đặt lịch tư vấn theo yêu cầu của bạn (mã lịch LH-20261206-001)');
      expect(body).not.toContain('đã được ghi nhận thành công');
      expect(body).not.toContain('vì vừa đặt lịch tư vấn');
      expect(body).toContain('Thêm vào Google Calendar');
    });

    it('lịch nhân viên đặt hộ: thư đổi giờ / nhắc / huỷ giữ lời như cũ; tên cửa hàng lấy từ Cài đặt', () => {
      const reminder = html(buildAppointmentMail(appointment({ kind: 'reminder', source: 'staff' }), CONTEXT));
      expect(reminder).toContain('cửa hàng xin nhắc lịch hẹn tư vấn sắp tới của bạn.');
      expect(reminder).not.toContain('đã đặt lịch tư vấn cho bạn theo yêu cầu');
      const bare = buildAppointmentMail(appointment({ source: 'staff' }), BARE_CONTEXT);
      expect(html(bare, BARE_CONTEXT)).toContain('Tên mặc định đã đặt lịch tư vấn cho bạn theo yêu cầu.');
    });
  });
});

// jest.config.cts đặt TZ=UTC cho cả bộ test của mail, giống container.
describe('giờ Việt Nam khi máy chủ chạy UTC (container mail)', () => {
  it('18:30 UTC là 01:30 sáng hôm sau ở Việt Nam', () => {
    // Bảo đảm phép thử thật sự chạy ở UTC (máy dev có thể đang ở giờ Việt Nam).
    expect(new Date('2026-12-01T18:30:00Z').getTimezoneOffset()).toBe(0);
    const mail = buildAppointmentMail(
      {
        outboxId: 1,
        kind: 'confirmed',
        appointmentId: 'LH-20261202-001',
        customerCode: 'KH0401',
        customerName: 'An',
        email: 'an@example.com',
        serviceName: 'Tư vấn',
        startsAt: '2026-12-01T18:30:00Z',
        endsAt: '2026-12-01T19:00:00Z',
        previousStartsAt: null,
        previousEndsAt: null,
        note: null,
        cancelReason: null,
        cancelledBy: null,
      },
      CONTEXT,
    );
    expect(mail?.subject).toBe('Xác nhận lịch hẹn · 01:30 Thứ Tư 02/12 · LuxBerry Beauty');
    expect(html(mail)).toContain('Thứ Tư, 02/12/2026');
    expect(formatDateTime('2026-12-01T18:30:00Z')).toBe('02/12/2026 01:30');
  });
});
