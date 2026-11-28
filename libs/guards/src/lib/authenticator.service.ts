import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { ClientGrpc } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { GRPC_SERVICES } from '@common/configuration/grpc.config';
import { HTTP_MESSAGE } from '@common/constants/enum/http-message.enum';
import { AUTHORIZER_GRPC_SERVICE, AuthorizerGrpcService } from '@common/interfaces/grpc/authorizer';
import { AuthCacheService } from './auth-cache.service';
import { isObviouslyInvalid } from './utils/auth-cache.util';
import { AuthOutcome } from './utils/access-decision.util';
import { toAuthorizedUser } from './utils/authorized-user.util';

/** Authorizer không trả lời trong chừng này mili giây thì coi là không sẵn sàng (503). */
const AUTHORIZER_TIMEOUT_MS = 5000;

/**
 * Đổi một access token thành người dùng đã xác thực: tìm trong bộ đệm Redis theo băm của token, trượt thì gọi
 * authorizer qua gRPC (kiểm chữ ký bằng JWKS, lấy vai trò và quyền từ user-access) rồi lưu đệm với thời hạn ngắn.
 */
@Injectable()
export class AuthenticatorService implements OnModuleInit {
  private readonly logger = new Logger(AuthenticatorService.name);
  private authorizer!: AuthorizerGrpcService;

  constructor(
    @Inject(GRPC_SERVICES.AUTHORIZER_SERVICE) private readonly authorizerClient: ClientGrpc,
    private readonly cache: AuthCacheService,
  ) {}

  onModuleInit() {
    // Kênh gRPC chỉ kết nối khi có lời gọi đầu tiên, nên BFF vẫn khởi động được khi authorizer chưa chạy.
    this.authorizer = this.authorizerClient.getService<AuthorizerGrpcService>(AUTHORIZER_GRPC_SERVICE);
  }

  async authenticate(token: string | null, processId?: string): Promise<AuthOutcome> {
    if (!token) return { kind: 'none' };
    // Token rác hoặc đã quá hạn bị từ chối ngay, không tốn lời gọi và không phụ thuộc việc authorizer có đang chạy.
    if (isObviouslyInvalid(token)) return { kind: 'invalid' };

    const cached = await this.cache.lookup(token);
    if (cached.user) return { kind: 'user', user: cached.user };

    try {
      const response = await firstValueFrom(
        this.authorizer.verifyUserToken({ token, processId }).pipe(timeout(AUTHORIZER_TIMEOUT_MS)),
      );
      const result = response?.data;
      if (response?.code !== HTTP_MESSAGE.OK || !result?.valid || !result.user?.id) return { kind: 'invalid' };

      const user = toAuthorizedUser(result.user);
      await this.cache.store(token, user, result.expiresAt, cached.generation);
      return { kind: 'user', user };
    } catch (error) {
      this.logger.error('Không gọi được authorizer qua gRPC: ' + (error as Error).message);
      return { kind: 'unavailable' };
    }
  }
}
