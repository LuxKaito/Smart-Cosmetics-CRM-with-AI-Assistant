import { CallHandler, ExecutionContext, HttpException, HttpStatus, Logger, NestInterceptor } from '@nestjs/common';
import { catchError, map, Observable } from 'rxjs';
import { Request } from 'express';
import { MetadataKeys } from '@common/constants/common.constant';
import { ERROR_CODE, ERROR_MESSAGES, isErrorCode } from '@common/constants/enum/error-code.enum';
import { ErrorDataDto, ResponseDto } from '@common/interfaces/gateway/response.interface';

type TrackedRequest = Request & { [MetadataKeys.PROCESS_ID]?: string; [MetadataKeys.START_TIME]?: number };

interface NormalizedError {
  status: number;
  code: string;
  message: string;
  details?: unknown;
}

const isHttpStatus = (value: unknown): value is number => typeof value === 'number' && value >= 400 && value <= 599;

/**
 * Chuẩn hoá mọi phản hồi của BFF về khuôn `{ success, message, data }`.
 * - Thành công: gắn `processID` và `duration`.
 * - Lỗi nghiệp vụ từ dịch vụ (đi qua TCP dưới dạng `{ code, statusCode, details }`): giữ mã lỗi, đổi thông báo
 *   sang tiếng Việt theo `ERROR_MESSAGES`.
 * - Lỗi của chính BFF (`HttpException`, ví dụ ValidationPipe): giữ HTTP status.
 * - Lỗi còn lại: trả 500 với thông báo chung, không lộ nội dung lỗi gốc ra ngoài.
 */
export class ExceptionInterceptor implements NestInterceptor {
  private readonly logger = new Logger(ExceptionInterceptor.name);

  intercept(context: ExecutionContext, next: CallHandler): Observable<ResponseDto<unknown>> {
    const request = context.switchToHttp().getRequest<TrackedRequest>();
    const processID = request[MetadataKeys.PROCESS_ID];
    const startTime = request[MetadataKeys.START_TIME] ?? Date.now();
    const duration = () => `${Date.now() - startTime} ms`;

    return next.handle().pipe(
      map((data: ResponseDto<unknown>) => {
        data.processID = processID;
        data.duration = duration();
        return data;
      }),
      catchError((error: unknown) => {
        const normalized = ExceptionInterceptor.normalize(error);
        if (normalized.status >= HttpStatus.INTERNAL_SERVER_ERROR) {
          this.logger.error({ processID, error });
        }

        const data: ErrorDataDto = { code: normalized.code, details: normalized.details };
        throw new HttpException(
          new ResponseDto<ErrorDataDto>({
            success: false,
            message: normalized.message,
            data,
            statusCode: normalized.status,
            processID,
            duration: duration(),
          }),
          normalized.status,
        );
      }),
    );
  }

  private static normalize(error: unknown): NormalizedError {
    if (error instanceof HttpException) {
      const status = error.getStatus();
      const body = error.getResponse();
      const detail = typeof body === 'object' && body !== null ? (body as { message?: unknown }).message : body;

      if (status === HttpStatus.BAD_REQUEST) {
        return {
          status,
          code: ERROR_CODE.VALIDATION_ERROR,
          message: ERROR_MESSAGES[ERROR_CODE.VALIDATION_ERROR],
          details: detail,
        };
      }
      if (status < HttpStatus.INTERNAL_SERVER_ERROR) {
        return { status, code: HttpStatus[status] ?? ERROR_CODE.INTERNAL_ERROR, message: error.message };
      }
    }

    // Lỗi nghiệp vụ ném bằng rpcError() ở dịch vụ, nhận qua TCP.
    const rpc = error as { code?: unknown; statusCode?: unknown; details?: unknown } | null;
    if (rpc && isErrorCode(rpc.code) && isHttpStatus(rpc.statusCode)) {
      return { status: rpc.statusCode, code: rpc.code, message: ERROR_MESSAGES[rpc.code], details: rpc.details };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: ERROR_CODE.INTERNAL_ERROR,
      message: ERROR_MESSAGES[ERROR_CODE.INTERNAL_ERROR],
    };
  }
}
