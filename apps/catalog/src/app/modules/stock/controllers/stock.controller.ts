import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Transport } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  CommitStockTcpRequest,
  ReleaseStockTcpRequest,
  ReserveStockTcpRequest,
  StockOperationTcpResponse,
} from '@common/interfaces/tcp/stock';
import { StockOperationResult, StockService } from '../services/stock.service';

const toResponse = ({ orderCode, affected }: StockOperationResult): Response<StockOperationTcpResponse> =>
  Response.success<StockOperationTcpResponse>({ orderCode, affected });

// Khai rõ Transport.TCP: catalog là ứng dụng hybrid (TCP + Kafka); handler không khai transport sẽ bị gắn vào
// cả server Kafka và biến thành một topic.
@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class StockController {
  constructor(private readonly stockService: StockService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.STOCK.RESERVE, Transport.TCP)
  async reserve(@RequestParams() request: ReserveStockTcpRequest): Promise<Response<StockOperationTcpResponse>> {
    return toResponse(await this.stockService.reserve(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.STOCK.RELEASE, Transport.TCP)
  async release(@RequestParams() request: ReleaseStockTcpRequest): Promise<Response<StockOperationTcpResponse>> {
    return toResponse(await this.stockService.release(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.STOCK.COMMIT, Transport.TCP)
  async commit(@RequestParams() request: CommitStockTcpRequest): Promise<Response<StockOperationTcpResponse>> {
    return toResponse(await this.stockService.commit(request));
  }
}
