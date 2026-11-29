import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Transport } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  FlashSaleAdminCodeTcpRequest,
  FlashSaleAdminCreateTcpRequest,
  FlashSaleAdminDeleteTcpResponse,
  FlashSaleAdminListTcpRequest,
  FlashSaleAdminListTcpResponse,
  FlashSaleAdminTcpResponse,
  FlashSaleAdminUpdateTcpRequest,
} from '@common/interfaces/tcp/flash-sale';
import { FlashSaleService } from '../services/flash-sale.service';

/** Quản trị flash sale (BFF admin/flash-sales). Quyền đã được BFF kiểm. */
@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class AdminFlashSaleController {
  constructor(private readonly flashSaleService: FlashSaleService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.FLASH_SALE.ADMIN_GET_LIST, Transport.TCP)
  async getList(
    @RequestParams() query: FlashSaleAdminListTcpRequest,
  ): Promise<Response<FlashSaleAdminListTcpResponse>> {
    return Response.success(await this.flashSaleService.adminList(query ?? {}));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.FLASH_SALE.ADMIN_GET_ONE, Transport.TCP)
  async getOne(@RequestParams() code: FlashSaleAdminCodeTcpRequest): Promise<Response<FlashSaleAdminTcpResponse>> {
    return Response.success(await this.flashSaleService.adminGetOne(code));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.FLASH_SALE.ADMIN_CREATE, Transport.TCP)
  async create(@RequestParams() payload: FlashSaleAdminCreateTcpRequest): Promise<Response<FlashSaleAdminTcpResponse>> {
    return Response.success(await this.flashSaleService.adminCreate(payload));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.FLASH_SALE.ADMIN_UPDATE, Transport.TCP)
  async update(@RequestParams() request: FlashSaleAdminUpdateTcpRequest): Promise<Response<FlashSaleAdminTcpResponse>> {
    return Response.success(await this.flashSaleService.adminUpdate(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.FLASH_SALE.ADMIN_STOP, Transport.TCP)
  async stop(@RequestParams() code: FlashSaleAdminCodeTcpRequest): Promise<Response<FlashSaleAdminTcpResponse>> {
    return Response.success(await this.flashSaleService.adminStop(code));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.FLASH_SALE.ADMIN_DELETE, Transport.TCP)
  async delete(
    @RequestParams() code: FlashSaleAdminCodeTcpRequest,
  ): Promise<Response<FlashSaleAdminDeleteTcpResponse>> {
    return Response.success(await this.flashSaleService.adminDelete(code));
  }
}
