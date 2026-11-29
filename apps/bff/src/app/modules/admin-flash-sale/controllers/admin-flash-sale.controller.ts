import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { HTTP_MESSAGE } from '@common/constants/enum/http-message.enum';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import {
  AdminFlashSaleDeleteResponseDto,
  AdminFlashSaleDetailDto,
  AdminFlashSaleListQueryDto,
  AdminFlashSaleListResponseDto,
  FlashSalePayloadDto,
} from '@common/interfaces/gateway/flash-sale/flash-sale.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  FlashSaleAdminCodeTcpRequest,
  FlashSaleAdminCreateTcpRequest,
  FlashSaleAdminDeleteTcpResponse,
  FlashSaleAdminListTcpRequest,
  FlashSaleAdminListTcpResponse,
  FlashSaleAdminTcpResponse,
  FlashSaleAdminUpdateTcpRequest,
} from '@common/interfaces/tcp/flash-sale';

/**
 * Quản trị flash sale. Dùng đúng quyền của trang quản trị voucher (cùng nhóm khuyến mãi): bảng role_permissions đã có
 * các quyền này cho vai trò ADMIN, nên không phải nạp thêm quyền mới.
 */
@ApiTags('Admin - Flash Sale')
@Controller('admin/flash-sales')
@Authorization({ secured: true })
export class AdminFlashSaleController {
  constructor(@Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient) {}

  @Get()
  @Permissions([PERMISSION.VOUCHER_GET_ALL])
  @ApiOperation({ summary: 'Danh sách đợt flash sale theo trạng thái, kèm số sản phẩm, tổng suất, đã bán' })
  @ApiOkResponse({ type: AdminFlashSaleListResponseDto })
  getList(@Query() query: AdminFlashSaleListQueryDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<FlashSaleAdminListTcpResponse, FlashSaleAdminListTcpRequest>(
        TCP_REQUEST_MESSAGE.FLASH_SALE.ADMIN_GET_LIST,
        { data: query, processId },
      )
      .pipe(map((response) => new ResponseDto<AdminFlashSaleListResponseDto>({ data: response.data })));
  }

  @Get(':code')
  @Permissions([PERMISSION.VOUCHER_GET_ALL])
  @ApiOperation({ summary: 'Một đợt flash sale kèm các sản phẩm (giá thường hiện tại, giá flash, suất, đã bán)' })
  @ApiOkResponse({ type: AdminFlashSaleDetailDto })
  getOne(@Param('code') code: string, @ProcessId() processId: string) {
    return this.catalogClient
      .send<FlashSaleAdminTcpResponse, FlashSaleAdminCodeTcpRequest>(TCP_REQUEST_MESSAGE.FLASH_SALE.ADMIN_GET_ONE, {
        data: code,
        processId,
      })
      .pipe(map((response) => new ResponseDto<AdminFlashSaleDetailDto>({ data: response.data })));
  }

  @Post()
  @Permissions([PERMISSION.VOUCHER_CREATE])
  @ApiOperation({
    summary: 'Tạo đợt flash sale; mã FS-yyyymmdd-nn do hệ thống cấp',
    description:
      'Lỗi: FLASH_SALE_INVALID_WINDOW, FLASH_SALE_PRICE_INVALID { productCode, regularPrice }, ' +
      'FLASH_SALE_OVERLAP { productCode, saleCode }, PRODUCT_NOT_FOUND, PRODUCT_INACTIVE.',
  })
  @ApiCreatedResponse({ type: AdminFlashSaleDetailDto })
  create(@Body() body: FlashSalePayloadDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<FlashSaleAdminTcpResponse, FlashSaleAdminCreateTcpRequest>(TCP_REQUEST_MESSAGE.FLASH_SALE.ADMIN_CREATE, {
        data: body,
        processId,
      })
      .pipe(
        map(
          (response) =>
            new ResponseDto<AdminFlashSaleDetailDto>({
              data: response.data,
              message: HTTP_MESSAGE.CREATED,
              statusCode: HttpStatus.CREATED,
            }),
        ),
      );
  }

  @Put(':code')
  @Permissions([PERMISSION.VOUCHER_UPDATE])
  @ApiOperation({
    summary: 'Sửa đợt flash sale (cùng thân như lúc tạo)',
    description:
      'Không hạ quota dưới số đã bán, không đổi giá flash khi đợt đang chạy, không bỏ sản phẩm đã bán suất, không sửa ' +
      'đợt đã kết thúc hoặc đã dừng: lỗi FLASH_SALE_LOCKED kèm details.reason.',
  })
  @ApiOkResponse({ type: AdminFlashSaleDetailDto })
  update(@Param('code') code: string, @Body() body: FlashSalePayloadDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<FlashSaleAdminTcpResponse, FlashSaleAdminUpdateTcpRequest>(TCP_REQUEST_MESSAGE.FLASH_SALE.ADMIN_UPDATE, {
        data: { code, payload: body },
        processId,
      })
      .pipe(map((response) => new ResponseDto<AdminFlashSaleDetailDto>({ data: response.data })));
  }

  @Post(':code/stop')
  @HttpCode(HttpStatus.OK)
  @Permissions([PERMISSION.VOUCHER_UPDATE])
  @ApiOperation({ summary: 'Dừng ngay: sản phẩm về giá thường; đợt đã kết thúc hoặc đã dừng thì giữ nguyên' })
  @ApiOkResponse({ type: AdminFlashSaleDetailDto })
  stop(@Param('code') code: string, @ProcessId() processId: string) {
    return this.catalogClient
      .send<FlashSaleAdminTcpResponse, FlashSaleAdminCodeTcpRequest>(TCP_REQUEST_MESSAGE.FLASH_SALE.ADMIN_STOP, {
        data: code,
        processId,
      })
      .pipe(map((response) => new ResponseDto<AdminFlashSaleDetailDto>({ data: response.data })));
  }

  @Delete(':code')
  @HttpCode(HttpStatus.OK)
  @Permissions([PERMISSION.VOUCHER_DELETE])
  @ApiOperation({ summary: 'Xoá đợt chưa bán suất nào; đã bán thì lỗi FLASH_SALE_LOCKED (dùng "Dừng ngay")' })
  @ApiOkResponse({ type: AdminFlashSaleDeleteResponseDto })
  remove(@Param('code') code: string, @ProcessId() processId: string) {
    return this.catalogClient
      .send<FlashSaleAdminDeleteTcpResponse, FlashSaleAdminCodeTcpRequest>(
        TCP_REQUEST_MESSAGE.FLASH_SALE.ADMIN_DELETE,
        { data: code, processId },
      )
      .pipe(map((response) => new ResponseDto<AdminFlashSaleDeleteResponseDto>({ data: response.data })));
  }
}
