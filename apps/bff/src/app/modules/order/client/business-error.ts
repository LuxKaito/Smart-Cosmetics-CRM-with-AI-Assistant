import { HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@common/constants/enum/error-code.enum';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';

/**
 * Lỗi nghiệp vụ phát sinh ngay tại BFF. Mang hai trường `code` và `statusCode` như lỗi dịch vụ gửi về qua TCP,
 * nên ExceptionInterceptor đổi sang thông báo tiếng Việt theo ERROR_MESSAGES mà không cần xử lý riêng.
 */
export class BffBusinessError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly statusCode: HttpStatus,
    readonly details?: unknown,
  ) {
    super(code);
  }
}

/** Giỏ, voucher, đơn hàng gắn với mã khách hàng; tài khoản quản trị và nhân viên không có mã này. */
export const requireCustomerCode = (user: AuthorizedUser): string => {
  if (!user.customerCode) throw new BffBusinessError('CUSTOMER_REQUIRED', HttpStatus.FORBIDDEN);
  return user.customerCode;
};
