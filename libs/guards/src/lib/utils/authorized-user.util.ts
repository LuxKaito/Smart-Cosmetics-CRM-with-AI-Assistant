import { PERMISSION, ROLE } from '@common/constants/enum/role.enum';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';

const KNOWN_ROLES = new Set<string>(Object.values(ROLE));
const KNOWN_PERMISSIONS = new Set<string>(Object.values(PERMISSION));

/** Vai trò cao nhất, dạng chữ thường như frontend đọc. Không có vai trò nào thì là khách hàng (quyền thấp nhất). */
export const highestRole = (roles: readonly string[]): AuthorizedUser['role'] => {
  if (roles.includes(ROLE.ADMIN)) return 'admin';
  if (roles.includes(ROLE.STAFF)) return 'staff';
  return 'customer';
};

/** Người dùng dạng thô nhận từ gRPC hoặc đọc lại từ Redis: trường nào cũng có thể vắng. */
export interface RawAuthUser {
  id?: string | null;
  keycloakUserId?: string | null;
  customerCode?: string | null;
  email?: string | null;
  name?: string | null;
  role?: string | null;
  roles?: readonly string[] | null;
  permissions?: readonly string[] | null;
  isBlocked?: boolean | null;
  emailVerified?: boolean | null;
}

/**
 * Chuẩn hoá về AuthorizedUser. proto3 không gửi giá trị mặc định qua mạng (false, chuỗi rỗng, mảng rỗng) và không có
 * null, nên bên nhận phải tự điền lại; `role` luôn được tính lại từ `roles` chứ không tin giá trị gửi kèm.
 */
export const toAuthorizedUser = (raw: RawAuthUser): AuthorizedUser => {
  const roles = [...new Set(raw.roles ?? [])].filter((role): role is ROLE => KNOWN_ROLES.has(role));
  const permissions = [...new Set(raw.permissions ?? [])].filter((permission): permission is PERMISSION =>
    KNOWN_PERMISSIONS.has(permission),
  );
  return {
    id: String(raw.id ?? ''),
    keycloakUserId: raw.keycloakUserId ?? '',
    customerCode: raw.customerCode || null,
    email: raw.email ?? '',
    name: raw.name ?? '',
    role: highestRole(roles),
    roles,
    permissions,
    isBlocked: raw.isBlocked === true,
    emailVerified: raw.emailVerified === true,
  };
};
