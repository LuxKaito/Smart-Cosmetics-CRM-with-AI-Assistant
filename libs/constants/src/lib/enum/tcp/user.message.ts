// Thông điệp TCP do dịch vụ user-access nhận. Thêm enum hay giá trị mới ngay trong file này.
export enum USER {
  /** Số khách hàng tổng và mới trong khoảng ngày, cho trang thống kê. */
  GET_CUSTOMER_STATS = 'user.get_customer_stats',
  /** Tra một khách hàng theo mã KH; không có thì data = null. */
  GET_BY_CUSTOMER_CODE = 'user.get_by_customer_code',
  /** Tra nhiều khách hàng theo danh sách mã KH (ví dụ để hiện tên khách trong danh sách đơn). */
  GET_BY_CUSTOMER_CODES = 'user.get_by_customer_codes',

  /** Đăng ký khách hàng: tạo tài khoản Keycloak + hồ sơ + mã xác thực email. */
  REGISTER = 'user.register',
  VERIFY_EMAIL = 'user.verify_email',
  RESEND_VERIFICATION = 'user.resend_verification',
  /** Quên mật khẩu: tạo mã đặt lại và phát password-reset-requested; luôn trả cùng một kết quả dù email có tồn tại hay không. */
  FORGOT_PASSWORD = 'user.forgot_password',
  /** Đặt lại mật khẩu bằng mã trong thư: đặt mật khẩu ở Keycloak, đăng xuất mọi phiên, rồi mới đánh dấu mã đã dùng. */
  RESET_PASSWORD = 'user.reset_password',
  /** Hồ sơ đầy đủ (địa chỉ, sản phẩm yêu thích, quyền) theo khoá users.id. */
  GET_PROFILE = 'user.get_profile',
  /** Ghi nhận lần đăng nhập và trả hồ sơ đầy đủ. */
  RECORD_LOGIN = 'user.record_login',
  /** Lấy hồ sơ theo tài khoản Keycloak, tạo mới nếu chưa có (đăng nhập Google lần đầu). */
  ENSURE_FROM_IDENTITY = 'user.ensure_from_identity',
  UPDATE_PROFILE = 'user.update_profile',

  ADDRESS_CREATE = 'user.address.create',
  ADDRESS_UPDATE = 'user.address.update',
  ADDRESS_DELETE = 'user.address.delete',

  FAVORITE_GET_LIST = 'user.favorite.get_list',
  FAVORITE_ADD = 'user.favorite.add',
  FAVORITE_REMOVE = 'user.favorite.remove',

  /** Quản trị tài khoản nội bộ (quản trị viên, nhân viên). */
  ADMIN_GET_LIST = 'user.admin.get_list',
  ADMIN_CREATE = 'user.admin.create',
  ADMIN_UPDATE = 'user.admin.update',
  ADMIN_SET_BLOCKED = 'user.admin.set_blocked',
  ADMIN_ASSIGN_ROLE = 'user.admin.assign_role',

  /** Nhân viên xem khách hàng. */
  CUSTOMER_GET_LIST = 'user.customer.get_list',
  CUSTOMER_GET_ONE = 'user.customer.get_one',

  /** ai-bridge chạy bù khách sang chatbot: một trang khách hàng (kể cả bị khoá) theo khoá users.id tăng dần. */
  CUSTOMER_GET_SYNC_PAGE = 'user.customer.get_sync_page',
}
