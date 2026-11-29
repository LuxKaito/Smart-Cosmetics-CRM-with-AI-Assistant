// Mã lỗi của dịch vụ order và thông báo tiếng Việt tương ứng. Thêm mã mới ngay trong file này.
export const ORDER_ERRORS = {
  ORDER_NOT_FOUND: 'Không tìm thấy đơn hàng.',

  // --- Giỏ hàng
  CART_EMPTY: 'Giỏ hàng đang trống.',
  CART_ITEM_NOT_FOUND: 'Sản phẩm không có trong giỏ hàng.',
  CART_OWNER_REQUIRED: 'Không xác định được chủ giỏ hàng.',
  INVALID_CART_TOKEN: 'Mã giỏ hàng tạm không hợp lệ.',
  QUANTITY_EXCEEDS_STOCK: 'Số lượng vượt quá tồn kho hiện có.',
  PRODUCT_INACTIVE: 'Sản phẩm đã ngừng bán.',
  CUSTOMER_REQUIRED: 'Chức năng này chỉ dành cho tài khoản khách hàng.',
  FLASH_SALE_LIMIT_EXCEEDED: 'Số lượng vượt giới hạn mua giá flash sale cho mỗi đơn hàng.',

  // --- Voucher
  VOUCHER_NOT_FOUND: 'Không tìm thấy mã giảm giá.',
  VOUCHER_NOT_SAVED: 'Mã giảm giá chưa có trong ví voucher của bạn.',
  VOUCHER_NOT_AVAILABLE: 'Mã giảm giá chưa bắt đầu, đã hết hạn, đã hết lượt hoặc đã ngừng.',
  VOUCHER_NOT_ELIGIBLE: 'Đơn hàng chưa đạt giá trị tối thiểu để dùng mã giảm giá.',
  VOUCHER_USAGE_LIMIT_REACHED: 'Bạn đã dùng hết số lượt của mã giảm giá này.',
  VOUCHER_CODE_EXISTS: 'Mã giảm giá đã tồn tại.',
  INVALID_VOUCHER_DISCOUNT: 'Mức giảm không hợp lệ (loại phần trăm không quá 100).',
  INVALID_VOUCHER_DATE_RANGE: 'Ngày kết thúc không được trước ngày bắt đầu.',

  // --- Đơn hàng
  UNSUPPORTED_PAYMENT_METHOD: 'Phương thức thanh toán không được hỗ trợ.',
  PAYMENT_METHOD_DISABLED: 'Cửa hàng đang tạm ngừng nhận phương thức thanh toán này. Vui lòng chọn phương thức khác.',
  ORDER_PLACEMENT_FAILED: 'Đặt hàng không thành công, vui lòng thử lại.',
  PRICE_CHANGED: 'Giá đơn hàng vừa thay đổi. Vui lòng kiểm tra lại rồi đặt hàng.',
  ORDER_CANNOT_BE_CANCELLED: 'Đơn hàng không thể huỷ ở trạng thái hiện tại.',
  ORDER_STATUS_LOCKED: 'Đơn hàng đã hoàn tất hoặc đã huỷ nên không thể thay đổi.',
  INVALID_ORDER_STATUS_TRANSITION: 'Không thể chuyển đơn hàng sang trạng thái này.',
  ORDER_BEING_PROCESSED: 'Đơn hàng đang được xử lý, vui lòng thử lại sau giây lát.',
  CANCEL_REASON_REQUIRED: 'Vui lòng nhập lý do.',
  INVOICE_GENERATION_FAILED: 'Chưa tạo được hoá đơn nên đơn chưa được xác nhận, vui lòng thử lại.',

  // --- Thanh toán
  PAYMENT_NOT_FOUND: 'Không tìm thấy thông tin thanh toán của đơn hàng.',
  ORDER_NOT_PAYABLE: 'Đơn hàng không ở trạng thái chờ thanh toán.',
  BANK_TRANSFER_NOT_FOUND: 'Không tìm thấy khoản chuyển tiền.',
  BANK_TRANSFER_ALREADY_RESOLVED: 'Khoản chuyển tiền này đã được xử lý.',
  INVALID_TRANSFER_ACTION: 'Không áp dụng được thao tác này cho khoản chuyển tiền hiện tại.',
  PAYMENT_CANNOT_BE_CANCELLED: 'Chỉ huỷ được thanh toán chuyển khoản khi cửa hàng chưa nhận khoản tiền nào.',
  ORDER_REFUND_NOT_REQUIRED: 'Đơn hàng không cần hoàn tiền.',
  ORDER_ALREADY_REFUNDED: 'Đơn hàng đã được ghi nhận hoàn tiền.',
  SEPAY_INVALID_SIGNATURE: 'Chữ ký webhook SePay không hợp lệ.',
  SEPAY_REQUEST_EXPIRED: 'Bản tin webhook SePay đã quá hạn.',
  SEPAY_INVALID_PAYLOAD: 'Bản tin webhook SePay sai định dạng.',

  // --- Cài đặt cửa hàng (đọc từ catalog)
  SETTINGS_UNAVAILABLE: 'Chưa đọc được cài đặt cửa hàng (phí giao hàng, thời gian giữ đơn), vui lòng thử lại sau.',
} as const;
