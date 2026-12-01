// Thông điệp TCP do dịch vụ order nhận. Thêm enum hay giá trị mới ngay trong file này.
export enum ORDER {
  PING = 'order.ping',
  /** Lịch sử đơn của một khách, dùng cho trang nhân viên xem khách hàng. */
  GET_BY_CUSTOMER = 'order.get_by_customer',
  /** Đặt hàng từ giỏ của khách (saga ORDER_PLACE). */
  CREATE = 'order.create',
  GET_MY_LIST = 'order.get_my_list',
  /** Chi tiết đơn của chính khách đang đăng nhập. */
  GET_ONE = 'order.get_one',
  /** Khách tự huỷ đơn (saga ORDER_CANCEL). */
  CANCEL_BY_CUSTOMER = 'order.cancel_by_customer',
  STAFF_GET_LIST = 'order.staff.get_list',
  STAFF_GET_ONE = 'order.staff.get_one',
  /** Nhân viên xác nhận đơn (saga ORDER_CONFIRM: hoá đơn PDF, tải lên, đổi trạng thái). */
  STAFF_CONFIRM = 'order.staff.confirm',
  /** Chuyển SHIPPING hoặc DELIVERED. */
  STAFF_UPDATE_STATUS = 'order.staff.update_status',
  /** Nhân viên từ chối hoặc huỷ đơn (saga ORDER_CANCEL). */
  STAFF_CANCEL = 'order.staff.cancel',
  /**
   * Nhân viên (`payment.reconcile`) ghi nhận đã hoàn tiền tay cho đơn có `refund_required`: lưu mã tham chiếu lệnh
   * chuyển, ghi chú, người và giờ hoàn; tắt cờ; ghi order_status_history.
   */
  STAFF_MARK_REFUNDED = 'order.staff.mark_refunded',
  /** Số đơn theo nhóm trạng thái cho trang tổng quan của nhân viên. */
  GET_STATUS_COUNTS = 'order.get_status_counts',
  /** Khách đã có đơn ĐÃ GIAO chứa sản phẩm này chưa. */
  HAS_PURCHASED_PRODUCT = 'order.has_purchased_product',
  /** Một trang đơn (dạng sự kiện đơn hàng, kèm dòng hàng) cho ai-bridge ghi lại toàn bộ sang chatbot (resync-orders). */
  GET_SYNC_PAGE = 'order.get_sync_page',
}

export enum CART {
  /** Gộp giỏ tạm (theo cart_token) vào giỏ của khách vừa đăng nhập. */
  MERGE = 'cart.merge',
  GET = 'cart.get',
  ADD_ITEM = 'cart.add_item',
  UPDATE_ITEM = 'cart.update_item',
  REMOVE_ITEM = 'cart.remove_item',
  CLEAR = 'cart.clear',
}

export enum VOUCHER {
  /** Voucher đang chạy, hiện công khai. */
  GET_PUBLIC_LIST = 'voucher.get_public_list',
  /** Ví voucher của khách. */
  GET_MY_LIST = 'voucher.get_my_list',
  SAVE = 'voucher.save',
  ADMIN_GET_LIST = 'voucher.admin.get_list',
  ADMIN_CREATE = 'voucher.admin.create',
  ADMIN_UPDATE = 'voucher.admin.update',
  /** Ngừng kích hoạt (xoá mềm). */
  ADMIN_DELETE = 'voucher.admin.delete',
}

export enum CHECKOUT {
  /** Tính lại toàn bộ tiền của giỏ hiện tại ở phía máy chủ. */
  GET_SUMMARY = 'checkout.get_summary',
}

export enum PAYMENT {
  /** Thông tin thanh toán của một đơn (mã QR, số tiền còn thiếu, hạn). */
  GET_BY_ORDER = 'payment.get_by_order',
  /** BFF báo có tiền về sau khi đã kiểm chữ ký webhook SePay. */
  SEPAY_TRANSFER_RECEIVED = 'payment.sepay_transfer_received',
  /** Danh sách khoản chuyển cần đối soát. */
  GET_UNMATCHED = 'payment.get_unmatched',
  RESOLVE_UNMATCHED = 'payment.resolve_unmatched',
  /** Khách bấm "Huỷ thanh toán" ở trang QR: huỷ đơn SePay chưa nhận đồng nào (saga ORDER_CANCEL, trả hàng). */
  CANCEL_BY_CUSTOMER = 'payment.cancel_by_customer',
}

export enum STATISTICS {
  /** Doanh thu, đơn, sản phẩm bán chạy trong một khoảng ngày. */
  GET_OVERVIEW = 'statistics.get_overview',
  /** Doanh thu theo tháng của một năm. */
  GET_YEARLY = 'statistics.get_yearly',
}
