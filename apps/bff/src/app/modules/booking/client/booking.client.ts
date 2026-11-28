import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { catchError, firstValueFrom, throwError, timeout, TimeoutError } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { isTransportError } from '../../auth/utils/tcp.util';
import { BffBusinessError } from '../../order/client/business-error';
import { BffBookingConfig, bffBookingConfig } from './bff-booking.config';

/**
 * Gọi dịch vụ booking qua TCP, luôn có thời hạn chờ. Quá hạn hoặc không kết nối được thì trả 503 SERVICE_UNAVAILABLE
 * thay vì để request treo; lỗi nghiệp vụ của booking (`{ code, statusCode, details: { reason } }`) giữ nguyên để
 * ExceptionInterceptor trả đúng HTTP status và thông báo tiếng Việt.
 */
@Injectable()
export class BookingClient {
  constructor(
    @Inject(TCP_SERVICES.BOOKING_SERVICE) private readonly client: TcpClient,
    @Inject(bffBookingConfig.KEY) private readonly config: BffBookingConfig,
  ) {}

  async send<TResult, TInput = unknown>(pattern: string, data: TInput, processId?: string): Promise<TResult> {
    const response = await firstValueFrom(
      this.client.send<TResult, TInput>(pattern, { data, processId }).pipe(
        timeout(this.config.timeoutMs),
        catchError((error: unknown) =>
          throwError(() =>
            error instanceof TimeoutError || isTransportError(error)
              ? new BffBusinessError('SERVICE_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE, { service: 'booking' })
              : error,
          ),
        ),
      ),
    );
    return response?.data as TResult;
  }
}
