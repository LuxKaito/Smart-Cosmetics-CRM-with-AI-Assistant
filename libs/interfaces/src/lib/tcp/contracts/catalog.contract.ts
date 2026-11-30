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
   * Nhãn phân loại của sản phẩm ("Dung tích", "Màu sắc / Dung tích"…); null = "Phân loại". Order chụp vào dòng đơn lúc
   * đặt. Catalog luôn gửi; khai không bắt buộc để dữ liệu mẫu cũ trong test không phải đổi.
   */
  variantLabel?: string | null;
  /**
   * Flash sale đang chạy của biến thể làm nguồn giá cấp sản phẩm; null khi không có. `salePrice` vẫn là giá bán thường.
   * Catalog luôn gửi trường này; khai không bắt buộc để các bên chỉ đọc giá thường (và dữ liệu mẫu trong test) không
   * phải đổi. Giá theo biến thể (kể cả flash của biến thể khác) nằm ở `variants[]`.
   */
  flashSale?: FlashSaleSnapshot | null;
  /** Biến thể mặc định (biến thể đầu tiên theo id): dòng giỏ, đơn cũ không mang biến thể thì hiểu là biến thể này. */
  defaultVariantId?: string | null;
  /**
   * Các biến thể (đơn vị bán) theo id tăng dần. Catalog luôn gửi; khai không bắt buộc để dữ liệu mẫu cũ trong test
   * không phải đổi. Thiếu hoặc rỗng: sản phẩm bán theo giá và tồn kho cấp sản phẩm (dữ liệu cũ).
   */
  variants?: VariantSnapshot[];
}

/** Một biến thể của sản phẩm cho order: giá, tồn kho, flash đều của riêng biến thể này. */
export interface VariantSnapshot {
  variantId: string;
  title: string;
  sku: string | null;
  /** Giá bán thường của biến thể. */
  salePrice: number;
  /** Giá gốc; null khi không cao hơn giá bán. */
  originalPrice: number | null;
  /** Số còn bán được của biến thể (đã trừ phần đang giữ cho đơn). */
  stockQuantity: number;
  /**
   * "Đang bán" (đã gồm điều kiện giá > 0). false: hàng tặng, tester, mã chưa giá — không thêm vào giỏ, không đặt được
   * (400 VARIANT_INVALID). Khai không bắt buộc để dữ liệu mẫu cũ trong test không phải đổi; thiếu = xét theo giá.
   */
  isSellable?: boolean;
  imageUrl: string | null;
  /** Flash sale đang chạy gắn với ĐÚNG biến thể này; null khi không có. */
  flashSale: FlashSaleSnapshot | null;
}

export interface StockItem {
  productCode: string;
  /** Biến thể được giữ hàng; bỏ trống = biến thể mặc định của sản phẩm (đơn, saga cũ). */
  variantId?: string;
  quantity: number;
  /**
   * Có khi dòng được tính giá flash: catalog trừ suất của dòng flash này trong cùng transaction giữ hàng, không trừ
   * được (hết suất, hết giờ, đã dừng) thì lỗi FLASH_SALE_UNAVAILABLE.
   */
  flashSaleItemId?: string;
}

/**
 * catalog.stock.reserve. Biến thể hết hàng thì lỗi OUT_OF_STOCK với details: { productId, productCode, variantId,
 * available, requested }; biến thể không thuộc sản phẩm thì VARIANT_INVALID; dòng flash không còn hưởng được giá flash
 * (hết suất, hết giờ, suất gắn biến thể khác) thì FLASH_SALE_UNAVAILABLE (409) với details: { productCode, variantId }.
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

/** Một PHÂN LOẠI đang bán sắp hết hàng (còn 1..ngưỡng) của sản phẩm đang bán. */
export interface LowStockProductTcpResponse {
  /** Mã sản phẩm (SP…). */
  productId: string;
  name: string;
  /** Ảnh của phân loại, không có thì ảnh đại diện của sản phẩm. */
  image: string | null;
  variantId: string | null;
  variantTitle: string | null;
  /** Số còn bán được của phân loại. */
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
