import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import { CheckoutSummaryTcpRequest, CheckoutSummaryTcpResponse } from '@common/interfaces/tcp/order';
import { CheckoutService } from '../services/checkout.service';

@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class CheckoutController {
  constructor(private readonly checkoutService: CheckoutService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.CHECKOUT.GET_SUMMARY)
  async getSummary(
    @RequestParams() request: CheckoutSummaryTcpRequest,
    @Payload('processId') processId?: string,
  ): Promise<Response<CheckoutSummaryTcpResponse>> {
    return Response.success(await this.checkoutService.getSummary(request, processId));
  }
}
