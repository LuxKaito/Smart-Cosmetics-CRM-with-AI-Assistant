import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CookieNames, MetadataKeys } from '@common/constants/common.constant';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { AuthenticatorService } from './authenticator.service';
import { decideAccess, extractAccessToken, guardException, RequestLike } from './utils/access-decision.util';

type GuardedRequest = RequestLike & { [MetadataKeys.USER_DATA]?: AuthorizedUser; [MetadataKeys.PROCESS_ID]?: string };

/**
 * Xác thực request của BFF. Đọc access token từ cookie `access_token` (hoặc header `Authorization: Bearer`), đổi thành
 * AuthorizedUser qua AuthenticatorService và gắn vào `request[MetadataKeys.USER_DATA]`.
 *
 * Hành vi theo metadata của `@Authorization` (xem `decideAccess`):
 * - không khai, hoặc `{ secured: false }`: route công khai, không đọc token;
 * - `{ secured: true }`: bắt buộc đăng nhập (401 AUTH_REQUIRED / INVALID_TOKEN, 403 USER_BLOCKED, 503 khi authorizer ngừng);
 * - `{ secured: false, optional: true }`: có token hợp lệ thì gắn người dùng, không thì là khách vãng lai.
 */
@Injectable()
export class UserGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authenticator: AuthenticatorService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const targets = [context.getHandler(), context.getClass()];
    const secured = this.reflector.getAllAndOverride<boolean | undefined>(MetadataKeys.SECURED, targets) === true;
    const optional =
      this.reflector.getAllAndOverride<boolean | undefined>(MetadataKeys.OPTIONAL_AUTH, targets) === true;
    if (!secured && !optional) return true;

    const request = context.switchToHttp().getRequest<GuardedRequest>();
    const processId = request[MetadataKeys.PROCESS_ID];
    const outcome = await this.authenticator.authenticate(extractAccessToken(request), processId);
    const decision = decideAccess({ secured, optional }, outcome, !!request.cookies?.[CookieNames.REFRESH_TOKEN]);

    // Kiểm bằng `in` vì BFF biên dịch không bật strictNullChecks, khi đó TypeScript không thu hẹp kiểu theo `allow`.
    if ('status' in decision) throw guardException(decision.status, decision.code, processId);
    if (decision.user) request[MetadataKeys.USER_DATA] = decision.user;
    return true;
  }
}
