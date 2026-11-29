// Mã lỗi của authorizer và user-access cùng thông báo tiếng Việt tương ứng. Thêm mã mới ngay trong file này.
export const USER_ERRORS = {
  USER_NOT_FOUND: 'Không tìm thấy người dùng.',
  INVALID_CREDENTIALS: 'Email hoặc mật khẩu không đúng.',
  // Cùng một câu dù email có tài khoản hay không.
  LOGIN_TEMPORARILY_LOCKED: 'Bạn đã đăng nhập sai nhiều lần. Vui lòng thử lại sau ít phút hoặc dùng "Quên mật khẩu".',
  // Trang đăng nhập của frontend dựa vào cụm "xác thực email" để hiện nút gửi lại thư; không được bỏ cụm này.
  EMAIL_NOT_VERIFIED: 'Tài khoản chưa xác thực email. Vui lòng mở thư đã gửi để xác thực email trước khi đăng nhập.',
  USER_BLOCKED: 'Tài khoản đã bị khóa. Vui lòng liên hệ cửa hàng để được hỗ trợ.',
  EMAIL_EXISTS: 'Email này đã được đăng ký.',
  INVALID_CURRENT_PASSWORD: 'Mật khẩu hiện tại không đúng.',
  PASSWORD_UNCHANGED: 'Mật khẩu mới phải khác mật khẩu hiện tại.',
  INVALID_VERIFICATION_TOKEN: 'Liên kết xác thực không hợp lệ hoặc đã được sử dụng.',
  VERIFICATION_TOKEN_EXPIRED: 'Liên kết xác thực đã hết hạn. Vui lòng yêu cầu gửi lại thư xác thực.',
  // Một mã chung cho mã sai, hết hạn, đã dùng: không cho biết mã nào từng tồn tại.
  RESET_TOKEN_INVALID: 'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Vui lòng yêu cầu gửi lại liên kết mới.',
  ADDRESS_NOT_FOUND: 'Không tìm thấy địa chỉ giao hàng.',
  ADMIN_UPDATE_DENIED: 'Không thể sửa hoặc khóa tài khoản của quản trị viên khác.',
  CANNOT_BLOCK_SELF: 'Bạn không thể tự khóa tài khoản của chính mình.',
  CANNOT_CHANGE_OWN_ROLE: 'Bạn không thể tự đổi vai trò của chính mình.',
  BLOCKED_ADMIN_NOT_ALLOWED:
    'Quản trị viên không thể ở trạng thái bị khóa. Hãy tạo quản trị viên đang hoạt động, hoặc mở khóa tài khoản trước khi nâng lên quản trị viên.',
  INVALID_CUSTOMER_TARGET: 'Tài khoản này không phải là khách hàng.',
  GOOGLE_LOGIN_UNAVAILABLE: 'Đăng nhập bằng Google chưa được cấu hình trên hệ thống.',
  GOOGLE_LOGIN_FAILED: 'Đăng nhập bằng Google không thành công. Vui lòng thử lại.',
  IDENTITY_PROVIDER_ERROR: 'Máy chủ xác thực tạm thời không sẵn sàng, vui lòng thử lại sau.',
} as const;
