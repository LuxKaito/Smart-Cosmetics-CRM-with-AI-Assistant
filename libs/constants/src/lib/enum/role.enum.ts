export enum ROLE {
  ADMIN = 'ADMIN',
  STAFF = 'STAFF',
  CUSTOMER = 'CUSTOMER',
}

/** Quyền dạng <đối tượng>.<hành động>. Bảng phân quyền ở mục 7.3 của tài liệu thiết kế. */
export enum PERMISSION {
  PRODUCT_CREATE = 'product.create',
  PRODUCT_UPDATE = 'product.update',
  PRODUCT_DELETE = 'product.delete',
  VOUCHER_GET_ALL = 'voucher.get_all',
  VOUCHER_CREATE = 'voucher.create',
  VOUCHER_UPDATE = 'voucher.update',
  VOUCHER_DELETE = 'voucher.delete',
  USER_GET_ALL = 'user.get_all',
  USER_CREATE = 'user.create',
  USER_UPDATE = 'user.update',
  USER_BLOCK = 'user.block',
  USER_ASSIGN_ROLE = 'user.assign_role',
  CONTENT_CREATE = 'content.create',
  CONTENT_UPDATE = 'content.update',
  CONTENT_DELETE = 'content.delete',
  MEDIA_UPLOAD = 'media.upload',
  STATISTICS_VIEW = 'statistics.view',
  PAYMENT_RECONCILE = 'payment.reconcile',
  /** Trang Cài đặt: thông tin cửa hàng, phí giao hàng, thời gian giữ đơn, giờ nhận lịch tư vấn. */
  SETTINGS_MANAGE = 'settings.manage',
  ORDER_GET_ALL = 'order.get_all',
  ORDER_CONFIRM = 'order.confirm',
  ORDER_REJECT = 'order.reject',
  ORDER_UPDATE_STATUS = 'order.update_status',
  ORDER_CANCEL = 'order.cancel',
  CUSTOMER_GET_ALL = 'customer.get_all',
  CUSTOMER_GET_BY_ID = 'customer.get_by_id',
  /** Lịch hẹn tư vấn tại cửa hàng (dữ liệu nằm ở chatbot): xem theo ngày, đánh dấu đã đến / không đến. */
  APPOINTMENT_GET_ALL = 'appointment.get_all',
  APPOINTMENT_UPDATE_STATUS = 'appointment.update_status',
  /**
   * Lịch hẹn tư vấn của dịch vụ booking: xem theo ngày, chốt hoàn thành / không đến, đổi giờ, huỷ (bắt buộc lý do).
   * Thay cho hai quyền trên khi BFF chuyển sang dịch vụ booking.
   */
  APPOINTMENT_MANAGE = 'appointment.manage',
  ORDER_CREATE = 'order.create',
  ORDER_GET_OWN = 'order.get_own',
  ORDER_CANCEL_OWN = 'order.cancel_own',
  REVIEW_CREATE = 'review.create',
}

const STAFF_PERMISSIONS = [
  PERMISSION.ORDER_GET_ALL,
  PERMISSION.ORDER_CONFIRM,
  PERMISSION.ORDER_REJECT,
  PERMISSION.ORDER_UPDATE_STATUS,
  PERMISSION.ORDER_CANCEL,
  PERMISSION.CUSTOMER_GET_ALL,
  PERMISSION.CUSTOMER_GET_BY_ID,
  PERMISSION.APPOINTMENT_GET_ALL,
  PERMISSION.APPOINTMENT_UPDATE_STATUS,
  PERMISSION.APPOINTMENT_MANAGE,
];

/** Tập quyền mặc định của từng vai trò; dùng để nạp dữ liệu ban đầu cho bảng role_permissions. */
export const ROLE_PERMISSIONS: Record<ROLE, PERMISSION[]> = {
  [ROLE.ADMIN]: [
    PERMISSION.PRODUCT_CREATE,
    PERMISSION.PRODUCT_UPDATE,
    PERMISSION.PRODUCT_DELETE,
    PERMISSION.VOUCHER_GET_ALL,
    PERMISSION.VOUCHER_CREATE,
    PERMISSION.VOUCHER_UPDATE,
    PERMISSION.VOUCHER_DELETE,
    PERMISSION.USER_GET_ALL,
    PERMISSION.USER_CREATE,
    PERMISSION.USER_UPDATE,
    PERMISSION.USER_BLOCK,
    PERMISSION.USER_ASSIGN_ROLE,
    PERMISSION.CONTENT_CREATE,
    PERMISSION.CONTENT_UPDATE,
    PERMISSION.CONTENT_DELETE,
    PERMISSION.MEDIA_UPLOAD,
    PERMISSION.STATISTICS_VIEW,
    PERMISSION.PAYMENT_RECONCILE,
    PERMISSION.SETTINGS_MANAGE,
    ...STAFF_PERMISSIONS,
  ],
  [ROLE.STAFF]: STAFF_PERMISSIONS,
  [ROLE.CUSTOMER]: [
    PERMISSION.ORDER_CREATE,
    PERMISSION.ORDER_GET_OWN,
    PERMISSION.ORDER_CANCEL_OWN,
    PERMISSION.REVIEW_CREATE,
  ],
};
