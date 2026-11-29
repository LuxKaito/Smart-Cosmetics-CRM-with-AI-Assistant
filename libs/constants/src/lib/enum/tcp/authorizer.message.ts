// Thông điệp TCP do dịch vụ authorizer nhận. Thêm enum hay giá trị mới ngay trong file này.
export enum AUTHORIZER {
  /** Ký token HS256 ngắn hạn để BFF gọi smart-cosmetics-chatbot thay cho khách. */
  CREATE_CHATBOT_TOKEN = 'authorizer.create_chatbot_token',
  /** Đăng nhập bằng email và mật khẩu qua Keycloak; trả cặp token và người dùng đã xác thực. */
  LOGIN = 'authorizer.login',
  /** Đổi refresh token lấy cặp token mới. */
  REFRESH = 'authorizer.refresh',
  /** Thu hồi phiên ở Keycloak và làm mất hiệu lực access token của phiên đó. */
  LOGOUT = 'authorizer.logout',
  /** Kiểm tra mật khẩu hiện tại rồi đặt mật khẩu mới, đăng xuất mọi phiên. */
  CHANGE_PASSWORD = 'authorizer.change_password',
  /** Địa chỉ chuyển hướng sang Keycloak để đăng nhập Google; lỗi nếu chưa cấu hình khoá Google. */
  GOOGLE_AUTH_URL = 'authorizer.google.auth_url',
  /** Đổi mã uỷ quyền (authorization code) lấy token sau khi Keycloak chuyển hướng về. */
  GOOGLE_EXCHANGE_CODE = 'authorizer.google.exchange_code',
  /** Xoá kết quả xác thực đã lưu đệm của một người dùng (sau khi đổi vai trò, hồ sơ). */
  INVALIDATE_USER = 'authorizer.invalidate_user',
}

/** Thao tác quản lý người dùng trên Keycloak (Admin REST), do user-access gọi. Mọi thao tác đều gọi lặp lại được. */
export enum KEYCLOAK {
  CREATE_USER = 'keycloak.create_user',
  /** Hoàn tác của CREATE_USER; người dùng không còn thì vẫn coi là thành công. */
  DELETE_USER = 'keycloak.delete_user',
  /** Cập nhật tên, cờ đã xác thực email. */
  UPDATE_USER = 'keycloak.update_user',
  /** Khoá hoặc mở tài khoản; khi khoá thì đăng xuất mọi phiên và xoá đệm xác thực. */
  SET_ENABLED = 'keycloak.set_enabled',
  /** Đặt mật khẩu mới (quên mật khẩu) rồi đăng xuất mọi phiên, thu hồi luôn access token đang lưu hành. */
  RESET_PASSWORD = 'keycloak.reset_password',
}
