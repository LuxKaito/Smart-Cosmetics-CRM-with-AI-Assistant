import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import {
  CartAddItemTcpRequest,
  CartClearTcpRequest,
  CartGetTcpRequest,
  CartRemoveItemTcpRequest,
  CartTcpResponse,
  CartUpdateItemTcpRequest,
} from '@common/interfaces/tcp/cart';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import { MergeCartTcpRequest, MergeCartTcpResponse } from '@common/interfaces/tcp/contracts/order.contract';
import { CartService } from '../services/cart.service';

@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.CART.GET)
  async get(
    @RequestParams() request: CartGetTcpRequest,
    @Payload('processId') processId?: string,
  ): Promise<Response<CartTcpResponse>> {
    return Response.success(await this.cartService.getCart(request?.owner, processId));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CART.ADD_ITEM)
  async addItem(
    @RequestParams() request: CartAddItemTcpRequest,
    @Payload('processId') processId?: string,
  ): Promise<Response<CartTcpResponse>> {
    return Response.success(await this.cartService.addItem(request, processId));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CART.UPDATE_ITEM)
  async updateItem(
    @RequestParams() request: CartUpdateItemTcpRequest,
    @Payload('processId') processId?: string,
  ): Promise<Response<CartTcpResponse>> {
    return Response.success(await this.cartService.updateItem(request, processId));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CART.REMOVE_ITEM)
  async removeItem(
    @RequestParams() request: CartRemoveItemTcpRequest,
    @Payload('processId') processId?: string,
  ): Promise<Response<CartTcpResponse>> {
    return Response.success(await this.cartService.removeItem(request, processId));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CART.CLEAR)
  async clear(
    @RequestParams() request: CartClearTcpRequest,
    @Payload('processId') processId?: string,
  ): Promise<Response<CartTcpResponse>> {
    return Response.success(await this.cartService.clear(request?.owner, processId));
  }

  /** Nhóm xác thực gọi sau khi khách đăng nhập (contracts/order.contract.ts). */
  @MessagePattern(TCP_REQUEST_MESSAGE.CART.MERGE)
  async merge(
    @RequestParams() request: MergeCartTcpRequest,
    @Payload('processId') processId?: string,
  ): Promise<Response<MergeCartTcpResponse>> {
    return Response.success(await this.cartService.merge(request, processId));
  }
}
