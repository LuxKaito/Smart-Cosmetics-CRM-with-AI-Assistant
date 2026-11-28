import { HttpStatus } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { ErrorCode } from '@common/constants/enum/error-code.enum';

/** Dạng lỗi nghiệp vụ đi qua TCP từ dịch vụ về BFF. */
export interface RpcErrorPayload {
  code: ErrorCode;
  statusCode: HttpStatus;
  message: string;
  details?: unknown;
}

/**
 * Lỗi nghiệp vụ ném từ dịch vụ. BFF đọc `code` để chọn thông báo tiếng Việt và `statusCode` để trả HTTP status.
 */
export const rpcError = (code: ErrorCode, statusCode: HttpStatus, details?: unknown): RpcException => {
  const payload: RpcErrorPayload = { code, statusCode, message: code, details };
  return new RpcException(payload);
};
