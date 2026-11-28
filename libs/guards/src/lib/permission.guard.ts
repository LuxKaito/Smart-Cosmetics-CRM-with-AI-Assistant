import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MetadataKeys } from '@common/constants/common.constant';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { Permissions } from '@common/decorators/permission.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { guardException } from './utils/access-decision.util';

/** Kiểm quyền của route có @Permissions([...]). Chạy SAU UserGuard nên request đã có người dùng. */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride(Permissions, [context.getHandler(), context.getClass()]);
    if (!required?.length) return true;

    const request = context.switchToHttp().getRequest<Record<string, unknown>>();
    const user = request[MetadataKeys.USER_DATA] as AuthorizedUser | undefined;
    const processId = request[MetadataKeys.PROCESS_ID] as string | undefined;

    // Route khai @Permissions mà quên @Authorization({ secured: true }) thì không có người dùng: đó là chưa đăng nhập (401).
    if (!user) throw guardException(HttpStatus.UNAUTHORIZED, ERROR_CODE.AUTH_REQUIRED, processId);

    const granted = new Set(user.permissions ?? []);
    if (!required.every((permission) => granted.has(permission))) {
      throw guardException(HttpStatus.FORBIDDEN, ERROR_CODE.FORBIDDEN, processId);
    }
    return true;
  }
}
