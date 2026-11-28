// Mã lỗi của dịch vụ catalog và thông báo tiếng Việt tương ứng. Thêm mã mới ngay trong file này.
export const CATALOG_ERRORS = {
  PRODUCT_NOT_FOUND: 'Không tìm thấy sản phẩm.',
  INSUFFICIENT_STOCK: 'Sản phẩm không đủ số lượng trong kho.',
  PRODUCT_SLUG_EXISTS: 'Đường dẫn (slug) này đã được dùng cho sản phẩm khác.',

  // --- Đánh giá
  REVIEW_ALREADY_EXISTS: 'Bạn đã đánh giá sản phẩm này.',
  REVIEW_PURCHASE_REQUIRED: 'Bạn có thể viết đánh giá sau khi nhận được sản phẩm đã mua.',

  // --- Nội dung
  POST_NOT_FOUND: 'Không tìm thấy bài viết.',
  POST_SLUG_EXISTS: 'Đường dẫn (slug) này đã được dùng cho bài viết khác.',
  BANNER_NOT_FOUND: 'Không tìm thấy banner.',
} as const;
