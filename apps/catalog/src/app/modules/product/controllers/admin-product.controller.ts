import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Transport } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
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
import { AdminProductService } from '../services/admin-product.service';

/** Thông điệp TCP của trang quản trị sản phẩm. Quyền `PRODUCT_*` đã được kiểm ở BFF. */
@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class AdminProductController {
  constructor(private readonly adminProductService: AdminProductService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_GET_LIST, Transport.TCP)
  async getList(@RequestParams() query: AdminProductListTcpRequest): Promise<Response<AdminProductListTcpResponse>> {
    return Response.success(await this.adminProductService.getList(query ?? {}));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_GET_ONE, Transport.TCP)
  async getOne(@RequestParams() code: AdminProductGetOneTcpRequest): Promise<Response<AdminProductTcpResponse>> {
    return Response.success(await this.adminProductService.getOne(code));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_GET_OPTIONS, Transport.TCP)
  async getOptions(): Promise<Response<AdminProductOptionsTcpResponse>> {
    return Response.success(await this.adminProductService.getOptions());
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_CREATE, Transport.TCP)
  async create(@RequestParams() payload: AdminProductCreateTcpRequest): Promise<Response<AdminProductTcpResponse>> {
    return Response.success(await this.adminProductService.create(payload));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_UPDATE, Transport.TCP)
  async update(@RequestParams() request: AdminProductUpdateTcpRequest): Promise<Response<AdminProductTcpResponse>> {
    return Response.success(await this.adminProductService.update(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_DELETE, Transport.TCP)
  async remove(@RequestParams() code: AdminProductDeleteTcpRequest): Promise<Response<AdminProductDeleteTcpResponse>> {
    return Response.success(await this.adminProductService.remove(code));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CATALOG.ADMIN_PRODUCT_UPDATE_STOCK, Transport.TCP)
  async updateStock(
    @RequestParams() request: AdminProductUpdateStockTcpRequest,
  ): Promise<Response<AdminProductTcpResponse>> {
    return Response.success(await this.adminProductService.updateStock(request));
  }
}
