import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  GetOrdersByCustomerTcpRequest,
  OrderSyncPageTcpRequest,
  OrderSyncPageTcpResponse,
} from '@common/interfaces/tcp/contracts/order.contract';
import {
  GetOrdersByCustomerTcpResponse,
  HasPurchasedProductTcpRequest,
  HasPurchasedProductTcpResponse,
  OrderCancelByCustomerTcpRequest,
  OrderCreateTcpRequest,
  OrderCreateTcpResponse,
  OrderDetailTcpResponse,
  OrderGetOneTcpRequest,
  OrderListTcpResponse,
  OrderMyListTcpRequest,
} from '@common/interfaces/tcp/order';
import { OrderEventReplayService } from '../services/order-event-replay.service';
import { OrderService } from '../services/order.service';

@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class OrderController {
  constructor(
    private readonly orderService: OrderService,
    private readonly orderEventReplayService: OrderEventReplayService,
  ) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.CREATE)
  async create(
    @RequestParams() request: OrderCreateTcpRequest,
    @Payload('processId') processId?: string,
  ): Promise<Response<OrderCreateTcpResponse>> {
    return Response.success(await this.orderService.create(request, processId));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.GET_MY_LIST)
  async getMyList(@RequestParams() request: OrderMyListTcpRequest): Promise<Response<OrderListTcpResponse>> {
    return Response.success(await this.orderService.getMyList(request.customerCode));
  }

  /** Nhóm xác thực gọi cho trang nhân viên xem lịch sử đơn của một khách (contracts/order.contract.ts). */
  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.GET_BY_CUSTOMER)
  async getByCustomer(
    @RequestParams() request: GetOrdersByCustomerTcpRequest,
  ): Promise<Response<GetOrdersByCustomerTcpResponse>> {
    return Response.success(await this.orderService.getMyList(request.customerCode));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.GET_ONE)
  async getOne(@RequestParams() request: OrderGetOneTcpRequest): Promise<Response<OrderDetailTcpResponse>> {
    return Response.success(await this.orderService.getOne(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.CANCEL_BY_CUSTOMER)
  async cancelByCustomer(
    @RequestParams() request: OrderCancelByCustomerTcpRequest,
    @Payload('processId') processId?: string,
  ): Promise<Response<OrderDetailTcpResponse>> {
    return Response.success(await this.orderService.cancelByCustomer(request, processId));
  }

  /** ai-bridge đọc toàn bộ đơn (dạng sự kiện đơn hàng) để ghi lại bản sao bên chatbot (lệnh resync-orders). */
  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.GET_SYNC_PAGE)
  async getSyncPage(@RequestParams() request: OrderSyncPageTcpRequest): Promise<Response<OrderSyncPageTcpResponse>> {
    return Response.success(await this.orderEventReplayService.getSyncPage(request ?? {}));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.HAS_PURCHASED_PRODUCT)
  async hasPurchased(
    @RequestParams() request: HasPurchasedProductTcpRequest,
  ): Promise<Response<HasPurchasedProductTcpResponse>> {
    return Response.success(await this.orderService.hasPurchased(request));
  }
}
