import { createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { MetadataKeys } from '@common/constants/common.constant';
import { ERROR_MESSAGES } from '@common/constants/enum/error-code.enum';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';

/** Người dùng đã đăng nhập. Chỉ dùng ở route có @Authorization({ secured: true }). */
export const UserData = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthorizedUser => {
  const user = ctx.switchToHttp().getRequest()[MetadataKeys.USER_DATA] as AuthorizedUser | undefined;
  if (!user) throw new UnauthorizedException(ERROR_MESSAGES.AUTH_REQUIRED);
  return user;
});

/** Người dùng nếu đã đăng nhập, ngược lại null. Dùng ở route có @Authorization({ secured: false, optional: true }). */
export const OptionalUserData = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthorizedUser | null => {
  return (ctx.switchToHttp().getRequest()[MetadataKeys.USER_DATA] as AuthorizedUser | undefined) ?? null;
});
