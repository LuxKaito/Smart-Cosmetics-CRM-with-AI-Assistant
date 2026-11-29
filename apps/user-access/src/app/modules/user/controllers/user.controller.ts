import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { SecureTcpLoggingInterceptor } from '@common/guards/secure-tcp-logging.interceptor';
import { AdminUserListResponseDto } from '@common/interfaces/gateway/admin-user/admin-user.dto';
import { Request } from '@common/interfaces/tcp/common/request.interface';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  CustomerStatsTcpRequest,
  CustomerStatsTcpResponse,
  CustomerSyncPageTcpRequest,
  CustomerSyncPageTcpResponse,
} from '@common/interfaces/tcp/contracts/user.contract';
import {
  AddressListTcpResponse,
  AdminAssignRoleTcpRequest,
  AdminCreateUserTcpRequest,
  AdminSetBlockedTcpRequest,
  AdminUpdateUserTcpRequest,
  AdminUserListTcpRequest,
  CreateAddressTcpRequest,
  CustomerDetailTcpRequest,
  CustomerDetailTcpResponse,
  CustomerListTcpRequest,
  CustomerListTcpResponse,
  CustomerSummaryTcpResponse,
  DeleteAddressTcpRequest,
  EnsureFromIdentityTcpRequest,
  EnsureFromIdentityTcpResponse,
  FavoriteTcpRequest,
  FavoriteTcpResponse,
  ForgotPasswordTcpRequest,
  ForgotPasswordTcpResponse,
  GetByCustomerCodesTcpRequest,
  GetByCustomerCodeTcpRequest,
  RegisterTcpRequest,
  RegisterTcpResponse,
  ResendVerificationTcpRequest,
  ResendVerificationTcpResponse,
  ResetPasswordTcpRequest,
  ResetPasswordTcpResponse,
  UpdateAddressTcpRequest,
  UpdateProfileTcpRequest,
  UserIdTcpRequest,
  UserTcpResponse,
  VerifyEmailTcpRequest,
  VerifyEmailTcpResponse,
} from '@common/interfaces/tcp/user';
import { AddressService } from '../services/address.service';
import { AdminUserService } from '../services/admin-user.service';
import { CustomerService } from '../services/customer.service';
import { FavoriteService } from '../services/favorite.service';
import { PasswordResetService } from '../services/password-reset.service';
import { RegistrationService } from '../services/registration.service';
import { UserService } from '../services/user.service';

const { USER } = TCP_REQUEST_MESSAGE;

/** Mọi thông điệp TCP của user-access. Tham số có thể chứa mật khẩu nên dùng interceptor che trường nhạy cảm khi ghi log. */
@Controller()
@UseInterceptors(SecureTcpLoggingInterceptor)
export class UserController {
  constructor(
    private readonly userService: UserService,
    private readonly registrationService: RegistrationService,
    private readonly addressService: AddressService,
    private readonly favoriteService: FavoriteService,
    private readonly adminUserService: AdminUserService,
    private readonly customerService: CustomerService,
    private readonly passwordResetService: PasswordResetService,
  ) {}

  // ---------- đăng ký, xác thực email ----------

  @MessagePattern(USER.REGISTER)
  async register(@Payload() request: Request<RegisterTcpRequest>): Promise<Response<RegisterTcpResponse>> {
    return Response.success(await this.registrationService.register(request.data, request.processId));
  }

  @MessagePattern(USER.VERIFY_EMAIL)
  async verifyEmail(@Payload() request: Request<VerifyEmailTcpRequest>): Promise<Response<VerifyEmailTcpResponse>> {
    return Response.success(await this.registrationService.verifyEmail(request.data?.token, request.processId));
  }

  @MessagePattern(USER.RESEND_VERIFICATION)
  async resendVerification(
    @Payload() request: Request<ResendVerificationTcpRequest>,
  ): Promise<Response<ResendVerificationTcpResponse>> {
    return Response.success(await this.registrationService.resendVerification(request.data?.email));
  }

  // ---------- quên mật khẩu ----------

  @MessagePattern(USER.FORGOT_PASSWORD)
  async forgotPassword(
    @Payload() request: Request<ForgotPasswordTcpRequest>,
  ): Promise<Response<ForgotPasswordTcpResponse>> {
    return Response.success(await this.passwordResetService.forgotPassword(request.data?.email));
  }

  @MessagePattern(USER.RESET_PASSWORD)
  async resetPassword(
    @Payload() request: Request<ResetPasswordTcpRequest>,
  ): Promise<Response<ResetPasswordTcpResponse>> {
    return Response.success(await this.passwordResetService.resetPassword(request.data, request.processId));
  }

  // ---------- hồ sơ ----------

  @MessagePattern(USER.GET_PROFILE)
  async getProfile(@Payload() request: Request<UserIdTcpRequest>): Promise<Response<UserTcpResponse>> {
    return Response.success({ user: await this.userService.getProfile(request.data.userId) });
  }

  @MessagePattern(USER.RECORD_LOGIN)
  async recordLogin(@Payload() request: Request<UserIdTcpRequest>): Promise<Response<UserTcpResponse>> {
    return Response.success({ user: await this.userService.recordLogin(request.data.userId) });
  }

  @MessagePattern(USER.ENSURE_FROM_IDENTITY)
  async ensureFromIdentity(
    @Payload() request: Request<EnsureFromIdentityTcpRequest>,
  ): Promise<Response<EnsureFromIdentityTcpResponse>> {
    return Response.success(await this.userService.ensureFromIdentity(request.data));
  }

  @MessagePattern(USER.UPDATE_PROFILE)
  async updateProfile(@Payload() request: Request<UpdateProfileTcpRequest>): Promise<Response<UserTcpResponse>> {
    const { userId, changes } = request.data;
    return Response.success({ user: await this.userService.updateProfile(userId, changes ?? {}, request.processId) });
  }

  // ---------- địa chỉ giao hàng ----------

  @MessagePattern(USER.ADDRESS_CREATE)
  async createAddress(@Payload() request: Request<CreateAddressTcpRequest>): Promise<Response<AddressListTcpResponse>> {
    return Response.success(await this.addressService.create(request.data.userId, request.data.address));
  }

  @MessagePattern(USER.ADDRESS_UPDATE)
  async updateAddress(@Payload() request: Request<UpdateAddressTcpRequest>): Promise<Response<AddressListTcpResponse>> {
    const { userId, addressId, changes } = request.data;
    return Response.success(await this.addressService.update(userId, addressId, changes ?? {}));
  }

  @MessagePattern(USER.ADDRESS_DELETE)
  async deleteAddress(@Payload() request: Request<DeleteAddressTcpRequest>): Promise<Response<AddressListTcpResponse>> {
    return Response.success(await this.addressService.remove(request.data.userId, request.data.addressId));
  }

  // ---------- sản phẩm yêu thích ----------

  @MessagePattern(USER.FAVORITE_GET_LIST)
  async getFavorites(@Payload() request: Request<UserIdTcpRequest>): Promise<Response<FavoriteTcpResponse>> {
    return Response.success(await this.favoriteService.list(request.data.userId));
  }

  @MessagePattern(USER.FAVORITE_ADD)
  async addFavorite(@Payload() request: Request<FavoriteTcpRequest>): Promise<Response<FavoriteTcpResponse>> {
    return Response.success(await this.favoriteService.add(request.data.userId, request.data.productCode));
  }

  @MessagePattern(USER.FAVORITE_REMOVE)
  async removeFavorite(@Payload() request: Request<FavoriteTcpRequest>): Promise<Response<FavoriteTcpResponse>> {
    return Response.success(await this.favoriteService.remove(request.data.userId, request.data.productCode));
  }

  // ---------- quản trị tài khoản nội bộ ----------

  @MessagePattern(USER.ADMIN_GET_LIST)
  async adminGetList(
    @Payload() request: Request<AdminUserListTcpRequest>,
  ): Promise<Response<AdminUserListResponseDto>> {
    return Response.success(await this.adminUserService.getList(request.data ?? {}));
  }

  @MessagePattern(USER.ADMIN_CREATE)
  async adminCreate(@Payload() request: Request<AdminCreateUserTcpRequest>): Promise<Response<UserTcpResponse>> {
    return Response.success({ user: await this.adminUserService.create(request.data, request.processId) });
  }

  @MessagePattern(USER.ADMIN_UPDATE)
  async adminUpdate(@Payload() request: Request<AdminUpdateUserTcpRequest>): Promise<Response<UserTcpResponse>> {
    return Response.success({ user: await this.adminUserService.update(request.data, request.processId) });
  }

  @MessagePattern(USER.ADMIN_SET_BLOCKED)
  async adminSetBlocked(@Payload() request: Request<AdminSetBlockedTcpRequest>): Promise<Response<UserTcpResponse>> {
    return Response.success({ user: await this.adminUserService.setBlocked(request.data, request.processId) });
  }

  @MessagePattern(USER.ADMIN_ASSIGN_ROLE)
  async adminAssignRole(@Payload() request: Request<AdminAssignRoleTcpRequest>): Promise<Response<UserTcpResponse>> {
    return Response.success({ user: await this.adminUserService.assignRole(request.data, request.processId) });
  }

  // ---------- khách hàng (nhân viên và dịch vụ khác) ----------

  @MessagePattern(USER.CUSTOMER_GET_LIST)
  async customerGetList(
    @Payload() request: Request<CustomerListTcpRequest>,
  ): Promise<Response<CustomerListTcpResponse>> {
    return Response.success(await this.customerService.getList(request.data ?? {}));
  }

  @MessagePattern(USER.CUSTOMER_GET_ONE)
  async customerGetOne(
    @Payload() request: Request<CustomerDetailTcpRequest>,
  ): Promise<Response<CustomerDetailTcpResponse>> {
    return Response.success(await this.customerService.getOne(request.data.userId));
  }

  @MessagePattern(USER.CUSTOMER_GET_SYNC_PAGE)
  async customerGetSyncPage(
    @Payload() request: Request<CustomerSyncPageTcpRequest>,
  ): Promise<Response<CustomerSyncPageTcpResponse>> {
    return Response.success(await this.customerService.getSyncPage(request.data ?? {}));
  }

  @MessagePattern(USER.GET_CUSTOMER_STATS)
  async getCustomerStats(
    @Payload() request: Request<CustomerStatsTcpRequest>,
  ): Promise<Response<CustomerStatsTcpResponse>> {
    return Response.success(await this.customerService.getStats(request.data));
  }

  @MessagePattern(USER.GET_BY_CUSTOMER_CODE)
  async getByCustomerCode(
    @Payload() request: Request<GetByCustomerCodeTcpRequest>,
  ): Promise<Response<CustomerSummaryTcpResponse | null>> {
    return Response.success(await this.userService.getByCustomerCode(request.data?.customerCode));
  }

  @MessagePattern(USER.GET_BY_CUSTOMER_CODES)
  async getByCustomerCodes(
    @Payload() request: Request<GetByCustomerCodesTcpRequest>,
  ): Promise<Response<CustomerSummaryTcpResponse[]>> {
    return Response.success(await this.userService.getByCustomerCodes(request.data?.customerCodes));
  }
}
