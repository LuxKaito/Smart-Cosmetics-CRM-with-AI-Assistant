// Mã lỗi của dịch vụ catalog và thông báo tiếng Việt tương ứng. Thêm mã mới ngay trong file này.
export const CATALOG_ERRORS = {
  PRODUCT_NOT_FOUND: 'Không tìm thấy sản phẩm.',
  INSUFFICIENT_STOCK: 'Sản phẩm không đủ số lượng trong kho.',
  PRODUCT_SLUG_EXISTS: 'Đường dẫn (slug) này đã được dùng cho sản phẩm khác.',
  COLLECTION_NOT_FOUND: 'Không tìm thấy danh mục sản phẩm.',

  // --- Biến thể (đơn vị bán: dung tích, màu…)
  OUT_OF_STOCK: 'Phân loại sản phẩm đã hết hàng hoặc không đủ số lượng.',
  VARIANT_REQUIRED: 'Vui lòng chọn phân loại sản phẩm.',
  VARIANT_INVALID: 'Phân loại sản phẩm không hợp lệ hoặc không còn bán.',
  VARIANT_STOCK_CHANGED:
    'Tồn kho của phân loại vừa thay đổi (có đơn mới hoặc người khác vừa sửa). Vui lòng tải lại trang rồi nhập lại số tồn kho.',
  VARIANT_IN_USE: 'Không xoá được phân loại này vì đang có đơn hàng giữ hàng hoặc chương trình flash sale dùng nó.',

  // --- Đánh giá
  REVIEW_ALREADY_EXISTS: 'Bạn đã đánh giá sản phẩm này.',
  REVIEW_PURCHASE_REQUIRED: 'Bạn có thể viết đánh giá sau khi nhận được sản phẩm đã mua.',

  // --- Nội dung
  POST_NOT_FOUND: 'Không tìm thấy bài viết.',
  POST_SLUG_EXISTS: 'Đường dẫn (slug) này đã được dùng cho bài viết khác.',
  BANNER_NOT_FOUND: 'Không tìm thấy banner.',
  BANNER_SLOT_FULL:
    'Ô này đã đủ số ảnh tối đa trong khoảng thời gian đã chọn. Hãy tắt hoặc hẹn giờ ảnh khác, hoặc đổi thời gian hiển thị.',
  BANNER_SCHEDULE_INVALID: 'Thời gian hiển thị không hợp lệ: giờ kết thúc phải sau giờ bắt đầu.',
  BANNER_LINK_INVALID:
    'Liên kết của ảnh không hợp lệ: ô "Có gì HOT?" cần một danh mục (/collections/...) hoặc thương hiệu ' +
    '(/collections/all?brands=...) có thật; ô "Top bán chạy" cần một tab (/collections/<danh mục>?sort=-soldCount).',
  BANNER_TAB_TAKEN:
    'Tab này của "Top bán chạy" đã có ảnh hiện trong khoảng thời gian đã chọn. Hãy tắt hoặc hẹn giờ ảnh kia trước.',
  POST_PINS_INVALID: 'Chỉ ghim được tối đa 8 bài đã đăng, không trùng nhau và không phải trang chính sách.',

  // --- Flash sale
  FLASH_SALE_NOT_FOUND: 'Không tìm thấy chương trình flash sale.',
  FLASH_SALE_INVALID_WINDOW:
    'Thời gian flash sale không hợp lệ: giờ bắt đầu phải trước giờ kết thúc, dài tối đa 7 ngày và chưa kết thúc.',
  FLASH_SALE_OVERLAP: 'Sản phẩm đã thuộc một chương trình flash sale khác có khung giờ chồng lên.',
  FLASH_SALE_PRICE_INVALID: 'Giá flash phải lớn hơn 0 và thấp hơn giá bán hiện tại của sản phẩm.',
  FLASH_SALE_QUOTA_EXCEEDS_STOCK:
    'Số suất flash còn lại vượt số hàng trong kho (sản phẩm hết hàng thì không đưa vào flash sale được).',
  FLASH_SALE_LOCKED:
    'Không thể thay đổi phần này của chương trình flash sale (đang chạy, đã kết thúc hoặc đã bán suất).',
  FLASH_SALE_UNAVAILABLE:
    'Suất flash sale của sản phẩm vừa hết hoặc chương trình đã kết thúc. Vui lòng tải lại giỏ hàng để xem giá mới.',
} as const;
