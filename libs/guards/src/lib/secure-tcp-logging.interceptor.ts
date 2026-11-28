import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { redactSecrets } from './utils/redact.util';

/**
 * Ghi log lời gọi TCP giống TcpLoggingInterceptor nhưng CHE mật khẩu và token trong tham số.
 * Các dịch vụ xác thực (authorizer, user-access) nhận mật khẩu qua TCP nên không được dùng bản ghi nguyên tham số.
 */
@Injectable()
export class SecureTcpLoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('TCP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const startedAt = Date.now();
    const handlerName = context.getHandler().name;
    const param = (context.getArgs()[0] ?? {}) as { processId?: string };
    const processId = param.processId;

    this.logger.log(`Bắt đầu '${processId}' >> ${handlerName} >> tham số: ${JSON.stringify(redactSecrets(param))}`);

    return next
      .handle()
      .pipe(tap(() => this.logger.log(`Kết thúc '${processId}' >> ${handlerName} sau ${Date.now() - startedAt} ms`)));
  }
}
