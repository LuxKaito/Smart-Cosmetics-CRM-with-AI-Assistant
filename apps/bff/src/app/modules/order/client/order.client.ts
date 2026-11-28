import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { catchError, map, Observable, throwError, timeout, TimeoutError } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { BffBusinessError } from './business-error';
import { BffOrderConfig, bffOrderConfig } from './bff-order.config';

/** Lỗi kết nối TCP: dịch vụ chưa chạy hoặc vừa dừng. */
const isConnectionError = (error: unknown): boolean => {
  const candidate = error as { code?: unknown; message?: unknown; errors?: unknown } | null;
  if (!candidate || typeof candidate !== 'object') return false;
  const code = typeof candidate.code === 'string' ? candidate.code : '';
  const message = typeof candidate.message === 'string' ? candidate.message : '';
  // Node gộp lỗi của IPv4 và IPv6 vào AggregateError khi kết nối tới localhost.
  const nested = Array.isArray(candidate.errors) ? candidate.errors.some(isConnectionError) : false;
  return nested || /^E(CONNREFUSED|CONNRESET|PIPE|HOSTUNREACH|TIMEDOUT)$/.test(code) || message === 'Connection closed';
};

/**
 * Gọi dịch vụ order qua TCP, luôn có thời hạn chờ. Quá hạn hoặc không kết nối được thì trả 503 SERVICE_UNAVAILABLE
 * thay vì để request của trình duyệt treo; lỗi nghiệp vụ của order được giữ nguyên để ExceptionInterceptor xử lý.
 */
@Injectable()
export class OrderClient {
  constructor(
    @Inject(TCP_SERVICES.ORDER_SERVICE) private readonly client: TcpClient,
    @Inject(bffOrderConfig.KEY) private readonly config: BffOrderConfig,
  ) {}

  send<TResult, TInput = unknown>(
    pattern: string,
    data: TInput,
    processId: string,
    timeoutMs?: number,
  ): Observable<TResult> {
    return this.client.send<TResult, TInput>(pattern, { data, processId }).pipe(
      timeout(timeoutMs ?? this.config.timeoutMs),
      map((response) => response.data as TResult),
      catchError((error: unknown) =>
        throwError(() =>
          error instanceof TimeoutError || isConnectionError(error)
            ? new BffBusinessError('SERVICE_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE, { service: 'order' })
            : error,
        ),
      ),
    );
  }
}
