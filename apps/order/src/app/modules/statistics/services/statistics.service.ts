import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  StatisticsOverviewTcpRequest,
  StatisticsOverviewTcpResponse,
  StatisticsYearlyTcpRequest,
  StatisticsYearlyTcpResponse,
} from '@common/interfaces/tcp/statistics';
import { rpcError } from '@common/utils/rpc.util';
import { addDays, toVnDate, vnStartOfDay } from '../../../common/vn-time.util';
import { StatisticsRepository } from '../repositories/statistics.repository';
import { averageOf, fillDailySeries, fillMonthlySeries, toMethodStats, toStatusStats } from '../utils/statistics.util';

const TOP_PRODUCTS = 5;
/** Giới hạn độ dài khoảng ngày để biểu đồ theo ngày không thành hàng nghìn điểm. */
const MAX_RANGE_DAYS = 366;

@Injectable()
export class StatisticsService {
  constructor(private readonly repository: StatisticsRepository) {}

  /** Số liệu của order cho trang tổng quan quản trị; ngày theo giờ Việt Nam, `dateTo` tính đến hết ngày. */
  async getOverview(request: StatisticsOverviewTcpRequest): Promise<StatisticsOverviewTcpResponse> {
    const from = toVnDate(request?.dateFrom);
    const to = toVnDate(request?.dateTo);
    if (!from || !to || from > to || addDays(from, MAX_RANGE_DAYS) < to) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, {
        dateFrom: request?.dateFrom,
        dateTo: request?.dateTo,
      });
    }
    const range = { from: vnStartOfDay(from), to: vnStartOfDay(addDays(to, 1)) };

    const [totals, daily, byStatus, byMethod, top, customers] = await Promise.all([
      this.repository.totals(range),
      this.repository.daily(range),
      this.repository.byStatus(range),
      this.repository.byMethod(range),
      this.repository.topProducts(range, TOP_PRODUCTS),
      this.repository.customers(range),
    ]);

    return {
      totalRevenue: totals.revenue,
      totalOrders: totals.totalOrders,
      revenueOrders: totals.revenueOrders,
      soldProducts: top.soldProducts,
      averageOrderValue: averageOf(totals.revenue, totals.revenueOrders),
      orderingCustomers: customers.ordering,
      returningCustomers: customers.returning,
      revenueChart: fillDailySeries(from, to, daily),
      orderStatusStats: toStatusStats(byStatus),
      paymentMethodStats: toMethodStats(byMethod),
      topSellingProducts: top.products,
    };
  }

  /** Doanh thu và số đơn theo tháng của một năm (giờ Việt Nam). */
  async getYearly(request: StatisticsYearlyTcpRequest): Promise<StatisticsYearlyTcpResponse> {
    const year = Number(request?.year) || new Date().getFullYear();
    if (year < 2000 || year > 2100) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { year });
    const range = { from: vnStartOfDay(`${year}-01-01`), to: vnStartOfDay(`${year + 1}-01-01`) };

    const [totals, monthly, top] = await Promise.all([
      this.repository.totals(range),
      this.repository.monthly(range),
      this.repository.topProducts(range, TOP_PRODUCTS),
    ]);
    return {
      year,
      totalRevenue: totals.revenue,
      totalOrders: totals.totalOrders,
      topSellingProducts: top.products,
      monthlyRevenue: fillMonthlySeries(monthly),
    };
  }
}
