import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { firstValueFrom, timeout } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import {
  AddressListResponseDto,
  CreateAddressRequestDto,
  FavoriteListResponseDto,
  FavoriteProductDto,
  SavedProductIdsResponseDto,
  UpdateAddressRequestDto,
  UpdateProfileRequestDto,
  UserResponseDto,
} from '@common/interfaces/gateway/user/user.dto';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  GetProductsByCodesTcpRequest,
  ProductSnapshotTcpResponse,
} from '@common/interfaces/tcp/contracts/catalog.contract';
import {
  AddressListTcpResponse,
  CreateAddressTcpRequest,
  DeleteAddressTcpRequest,
  FavoriteTcpRequest,
  FavoriteTcpResponse,
  UpdateAddressTcpRequest,
  UpdateProfileTcpRequest,
  UserIdTcpRequest,
  UserTcpResponse,
} from '@common/interfaces/tcp/user';
import { tcpCall } from '../../auth/utils/tcp.util';
import { orderFavorites } from '../utils/favorite.mapper';

const { USER, CATALOG } = TCP_REQUEST_MESSAGE;

/** Chờ catalog tối đa chừng này mili giây khi lấy thông tin sản phẩm yêu thích. */
const CATALOG_TIMEOUT_MS = 5000;

/**
 * Hồ sơ, địa chỉ giao hàng, sản phẩm yêu thích của người đang đăng nhập. Đường dẫn nằm dưới `/auth` như hợp đồng với
 * frontend. Mọi thao tác chỉ tác động lên chính người gọi: `userId` luôn lấy từ token, không bao giờ từ request.
 */
@ApiTags('Account')
@Controller('auth')
@Authorization({ secured: true })
export class UserController {
  private readonly logger = new Logger(UserController.name);

  constructor(
    @Inject(TCP_SERVICES.USER_ACCESS_SERVICE) private readonly userClient: TcpClient,
    @Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient,
  ) {}

  @Patch('profile')
  @ApiOperation({ summary: 'Cập nhật tên, số điện thoại của mình' })
  @ApiOkResponse({ type: UserResponseDto })
  async updateProfile(
    @Body() body: UpdateProfileRequestDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const data = await tcpCall<UserTcpResponse, UpdateProfileTcpRequest>(
      this.userClient,
      USER.UPDATE_PROFILE,
      { userId: user.id, changes: body },
      processId,
    );
    return new ResponseDto<UserResponseDto>({ data });
  }

  // ---------- địa chỉ giao hàng ----------

  @Post('addresses')
  @ApiOperation({ summary: 'Thêm địa chỉ giao hàng; địa chỉ đầu tiên tự thành mặc định' })
  @ApiCreatedResponse({ type: AddressListResponseDto })
  async createAddress(
    @Body() body: CreateAddressRequestDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const data = await tcpCall<AddressListTcpResponse, CreateAddressTcpRequest>(
      this.userClient,
      USER.ADDRESS_CREATE,
      { userId: user.id, address: body },
      processId,
    );
    return new ResponseDto<AddressListResponseDto>({ data, statusCode: HttpStatus.CREATED });
  }

  @Patch('addresses/:addressId')
  @ApiOperation({ summary: 'Sửa một địa chỉ giao hàng của mình' })
  @ApiOkResponse({ type: AddressListResponseDto })
  async updateAddress(
    @Param('addressId') addressId: string,
    @Body() body: UpdateAddressRequestDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const data = await tcpCall<AddressListTcpResponse, UpdateAddressTcpRequest>(
      this.userClient,
      USER.ADDRESS_UPDATE,
      { userId: user.id, addressId, changes: body },
      processId,
    );
    return new ResponseDto<AddressListResponseDto>({ data });
  }

  @Delete('addresses/:addressId')
  @ApiOperation({ summary: 'Xoá một địa chỉ giao hàng của mình' })
  @ApiOkResponse({ type: AddressListResponseDto })
  async deleteAddress(
    @Param('addressId') addressId: string,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const data = await tcpCall<AddressListTcpResponse, DeleteAddressTcpRequest>(
      this.userClient,
      USER.ADDRESS_DELETE,
      { userId: user.id, addressId },
      processId,
    );
    return new ResponseDto<AddressListResponseDto>({ data });
  }

  // ---------- sản phẩm yêu thích ----------

  /**
   * user-access chỉ giữ mã sản phẩm; tên, giá, ảnh lấy từ catalog. Catalog không trả lời thì vẫn trả danh sách mã
   * (trái tim trên thẻ sản phẩm vẫn đúng), chỉ `items` rỗng.
   */
  private async loadProducts(codes: string[], processId: string): Promise<FavoriteProductDto[]> {
    if (codes.length === 0) return [];
    try {
      const response = await firstValueFrom(
        this.catalogClient
          .send<ProductSnapshotTcpResponse[], GetProductsByCodesTcpRequest>(CATALOG.PRODUCT_GET_BY_CODES, {
            data: codes,
            processId,
          })
          .pipe(timeout(CATALOG_TIMEOUT_MS)),
      );
      return orderFavorites(codes, response.data ?? []);
    } catch (error) {
      const reason = (error as { code?: string })?.code ?? (error as Error)?.message ?? 'không rõ';
      this.logger.warn(`Không lấy được thông tin sản phẩm yêu thích từ catalog (${processId}): ${reason}`);
      return [];
    }
  }

  @Get('favorites')
  @ApiOperation({ summary: 'Sản phẩm yêu thích của mình, mới lưu đứng trước' })
  @ApiOkResponse({ type: FavoriteListResponseDto })
  async getFavorites(@UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    const { savedProductIds } = await tcpCall<FavoriteTcpResponse, UserIdTcpRequest>(
      this.userClient,
      USER.FAVORITE_GET_LIST,
      { userId: user.id },
      processId,
    );
    const items = await this.loadProducts(savedProductIds, processId);
    return new ResponseDto<FavoriteListResponseDto>({ data: { items, savedProductIds } });
  }

  @Post('favorites/:productId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Lưu một sản phẩm vào danh sách yêu thích (productId là mã SP)' })
  @ApiOkResponse({ type: SavedProductIdsResponseDto })
  async addFavorite(
    @Param('productId') productId: string,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const data = await tcpCall<FavoriteTcpResponse, FavoriteTcpRequest>(
      this.userClient,
      USER.FAVORITE_ADD,
      { userId: user.id, productCode: productId },
      processId,
    );
    return new ResponseDto<SavedProductIdsResponseDto>({ data });
  }

  @Delete('favorites/:productId')
  @ApiOperation({ summary: 'Bỏ một sản phẩm khỏi danh sách yêu thích' })
  @ApiOkResponse({ type: SavedProductIdsResponseDto })
  async removeFavorite(
    @Param('productId') productId: string,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const data = await tcpCall<FavoriteTcpResponse, FavoriteTcpRequest>(
      this.userClient,
      USER.FAVORITE_REMOVE,
      { userId: user.id, productCode: productId },
      processId,
    );
    return new ResponseDto<SavedProductIdsResponseDto>({ data });
  }
}
