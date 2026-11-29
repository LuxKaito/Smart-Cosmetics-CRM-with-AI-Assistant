import { createHash } from 'crypto';
import { ROLE } from '@common/constants/enum/role.enum';
import { adminActionError, blockedAdminError } from './admin-rules.util';
import { formatCustomerCode, parseCustomerCode } from './customer-code.util';
import { buildPagination, likePattern, normalizePaging } from './user-query.util';
import {
  buildVerifyUrl,
  generateVerificationToken,
  hashVerificationToken,
  verificationExpiry,
  verificationTokenState,
} from './verification-token.util';

describe('customer-code.util', () => {
  it('định dạng KH + ít nhất 4 chữ số', () => {
    expect(formatCustomerCode(1)).toBe('KH0001');
    expect(formatCustomerCode(401)).toBe('KH0401');
    expect(formatCustomerCode(12345)).toBe('KH12345');
    expect(formatCustomerCode('7')).toBe('KH0007');
  });

  it('từ chối số không hợp lệ', () => {
    expect(() => formatCustomerCode(0)).toThrow();
    expect(() => formatCustomerCode(-3)).toThrow();
    expect(() => formatCustomerCode('abc')).toThrow();
  });

  it('đọc lại số thứ tự từ mã', () => {
    expect(parseCustomerCode('KH0400')).toBe(400);
    expect(parseCustomerCode('KH12345')).toBe(12345);
    expect(parseCustomerCode('SP000001')).toBeNull();
    expect(parseCustomerCode('KH')).toBeNull();
    expect(parseCustomerCode(null)).toBeNull();
  });
});

describe('verification-token.util', () => {
  it('sinh mã ngẫu nhiên 64 ký tự hex và băm SHA-256 tương ứng', () => {
    const first = generateVerificationToken();
    const second = generateVerificationToken();
    expect(first.token).toMatch(/^[0-9a-f]{64}$/);
    expect(first.token).not.toBe(second.token);
    expect(first.tokenHash).toBe(createHash('sha256').update(first.token).digest('hex'));
    expect(hashVerificationToken(first.token)).toBe(first.tokenHash);
  });

  it('hạn dùng tính từ thời điểm tạo', () => {
    const now = new Date('2026-11-26T10:00:00.000Z');
    expect(verificationExpiry(60, now).toISOString()).toBe('2026-11-26T11:00:00.000Z');
  });

  it('liên kết xác thực trỏ về trang verify-email của frontend', () => {
    expect(buildVerifyUrl('http://localhost:3000/', 'abc')).toBe('http://localhost:3000/verify-email?token=abc');
    expect(buildVerifyUrl('https://shop.vn', 'a b')).toBe('https://shop.vn/verify-email?token=a%20b');
  });

  describe('verificationTokenState', () => {
    const now = new Date('2026-11-26T10:00:00.000Z');
    const future = new Date('2026-11-26T10:30:00.000Z');
    const past = new Date('2026-11-26T09:59:59.000Z');

    it('không tìm thấy mã: invalid', () => {
      expect(verificationTokenState(null, now)).toBe('invalid');
    });

    it('mã đã dùng: used, kể cả khi còn hạn', () => {
      expect(verificationTokenState({ expiresAt: future, usedAt: past }, now)).toBe('used');
    });

    it('mã quá hạn: expired', () => {
      expect(verificationTokenState({ expiresAt: past, usedAt: null }, now)).toBe('expired');
    });

    it('mã còn hạn và chưa dùng: valid', () => {
      expect(verificationTokenState({ expiresAt: future, usedAt: null }, now)).toBe('valid');
    });
  });
});

describe('user-query.util', () => {
  it('trang và cỡ trang có mặc định và giới hạn', () => {
    expect(normalizePaging(undefined, undefined)).toEqual({ page: 1, limit: 20, skip: 0 });
    expect(normalizePaging(3, 10)).toEqual({ page: 3, limit: 10, skip: 20 });
    expect(normalizePaging(0, 1000)).toEqual({ page: 1, limit: 100, skip: 0 });
    expect(normalizePaging(Number.NaN, -5)).toEqual({ page: 1, limit: 20, skip: 0 });
  });

  it('tính số trang, ít nhất là 1', () => {
    expect(buildPagination(1, 20, 0)).toEqual({ page: 1, limit: 20, total: 0, pages: 1 });
    expect(buildPagination(2, 20, 41)).toEqual({ page: 2, limit: 20, total: 41, pages: 3 });
  });

  it('mẫu LIKE: viết thường, vô hiệu ký tự đại diện do người dùng nhập', () => {
    expect(likePattern('  Lan ')).toBe('%lan%');
    expect(likePattern('100%_a\\')).toBe('%100\\%\\_a\\\\%');
    expect(likePattern('   ')).toBeNull();
    expect(likePattern(undefined)).toBeNull();
  });
});

describe('adminActionError', () => {
  const actor = { id: '1', roles: [ROLE.ADMIN] };
  const otherAdmin = { id: '2', roles: [ROLE.ADMIN] };
  const staff = { id: '3', roles: [ROLE.STAFF] };
  const customer = { id: '4', roles: [ROLE.CUSTOMER] };

  it('không tự khoá chính mình', () => {
    expect(adminActionError('block', actor, actor)).toBe('CANNOT_BLOCK_SELF');
  });

  it('mở khoá không bị chặn bởi quy tắc tự khoá', () => {
    expect(adminActionError('unblock', actor, actor)).toBeNull();
  });

  it('không tự đổi vai trò của mình', () => {
    expect(adminActionError('assign_role', actor, actor)).toBe('CANNOT_CHANGE_OWN_ROLE');
  });

  it('không sửa, khoá, đổi vai trò quản trị viên khác', () => {
    expect(adminActionError('update', actor, otherAdmin)).toBe('ADMIN_UPDATE_DENIED');
    expect(adminActionError('block', actor, otherAdmin)).toBe('ADMIN_UPDATE_DENIED');
    expect(adminActionError('unblock', actor, otherAdmin)).toBe('ADMIN_UPDATE_DENIED');
    expect(adminActionError('assign_role', actor, otherAdmin)).toBe('ADMIN_UPDATE_DENIED');
  });

  it('được sửa hồ sơ của chính mình, sửa và khoá nhân viên, khách hàng', () => {
    expect(adminActionError('update', actor, actor)).toBeNull();
    expect(adminActionError('update', actor, staff)).toBeNull();
    expect(adminActionError('block', actor, staff)).toBeNull();
    expect(adminActionError('block', actor, customer)).toBeNull();
    expect(adminActionError('assign_role', actor, staff)).toBeNull();
    expect(adminActionError('assign_role', actor, customer)).toBeNull();
  });
});

describe('blockedAdminError (không có quản trị viên bị khoá)', () => {
  it('tạo quản trị viên ở trạng thái khoá: từ chối', () => {
    expect(blockedAdminError(ROLE.ADMIN, true)).toBe('BLOCKED_ADMIN_NOT_ALLOWED');
  });

  it('nâng tài khoản đang khoá lên quản trị viên: từ chối', () => {
    expect(blockedAdminError(ROLE.ADMIN, true)).toBe('BLOCKED_ADMIN_NOT_ALLOWED');
  });

  it('quản trị viên không khoá, nhân viên khoá hay không khoá: được phép', () => {
    expect(blockedAdminError(ROLE.ADMIN, false)).toBeNull();
    expect(blockedAdminError(ROLE.STAFF, true)).toBeNull();
    expect(blockedAdminError(ROLE.STAFF, false)).toBeNull();
  });
});
