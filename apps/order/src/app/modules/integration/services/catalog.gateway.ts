import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  GetProductsByCodesTcpRequest,
  ProductSnapshotTcpResponse,
  ReleaseStockTcpRequest,
  ReserveStockTcpRequest,
  StockOperationTcpResponse,
} from '@common/interfaces/tcp/contracts/catalog.contract';
import { callRemote } from '../utils/remote-call.util';

/** Mọi lời gọi từ order sang catalog. Kiểu dữ liệu theo contracts/catalog.contract.ts. */
@Injectable()
export class CatalogGateway {
  private readonly timeoutMs: number;

  constructor(
    @Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly client: TcpClient,
    configService: ConfigService,
  ) {
    this.timeoutMs = configService.get<number>('ORDER_CONFIG.REMOTE_TIMEOUT_MS') ?? 5_000;
  }

  /** Giá, tồn kho, tên, ảnh hiện tại theo mã SP. Mã không tồn tại thì không có trong kết quả. */
  async getProducts(codes: string[], processId?: string): Promise<Map<string, ProductSnapshotTcpResponse>> {
    const unique = [...new Set(codes)];
    if (unique.length === 0) return new Map();

    const products = await callRemote<ProductSnapshotTcpResponse[], GetProductsByCodesTcpRequest>(
      this.client,
      TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_BY_CODES,
      unique,
      this.options(processId),
    );
    return new Map((products ?? []).map((product) => [product.code, product]));
  }

  /** Giữ tồn kho cho một đơn. Catalog nhận biết lời gọi lặp bằng cặp mã đơn và sản phẩm. */
  reserveStock(request: ReserveStockTcpRequest, processId?: string): Promise<StockOperationTcpResponse> {
    return callRemote(this.client, TCP_REQUEST_MESSAGE.STOCK.RESERVE, request, this.options(processId));
  }

  /** Trả tồn kho đã giữ của một đơn; gọi lặp hoặc gọi khi chưa giữ đều không gây sai. */
  releaseStock(orderCode: string, processId?: string): Promise<StockOperationTcpResponse> {
    return callRemote<StockOperationTcpResponse, ReleaseStockTcpRequest>(
      this.client,
      TCP_REQUEST_MESSAGE.STOCK.RELEASE,
      { orderCode },
      this.options(processId),
    );
  }

  private options(processId?: string) {
    return { service: 'catalog', timeoutMs: this.timeoutMs, processId };
  }
}
