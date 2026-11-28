import { Inject, Injectable, Logger } from '@nestjs/common';
import { catchError, firstValueFrom, map, of, timeout } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { LowStockProductTcpResponse, LowStockTcpRequest } from '@common/interfaces/tcp/contracts/catalog.contract';
import { CustomerStatsTcpRequest, CustomerStatsTcpResponse } from '@common/interfaces/tcp/contracts/user.contract';
import { OrderStatusCountsTcpRequest, OrderStatusCountsTcpResponse } from '@common/interfaces/tcp/order';
import { StatisticsOverviewTcpRequest, StatisticsOverviewTcpResponse } from '@common/interfaces/tcp/statistics';
import { BffOrderConfig, bffOrderConfig } from '../../order/client/bff-order.config';
import { OrderClient } from '../../order/client/order.client';

/**
 * Số sản phẩm "tồn kho thấp" của trang tổng quan (mục 6.10). Ngưỡng tồn kho không nằm ở BFF: catalog tự dùng
 * `inventory.lowStockThreshold` của trang Cài đặt khi yêu cầu không gửi `threshold`.
 */
export const LOW_STOCK_LIMIT = 5;

/**
 * Các nguồn số liệu của trang tổng quan. Order là nguồn chính: không trả lời thì cả trang lỗi 503.
 * Catalog (tồn kho thấp) và user-access (số khách) là phần phụ: không trả lời trong `BFF_STATS_TIMEOUT_MS` thì trả
 * null, trang vẫn hiện với phần đó để trống và tên nguồn nằm trong `unavailable`.
 */
@Injectable()
export class OverviewSourcesService {
  private readonly logger = new Logger(OverviewSourcesService.name);

  constructor(
    private readonly orderClient: OrderClient,
    @Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient,
    @Inject(TCP_SERVICES.USER_ACCESS_SERVICE) private readonly userClient: TcpClient,
    @Inject(bffOrderConfig.KEY) private readonly config: BffOrderConfig,
  ) {}

  orderOverview(request: StatisticsOverviewTcpRequest, processId: string): Promise<StatisticsOverviewTcpResponse> {
    return firstValueFrom(
      this.orderClient.send<StatisticsOverviewTcpResponse, StatisticsOverviewTcpRequest>(
        TCP_REQUEST_MESSAGE.STATISTICS.GET_OVERVIEW,
        request,
        processId,
      ),
    );
  }

  orderStatusCounts(request: OrderStatusCountsTcpRequest, processId: string): Promise<OrderStatusCountsTcpResponse> {
    return firstValueFrom(
      this.orderClient.send<OrderStatusCountsTcpResponse, OrderStatusCountsTcpRequest>(
        TCP_REQUEST_MESSAGE.ORDER.GET_STATUS_COUNTS,
        request,
        processId,
      ),
    );
  }

  lowStock(processId: string): Promise<LowStockProductTcpResponse[] | null> {
    return this.optional<LowStockProductTcpResponse[], LowStockTcpRequest>(
      this.catalogClient,
      'catalog',
      TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_LOW_STOCK,
      { limit: LOW_STOCK_LIMIT },
      processId,
    );
  }

  customerStats(request: CustomerStatsTcpRequest, processId: string): Promise<CustomerStatsTcpResponse | null> {
    return this.optional<CustomerStatsTcpResponse, CustomerStatsTcpRequest>(
      this.userClient,
      'user-access',
      TCP_REQUEST_MESSAGE.USER.GET_CUSTOMER_STATS,
      request,
      processId,
    );
  }

  private optional<TResult, TInput>(
    client: TcpClient,
    service: string,
    pattern: string,
    data: TInput,
    processId: string,
  ): Promise<TResult | null> {
    return firstValueFrom(
      client.send<TResult, TInput>(pattern, { data, processId }).pipe(
        timeout(this.config.statsTimeoutMs),
        map((response) => (response?.data ?? null) as TResult | null),
        catchError((error: unknown) => {
          this.logger.warn(
            `${service} không trả lời ${pattern}: ${(error as Error)?.message ?? JSON.stringify(error)}`,
          );
          return of(null);
        }),
      ),
    );
  }
}
