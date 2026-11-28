import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Injectable,
  NestInterceptor,
  PayloadTooLargeException,
} from '@nestjs/common';
import { catchError, Observable, throwError } from 'rxjs';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { BusinessError } from '../utils/business-error';

/**
 * Đặt TRƯỚC FileInterceptor. Khi tệp vượt giới hạn, multer ngắt việc nhận và Nest ném PayloadTooLargeException
 * với thông báo tiếng Anh; interceptor này đổi sang mã lỗi của hệ thống để frontend nhận thông báo tiếng Việt.
 */
@Injectable()
export class UploadErrorInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next
      .handle()
      .pipe(
        catchError((error: unknown) =>
          throwError(() =>
            error instanceof PayloadTooLargeException
              ? new BusinessError(ERROR_CODE.MEDIA_FILE_TOO_LARGE, HttpStatus.PAYLOAD_TOO_LARGE)
              : error,
          ),
        ),
      );
  }
}
