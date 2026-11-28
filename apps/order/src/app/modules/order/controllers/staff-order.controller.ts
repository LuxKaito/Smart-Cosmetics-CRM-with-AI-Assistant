import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  OrderDetailTcpResponse,
  OrderStatusCountsTcpRequest,
  OrderStatusCountsTcpResponse,
  StaffOrderCancelTcpRequest,
  StaffOrderConfirmTcpRequest,
  StaffOrderDetailTcpResponse,
  StaffOrderGetOneTcpRequest,
  StaffOrderListTcpRequest,
  StaffOrderListTcpResponse,
  StaffOrderMarkRefundedTcpRequest,
  StaffOrderUpdateStatusTcpRequest,
} from '@common/interfaces/tcp/order';
import { StaffOrderService } from '../services/staff-order.service';

@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class StaffOrderController {
  constructor(private readonly staffOrderService: StaffOrderService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.STAFF_GET_LIST)
  async getList(@RequestParams() query: StaffOrderListTcpRequest): Promise<Response<StaffOrderListTcpResponse>> {
    return Response.success(await this.staffOrderService.getList(query ?? {}));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.STAFF_GET_ONE)
  async getOne(@RequestParams() orderCode: StaffOrderGetOneTcpRequest): Promise<Response<StaffOrderDetailTcpResponse>> {
    return Response.success(await this.staffOrderService.getOne(orderCode));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.STAFF_CONFIRM)
  async confirm(
    @RequestParams() request: StaffOrderConfirmTcpRequest,
    @Payload('processId') processId?: string,
  ): Promise<Response<OrderDetailTcpResponse>> {
    return Response.success(await this.staffOrderService.confirm(request, processId));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.STAFF_UPDATE_STATUS)
  async updateStatus(
    @RequestParams() request: StaffOrderUpdateStatusTcpRequest,
  ): Promise<Response<OrderDetailTcpResponse>> {
    return Response.success(await this.staffOrderService.updateStatus(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.STAFF_CANCEL)
  async cancel(
    @RequestParams() request: StaffOrderCancelTcpRequest,
    @Payload('processId') processId?: string,
  ): Promise<Response<OrderDetailTcpResponse>> {
    return Response.success(await this.staffOrderService.cancel(request, processId));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.STAFF_MARK_REFUNDED)
  async markRefunded(
    @RequestParams() request: StaffOrderMarkRefundedTcpRequest,
  ): Promise<Response<StaffOrderDetailTcpResponse>> {
    return Response.success(await this.staffOrderService.markRefunded(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.ORDER.GET_STATUS_COUNTS)
  async getStatusCounts(
    @RequestParams() request: OrderStatusCountsTcpRequest,
  ): Promise<Response<OrderStatusCountsTcpResponse>> {
    return Response.success(await this.staffOrderService.getStatusCounts(request ?? {}));
  }
}
