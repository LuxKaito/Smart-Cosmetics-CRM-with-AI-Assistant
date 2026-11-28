import { highestRole } from '@common/guards/utils/authorized-user.util';
import { Department, ShippingAddressDto, UserDto } from '@common/interfaces/gateway/user/user.dto';
import { AuthUserGrpc } from '@common/interfaces/grpc/user-access';
import { CustomerSummaryTcpResponse } from '@common/interfaces/tcp/user';
import { ShippingAddress } from '../entities/shipping-address.entity';
import { User } from '../entities/user.entity';

export const roleNames = (user: Pick<User, 'roles'>): string[] => (user.roles ?? []).map((role) => role.name);

/** Hợp các quyền của mọi vai trò mà người dùng có, không trùng lặp. */
export const permissionCodes = (user: Pick<User, 'roles'>): string[] => {
  const codes = (user.roles ?? []).flatMap((role) => (role.permissions ?? []).map((permission) => permission.code));
  return [...new Set(codes)];
};

export const toAddressDto = (address: ShippingAddress): ShippingAddressDto => ({
  _id: String(address.id),
  label: address.label,
  fullName: address.fullName,
  phone: address.phone,
  province: address.province,
  district: address.district,
  ward: address.ward,
  addressLine: address.addressLine,
  isDefault: address.isDefault,
  createdAt: address.createdAt.toISOString(),
  updatedAt: address.updatedAt.toISOString(),
});

/** Địa chỉ mặc định đứng đầu, sau đó địa chỉ mới thêm trước. */
export const sortAddresses = (addresses: ShippingAddress[]): ShippingAddress[] =>
  [...addresses].sort(
    (a, b) => Number(b.isDefault) - Number(a.isDefault) || b.createdAt.getTime() - a.createdAt.getTime(),
  );

/**
 * Người dùng trả cho frontend. Các trường tuỳ chọn trả chuỗi rỗng thay cho null vì frontend gán thẳng vào ô nhập.
 * @param savedProductIds mã các sản phẩm yêu thích, mới lưu đứng trước
 */
export const toUserDto = (user: User, savedProductIds: string[] = []): UserDto => {
  const roles = roleNames(user);
  return {
    _id: String(user.id),
    customerCode: user.customerCode ?? null,
    email: user.email,
    name: user.name,
    avatar: user.avatarUrl ?? '',
    phone: user.phone ?? '',
    shippingAddresses: sortAddresses(user.shippingAddresses ?? []).map(toAddressDto),
    savedProductIds,
    role: highestRole(roles),
    roles,
    department: (user.department ?? '') as Department | '',
    permissions: permissionCodes(user),
    isBlocked: user.isBlocked,
    emailVerified: user.emailVerified,
    createdAt: user.createdAt.toISOString(),
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
  };
};

/** Hồ sơ rút gọn cho authorizer. proto3 không có null nên mã khách hàng vắng mặt là chuỗi rỗng. */
export const toAuthUserGrpc = (user: User): AuthUserGrpc => ({
  id: String(user.id),
  keycloakUserId: user.keycloakUserId,
  customerCode: user.customerCode ?? '',
  email: user.email,
  name: user.name,
  roles: roleNames(user),
  permissions: permissionCodes(user),
  isBlocked: user.isBlocked,
  emailVerified: user.emailVerified,
});

export const toCustomerSummary = (user: User): CustomerSummaryTcpResponse => ({
  id: String(user.id),
  customerCode: user.customerCode ?? '',
  email: user.email,
  name: user.name,
  phone: user.phone ?? null,
  isBlocked: user.isBlocked,
  emailVerified: user.emailVerified,
});
