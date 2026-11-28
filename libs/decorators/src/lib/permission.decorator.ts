import { Reflector } from '@nestjs/core';
import { PERMISSION } from '@common/constants/enum/role.enum';

/** Quyền bắt buộc của một route; người dùng phải có ĐỦ mọi quyền được liệt kê. PermissionGuard đọc metadata này. */
export const Permissions = Reflector.createDecorator<PERMISSION[]>();
