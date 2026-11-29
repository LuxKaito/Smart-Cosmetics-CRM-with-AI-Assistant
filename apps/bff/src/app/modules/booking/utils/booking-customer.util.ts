import { HttpStatus } from '@nestjs/common';
import { BOOKING_APPOINTMENT_CODE_PATTERN } from '@common/interfaces/gateway/booking/booking.dto';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { BookingActor, BookingCustomerTcpRequest } from '@common/interfaces/tcp/booking';
import { CustomerSummaryTcpResponse } from '@common/interfaces/tcp/user';
import { BffBusinessError, requireCustomerCode } from '../../order/client/business-error';

const textOrNull = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? '').trim();
  return trimmed ? trimmed : null;
};

/**
 * Phần "khách" của mọi yêu cầu TCP tới booking khi khách thao tác trên web. Mã, tên, email lấy từ người dùng đã xác
 * thực (UserGuard), điện thoại do nơi gọi tra user-access (chỉ cần khi đặt lịch). Không bao giờ lấy từ thân yêu cầu.
 * Tài khoản quản trị / nhân viên không có mã khách: 403 CUSTOMER_REQUIRED như giỏ hàng, đơn hàng.
 */
export const webCustomerOf = (user: AuthorizedUser, phone: string | null = null): BookingCustomerTcpRequest => {
  const customerCode = requireCustomerCode(user);
  const email = textOrNull(user.email);
  return {
    customerCode,
    customerName: textOrNull(user.name) ?? customerCode,
    customerEmail: email,
    customerPhone: textOrNull(phone),
    source: 'web',
    actor: { role: 'customer', id: customerCode, email },
  };
};

/**
 * Phần "khách" khi chatbot gọi `/internal/booking/*` thay khách. Mã khách lấy từ token khách mà BFF đã xác minh
 * (ChatbotCustomerGuard), tên, email, điện thoại tra lại từ user-access theo mã đó.
 */
export const chatbotCustomerOf = (customer: CustomerSummaryTcpResponse): BookingCustomerTcpRequest => {
  const email = textOrNull(customer.email);
  return {
    customerCode: customer.customerCode,
    customerName: textOrNull(customer.name) ?? customer.customerCode,
    customerEmail: email,
    customerPhone: textOrNull(customer.phone),
    source: 'chatbot',
    actor: { role: 'customer', id: customer.customerCode, email },
  };
};

/**
 * Khách mà nhân viên đặt hộ: tra ở user-access theo mã KH. Chỉ khách ĐÃ CÓ TÀI KHOẢN: không thấy là 404
 * CUSTOMER_NOT_FOUND, bị khoá là 422 CUSTOMER_BLOCKED. Tên, email, điện thoại lấy hết từ kết quả tra (khác web: không có
 * token khách để lấy), nên tra lỗi thì không đặt (lỗi 503 của user-access được ném tiếp, không nuốt).
 */
export const staffBookedCustomerOf = (
  customer: CustomerSummaryTcpResponse | null,
): Pick<BookingCustomerTcpRequest, 'customerCode' | 'customerName' | 'customerEmail' | 'customerPhone'> => {
  if (!customer) throw new BffBusinessError('CUSTOMER_NOT_FOUND', HttpStatus.NOT_FOUND);
  if (customer.isBlocked) throw new BffBusinessError('CUSTOMER_BLOCKED', HttpStatus.UNPROCESSABLE_ENTITY);
  return {
    customerCode: customer.customerCode,
    customerName: textOrNull(customer.name) ?? customer.customerCode,
    customerEmail: textOrNull(customer.email),
    customerPhone: textOrNull(customer.phone),
  };
};

/** Người thực hiện thao tác của nhân viên: users.id và email đăng nhập (ghi log, `cancelled_by = staff`). */
export const staffActorOf = (user: AuthorizedUser): BookingActor => ({
  role: 'staff',
  id: user.id,
  email: textOrNull(user.email),
});

/**
 * Mã lịch hẹn trên URL: bỏ khoảng trắng, viết hoa, phải có dạng `LH-YYYYMMDD-NNN` (hoặc `LB-…` của lịch chép từ
 * chatbot). Sai dạng thì trả 404 như mã không có thật, không cho biết mã nào tồn tại.
 */
export const appointmentCodeOf = (raw: string | undefined): string => {
  const code = (raw ?? '').trim().toUpperCase();
  if (!BOOKING_APPOINTMENT_CODE_PATTERN.test(code)) {
    throw new BffBusinessError('APPOINTMENT_NOT_FOUND', HttpStatus.NOT_FOUND);
  }
  return code;
};
