import { HttpStatus } from '@nestjs/common';
import { ERROR_CODE, ErrorCode } from '@common/constants/enum/error-code.enum';

export interface ClassifiedError {
  code: ErrorCode;
  status: HttpStatus;
}

/** Thân lỗi của endpoint token theo OAuth 2.0 (RFC 6749 mục 5.2). */
export interface TokenErrorBody {
  error?: string;
  error_description?: string;
}

export type TokenGrant = 'password' | 'refresh' | 'code';

const unavailable: ClassifiedError = {
  code: ERROR_CODE.IDENTITY_PROVIDER_ERROR,
  status: HttpStatus.SERVICE_UNAVAILABLE,
};

/**
 * Đổi lỗi của endpoint token Keycloak sang mã lỗi nghiệp vụ. Các dạng lỗi dưới đây đã được thử trực tiếp với
 * Keycloak 25: sai mật khẩu hay email không tồn tại → 401 `invalid_grant` "Invalid user credentials";
 * tài khoản bị tắt → 400 `invalid_grant` "Account disabled"; phiên đã đăng xuất → 400 `invalid_grant` "Session not active".
 * `status` vắng mặt nghĩa là không nhận được phản hồi (mất kết nối).
 */
export const classifyTokenError = (
  status: number | undefined,
  body: TokenErrorBody | undefined,
  grant: TokenGrant,
): ClassifiedError => {
  if (body?.error !== 'invalid_grant' || !status || status >= 500) return unavailable;

  if (/account disabled/i.test(body.error_description ?? '')) {
    return { code: ERROR_CODE.USER_BLOCKED, status: HttpStatus.FORBIDDEN };
  }
  if (grant === 'refresh') return { code: ERROR_CODE.INVALID_TOKEN, status: HttpStatus.UNAUTHORIZED };
  if (grant === 'code') return { code: ERROR_CODE.GOOGLE_LOGIN_FAILED, status: HttpStatus.BAD_REQUEST };
  return { code: ERROR_CODE.INVALID_CREDENTIALS, status: HttpStatus.UNAUTHORIZED };
};

/** Đổi lỗi của Admin REST API sang mã lỗi nghiệp vụ. */
export const classifyAdminError = (status: number | undefined): ClassifiedError => {
  if (status === HttpStatus.CONFLICT) return { code: ERROR_CODE.EMAIL_EXISTS, status: HttpStatus.CONFLICT };
  if (status === HttpStatus.NOT_FOUND) return { code: ERROR_CODE.USER_NOT_FOUND, status: HttpStatus.NOT_FOUND };
  return unavailable;
};

/** Keycloak trả id của người dùng vừa tạo ở cuối header `Location`. */
export const splitLocationId = (location: string | undefined): string | null => {
  const id = location?.split('/').pop();
  return id ? id : null;
};
