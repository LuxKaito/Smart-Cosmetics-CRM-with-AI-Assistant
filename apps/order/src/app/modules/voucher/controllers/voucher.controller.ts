import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  VoucherAdminCreateTcpRequest,
  VoucherAdminDeleteTcpRequest,
  VoucherAdminDeleteTcpResponse,
  VoucherAdminListTcpRequest,
  VoucherAdminListTcpResponse,
  VoucherAdminTcpResponse,
  VoucherAdminUpdateTcpRequest,
  VoucherListTcpResponse,
  VoucherMyListTcpRequest,
  VoucherPublicListTcpRequest,
  VoucherSaveTcpRequest,
  VoucherSaveTcpResponse,
} from '@common/interfaces/tcp/voucher';
import { VoucherAdminService } from '../services/voucher-admin.service';
import { VoucherService } from '../services/voucher.service';

@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class VoucherController {
  constructor(
    private readonly voucherService: VoucherService,
    private readonly voucherAdminService: VoucherAdminService,
  ) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.VOUCHER.GET_PUBLIC_LIST)
  async getPublicList(@RequestParams() query: VoucherPublicListTcpRequest): Promise<Response<VoucherListTcpResponse>> {
    return Response.success(await this.voucherService.getPublicList(query?.limit));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.VOUCHER.GET_MY_LIST)
  async getMyList(@RequestParams() request: VoucherMyListTcpRequest): Promise<Response<VoucherListTcpResponse>> {
    return Response.success(await this.voucherService.getMyList(request.customerCode));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.VOUCHER.SAVE)
  async save(@RequestParams() request: VoucherSaveTcpRequest): Promise<Response<VoucherSaveTcpResponse>> {
    return Response.success(await this.voucherService.save(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.VOUCHER.ADMIN_GET_LIST)
  async adminGetList(
    @RequestParams() query: VoucherAdminListTcpRequest,
  ): Promise<Response<VoucherAdminListTcpResponse>> {
    return Response.success(await this.voucherAdminService.getList(query ?? {}));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.VOUCHER.ADMIN_CREATE)
  async adminCreate(
    @RequestParams() request: VoucherAdminCreateTcpRequest,
  ): Promise<Response<VoucherAdminTcpResponse>> {
    return Response.success(await this.voucherAdminService.create(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.VOUCHER.ADMIN_UPDATE)
  async adminUpdate(
    @RequestParams() request: VoucherAdminUpdateTcpRequest,
  ): Promise<Response<VoucherAdminTcpResponse>> {
    return Response.success(await this.voucherAdminService.update(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.VOUCHER.ADMIN_DELETE)
  async adminDelete(
    @RequestParams() id: VoucherAdminDeleteTcpRequest,
  ): Promise<Response<VoucherAdminDeleteTcpResponse>> {
    return Response.success(await this.voucherAdminService.delete(id));
  }
}
