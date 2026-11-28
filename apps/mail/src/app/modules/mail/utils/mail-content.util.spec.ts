import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { OrderEvent } from '@common/interfaces/queue/events.interface';
import {
  buildEmailVerificationMail,
  buildOrderConfirmedMail,
  buildOrderCreatedMail,
  buildOrderPaidMail,
  buildOrderStatusChangedMail,
  buildUserRegisteredMail,
  dedupKey,
  MailContext,
  renderMail,
} from './mail-content.util';

const TEMPLATE_DIR = join(__dirname, '..', '..', '..', '..', 'assets', 'templates');
const TEMPLATES = Object.fromEntries(
  readdirSync(TEMPLATE_DIR)
    .filter((file) => file.endsWith('.ejs'))
    .map((file) => [file.replace(/\.ejs$/, ''), readFileSync(join(TEMPLATE_DIR, file), 'utf8')]),
);

const CONTEXT: MailContext = { shopName: 'LuxBerry Beauty', frontendUrl: 'http://localhost:3000/' };

const order = (overrides: Partial<OrderEvent> = {}): OrderEvent => ({
  orderCode: 'DH001430',
  customerCode: 'KH0401',
  customerName: 'Trần Thị Ánh Nguyệt',
  customerEmail: 'nguyet@example.com',
  status: ORDER_STATUS.PENDING_CONFIRMATION,
  paymentMethod: PAYMENT_METHOD.COD,
  paymentStatus: PAYMENT_STATUS.UNPAID,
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

const html = (mail: ReturnType<typeof buildOrderCreatedMail>) => {
  if (!mail) throw new Error('Không có thư');
  return renderMail(TEMPLATES, mail, CONTEXT);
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

  it('order-paid: xác nhận đã nhận tiền', () => {
    const mail = buildOrderPaidMail(order({ paymentMethod: PAYMENT_METHOD.SEPAY, paymentStatus: PAYMENT_STATUS.PAID }));
    expect(mail?.subject).toBe('Đã nhận thanh toán cho đơn hàng DH001430');
    expect(html(mail)).toContain('569.000 ₫');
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
});
