export const COMMON_ERRORS = {
  INTERNAL_ERROR: 'Đã xảy ra lỗi hệ thống.',
  VALIDATION_ERROR: 'Dữ liệu gửi lên không hợp lệ.',
  NOT_FOUND: 'Không tìm thấy đường dẫn.',
  AUTH_REQUIRED: 'Bạn cần đăng nhập để thực hiện thao tác này.',
  INVALID_TOKEN: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  TOO_MANY_REQUESTS: 'Bạn thao tác quá nhanh, vui lòng thử lại sau.',
  SERVICE_UNAVAILABLE: 'Dịch vụ tạm thời không sẵn sàng, vui lòng thử lại sau.',
} as const;
