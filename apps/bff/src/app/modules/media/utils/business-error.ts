import { HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@common/constants/enum/error-code.enum';

/**
 * Lỗi nghiệp vụ phát sinh ngay tại BFF. Mang đúng hai trường `code` và `statusCode` như lỗi các dịch vụ gửi về qua TCP,
 * nên ExceptionInterceptor đổi sang thông báo tiếng Việt theo ERROR_MESSAGES mà không cần xử lý riêng.
 */
export class BusinessError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly statusCode: HttpStatus,
    readonly details?: unknown,
  ) {
    super(code);
  }
}
