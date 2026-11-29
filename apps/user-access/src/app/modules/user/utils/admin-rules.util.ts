import { ErrorCode } from '@common/constants/enum/error-code.enum';
import { ROLE } from '@common/constants/enum/role.enum';

export type AdminAction = 'update' | 'block' | 'unblock' | 'assign_role';

interface Account {
  id: string;
  roles: readonly string[];
}

/**
 * Quy tắc của trang quản trị tài khoản (mục 6.9 của thiết kế): không tự khoá chính mình, không tự đổi vai trò của mình,
 * không sửa, khoá hay đổi vai trò quản trị viên khác. Trả mã lỗi, hoặc null khi được phép.
 */
export const adminActionError = (action: AdminAction, actor: Account, target: Account): ErrorCode | null => {
  const isSelf = String(actor.id) === String(target.id);
  if (isSelf) {
    if (action === 'block') return 'CANNOT_BLOCK_SELF';
    if (action === 'assign_role') return 'CANNOT_CHANGE_OWN_ROLE';
    return null;
  }
  return target.roles.includes(ROLE.ADMIN) ? 'ADMIN_UPDATE_DENIED' : null;
};

/**
 * Không có quản trị viên bị khoá: quản trị viên khác không sửa, mở khoá được quản trị viên (ADMIN_UPDATE_DENIED), nên
 * một tài khoản quản trị bị khoá sẽ kẹt mãi. Dùng khi tạo tài khoản (vai trò + trạng thái khoá gửi lên) và khi gán vai
 * trò (vai trò mới + trạng thái khoá hiện tại).
 */
export const blockedAdminError = (role: string, isBlocked: boolean): ErrorCode | null =>
  role === ROLE.ADMIN && isBlocked ? 'BLOCKED_ADMIN_NOT_ALLOWED' : null;
