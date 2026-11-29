export const PORT = 3300;

export enum MetadataKeys {
  PROCESS_ID = 'processId',
  START_TIME = 'startTime',
  /** Metadata của @Authorization: route có bắt buộc đăng nhập không. */
  SECURED = 'secured',
  /** Metadata của @Authorization: route nhận cả khách vãng lai lẫn người đã đăng nhập. */
  OPTIONAL_AUTH = 'optionalAuth',
  /** Thuộc tính trên request chứa người dùng đã xác thực (AuthorizedUser). */
  USER_DATA = 'userData',
}

/** Tên cookie mà BFF đặt và đọc. Frontend không tự đọc được (httpOnly). */
export enum CookieNames {
  ACCESS_TOKEN = 'access_token',
  REFRESH_TOKEN = 'refresh_token',
  CART_TOKEN = 'cart_token',
  /** Đánh dấu người dùng chọn "Ghi nhớ đăng nhập" (giá trị "1"); không chứa bí mật. */
  AUTH_REMEMBER = 'auth_remember',
}
