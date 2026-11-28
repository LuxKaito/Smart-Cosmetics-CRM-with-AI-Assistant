import { ShippingAddress } from '../entities/shipping-address.entity';
import { User } from '../entities/user.entity';
import { permissionCodes, toAuthUserGrpc, toCustomerSummary, toUserDto } from './user.mapper';

const role = (name: string, codes: string[]) => ({
  id: 1,
  name,
  description: null,
  permissions: codes.map((code, id) => ({ id, code, description: null })),
});

const address = (id: string, isDefault: boolean, createdAt: string): ShippingAddress =>
  ({
    id,
    userId: '7',
    label: 'Nhà',
    fullName: 'Trần Thị Lan',
    phone: '0901234567',
    province: 'Hà Nội',
    district: 'Cầu Giấy',
    ward: 'Dịch Vọng',
    addressLine: 'Số 1 Trần Thái Tông',
    isDefault,
    createdAt: new Date(createdAt),
    updatedAt: new Date(createdAt),
  }) as ShippingAddress;

const customer = (): User =>
  ({
    id: '7',
    keycloakUserId: 'kc-7',
    customerCode: 'KH0007',
    email: 'lan@example.com',
    name: 'Trần Thị Lan',
    phone: null,
    avatarUrl: null,
    department: null,
    isBlocked: false,
    emailVerified: true,
    lastLoginAt: null,
    createdAt: new Date('2026-01-02T03:04:05.000Z'),
    updatedAt: new Date('2026-01-02T03:04:05.000Z'),
    roles: [role('CUSTOMER', ['order.create', 'review.create'])],
    shippingAddresses: [
      address('1', false, '2026-01-03T00:00:00.000Z'),
      address('2', true, '2026-01-01T00:00:00.000Z'),
      address('3', false, '2026-01-05T00:00:00.000Z'),
    ],
  }) as unknown as User;

describe('toUserDto', () => {
  it('đổi sang dạng frontend đọc: _id là chuỗi, trường trống là chuỗi rỗng, vai trò chữ thường', () => {
    const dto = toUserDto(customer(), ['SP000002', 'SP000001']);
    expect(dto).toMatchObject({
      _id: '7',
      customerCode: 'KH0007',
      email: 'lan@example.com',
      name: 'Trần Thị Lan',
      avatar: '',
      phone: '',
      department: '',
      role: 'customer',
      roles: ['CUSTOMER'],
      permissions: ['order.create', 'review.create'],
      savedProductIds: ['SP000002', 'SP000001'],
      isBlocked: false,
      emailVerified: true,
      createdAt: '2026-01-02T03:04:05.000Z',
      lastLoginAt: null,
    });
  });

  it('địa chỉ mặc định đứng đầu, còn lại mới nhất trước', () => {
    expect(toUserDto(customer()).shippingAddresses.map((item) => item._id)).toEqual(['2', '3', '1']);
  });

  it('không lộ id Keycloak ra ngoài', () => {
    expect(JSON.stringify(toUserDto(customer()))).not.toContain('kc-7');
  });

  it('tài khoản chưa nạp quan hệ vẫn đổi được', () => {
    const bare = { ...customer(), roles: undefined, shippingAddresses: undefined } as unknown as User;
    expect(toUserDto(bare)).toMatchObject({
      role: 'customer',
      roles: [],
      permissions: [],
      shippingAddresses: [],
      savedProductIds: [],
    });
  });

  it('người có nhiều vai trò nhận vai trò cao nhất và hợp các quyền không trùng', () => {
    const user = {
      ...customer(),
      roles: [role('STAFF', ['order.confirm', 'customer.get_all']), role('ADMIN', ['order.confirm', 'user.block'])],
    } as unknown as User;
    expect(toUserDto(user).role).toBe('admin');
    expect(permissionCodes(user)).toEqual(['order.confirm', 'customer.get_all', 'user.block']);
  });
});

describe('toAuthUserGrpc', () => {
  it('mã khách hàng vắng mặt đi qua gRPC dưới dạng chuỗi rỗng', () => {
    const staff = { ...customer(), customerCode: null, roles: [role('STAFF', ['order.confirm'])] } as unknown as User;
    expect(toAuthUserGrpc(staff)).toEqual({
      id: '7',
      keycloakUserId: 'kc-7',
      customerCode: '',
      email: 'lan@example.com',
      name: 'Trần Thị Lan',
      roles: ['STAFF'],
      permissions: ['order.confirm'],
      isBlocked: false,
      emailVerified: true,
    });
  });
});

describe('toCustomerSummary', () => {
  it('chỉ gồm thông tin dịch vụ khác cần', () => {
    expect(toCustomerSummary(customer())).toEqual({
      id: '7',
      customerCode: 'KH0007',
      email: 'lan@example.com',
      name: 'Trần Thị Lan',
      phone: null,
      isBlocked: false,
      emailVerified: true,
    });
  });
});
