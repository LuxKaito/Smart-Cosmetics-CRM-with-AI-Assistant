import { CreateReviewResponseDto, ReviewListResponseDto } from '../../gateway/review/review.dto';

// Hợp đồng TCP giữa BFF và catalog cho phần đánh giá sản phẩm.

/** Người đang gọi API, do BFF lấy từ phiên đăng nhập. */
export interface ReviewViewer {
  isAuthenticated: boolean;
  /** Mã khách hàng (KH…); null với khách vãng lai và tài khoản quản trị, nhân viên. */
  customerCode: string | null;
}

/** catalog.review.get_by_product */
export interface ReviewListTcpRequest {
  /** Mã sản phẩm (SP000001) hoặc slug. */
  productCode: string;
  viewer: ReviewViewer;
  page?: number;
  limit?: number;
}
export type ReviewListTcpResponse = ReviewListResponseDto;

/** catalog.review.create */
export interface ReviewCreateTcpRequest {
  productCode: string;
  viewer: ReviewViewer;
  /** Tên hiển thị của người đánh giá, chụp lại lúc gửi. */
  customerName: string;
  rating: number;
  comment?: string;
}
export type ReviewCreateTcpResponse = CreateReviewResponseDto;

// Lời gọi catalog -> order (order.has_purchased_product) dùng kiểu do nhóm order khai ở `tcp/order`
// (HasPurchasedProductTcpRequest, HasPurchasedProductTcpResponse).
