// Hợp đồng TCP mà catalog cung cấp cho dịch vụ khác (order, bff). Bên gọi và bên nhận cùng dùng các kiểu này.
import { ProductUpsertedEvent } from '../../queue/events.interface';

/** Yêu cầu của catalog.product.get_by_codes: danh sách mã SP. */
export type GetProductsByCodesTcpRequest = string[];

/** Thông tin hiện tại của một sản phẩm; mã không tồn tại thì không có trong kết quả. */
export interface ProductSnapshotTcpResponse {
  code: string;
  name: string;
  brand: string | null;
  imageUrl: string | null;
  salePrice: number;
  originalPrice: number | null;
  stockQuantity: number;
  isActive: boolean;
}

export interface StockItem {
  productCode: string;
  quantity: number;
}

/** catalog.stock.reserve. Hết hàng thì lỗi INSUFFICIENT_STOCK với details: { productCode, available }. */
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
