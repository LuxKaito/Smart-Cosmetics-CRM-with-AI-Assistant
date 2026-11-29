import { ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { normalizeIp, ThrottlerGuard } from '@nestjs/throttler';
import { clientIp, ProxyAwareRequest } from '@common/configuration/proxy.util';
import { MetadataKeys } from '@common/constants/common.constant';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { guardException } from './utils/access-decision.util';

type HandleRequestProps = Parameters<ThrottlerGuard['handleRequest']>[0];

/**
 * ThrottlerGuard của @nestjs/throttler với hai điều chỉnh cho BFF:
 * - lỗi 429 trả đúng khuôn `{ success: false, message, data: { code: 'TOO_MANY_REQUESTS' } }` mà frontend đọc;
 * - Redis (nơi giữ bộ đếm) gặp sự cố thì cho yêu cầu đi tiếp thay vì trả 500 cho mọi người dùng;
 * - đếm theo địa chỉ người dùng thật (`clientIp`): sau Cloudflare là CF-Connecting-IP, chỉ khi TRUST_PROXY tin proxy đó.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  private lastStorageErrorAt = 0;

  protected override async handleRequest(requestProps: HandleRequestProps): Promise<boolean> {
    try {
      return await super.handleRequest(requestProps);
    } catch (error) {
      // HttpException là lỗi 429 do chính guard ném; mọi lỗi khác đến từ kho đếm (Redis).
      if (error instanceof HttpException) throw error;
      // Mỗi phút ghi một dòng là đủ để biết, không làm đầy log khi Redis ngừng lâu.
      if (Date.now() - this.lastStorageErrorAt > 60_000) {
        this.lastStorageErrorAt = Date.now();
        this.logger.error(
          'Không ghi được bộ đếm giới hạn tần suất, tạm cho yêu cầu đi tiếp: ' + (error as Error).message,
        );
      }
      return true;
    }
  }

  /** IPv6 được gom theo dải (mặc định của thư viện), để một máy không né được giới hạn bằng cách đổi địa chỉ trong dải. */
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    return normalizeIp(clientIp(req as unknown as ProxyAwareRequest));
  }

  protected override async throwThrottlingException(context: ExecutionContext): Promise<void> {
    const request = context.switchToHttp().getRequest<Record<string, string | undefined>>();
    throw guardException(HttpStatus.TOO_MANY_REQUESTS, ERROR_CODE.TOO_MANY_REQUESTS, request[MetadataKeys.PROCESS_ID]);
  }

  /** Ngữ cảnh không phải HTTP (TCP, gRPC) không có request Express để lấy địa chỉ IP. */
  protected override async shouldSkip(context: ExecutionContext): Promise<boolean> {
    return context.getType() !== 'http';
  }
}
