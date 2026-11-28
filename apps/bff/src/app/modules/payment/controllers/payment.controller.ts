import { Controller, Get, Param } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { PaymentInfoResponseDto } from '@common/interfaces/gateway/payment/payment.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { PaymentGetByOrderTcpRequest, PaymentGetByOrderTcpResponse } from '@common/interfaces/tcp/payment';
import { requireCustomerCode } from '../../order/client/business-error';
import { OrderClient } from '../../order/client/order.client';

/** Trang thanh toán chuyển khoản của khách; frontend hỏi lại mỗi 3 giây cho tới khi PAID hoặc đơn bị huỷ. */
@ApiTags('Payment')
@Controller('payments')
@Authorization({ secured: true })
export class PaymentController {
  constructor(private readonly orderClient: OrderClient) {}

  @Get('orders/:orderCode')
  @ApiOperation({
    summary: 'Thông tin chuyển khoản SePay của một đơn của tôi (mã QR cho số còn thiếu, hạn, trạng thái)',
  })
  @ApiOkResponse({ type: PaymentInfoResponseDto })
  getByOrder(@Param('orderCode') orderCode: string, @UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    return this.orderClient
      .send<PaymentGetByOrderTcpResponse, PaymentGetByOrderTcpRequest>(
        TCP_REQUEST_MESSAGE.PAYMENT.GET_BY_ORDER,
        { customerCode: requireCustomerCode(user), orderCode },
        processId,
      )
      .pipe(map((data) => new ResponseDto<PaymentInfoResponseDto>({ data })));
  }
}
