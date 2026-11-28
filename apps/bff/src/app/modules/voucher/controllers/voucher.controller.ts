import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import {
  SaveVoucherResponseDto,
  VoucherListQueryDto,
  VoucherListResponseDto,
} from '@common/interfaces/gateway/voucher/voucher.dto';
import {
  VoucherListTcpResponse,
  VoucherMyListTcpRequest,
  VoucherPublicListTcpRequest,
  VoucherSaveTcpRequest,
  VoucherSaveTcpResponse,
} from '@common/interfaces/tcp/voucher';
import { requireCustomerCode } from '../../order/client/business-error';
import { OrderClient } from '../../order/client/order.client';

@ApiTags('Voucher')
@Controller('vouchers')
export class VoucherController {
  constructor(private readonly orderClient: OrderClient) {}

  @Get()
  @ApiOperation({ summary: 'Voucher đang chạy (công khai)' })
  @ApiOkResponse({ type: VoucherListResponseDto })
  getPublicList(@Query() query: VoucherListQueryDto, @ProcessId() processId: string) {
    return this.orderClient
      .send<VoucherListTcpResponse, VoucherPublicListTcpRequest>(
        TCP_REQUEST_MESSAGE.VOUCHER.GET_PUBLIC_LIST,
        query,
        processId,
      )
      .pipe(map((data) => new ResponseDto<VoucherListResponseDto>({ data })));
  }

  // Khai báo trước ':code/save' cho rõ; 'my' là GET nên không trùng với POST bên dưới.
  @Get('my')
  @Authorization({ secured: true })
  @ApiOperation({ summary: 'Ví voucher của khách đang đăng nhập' })
  @ApiOkResponse({ type: VoucherListResponseDto })
  getMyList(@UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    return this.orderClient
      .send<VoucherListTcpResponse, VoucherMyListTcpRequest>(
        TCP_REQUEST_MESSAGE.VOUCHER.GET_MY_LIST,
        { customerCode: requireCustomerCode(user) },
        processId,
      )
      .pipe(map((data) => new ResponseDto<VoucherListResponseDto>({ data })));
  }

  @Post(':code/save')
  @HttpCode(HttpStatus.OK)
  @Authorization({ secured: true })
  @ApiOperation({ summary: 'Lưu một voucher vào ví; chỉ voucher trong ví mới dùng được khi thanh toán' })
  @ApiOkResponse({ type: SaveVoucherResponseDto })
  save(@Param('code') code: string, @UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    return this.orderClient
      .send<VoucherSaveTcpResponse, VoucherSaveTcpRequest>(
        TCP_REQUEST_MESSAGE.VOUCHER.SAVE,
        { customerCode: requireCustomerCode(user), code },
        processId,
      )
      .pipe(map((data) => new ResponseDto<SaveVoucherResponseDto>({ data })));
  }
}
