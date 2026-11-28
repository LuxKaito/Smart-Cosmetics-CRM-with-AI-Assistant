import { HttpStatus } from '@nestjs/common';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { AuthOutcome, decideAccess, extractAccessToken } from './access-decision.util';

const user = { id: '1', isBlocked: false } as AuthorizedUser;
const blocked = { id: '2', isBlocked: true } as AuthorizedUser;
const found = (value: AuthorizedUser): AuthOutcome => ({ kind: 'user', user: value });

describe('decideAccess', () => {
  describe('route bắt buộc đăng nhập', () => {
    const route = { secured: true, optional: false };

    it('không có token: 401 AUTH_REQUIRED', () => {
      expect(decideAccess(route, { kind: 'none' }, false)).toEqual({
        allow: false,
        status: HttpStatus.UNAUTHORIZED,
        code: 'AUTH_REQUIRED',
      });
    });

    it('token sai hoặc hết hạn: 401 INVALID_TOKEN', () => {
      expect(decideAccess(route, { kind: 'invalid' }, true)).toEqual({
        allow: false,
        status: HttpStatus.UNAUTHORIZED,
        code: 'INVALID_TOKEN',
      });
    });

    it('authorizer không trả lời: 503 chứ không phải 401, để frontend không xoá phiên', () => {
      expect(decideAccess(route, { kind: 'unavailable' }, true)).toEqual({
        allow: false,
        status: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'SERVICE_UNAVAILABLE',
      });
    });

    it('tài khoản bị khoá: 403 USER_BLOCKED', () => {
      expect(decideAccess(route, found(blocked), true)).toEqual({
        allow: false,
        status: HttpStatus.FORBIDDEN,
        code: 'USER_BLOCKED',
      });
    });

    it('token hợp lệ: cho qua kèm người dùng', () => {
      expect(decideAccess(route, found(user), false)).toEqual({ allow: true, user });
    });
  });

  describe('route nhận cả khách vãng lai', () => {
    const route = { secured: false, optional: true };

    it('không có cookie nào: đi tiếp như khách vãng lai', () => {
      expect(decideAccess(route, { kind: 'none' }, false)).toEqual({ allow: true });
      expect(decideAccess(route, { kind: 'invalid' }, false)).toEqual({ allow: true });
    });

    it('access token hết hạn nhưng còn refresh token: 401 để frontend làm mới phiên rồi gọi lại', () => {
      const expected = { allow: false, status: HttpStatus.UNAUTHORIZED, code: 'INVALID_TOKEN' };
      expect(decideAccess(route, { kind: 'none' }, true)).toEqual(expected);
      expect(decideAccess(route, { kind: 'invalid' }, true)).toEqual(expected);
    });

    it('token hợp lệ: gắn người dùng', () => {
      expect(decideAccess(route, found(user), true)).toEqual({ allow: true, user });
    });

    it('tài khoản bị khoá: coi như khách vãng lai', () => {
      expect(decideAccess(route, found(blocked), false)).toEqual({ allow: true });
    });

    it('authorizer không trả lời: 503', () => {
      expect(decideAccess(route, { kind: 'unavailable' }, false)).toEqual({
        allow: false,
        status: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'SERVICE_UNAVAILABLE',
      });
    });
  });

  it('route công khai không bao giờ bị chặn, kể cả khi cookie là rác', () => {
    const route = { secured: false, optional: false };
    expect(decideAccess(route, { kind: 'invalid' }, true)).toEqual({ allow: true });
    expect(decideAccess(route, { kind: 'none' }, false)).toEqual({ allow: true });
  });
});

describe('extractAccessToken', () => {
  it('ưu tiên cookie access_token', () => {
    expect(
      extractAccessToken({ cookies: { access_token: 'tu-cookie' }, headers: { authorization: 'Bearer tu-header' } }),
    ).toBe('tu-cookie');
  });

  it('không có cookie thì đọc header Bearer, không phân biệt hoa thường', () => {
    expect(extractAccessToken({ headers: { authorization: 'Bearer tu-header' } })).toBe('tu-header');
    expect(extractAccessToken({ cookies: {}, headers: { authorization: 'bearer  tu-header ' } })).toBe('tu-header');
  });

  it('không có gì hoặc header sai dạng thì trả null', () => {
    expect(extractAccessToken({})).toBeNull();
    expect(extractAccessToken({ headers: { authorization: 'Basic abc' } })).toBeNull();
    expect(extractAccessToken({ cookies: { access_token: '' }, headers: {} })).toBeNull();
  });
});
