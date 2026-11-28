import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import {
  ResolveUnmatchedTransferDto,
  ResolveUnmatchedTransferResponseDto,
  UnmatchedTransferListResponseDto,
  UnmatchedTransferQueryDto,
} from '@common/interfaces/gateway/payment/payment.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import {
  ResolveUnmatchedTransferTcpRequest,
  ResolveUnmatchedTransferTcpResponse,
  UnmatchedTransferListTcpRequest,
  UnmatchedTransferListTcpResponse,
} from '@common/interfaces/tcp/payment';
import { OrderClient } from '../../order/client/order.client';

/** Đối soát các khoản chuyển SePay chưa khớp đơn (mục 9.2 của tài liệu thiết kế). */
@ApiTags('Admin Payment')
@Controller('admin/payments')
@Authorization({ secured: true })
@Permissions([PERMISSION.PAYMENT_RECONCILE])
export class AdminPaymentController {
  constructor(private readonly orderClient: OrderClient) {}

  @Get('unmatched')
  @ApiOperation({
    summary: 'Khoản chuyển cần xem lại: chưa khớp, hoặc đã khớp nhưng thiếu/thừa tiền (lọc bằng status)',
  })
  @ApiOkResponse({ type: UnmatchedTransferListResponseDto })
  getUnmatched(@Query() query: UnmatchedTransferQueryDto, @ProcessId() processId: string) {
    return this.orderClient
      .send<UnmatchedTransferListTcpResponse, UnmatchedTransferListTcpRequest>(
        TCP_REQUEST_MESSAGE.PAYMENT.GET_UNMATCHED,
        query,
        processId,
      )
      .pipe(map((data) => new ResponseDto<UnmatchedTransferListResponseDto>({ data })));
  }

  @Post('unmatched/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Gắn khoản chuyển vào một đơn đang chờ (MATCH), bỏ qua (IGNORE) hoặc đánh dấu đã hoàn tiền (REFUNDED)',
  })
  @ApiOkResponse({ type: ResolveUnmatchedTransferResponseDto })
  resolve(
    @Param('id') id: string,
    @Body() body: ResolveUnmatchedTransferDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    return this.orderClient
      .send<ResolveUnmatchedTransferTcpResponse, ResolveUnmatchedTransferTcpRequest>(
        TCP_REQUEST_MESSAGE.PAYMENT.RESOLVE_UNMATCHED,
        { id, action: body.action, orderCode: body.orderCode, note: body.note, adminId: user.id },
        processId,
      )
      .pipe(map((data) => new ResponseDto<ResolveUnmatchedTransferResponseDto>({ data })));
  }
}
