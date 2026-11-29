import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiConflictResponse, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { HTTP_MESSAGE } from '@common/constants/enum/http-message.enum';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import {
  AdminProductDeleteResponseDto,
  AdminProductListQueryDto,
  AdminProductListResponseDto,
  AdminProductOptionsResponseDto,
  AdminProductPayloadDto,
  AdminProductResponseDto,
  AdminProductStockDto,
  AdminProductUpdateDto,
} from '@common/interfaces/gateway/admin-product/admin-product.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  AdminProductCreateTcpRequest,
  AdminProductDeleteTcpRequest,
  AdminProductDeleteTcpResponse,
  AdminProductGetOneTcpRequest,
  AdminProductListTcpRequest,
  AdminProductListTcpResponse,
  AdminProductOptionsTcpResponse,
  AdminProductTcpResponse,
  AdminProductUpdateStockTcpRequest,
  AdminProductUpdateTcpRequest,
} from '@common/interfaces/tcp/product';

/**
 * Quản trị sản phẩm. Bảng quyền chưa có quyền "xem" riêng cho sản phẩm, nên các API đọc của trang quản trị dùng
 * quyền `product.update` (ai sửa được sản phẩm thì xem được danh sách quản trị).
 */
@ApiTags('Admin - Product')
@Controller('admin/products')
@Authorization({ secured: true })
export class AdminProductController {
  constructor(@Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient) {}

  @Get()
  @Permissions([PERMISSION.PRODUCT_UPDATE])
  @ApiOperation({ summary: 'Danh sách sản phẩm (cả sản phẩm đã ẩn) kèm số liệu tổng và dữ liệu bộ lọc' })
  @ApiOkResponse({ type: AdminProductListResponseDto })
  getList(@Query() query: AdminProductListQueryDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<AdminProductListTcpResponse, AdminProductListTcpRequest>(
        TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_GET_LIST,
        { data: query, processId },
      )
      .pipe(map((response) => new ResponseDto<AdminProductListResponseDto>({ data: response.data })));
  }

  // Khai báo trước ':id' để 'options' không bị hiểu là mã sản phẩm.
  @Get('options')
  @Permissions([PERMISSION.PRODUCT_UPDATE])
  @ApiOperation({ summary: 'Cây danh mục, thương hiệu, loại da cho form sản phẩm' })
  @ApiOkResponse({ type: AdminProductOptionsResponseDto })
  getOptions(@ProcessId() processId: string) {
    return this.catalogClient
      .send<AdminProductOptionsTcpResponse, undefined>(TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_GET_OPTIONS, {
        processId,
      })
      .pipe(map((response) => new ResponseDto<AdminProductOptionsResponseDto>({ data: response.data })));
  }

  @Get(':id')
  @Permissions([PERMISSION.PRODUCT_UPDATE])
  @ApiOperation({ summary: 'Một sản phẩm theo mã (SP000001), kể cả sản phẩm đã ẩn' })
  @ApiOkResponse({ type: AdminProductResponseDto })
  getOne(@Param('id') id: string, @ProcessId() processId: string) {
    return this.catalogClient
      .send<AdminProductTcpResponse, AdminProductGetOneTcpRequest>(TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_GET_ONE, {
        data: id,
        processId,
      })
      .pipe(map((response) => new ResponseDto<AdminProductResponseDto>({ data: response.data })));
  }

  @Post()
  @Permissions([PERMISSION.PRODUCT_CREATE])
  @ApiOperation({ summary: 'Thêm sản phẩm; mã SP và slug do hệ thống sinh' })
  @ApiCreatedResponse({ type: AdminProductResponseDto })
  create(@Body() body: AdminProductPayloadDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<AdminProductTcpResponse, AdminProductCreateTcpRequest>(TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_CREATE, {
        data: body,
        processId,
      })
      .pipe(
        map(
          (response) =>
            new ResponseDto<AdminProductResponseDto>({
              data: response.data,
              message: HTTP_MESSAGE.CREATED,
              statusCode: HttpStatus.CREATED,
            }),
        ),
      );
  }

  @Patch(':id')
  @Permissions([PERMISSION.PRODUCT_UPDATE])
  @ApiOperation({
    summary: 'Sửa một phần sản phẩm; hiện lại sản phẩm đã ẩn bằng { "isActive": true }',
    description:
      'Gửi `variants[]` để sửa cả bộ biến thể: có variantId = sửa, thiếu = tạo mới, biến thể không còn trong danh sách ' +
      '= xoá (409 VARIANT_IN_USE khi đơn đang giữ hàng hoặc flash sale đang mở dùng nó); phải còn ít nhất một (400 ' +
      'VARIANT_REQUIRED). expectedStockQuantity khác tồn kho hiện tại: 409 VARIANT_STOCK_CHANGED { variantId, current }.',
  })
  @ApiOkResponse({ type: AdminProductResponseDto })
  @ApiConflictResponse({ description: 'VARIANT_IN_USE, VARIANT_STOCK_CHANGED, PRODUCT_SLUG_EXISTS' })
  update(@Param('id') id: string, @Body() body: AdminProductUpdateDto, @ProcessId() processId: string) {
    return this.sendUpdate(id, body, processId);
  }

  /** Cùng xử lý với PATCH (hợp đồng biến thể ghi `PUT /admin/products/:code`); thân vẫn là các trường cần đổi. */
  @Put(':id')
  @Permissions([PERMISSION.PRODUCT_UPDATE])
  @ApiOperation({ summary: 'Như PATCH /admin/products/:id (bí danh, dùng cho form sửa cả bộ biến thể)' })
  @ApiOkResponse({ type: AdminProductResponseDto })
  @ApiConflictResponse({ description: 'VARIANT_IN_USE, VARIANT_STOCK_CHANGED, PRODUCT_SLUG_EXISTS' })
  replace(@Param('id') id: string, @Body() body: AdminProductUpdateDto, @ProcessId() processId: string) {
    return this.sendUpdate(id, body, processId);
  }

  private sendUpdate(id: string, body: AdminProductUpdateDto, processId: string) {
    return this.catalogClient
      .send<AdminProductTcpResponse, AdminProductUpdateTcpRequest>(TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_UPDATE, {
        data: { code: id, payload: body },
        processId,
      })
      .pipe(map((response) => new ResponseDto<AdminProductResponseDto>({ data: response.data })));
  }

  @Patch(':id/stock')
  @Permissions([PERMISSION.PRODUCT_UPDATE])
  @ApiOperation({
    summary: 'Chỉnh tồn kho của một biến thể: đặt giá trị mới (stock) hoặc cộng/trừ (delta)',
    description: 'Sản phẩm nhiều biến thể phải gửi variantId (400 VARIANT_REQUIRED); tổng tồn kho sản phẩm tính lại.',
  })
  @ApiOkResponse({ type: AdminProductResponseDto })
  updateStock(@Param('id') id: string, @Body() body: AdminProductStockDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<AdminProductTcpResponse, AdminProductUpdateStockTcpRequest>(
        TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_UPDATE_STOCK,
        { data: { code: id, variantId: body.variantId, stock: body.stock, delta: body.delta }, processId },
      )
      .pipe(map((response) => new ResponseDto<AdminProductResponseDto>({ data: response.data })));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @Permissions([PERMISSION.PRODUCT_DELETE])
  @ApiOperation({ summary: 'Ẩn sản phẩm (xoá mềm)' })
  @ApiOkResponse({ type: AdminProductDeleteResponseDto })
  remove(@Param('id') id: string, @ProcessId() processId: string) {
    return this.catalogClient
      .send<AdminProductDeleteTcpResponse, AdminProductDeleteTcpRequest>(
        TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_DELETE,
        { data: id, processId },
      )
      .pipe(map((response) => new ResponseDto<AdminProductDeleteResponseDto>({ data: response.data })));
  }
}
