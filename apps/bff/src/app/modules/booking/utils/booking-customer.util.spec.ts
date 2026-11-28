import { ROLE } from '@common/constants/enum/role.enum';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { appointmentCodeOf, chatbotCustomerOf, staffActorOf, webCustomerOf } from './booking-customer.util';

const customerUser: AuthorizedUser = {
  id: '12',
  keycloakUserId: 'kc-12',
  customerCode: 'KH0412',
  email: 'a@example.test',
  name: '  Nguyễn Thị A ',
  role: 'customer',
  roles: [ROLE.CUSTOMER],
  permissions: [],
  isBlocked: false,
  emailVerified: true,
};
const staffUser: AuthorizedUser = { ...customerUser, id: '7', customerCode: null, role: 'staff', roles: [ROLE.STAFF] };

describe('webCustomerOf', () => {
  it('lấy mã, tên, email từ người dùng đã xác thực; nguồn web; actor là khách', () => {
    expect(webCustomerOf(customerUser, ' 0901234567 ')).toEqual({
      customerCode: 'KH0412',
      customerName: 'Nguyễn Thị A',
      customerEmail: 'a@example.test',
      customerPhone: '0901234567',
      source: 'web',
      actor: { role: 'customer', id: 'KH0412', email: 'a@example.test' },
    });
  });

  it('không có điện thoại: null; tên trống: dùng mã khách', () => {
    expect(webCustomerOf({ ...customerUser, name: ' ' })).toMatchObject({
      customerName: 'KH0412',
      customerPhone: null,
    });
  });

  it('tài khoản không có mã khách (nhân viên, quản trị): 403 CUSTOMER_REQUIRED', () => {
    expect(() => webCustomerOf(staffUser)).toThrow(
      expect.objectContaining({ code: 'CUSTOMER_REQUIRED', statusCode: 403 }),
    );
  });
});

describe('chatbotCustomerOf', () => {
  it('hồ sơ user-access của mã trong token; nguồn chatbot', () => {
    expect(
      chatbotCustomerOf({
        id: '12',
        customerCode: 'KH0412',
        email: 'a@example.test',
        name: 'Nguyễn Thị A',
        phone: null,
        isBlocked: false,
        emailVerified: true,
      }),
    ).toEqual({
      customerCode: 'KH0412',
      customerName: 'Nguyễn Thị A',
      customerEmail: 'a@example.test',
      customerPhone: null,
      source: 'chatbot',
      actor: { role: 'customer', id: 'KH0412', email: 'a@example.test' },
    });
  });
});

describe('staffActorOf', () => {
  it('users.id và email của nhân viên', () => {
    expect(staffActorOf(staffUser)).toEqual({ role: 'staff', id: '7', email: 'a@example.test' });
  });
});

describe('appointmentCodeOf', () => {
  it('chuẩn hoá khoảng trắng, chữ thường; nhận mã LH- và LB- (lịch chép từ chatbot)', () => {
    expect(appointmentCodeOf(' lh-20261201-001 ')).toBe('LH-20261201-001');
    expect(appointmentCodeOf('LB-20261015-002')).toBe('LB-20261015-002');
  });

  it.each(['', undefined, 'LH-2026-001', 'XX-20261201-001', '../etc', 'LH-20261201-0011'])(
    'mã sai dạng "%s": 404 APPOINTMENT_NOT_FOUND',
    (value) => {
      expect(() => appointmentCodeOf(value)).toThrow(
        expect.objectContaining({ code: 'APPOINTMENT_NOT_FOUND', statusCode: 404 }),
      );
    },
  );
});
