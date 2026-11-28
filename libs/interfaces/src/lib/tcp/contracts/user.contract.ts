// Hợp đồng TCP mà user-access cung cấp cho dịch vụ khác.

/** user.get_customer_stats: ngày dạng ISO. */
export interface CustomerStatsTcpRequest {
  dateFrom: string;
  dateTo: string;
}

export interface CustomerStatsTcpResponse {
  totalCustomers: number;
  /** Khách đăng ký trong khoảng ngày. */
  newCustomers: number;
  /** Các số dưới tính trên toàn bộ khách hàng, không theo khoảng ngày. */
  active: number;
  blocked: number;
  verified: number;
  unverified: number;
}

/** user.customer.get_sync_page: phân trang theo khoá (users.id), ổn định khi có khách mới đăng ký giữa chừng. */
export interface CustomerSyncPageTcpRequest {
  /** users.id của khách cuối trang trước; bỏ trống ở trang đầu. */
  afterId?: string | null;
  /** Mặc định 200, tối đa 500. */
  limit?: number;
}

/** Một khách hàng ở đúng dạng sự kiện customer-updated (không bao giờ mang emailVerified). */
export interface CustomerSyncItem {
  customerCode: string;
  email: string;
  name: string;
  phone: string | null;
}

export interface CustomerSyncPageTcpResponse {
  items: CustomerSyncItem[];
  /** Truyền lại làm afterId để lấy trang kế; null khi đã hết. */
  nextAfterId: string | null;
}
