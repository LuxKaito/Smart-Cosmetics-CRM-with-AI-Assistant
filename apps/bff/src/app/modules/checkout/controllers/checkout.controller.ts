import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { CheckoutSummaryQueryDto, CheckoutSummaryResponseDto } from '@common/interfaces/gateway/checkout/checkout.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { CheckoutSummaryTcpRequest, CheckoutSummaryTcpResponse } from '@common/interfaces/tcp/order';
import { requireCustomerCode } from '../../order/client/business-error';
import { OrderClient } from '../../order/client/order.client';

@ApiTags('Checkout')
@Controller('checkout')
@Authorization({ secured: true })
export class CheckoutController {
  constructor(private readonly orderClient: OrderClient) {}

  @Get('summary')
  @ApiOperation({ summary: 'Tóm tắt thanh toán của giỏ hiện tại; mọi số tiền do máy chủ tính lại' })
  @ApiOkResponse({ type: CheckoutSummaryResponseDto })
  getSummary(
    @Query() query: CheckoutSummaryQueryDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    return this.orderClient
      .send<CheckoutSummaryTcpResponse, CheckoutSummaryTcpRequest>(
        TCP_REQUEST_MESSAGE.CHECKOUT.GET_SUMMARY,
        { customerCode: requireCustomerCode(user), province: query.province, voucherCode: query.voucherCode },
        processId,
      )
      .pipe(map((data) => new ResponseDto<CheckoutSummaryResponseDto>({ data })));
  }
}
