import {
  AdminAssignRoleRequestDto,
  AdminCreateUserRequestDto,
  AdminUpdateUserRequestDto,
  AdminUserListQueryDto,
  AdminUserListResponseDto,
} from '../../gateway/admin-user/admin-user.dto';
import { RegisterRequestDto, ResetPasswordRequestDto } from '../../gateway/auth/auth.dto';
import {
  StaffCustomerListQueryDto,
  StaffCustomerListResponseDto,
  StaffCustomerResponseDto,
} from '../../gateway/staff-customer/staff-customer.dto';
import {
  AddressListResponseDto,
  CreateAddressRequestDto,
  SavedProductIdsResponseDto,
  UpdateAddressRequestDto,
  UpdateProfileRequestDto,
  UserDto,
  UserResponseDto,
} from '../../gateway/user/user.dto';
import { IdentityProfile } from '../authorizer';

// Hợp đồng TCP giữa BFF và user-access. Luôn là DTO, không bao giờ là entity. Các kiểu dùng cho nhóm khác nằm ở
// tcp/contracts/user.contract.ts; hai kiểu tra khách theo mã ở cuối file cũng dành cho nhóm khác.

/** user.register */
export type RegisterTcpRequest = RegisterRequestDto;

export interface RegisterTcpResponse {
  userId: string;
  customerCode: string;
}

/** user.verify_email: mã gốc lấy từ liên kết trong thư. */
export interface VerifyEmailTcpRequest {
  token: string;
}

export interface VerifyEmailTcpResponse {
  verified: boolean;
}

/** user.resend_verification: luôn trả cùng một kết quả dù email có tồn tại hay không. */
export interface ResendVerificationTcpRequest {
  email: string;
}

export interface ResendVerificationTcpResponse {
  sent: boolean;
}

/** user.forgot_password: luôn trả cùng một kết quả dù email có tồn tại, bị khoá hay vượt giới hạn gửi. */
export interface ForgotPasswordTcpRequest {
  email: string;
}

export interface ForgotPasswordTcpResponse {
  accepted: boolean;
}

/** user.reset_password: mã gốc lấy từ liên kết trong thư và mật khẩu mới. */
export type ResetPasswordTcpRequest = ResetPasswordRequestDto;

export interface ResetPasswordTcpResponse {
  passwordReset: boolean;
}

/** user.get_profile, user.record_login: khoá users.id. */
export interface UserIdTcpRequest {
  userId: string;
}

export type UserTcpResponse = UserResponseDto;

/** user.ensure_from_identity */
export type EnsureFromIdentityTcpRequest = IdentityProfile;

export interface EnsureFromIdentityTcpResponse {
  user: UserDto;
  /** true khi hồ sơ vừa được tạo trong lời gọi này. */
  created: boolean;
}

/** user.update_profile */
export interface UpdateProfileTcpRequest extends UserIdTcpRequest {
  changes: UpdateProfileRequestDto;
}

/** user.address.create */
export interface CreateAddressTcpRequest extends UserIdTcpRequest {
  address: CreateAddressRequestDto;
}

/** user.address.update */
export interface UpdateAddressTcpRequest extends UserIdTcpRequest {
  addressId: string;
  changes: UpdateAddressRequestDto;
}

/** user.address.delete */
export interface DeleteAddressTcpRequest extends UserIdTcpRequest {
  addressId: string;
}

export type AddressListTcpResponse = AddressListResponseDto;

/** user.favorite.add, user.favorite.remove */
export interface FavoriteTcpRequest extends UserIdTcpRequest {
  productCode: string;
}

/** user.favorite.get_list trả cùng dạng: danh sách mã SP, mới lưu đứng trước. */
export type FavoriteTcpResponse = SavedProductIdsResponseDto;

/** user.admin.get_list */
export type AdminUserListTcpRequest = AdminUserListQueryDto;
export type AdminUserListTcpResponse = AdminUserListResponseDto;

/** user.admin.create */
export type AdminCreateUserTcpRequest = AdminCreateUserRequestDto;

/** Các thao tác quản trị cần biết ai đang làm để áp quy tắc "không tự khoá mình, không sửa quản trị viên khác". */
export interface AdminActionTcpRequest {
  /** users.id của quản trị viên đang thao tác. */
  actorId: string;
  /** users.id của tài khoản bị tác động. */
  targetId: string;
}

/** user.admin.update */
export interface AdminUpdateUserTcpRequest extends AdminActionTcpRequest {
  changes: AdminUpdateUserRequestDto;
}

/** user.admin.set_blocked */
export interface AdminSetBlockedTcpRequest extends AdminActionTcpRequest {
  isBlocked: boolean;
}

/** user.admin.assign_role */
export interface AdminAssignRoleTcpRequest extends AdminActionTcpRequest {
  role: AdminAssignRoleRequestDto['role'];
}

/** user.customer.get_list */
export type CustomerListTcpRequest = StaffCustomerListQueryDto;
export type CustomerListTcpResponse = StaffCustomerListResponseDto;

/** user.customer.get_one: khoá users.id của khách. */
export type CustomerDetailTcpRequest = UserIdTcpRequest;
export type CustomerDetailTcpResponse = StaffCustomerResponseDto;

/** Thông tin rút gọn của một khách hàng cho dịch vụ khác (đơn hàng, thống kê). */
export interface CustomerSummaryTcpResponse {
  /** users.id */
  id: string;
  customerCode: string;
  email: string;
  name: string;
  phone: string | null;
  isBlocked: boolean;
  emailVerified: boolean;
}

/** user.get_by_customer_code: không có thì data = null. */
export interface GetByCustomerCodeTcpRequest {
  customerCode: string;
}

/** user.get_by_customer_codes: mã không tồn tại thì không có trong kết quả. */
export interface GetByCustomerCodesTcpRequest {
  customerCodes: string[];
}
