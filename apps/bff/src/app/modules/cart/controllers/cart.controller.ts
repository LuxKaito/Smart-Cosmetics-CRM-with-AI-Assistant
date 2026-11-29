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
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBadRequestResponse, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { firstValueFrom, map, Observable, of } from 'rxjs';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { OptionalUserData, UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import {
  AddCartItemDto,
  CartItemVariantQueryDto,
  CartResponseDto,
  UpdateCartItemDto,
} from '@common/interfaces/gateway/cart/cart.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import {
  CartAddItemTcpRequest,
  CartClearTcpRequest,
  CartGetTcpRequest,
  CartRemoveItemTcpRequest,
  CartTcpResponse,
  CartUpdateItemTcpRequest,
} from '@common/interfaces/tcp/cart';
import { MergeCartTcpRequest, MergeCartTcpResponse } from '@common/interfaces/tcp/contracts/order.contract';
import { BffOrderConfig, bffOrderConfig } from '../../order/client/bff-order.config';
import { requireCustomerCode } from '../../order/client/business-error';
import { OrderClient } from '../../order/client/order.client';
import { clearCartToken, readCartToken, resolveCartOwner } from '../utils/cart-cookie.util';

const emptyCart = (): CartResponseDto => ({ cart: { _id: null, status: 'active', expiresAt: null, items: [] } });

/** Giỏ hàng của khách đã đăng nhập (theo mã khách hàng) và của khách vãng lai (theo cookie cart_token). */
@ApiTags('Cart')
@Controller('cart')
@Authorization({ secured: false, optional: true })
export class CartController {
  constructor(
    private readonly orderClient: OrderClient,
    @Inject(bffOrderConfig.KEY) private readonly config: BffOrderConfig,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Giỏ hàng hiện tại; giá và tồn kho lấy từ catalog' })
  @ApiOkResponse({ type: CartResponseDto })
  get(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
    @ProcessId() processId: string,
  ): Observable<ResponseDto<CartResponseDto>> {
    const { owner } = resolveCartOwner(request, response, user, this.config, false);
    // Khách vãng lai chưa từng thêm hàng: chưa có cookie nên chắc chắn chưa có giỏ.
    if (!owner) return of(new ResponseDto<CartResponseDto>({ data: emptyCart() }));

    return this.orderClient
      .send<CartTcpResponse, CartGetTcpRequest>(TCP_REQUEST_MESSAGE.CART.GET, { owner }, processId)
      .pipe(map((data) => new ResponseDto<CartResponseDto>({ data })));
  }

  @Post('items')
  @ApiOperation({
    summary: 'Thêm một biến thể vào giỏ; đã có thì cộng dồn số lượng',
    description:
      'Biến thể là đơn vị bán: hai biến thể của cùng sản phẩm là hai dòng. Sản phẩm có hơn một biến thể phải gửi ' +
      'variantId (thiếu: 400 VARIANT_REQUIRED); variantId không thuộc sản phẩm: 400 VARIANT_INVALID; vượt tồn kho của ' +
      'biến thể: 400 QUANTITY_EXCEEDS_STOCK { productId, variantId, available }.',
  })
  @ApiCreatedResponse({ type: CartResponseDto })
  @ApiBadRequestResponse({ description: 'VARIANT_REQUIRED, VARIANT_INVALID, QUANTITY_EXCEEDS_STOCK, PRODUCT_INACTIVE' })
  addItem(
    @Body() body: AddCartItemDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
    @ProcessId() processId: string,
  ): Observable<ResponseDto<CartResponseDto>> {
    const { owner, created } = resolveCartOwner(request, response, user, this.config, true);
    return this.orderClient
      .send<CartTcpResponse, CartAddItemTcpRequest>(
        TCP_REQUEST_MESSAGE.CART.ADD_ITEM,
        {
          owner: owner ?? {},
          productCode: body.productId.toUpperCase(),
          variantId: body.variantId ?? null,
          quantity: body.quantity,
        },
        processId,
      )
      .pipe(
        map(
          (data) =>
            new ResponseDto<CartResponseDto>({
              data: created ? { ...data, cartToken: 'set' } : data,
              statusCode: HttpStatus.CREATED,
            }),
        ),
      );
  }

  @Patch('items/:productId')
  @ApiOperation({
    summary: 'Đặt lại số lượng của một dòng giỏ (sản phẩm + biến thể)',
    description: '?variantId= là selectedVariant.variant_id của dòng; bỏ trống = biến thể mặc định (tương thích cũ).',
  })
  @ApiOkResponse({ type: CartResponseDto })
  updateItem(
    @Param('productId') productId: string,
    @Query() query: CartItemVariantQueryDto,
    @Body() body: UpdateCartItemDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
    @ProcessId() processId: string,
  ): Observable<ResponseDto<CartResponseDto>> {
    const { owner } = resolveCartOwner(request, response, user, this.config, true);
    return this.orderClient
      .send<CartTcpResponse, CartUpdateItemTcpRequest>(
        TCP_REQUEST_MESSAGE.CART.UPDATE_ITEM,
        {
          owner: owner ?? {},
          productCode: productId.toUpperCase(),
          variantId: query.variantId ?? null,
          quantity: body.quantity,
        },
        processId,
      )
      .pipe(map((data) => new ResponseDto<CartResponseDto>({ data })));
  }

  @Delete('items/:productId')
  @ApiOperation({
    summary: 'Bỏ một dòng giỏ (sản phẩm + biến thể)',
    description: '?variantId= là selectedVariant.variant_id của dòng; bỏ trống = biến thể mặc định (tương thích cũ).',
  })
  @ApiOkResponse({ type: CartResponseDto })
  removeItem(
    @Param('productId') productId: string,
    @Query() query: CartItemVariantQueryDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
    @ProcessId() processId: string,
  ): Observable<ResponseDto<CartResponseDto>> {
    const { owner } = resolveCartOwner(request, response, user, this.config, true);
    return this.orderClient
      .send<CartTcpResponse, CartRemoveItemTcpRequest>(
        TCP_REQUEST_MESSAGE.CART.REMOVE_ITEM,
        { owner: owner ?? {}, productCode: productId.toUpperCase(), variantId: query.variantId ?? null },
        processId,
      )
      .pipe(map((data) => new ResponseDto<CartResponseDto>({ data })));
  }

  @Delete('clear')
  @ApiOperation({ summary: 'Xoá mọi sản phẩm trong giỏ' })
  @ApiOkResponse({ type: CartResponseDto })
  clear(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
    @ProcessId() processId: string,
  ): Observable<ResponseDto<CartResponseDto>> {
    const { owner } = resolveCartOwner(request, response, user, this.config, false);
    if (!owner) return of(new ResponseDto<CartResponseDto>({ data: emptyCart() }));

    return this.orderClient
      .send<CartTcpResponse, CartClearTcpRequest>(TCP_REQUEST_MESSAGE.CART.CLEAR, { owner }, processId)
      .pipe(map((data) => new ResponseDto<CartResponseDto>({ data })));
  }

  @Post('merge')
  @HttpCode(HttpStatus.OK)
  @Authorization({ secured: true })
  @ApiOperation({
    summary: 'Gộp giỏ tạm (cookie cart_token) vào giỏ của tài khoản; bình thường việc này đã làm lúc đăng nhập',
  })
  @ApiOkResponse({ type: CartResponseDto })
  async merge(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ): Promise<ResponseDto<CartResponseDto>> {
    const customerCode = requireCustomerCode(user);
    const cartToken = readCartToken(request);

    if (cartToken) {
      await firstValueFrom(
        this.orderClient.send<MergeCartTcpResponse, MergeCartTcpRequest>(
          TCP_REQUEST_MESSAGE.CART.MERGE,
          { customerCode, cartToken },
          processId,
        ),
      );
      // Giỏ tạm đã chuyển thành `converted`; cookie không còn dùng được nữa.
      clearCartToken(response, this.config);
    }

    const data = await firstValueFrom(
      this.orderClient.send<CartTcpResponse, CartGetTcpRequest>(
        TCP_REQUEST_MESSAGE.CART.GET,
        { owner: { customerCode } },
        processId,
      ),
    );
    return new ResponseDto<CartResponseDto>({ data });
  }
}
