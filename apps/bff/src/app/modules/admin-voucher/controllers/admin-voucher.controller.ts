import { Body, Controller, Delete, Get, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import {
  AdminVoucherDeleteResponseDto,
  AdminVoucherListQueryDto,
  AdminVoucherListResponseDto,
  AdminVoucherResponseDto,
  CreateVoucherDto,
  UpdateVoucherDto,
} from '@common/interfaces/gateway/voucher/voucher.dto';
import {
  VoucherAdminCreateTcpRequest,
  VoucherAdminDeleteTcpRequest,
  VoucherAdminDeleteTcpResponse,
  VoucherAdminListTcpRequest,
  VoucherAdminListTcpResponse,
  VoucherAdminTcpResponse,
  VoucherAdminUpdateTcpRequest,
} from '@common/interfaces/tcp/voucher';
import { OrderClient } from '../../order/client/order.client';

/** Quản trị voucher (mục 6.9): mã viết hoa duy nhất, phần trăm không quá 100, xoá là ngừng kích hoạt. */
@ApiTags('Admin Voucher')
@Controller('admin/vouchers')
@Authorization({ secured: true })
export class AdminVoucherController {
  constructor(private readonly orderClient: OrderClient) {}

  @Get()
  @Permissions([PERMISSION.VOUCHER_GET_ALL])
  @ApiOperation({ summary: 'Danh sách voucher có lọc, kèm thống kê tổng, đang chạy, ngừng, hết hạn, sắp hết lượt' })
  @ApiOkResponse({ type: AdminVoucherListResponseDto })
  getList(@Query() query: AdminVoucherListQueryDto, @ProcessId() processId: string) {
    return this.orderClient
      .send<VoucherAdminListTcpResponse, VoucherAdminListTcpRequest>(
        TCP_REQUEST_MESSAGE.VOUCHER.ADMIN_GET_LIST,
        query,
        processId,
      )
      .pipe(map((data) => new ResponseDto<AdminVoucherListResponseDto>({ data })));
  }

  @Post()
  @Permissions([PERMISSION.VOUCHER_CREATE])
  @ApiOperation({ summary: 'Tạo voucher' })
  @ApiCreatedResponse({ type: AdminVoucherResponseDto })
  create(@Body() body: CreateVoucherDto, @ProcessId() processId: string) {
    return this.orderClient
      .send<VoucherAdminTcpResponse, VoucherAdminCreateTcpRequest>(
        TCP_REQUEST_MESSAGE.VOUCHER.ADMIN_CREATE,
        body,
        processId,
      )
      .pipe(map((data) => new ResponseDto<AdminVoucherResponseDto>({ data, statusCode: HttpStatus.CREATED })));
  }

  @Patch(':id')
  @Permissions([PERMISSION.VOUCHER_UPDATE])
  @ApiOperation({ summary: 'Sửa một phần voucher; bật lại bằng { isActive: true }' })
  @ApiOkResponse({ type: AdminVoucherResponseDto })
  update(@Param('id') id: string, @Body() body: UpdateVoucherDto, @ProcessId() processId: string) {
    return this.orderClient
      .send<VoucherAdminTcpResponse, VoucherAdminUpdateTcpRequest>(
        TCP_REQUEST_MESSAGE.VOUCHER.ADMIN_UPDATE,
        { id, changes: body },
        processId,
      )
      .pipe(map((data) => new ResponseDto<AdminVoucherResponseDto>({ data })));
  }

  @Delete(':id')
  @Permissions([PERMISSION.VOUCHER_DELETE])
  @ApiOperation({ summary: 'Ngừng kích hoạt voucher (xoá mềm)' })
  @ApiOkResponse({ type: AdminVoucherDeleteResponseDto })
  delete(@Param('id') id: string, @ProcessId() processId: string) {
    return this.orderClient
      .send<VoucherAdminDeleteTcpResponse, VoucherAdminDeleteTcpRequest>(
        TCP_REQUEST_MESSAGE.VOUCHER.ADMIN_DELETE,
        id,
        processId,
      )
      .pipe(map((data) => new ResponseDto<AdminVoucherDeleteResponseDto>({ data })));
  }
}
