import { Type } from '@nestjs/common';
import { AdminUserModule } from './admin-user/admin-user.module';
import { AuthModule } from './auth/auth.module';
import { StaffCustomerModule } from './staff-customer/staff-customer.module';
import { UserModule } from './user/user.module';

/** Các module BFF của nhóm xác thực: auth, user, admin-user, staff-customer. Thêm module mới của nhóm vào mảng này; không sửa app.module.ts. */
export const AUTH_MODULES: Type[] = [AuthModule, UserModule, AdminUserModule, StaffCustomerModule];
