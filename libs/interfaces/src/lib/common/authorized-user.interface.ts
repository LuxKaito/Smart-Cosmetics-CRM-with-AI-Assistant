import { PERMISSION, ROLE } from '@common/constants/enum/role.enum';

/** Người dùng đã xác thực mà Guard gắn vào request. Lấy trong controller bằng @UserData(). */
export interface AuthorizedUser {
  /** Khoá chính users.id của user-access, dạng chuỗi. */
  id: string;
  keycloakUserId: string;
  /** Mã khách hàng (KH0001); null với tài khoản quản trị và nhân viên. */
  customerCode: string | null;
  email: string;
  name: string;
  /** Vai trò cao nhất, dạng chữ thường như frontend đang đọc. */
  role: 'admin' | 'staff' | 'customer';
  roles: ROLE[];
  permissions: PERMISSION[];
  isBlocked: boolean;
  emailVerified: boolean;
}
