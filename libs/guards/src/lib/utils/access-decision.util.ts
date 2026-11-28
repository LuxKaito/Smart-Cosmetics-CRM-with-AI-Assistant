import { HttpException, HttpStatus } from '@nestjs/common';
import { CookieNames } from '@common/constants/common.constant';
import { ERROR_CODE, ERROR_MESSAGES, ErrorCode } from '@common/constants/enum/error-code.enum';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { ErrorDataDto, ResponseDto } from '@common/interfaces/gateway/response.interface';

/** Phần của request mà Guard cần; khai hẹp để không phụ thuộc kiểu của Express. */
export interface RequestLike {
  cookies?: Record<string, string | undefined>;
  headers?: Record<string, string | string[] | undefined>;
}

/** Access token từ cookie httpOnly (trình duyệt), nếu không có thì từ header `Authorization: Bearer` (Swagger, công cụ). */
export const extractAccessToken = (request: RequestLike): string | null => {
  const fromCookie = request.cookies?.[CookieNames.ACCESS_TOKEN];
  if (fromCookie) return fromCookie;

  const header = request.headers?.['authorization'];
  const match = typeof header === 'string' ? /^Bearer\s+(\S+)\s*$/i.exec(header) : null;
  return match ? match[1] : null;
};

/** Kết quả xác thực token của một request. */
export type AuthOutcome =
  | { kind: 'none' } // request không mang token
  | { kind: 'invalid' } // token sai, hết hạn, đã bị thu hồi, hoặc không còn người dùng
  | { kind: 'unavailable' } // không hỏi được authorizer
  | { kind: 'user'; user: AuthorizedUser };

export type AccessDecision =
  { allow: true; user?: AuthorizedUser } | { allow: false; status: HttpStatus; code: ErrorCode };

const deny = (status: HttpStatus, code: ErrorCode): AccessDecision => ({ allow: false, status, code });

/**
 * Quyết định cho một request đi tiếp hay không.
 * - Route công khai (không có metadata, hoặc secured = false và không optional): luôn cho qua.
 * - Route bắt buộc đăng nhập: thiếu token 401 AUTH_REQUIRED, token hỏng 401 INVALID_TOKEN, bị khoá 403 USER_BLOCKED.
 * - Route nhận cả khách vãng lai: token hỏng nhưng trình duyệt còn refresh token thì vẫn trả 401, vì frontend gặp 401
 *   sẽ làm mới phiên rồi gọi lại; nếu lặng lẽ coi là khách vãng lai, thao tác của người đang đăng nhập (ví dụ thêm vào
 *   giỏ) sẽ rơi vào giỏ tạm. Không còn refresh token thì đúng là khách vãng lai.
 * - Không hỏi được authorizer: 503, không phải 401, để frontend không xoá phiên của người dùng.
 */
export const decideAccess = (
  route: { secured: boolean; optional: boolean },
  outcome: AuthOutcome,
  hasRefreshCookie: boolean,
): AccessDecision => {
  if (!route.secured && !route.optional) return { allow: true };

  if (outcome.kind === 'unavailable') return deny(HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODE.SERVICE_UNAVAILABLE);

  if (outcome.kind === 'user') {
    if (!outcome.user.isBlocked) return { allow: true, user: outcome.user };
    return route.secured ? deny(HttpStatus.FORBIDDEN, ERROR_CODE.USER_BLOCKED) : { allow: true };
  }

  if (route.secured) {
    return deny(HttpStatus.UNAUTHORIZED, outcome.kind === 'none' ? ERROR_CODE.AUTH_REQUIRED : ERROR_CODE.INVALID_TOKEN);
  }
  return hasRefreshCookie ? deny(HttpStatus.UNAUTHORIZED, ERROR_CODE.INVALID_TOKEN) : { allow: true };
};

/**
 * Lỗi ném từ Guard. Guard chạy TRƯỚC interceptor nên ExceptionInterceptor của BFF không bọc được lỗi này; vì vậy thân
 * phản hồi được dựng sẵn đúng khuôn `{ success: false, message, data: { code } }` mà frontend đọc.
 */
export const guardException = (status: HttpStatus, code: ErrorCode, processID?: string): HttpException =>
  new HttpException(
    new ResponseDto<ErrorDataDto>({
      success: false,
      message: ERROR_MESSAGES[code],
      data: { code },
      statusCode: status,
      processID,
    }),
    status,
  );
