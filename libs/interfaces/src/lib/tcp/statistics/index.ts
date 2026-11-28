import { OverviewStatusStatDto, RevenuePointDto, TopSellingProductDto } from '../../gateway/statistics/statistics.dto';

// Hợp đồng TCP giữa BFF và order cho thống kê. BFF gộp thêm tồn kho thấp (catalog) và số khách (user-access).

/** statistics.get_overview: khoảng ngày đã được BFF quy đổi từ preset, dạng yyyy-mm-dd theo giờ Việt Nam. */
export interface StatisticsOverviewTcpRequest {
  dateFrom: string;
  dateTo: string;
}

export interface StatisticsOverviewTcpResponse {
  totalRevenue: number;
  totalOrders: number;
  /** Số đơn có doanh thu (mẫu số của giá trị đơn trung bình). */
  revenueOrders: number;
  soldProducts: number;
  averageOrderValue: number;
  /** Số khách có đơn trong khoảng ngày. */
  orderingCustomers: number;
  returningCustomers: number;
  revenueChart: RevenuePointDto[];
  orderStatusStats: OverviewStatusStatDto[];
  paymentMethodStats: OverviewStatusStatDto[];
  topSellingProducts: TopSellingProductDto[];
}

/** statistics.get_yearly. */
export interface StatisticsYearlyTcpRequest {
  year: number;
}

export interface StatisticsYearlyTcpResponse {
  year: number;
  totalRevenue: number;
  totalOrders: number;
  topSellingProducts: TopSellingProductDto[];
  monthlyRevenue: Array<{ month: number; revenue: number; orders: number }>;
}
