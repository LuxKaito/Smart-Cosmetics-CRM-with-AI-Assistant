import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  PaymentCancelByCustomerTcpRequest,
  PaymentCancelByCustomerTcpResponse,
  PaymentGetByOrderTcpRequest,
  PaymentGetByOrderTcpResponse,
  ResolveUnmatchedTransferTcpRequest,
  ResolveUnmatchedTransferTcpResponse,
  SepayTransferReceivedTcpRequest,
  SepayTransferReceivedTcpResponse,
  UnmatchedTransferListTcpRequest,
  UnmatchedTransferListTcpResponse,
} from '@common/interfaces/tcp/payment';
import { PaymentService } from '../services/payment.service';

@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.PAYMENT.GET_BY_ORDER)
  async getByOrder(
    @RequestParams() request: PaymentGetByOrderTcpRequest,
  ): Promise<Response<PaymentGetByOrderTcpResponse>> {
    return Response.success(await this.paymentService.getByOrder(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.PAYMENT.CANCEL_BY_CUSTOMER)
  async cancelByCustomer(
    @RequestParams() request: PaymentCancelByCustomerTcpRequest,
    @Payload('processId') processId?: string,
  ): Promise<Response<PaymentCancelByCustomerTcpResponse>> {
    return Response.success(await this.paymentService.cancelByCustomer(request, processId));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.PAYMENT.SEPAY_TRANSFER_RECEIVED)
  async transferReceived(
    @RequestParams() request: SepayTransferReceivedTcpRequest,
  ): Promise<Response<SepayTransferReceivedTcpResponse>> {
    return Response.success(await this.paymentService.transferReceived(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.PAYMENT.GET_UNMATCHED)
  async getUnmatched(
    @RequestParams() query: UnmatchedTransferListTcpRequest,
  ): Promise<Response<UnmatchedTransferListTcpResponse>> {
    return Response.success(await this.paymentService.getUnmatched(query ?? {}));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.PAYMENT.RESOLVE_UNMATCHED)
  async resolve(
    @RequestParams() request: ResolveUnmatchedTransferTcpRequest,
  ): Promise<Response<ResolveUnmatchedTransferTcpResponse>> {
    return Response.success(await this.paymentService.resolve(request));
  }
}
