import { Controller, Get, HttpStatus, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { AdminOverviewQueryDto, AdminOverviewResponseDto } from '@common/interfaces/gateway/statistics/statistics.dto';
import { BffBusinessError } from '../../order/client/business-error';
import { OverviewSourcesService } from '../services/overview-sources.service';
import { resolveOverviewRange, toIsoBounds } from '../utils/overview-range.util';

/** Trang tổng quan của quản trị viên (mục 6.10): BFF gọi song song order, catalog, user-access rồi gộp. */
@ApiTags('Admin Overview')
@Controller('admin/overview')
@Authorization({ secured: true })
@Permissions([PERMISSION.STATISTICS_VIEW])
export class AdminOverviewController {
  constructor(private readonly sources: OverviewSourcesService) {}

  @Get()
  @ApiOperation({
    summary: 'Doanh thu, đơn theo trạng thái và phương thức, bán chạy, tồn kho thấp, khách mới và khách quay lại',
  })
  @ApiOkResponse({ type: AdminOverviewResponseDto })
  async get(
    @Query() query: AdminOverviewQueryDto,
    @ProcessId() processId: string,
  ): Promise<ResponseDto<AdminOverviewResponseDto>> {
    const range = resolveOverviewRange(query);
    if (!range)
      throw new BffBusinessError('VALIDATION_ERROR', HttpStatus.BAD_REQUEST, {
        dateFrom: query.dateFrom,
        dateTo: query.dateTo,
      });

    const [orders, lowStock, customers] = await Promise.all([
      this.sources.orderOverview({ dateFrom: range.dateFrom, dateTo: range.dateTo }, processId),
      this.sources.lowStock(processId),
      this.sources.customerStats(toIsoBounds(range), processId),
    ]);
    const unavailable = [...(lowStock ? [] : ['catalog']), ...(customers ? [] : ['user-access'])];
    // Khách quay lại chia cho số khách có đơn trong khoảng ngày (backend cũ đếm theo lượt đăng nhập).
    const returningRate =
      orders.orderingCustomers > 0 ? Math.round((orders.returningCustomers / orders.orderingCustomers) * 1000) / 10 : 0;

    const data: AdminOverviewResponseDto = {
      totalRevenue: orders.totalRevenue,
      totalOrders: orders.totalOrders,
      newCustomers: customers?.newCustomers ?? 0,
      returningCustomers: orders.returningCustomers,
      soldProducts: orders.soldProducts,
      averageOrderValue: orders.averageOrderValue,
      revenueChart: orders.revenueChart,
      orderStatusStats: orders.orderStatusStats,
      paymentMethodStats: orders.paymentMethodStats,
      topSellingProducts: orders.topSellingProducts,
      lowStockProducts: (lowStock ?? []).map((product) => ({ ...product, image: product.image ?? null })),
      customerStats: {
        totalCustomers: customers?.totalCustomers ?? 0,
        newCustomers: customers?.newCustomers ?? 0,
        returningCustomers: orders.returningCustomers,
        returningRate,
      },
      range,
      unavailable,
    };
    return new ResponseDto<AdminOverviewResponseDto>({ data });
  }
}
