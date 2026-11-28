import { PERMISSION, ROLE } from '@common/constants/enum/role.enum';
import { highestRole, toAuthorizedUser } from './authorized-user.util';

describe('highestRole', () => {
  it('chọn vai trò cao nhất: admin > staff > customer', () => {
    expect(highestRole([ROLE.CUSTOMER, ROLE.ADMIN, ROLE.STAFF])).toBe('admin');
    expect(highestRole([ROLE.CUSTOMER, ROLE.STAFF])).toBe('staff');
    expect(highestRole([ROLE.CUSTOMER])).toBe('customer');
  });

  it('không có vai trò nào thì coi là khách hàng (quyền thấp nhất)', () => {
    expect(highestRole([])).toBe('customer');
  });
});

describe('toAuthorizedUser', () => {
  const raw = {
    id: '12',
    keycloakUserId: 'kc-12',
    customerCode: 'KH0012',
    email: 'a@example.com',
    name: 'Lan',
    roles: ['CUSTOMER'],
    permissions: ['order.create', 'review.create'],
    isBlocked: false,
    emailVerified: true,
  };

  it('giữ nguyên dữ liệu đầy đủ và tính vai trò cao nhất', () => {
    expect(toAuthorizedUser(raw)).toEqual({
      ...raw,
      role: 'customer',
      roles: [ROLE.CUSTOMER],
      permissions: [PERMISSION.ORDER_CREATE, PERMISSION.REVIEW_CREATE],
    });
  });

  it('mã khách rỗng (cách gRPC biểu diễn null) trở lại thành null', () => {
    expect(toAuthorizedUser({ ...raw, customerCode: '', roles: ['ADMIN'] }).customerCode).toBeNull();
  });

  it('điền giá trị mặc định cho trường proto3 không gửi qua mạng', () => {
    const user = toAuthorizedUser({ id: '1', keycloakUserId: 'k', email: 'e@x.vn' });
    expect(user).toEqual({
      id: '1',
      keycloakUserId: 'k',
      customerCode: null,
      email: 'e@x.vn',
      name: '',
      role: 'customer',
      roles: [],
      permissions: [],
      isBlocked: false,
      emailVerified: false,
    });
  });

  it('bỏ vai trò và quyền không có trong enum, bỏ giá trị trùng', () => {
    const user = toAuthorizedUser({
      ...raw,
      roles: ['STAFF', 'HACKER', 'STAFF'],
      permissions: ['order.confirm', 'x.y', 'order.confirm'],
    });
    expect(user.roles).toEqual([ROLE.STAFF]);
    expect(user.permissions).toEqual([PERMISSION.ORDER_CONFIRM]);
    expect(user.role).toBe('staff');
  });

  it('vai trò tính từ danh sách roles, không tin trường role gửi kèm', () => {
    expect(toAuthorizedUser({ ...raw, role: 'admin' }).role).toBe('customer');
  });
});
