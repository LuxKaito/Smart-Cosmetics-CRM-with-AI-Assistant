import { Body, Controller, Get, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import {
  CancelOrderDto,
  CreateOrderDto,
  CreateOrderResponseDto,
  MyOrdersResponseDto,
  OrderDetailResponseDto,
} from '@common/interfaces/gateway/order/order.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import {
  OrderCancelByCustomerTcpRequest,
  OrderCreateTcpRequest,
  OrderCreateTcpResponse,
  OrderDetailTcpResponse,
  OrderGetOneTcpRequest,
  OrderListTcpResponse,
  OrderMyListTcpRequest,
} from '@common/interfaces/tcp/order';
import { requireCustomerCode } from '../client/business-error';
import { OrderClient } from '../client/order.client';

/** Đơn hàng của khách đang đăng nhập. `:id` là mã đơn (DH001430). */
@ApiTags('Order')
@Controller('orders')
@Authorization({ secured: true })
export class OrderController {
  constructor(private readonly orderClient: OrderClient) {}

  @Post()
  @ApiOperation({
    summary: 'Đặt hàng từ giỏ hiện tại',
    description: 'COD trả { order, successUrl }; SEPAY trả { order, paymentUrl }. Mọi số tiền do máy chủ tính lại.',
  })
  @ApiCreatedResponse({ type: CreateOrderResponseDto })
  create(@Body() body: CreateOrderDto, @UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    return this.orderClient
      .send<OrderCreateTcpResponse, OrderCreateTcpRequest>(
        TCP_REQUEST_MESSAGE.ORDER.CREATE,
        {
          customerCode: requireCustomerCode(user),
          customerName: user.name,
          customerEmail: user.email || null,
          shippingAddress: body.shippingAddress,
          paymentMethod: body.paymentMethod,
          note: body.note,
          voucherCode: body.voucherCode,
          expectedTotal: body.expectedTotal,
        },
        processId,
      )
      .pipe(map((data) => new ResponseDto<CreateOrderResponseDto>({ data, statusCode: HttpStatus.CREATED })));
  }

  // Khai báo trước ':id' để 'my' không bị hiểu là mã đơn.
  @Get('my')
  @ApiOperation({ summary: 'Các đơn của tôi, mới nhất trước' })
  @ApiOkResponse({ type: MyOrdersResponseDto })
  getMyList(@UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    return this.orderClient
      .send<OrderListTcpResponse, OrderMyListTcpRequest>(
        TCP_REQUEST_MESSAGE.ORDER.GET_MY_LIST,
        { customerCode: requireCustomerCode(user) },
        processId,
      )
      .pipe(map((data) => new ResponseDto<MyOrdersResponseDto>({ data })));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết một đơn của tôi, kèm lịch sử trạng thái' })
  @ApiOkResponse({ type: OrderDetailResponseDto })
  getOne(@Param('id') id: string, @UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    return this.orderClient
      .send<OrderDetailTcpResponse, OrderGetOneTcpRequest>(
        TCP_REQUEST_MESSAGE.ORDER.GET_ONE,
        { customerCode: requireCustomerCode(user), orderCode: id },
        processId,
      )
      .pipe(map((data) => new ResponseDto<OrderDetailResponseDto>({ data })));
  }

  @Patch(':id/cancel')
  @ApiOperation({ summary: 'Khách tự huỷ đơn đang chờ thanh toán hoặc chờ xác nhận và chưa thanh toán' })
  @ApiOkResponse({ type: OrderDetailResponseDto })
  cancel(
    @Param('id') id: string,
    @Body() body: CancelOrderDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    return this.orderClient
      .send<OrderDetailTcpResponse, OrderCancelByCustomerTcpRequest>(
        TCP_REQUEST_MESSAGE.ORDER.CANCEL_BY_CUSTOMER,
        { customerCode: requireCustomerCode(user), orderCode: id, reason: body?.reason },
        processId,
      )
      .pipe(map((data) => new ResponseDto<OrderDetailResponseDto>({ data })));
  }
}
