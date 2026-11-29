// Thông điệp TCP do dịch vụ catalog nhận. Thêm enum hay giá trị mới ngay trong file này.
export enum CATALOG {
  PRODUCT_GET_LIST = 'catalog.product.get_list',
  PRODUCT_GET_ONE = 'catalog.product.get_one',
  CATEGORY_GET_SUMMARY = 'catalog.category.get_summary',
  /** Trang danh mục `/collections/{slug}` (`all` = tất cả sản phẩm): tên, breadcrumb, danh mục con. */
  CATEGORY_GET_COLLECTION = 'catalog.category.get_collection',
  /** Thương hiệu và loại da kèm số sản phẩm đang bán, cho bộ lọc của trang danh sách sản phẩm. */
  PRODUCT_GET_FILTERS = 'catalog.product.get_filters',
  /** Giá, tồn kho, tên, ảnh hiện tại của một danh sách mã SP (order dùng cho giỏ hàng và đặt hàng). */
  PRODUCT_GET_BY_CODES = 'catalog.product.get_by_codes',
  /** Sản phẩm tồn kho thấp cho trang thống kê. */
  PRODUCT_GET_LOW_STOCK = 'catalog.product.get_low_stock',
  /**
   * ai-bridge đồng bộ lại sản phẩm sang chatbot: một trang sản phẩm (kể cả đã ẩn) theo khoá tăng dần, hoặc theo danh sách
   * mã, ở đúng dạng sự kiện product-upserted.
   */
  PRODUCT_GET_SYNC_PAGE = 'catalog.product.get_sync_page',

  // --- Quản trị sản phẩm (BFF admin-product)
  /** Danh sách có lọc, tìm kiếm, gồm cả sản phẩm đã ẩn, kèm số liệu tổng và dữ liệu bộ lọc. */
  ADMIN_PRODUCT_GET_LIST = 'catalog.admin_product.get_list',
  /** Một sản phẩm theo mã, kể cả đã ẩn. */
  ADMIN_PRODUCT_GET_ONE = 'catalog.admin_product.get_one',
  /** Cây danh mục, thương hiệu, loại da cho form sản phẩm. */
  ADMIN_PRODUCT_GET_OPTIONS = 'catalog.admin_product.get_options',
  ADMIN_PRODUCT_CREATE = 'catalog.admin_product.create',
  /** Sửa một phần; hiện lại sản phẩm đã ẩn bằng { isActive: true }. */
  ADMIN_PRODUCT_UPDATE = 'catalog.admin_product.update',
  /** Xoá mềm: ẩn sản phẩm. */
  ADMIN_PRODUCT_DELETE = 'catalog.admin_product.delete',
  /** Đặt hoặc cộng/trừ số còn bán được. */
  ADMIN_PRODUCT_UPDATE_STOCK = 'catalog.admin_product.update_stock',
}

export enum STOCK {
  /** Giữ tồn kho cho một đơn; gọi lặp với cùng mã đơn trả về kết quả lần đầu. */
  RESERVE = 'catalog.stock.reserve',
  /** Trả tồn kho đã giữ của một đơn; gọi lặp không gây sai. */
  RELEASE = 'catalog.stock.release',
  /**
   * Chốt phần đang giữ của một đơn thành đã bán (đơn đã giao); gọi lặp không gây sai.
   * Bình thường catalog tự làm việc này khi nghe sự kiện order-status-changed; thông điệp này để gọi tay hoặc chạy bù.
   */
  COMMIT = 'catalog.stock.commit',
}

export enum REVIEW {
  /** Đánh giá của một sản phẩm kèm việc người đang xem có được viết đánh giá không. */
  GET_BY_PRODUCT = 'catalog.review.get_by_product',
  /** Khách gửi đánh giá; catalog tự kiểm tra đã nhận hàng và chưa đánh giá. */
  CREATE = 'catalog.review.create',
}

export enum CONTENT {
  /** Bài viết đã xuất bản, lọc theo loại (NEWS, REVIEW, POLICY). */
  POST_GET_LIST = 'catalog.content.post.get_list',
  POST_GET_BY_SLUG = 'catalog.content.post.get_by_slug',
  /** Banner đang hiện (bật và trong khung giờ), lọc theo vị trí (HERO, PROMO, HOT, BESTSELLER, BRAND). */
  BANNER_GET_LIST = 'catalog.content.banner.get_list',

  // --- Quản trị nội dung (BFF admin/content)
  ADMIN_POST_GET_LIST = 'catalog.content.admin_post.get_list',
  /** Một bài theo khoá chính (mọi trạng thái, đủ nội dung) cho form sửa. */
  ADMIN_POST_GET_BY_ID = 'catalog.content.admin_post.get_by_id',
  ADMIN_POST_CREATE = 'catalog.content.admin_post.create',
  ADMIN_POST_UPDATE = 'catalog.content.admin_post.update',
  ADMIN_POST_DELETE = 'catalog.content.admin_post.delete',
  /** Thay toàn bộ danh sách bài ghim ở "Góc làm đẹp" (tối đa 8). */
  ADMIN_POST_SET_PINS = 'catalog.content.admin_post.set_pins',
  ADMIN_BANNER_GET_LIST = 'catalog.content.admin_banner.get_list',
  ADMIN_BANNER_CREATE = 'catalog.content.admin_banner.create',
  ADMIN_BANNER_UPDATE = 'catalog.content.admin_banner.update',
  ADMIN_BANNER_DELETE = 'catalog.content.admin_banner.delete',
  /** Các ô trang chủ (giới hạn, tỉ lệ ảnh…) kèm số ảnh đang hiện, đang lên lịch và số bài ghim. */
  ADMIN_BANNER_SLOTS = 'catalog.content.admin_banner.slots',
  /** Đổi thứ tự toàn bộ banner của một ô. */
  ADMIN_BANNER_REORDER = 'catalog.content.admin_banner.reorder',
}

/** Flash sale: đợt có khung giờ, giá flash và số suất theo sản phẩm (BFF công khai và quản trị). */
export enum FLASH_SALE {
  /** Đợt đang chạy kết thúc sớm nhất, không có thì đợt sắp diễn ra gần nhất trong 7 ngày; kèm giờ máy chủ. */
  GET_CURRENT = 'catalog.flash_sale.get_current',

  // --- Quản trị (BFF admin/flash-sales)
  /** Danh sách lọc theo trạng thái, kèm số dòng, tổng suất, đã bán. */
  ADMIN_GET_LIST = 'catalog.flash_sale.admin.get_list',
  ADMIN_GET_ONE = 'catalog.flash_sale.admin.get_one',
  ADMIN_CREATE = 'catalog.flash_sale.admin.create',
  ADMIN_UPDATE = 'catalog.flash_sale.admin.update',
  /** Dừng ngay: is_active = false. */
  ADMIN_STOP = 'catalog.flash_sale.admin.stop',
  /** Chỉ xoá được khi chưa bán suất nào. */
  ADMIN_DELETE = 'catalog.flash_sale.admin.delete',
}

/** Cài đặt cửa hàng (một dòng trong catalog_db): BFF, order, mail đọc; admin sửa qua BFF. */
export enum SETTINGS {
  GET = 'catalog.settings.get',
  UPDATE = 'catalog.settings.update',
}
