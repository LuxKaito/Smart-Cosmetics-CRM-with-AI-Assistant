import { Body, Controller, Get, Inject, Param, Patch, Query } from '@nestjs/common';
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
  MarkRefundedDto,
  OrderDetailResponseDto,
  StaffCancelOrderDto,
  StaffOrderDetailResponseDto,
  StaffOrderListQueryDto,
  StaffOrderListResponseDto,
  UpdateOrderStatusDto,
} from '@common/interfaces/gateway/order/order.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import {
  OrderDetailTcpResponse,
  StaffOrderCancelTcpRequest,
  StaffOrderConfirmTcpRequest,
  StaffOrderDetailTcpResponse,
  StaffOrderGetOneTcpRequest,
  StaffOrderListTcpRequest,
  StaffOrderListTcpResponse,
  StaffOrderMarkRefundedTcpRequest,
  StaffOrderUpdateStatusTcpRequest,
} from '@common/interfaces/tcp/order';
import { BffOrderConfig, bffOrderConfig } from '../../order/client/bff-order.config';
import { OrderClient } from '../../order/client/order.client';

/** Quản lý đơn hàng của nhân viên (mục 6.6, 6.8 của tài liệu thiết kế). `:id` là mã đơn. */
@ApiTags('Staff Order')
@Controller('staff/orders')
@Authorization({ secured: true })
export class StaffOrderController {
  constructor(
    private readonly orderClient: OrderClient,
    @Inject(bffOrderConfig.KEY) private readonly config: BffOrderConfig,
  ) {}

  @Get()
  @Permissions([PERMISSION.ORDER_GET_ALL])
  @ApiOperation({ summary: 'Danh sách đơn có lọc, tìm kiếm, kèm số đơn theo nhóm trạng thái (chỉ theo khoảng ngày)' })
  @ApiOkResponse({ type: StaffOrderListResponseDto })
  getList(@Query() query: StaffOrderListQueryDto, @ProcessId() processId: string) {
    return this.orderClient
      .send<StaffOrderListTcpResponse, StaffOrderListTcpRequest>(
        TCP_REQUEST_MESSAGE.ORDER.STAFF_GET_LIST,
        query,
        processId,
      )
      .pipe(map((data) => new ResponseDto<StaffOrderListResponseDto>({ data })));
  }

  @Get(':id')
  @Permissions([PERMISSION.ORDER_GET_ALL])
  @ApiOperation({
    summary: 'Chi tiết đơn kèm lịch sử trạng thái, thông tin hoàn tiền và khối thanh toán (mã LB…, các khoản tiền)',
  })
  @ApiOkResponse({ type: StaffOrderDetailResponseDto })
  getOne(@Param('id') id: string, @ProcessId() processId: string) {
    return this.orderClient
      .send<StaffOrderDetailTcpResponse, StaffOrderGetOneTcpRequest>(
        TCP_REQUEST_MESSAGE.ORDER.STAFF_GET_ONE,
        id,
        processId,
      )
      .pipe(map((data) => new ResponseDto<StaffOrderDetailResponseDto>({ data })));
  }

  @Patch(':id/mark-refunded')
  @Permissions([PERMISSION.PAYMENT_RECONCILE])
  @ApiOperation({
    summary:
      'Ghi nhận đã hoàn tiền tay cho đơn đang "Cần hoàn tiền" (mã tham chiếu lệnh chuyển, ghi chú); trạng thái đơn giữ ' +
      'nguyên. Đơn không cần hoàn hoặc đã hoàn: 409',
  })
  @ApiOkResponse({ type: StaffOrderDetailResponseDto })
  markRefunded(
    @Param('id') id: string,
    @Body() body: MarkRefundedDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    return this.orderClient
      .send<StaffOrderDetailTcpResponse, StaffOrderMarkRefundedTcpRequest>(
        TCP_REQUEST_MESSAGE.ORDER.STAFF_MARK_REFUNDED,
        { orderCode: id, staffId: user.id, staffEmail: user.email, bankReference: body.bankReference, note: body.note },
        processId,
      )
      .pipe(map((data) => new ResponseDto<StaffOrderDetailResponseDto>({ data })));
  }

  @Patch(':id/confirm')
  @Permissions([PERMISSION.ORDER_CONFIRM])
  @ApiOperation({ summary: 'Xác nhận đơn đang chờ xác nhận: dựng hoá đơn PDF, lưu tệp, chuyển CONFIRMED' })
  @ApiOkResponse({ type: OrderDetailResponseDto })
  confirm(@Param('id') id: string, @UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    return this.orderClient
      .send<OrderDetailTcpResponse, StaffOrderConfirmTcpRequest>(
        TCP_REQUEST_MESSAGE.ORDER.STAFF_CONFIRM,
        { orderCode: id, staffId: user.id },
        processId,
        // Order còn chờ pdf-generator dựng hoá đơn và media lưu tệp.
        this.config.confirmTimeoutMs,
      )
      .pipe(map((data) => new ResponseDto<OrderDetailResponseDto>({ data })));
  }

  @Patch(':id/status')
  @Permissions([PERMISSION.ORDER_UPDATE_STATUS])
  @ApiOperation({ summary: 'Chuyển SHIPPING hoặc DELIVERED (chỉ đi tiến); đơn COD giao xong thành đã thanh toán' })
  @ApiOkResponse({ type: OrderDetailResponseDto })
  updateStatus(
    @Param('id') id: string,
    @Body() body: UpdateOrderStatusDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    return this.orderClient
      .send<OrderDetailTcpResponse, StaffOrderUpdateStatusTcpRequest>(
        TCP_REQUEST_MESSAGE.ORDER.STAFF_UPDATE_STATUS,
        { orderCode: id, staffId: user.id, orderStatus: body.orderStatus },
        processId,
      )
      .pipe(map((data) => new ResponseDto<OrderDetailResponseDto>({ data })));
  }

  @Patch(':id/reject')
  @Permissions([PERMISSION.ORDER_REJECT])
  @ApiOperation({ summary: 'Từ chối đơn đang chờ xác nhận (bắt buộc lý do)' })
  @ApiOkResponse({ type: OrderDetailResponseDto })
  reject(
    @Param('id') id: string,
    @Body() body: StaffCancelOrderDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    return this.cancelOrder(id, body, user, processId, true);
  }

  @Patch(':id/cancel')
  @Permissions([PERMISSION.ORDER_CANCEL])
  @ApiOperation({ summary: 'Huỷ đơn chưa giao (bắt buộc lý do); đơn đã thanh toán được gắn cờ hoàn tiền tay' })
  @ApiOkResponse({ type: OrderDetailResponseDto })
  cancel(
    @Param('id') id: string,
    @Body() body: StaffCancelOrderDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    return this.cancelOrder(id, body, user, processId, false);
  }

  private cancelOrder(
    id: string,
    body: StaffCancelOrderDto,
    user: AuthorizedUser,
    processId: string,
    rejectOnly: boolean,
  ) {
    return this.orderClient
      .send<OrderDetailTcpResponse, StaffOrderCancelTcpRequest>(
        TCP_REQUEST_MESSAGE.ORDER.STAFF_CANCEL,
        { orderCode: id, staffId: user.id, reason: body.reason, rejectOnly },
        processId,
      )
      .pipe(map((data) => new ResponseDto<OrderDetailResponseDto>({ data })));
  }
}
