import { HttpStatus } from '@nestjs/common';
import { catchError, firstValueFrom, throwError, timeout, TimeoutError } from 'rxjs';
import { ERROR_MESSAGES, ErrorCode } from '@common/constants/enum/error-code.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';

/**
 * Thời hạn chờ mặc định của một lời gọi TCP. Lời gọi chậm nhất của nhóm (đăng ký, tạo tài khoản quản trị) đi qua
 * user-access → authorizer → Keycloak, thường dưới vài giây; quá mức này coi như dịch vụ không trả lời.
 */
export const TCP_CALL_TIMEOUT_MS = 15_000;

/**
 * Lỗi nghiệp vụ phát sinh ngay trong BFF. Mang `code` và `statusCode` giống lỗi nhận qua TCP, nên ExceptionInterceptor
 * trả đúng khuôn `{ success: false, message, data: { code } }` với thông báo tiếng Việt của mã đó.
 */
export class BusinessError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly statusCode: HttpStatus,
    readonly details?: unknown,
  ) {
    super(ERROR_MESSAGES[code]);
    this.name = 'BusinessError';
  }
}

/** Lỗi ở tầng kết nối (dịch vụ chưa chạy, vừa dừng, mất kết nối), khác với lỗi nghiệp vụ dịch vụ trả về. */
export const isTransportError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; message?: unknown; errors?: unknown };
  const code = typeof candidate.code === 'string' ? candidate.code : '';
  // Node gộp lỗi của IPv4 và IPv6 vào AggregateError khi kết nối tới localhost.
  const nested = Array.isArray(candidate.errors) && candidate.errors.some(isTransportError);
  return (
    nested ||
    /^E(CONNREFUSED|CONNRESET|PIPE|HOSTUNREACH|TIMEDOUT)$/.test(code) ||
    candidate.message === 'Connection closed'
  );
};

/**
 * Gửi một thông điệp TCP và trả phần `data` của phản hồi. Lỗi nghiệp vụ của dịch vụ được ném nguyên dạng cho
 * ExceptionInterceptor; dịch vụ không chạy hoặc không trả lời kịp thì trả 503 SERVICE_UNAVAILABLE thay vì 500 hay treo.
 */
export const tcpCall = async <TResult, TInput = unknown>(
  client: TcpClient,
  pattern: string,
  data: TInput,
  processId?: string,
  timeoutMs: number = TCP_CALL_TIMEOUT_MS,
): Promise<TResult> => {
  const response = await firstValueFrom(
    client.send<TResult, TInput>(pattern, { data, processId }).pipe(
      timeout(timeoutMs),
      catchError((error: unknown) =>
        throwError(() =>
          error instanceof TimeoutError || isTransportError(error)
            ? new BusinessError('SERVICE_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE)
            : error,
        ),
      ),
    ),
  );
  return response.data as TResult;
};
