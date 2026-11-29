// Hợp đồng TCP mà catalog cung cấp cho dịch vụ khác (order, bff). Bên gọi và bên nhận cùng dùng các kiểu này.
import { ProductUpsertedEvent } from '../../queue/events.interface';

/** Yêu cầu của catalog.product.get_by_codes: danh sách mã SP. */
export type GetProductsByCodesTcpRequest = string[];

/**
 * Dòng flash sale đang chạy của một sản phẩm, gửi kèm ảnh chụp sản phẩm. Catalog chỉ gửi khi đợt đang ACTIVE và giá
 * flash còn thấp hơn giá bán thường; order tự quyết dòng nào hưởng giá flash (còn đủ suất, không quá giới hạn mỗi đơn).
 */
export interface FlashSaleSnapshot {
  /** Khoá chính của dòng flash_sale_items, gửi lại trong StockItem.flashSaleItemId lúc giữ hàng. */
  itemId: string;
  flashPrice: number;
  /** Số suất còn lại (quota − sold); 0 khi hết suất. */
  remaining: number;
  perOrderLimit: number;
  /** ISO 8601. */
  endsAt: string;
}

/** Thông tin hiện tại của một sản phẩm; mã không tồn tại thì không có trong kết quả. */
export interface ProductSnapshotTcpResponse {
  code: string;
  /**
   * Slug trang sản phẩm (`/products/{slug}`), để bên gọi dựng link. Catalog luôn gửi; khai không bắt buộc để dữ liệu
   * mẫu trong test của các bên không phải đổi.
   */
  slug?: string;
  name: string;
  brand: string | null;
  imageUrl: string | null;
  salePrice: number;
  originalPrice: number | null;
  stockQuantity: number;
  isActive: boolean;
  /**
   * Flash sale đang chạy của sản phẩm; null khi không có. `salePrice` vẫn là giá bán thường. Catalog luôn gửi trường
   * này; khai không bắt buộc để các bên chỉ đọc giá thường (và dữ liệu mẫu trong test) không phải đổi.
   */
  flashSale?: FlashSaleSnapshot | null;
}

export interface StockItem {
  productCode: string;
  quantity: number;
  /**
   * Có khi dòng được tính giá flash: catalog trừ suất của dòng flash này trong cùng transaction giữ hàng, không trừ
   * được (hết suất, hết giờ, đã dừng) thì lỗi FLASH_SALE_UNAVAILABLE.
   */
  flashSaleItemId?: string;
}

/**
 * catalog.stock.reserve. Hết hàng thì lỗi INSUFFICIENT_STOCK với details: { productCode, available }; dòng flash không
 * còn hưởng được giá flash thì FLASH_SALE_UNAVAILABLE (409) với details: { productCode }.
 */
export interface ReserveStockTcpRequest {
  orderCode: string;
  customerCode: string;
  items: StockItem[];
}

/** catalog.stock.release. */
export interface ReleaseStockTcpRequest {
  orderCode: string;
}

export interface StockOperationTcpResponse {
  orderCode: string;
  /** Số dòng giữ hàng bị tác động; 0 khi lời gọi lặp lại. */
  affected: number;
}

/** catalog.product.get_low_stock. */
export interface LowStockTcpRequest {
  /** Bỏ trống: catalog dùng `inventory.lowStockThreshold` của trang Cài đặt (cách BFF gọi). */
  threshold?: number;
  limit: number;
}

export interface LowStockProductTcpResponse {
  productId: string;
  name: string;
  image: string | null;
  stock: number;
  soldCount: number;
}

/** catalog.product.get_sync_page. Có `codes` thì chỉ trả các mã đó (bỏ qua phân trang). */
export interface ProductSyncPageTcpRequest {
  /** Khoá products.id của sản phẩm cuối trang trước; bỏ trống ở trang đầu. */
  afterId?: string | null;
  /** Mặc định 200, tối đa 500. */
  limit?: number;
  codes?: string[];
}

export interface ProductSyncPageTcpResponse {
  /** Gồm cả sản phẩm đã ẩn (isActive = false), để chatbot cũng thôi gợi ý chúng. */
  items: ProductUpsertedEvent[];
  /** Truyền lại làm afterId để lấy trang kế; null khi đã hết (hoặc khi gọi theo `codes`). */
  nextAfterId: string | null;
}
