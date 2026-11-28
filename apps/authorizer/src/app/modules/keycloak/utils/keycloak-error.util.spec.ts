import { HttpStatus } from '@nestjs/common';
import { classifyAdminError, classifyTokenError, splitLocationId } from './keycloak-error.util';

describe('classifyTokenError', () => {
  it('sai email hoặc mật khẩu (Keycloak trả 401 invalid_grant): 401 INVALID_CREDENTIALS', () => {
    expect(
      classifyTokenError(401, { error: 'invalid_grant', error_description: 'Invalid user credentials' }, 'password'),
    ).toEqual({
      code: 'INVALID_CREDENTIALS',
      status: HttpStatus.UNAUTHORIZED,
    });
  });

  it('tài khoản bị tắt ở Keycloak (400 Account disabled): 403 USER_BLOCKED', () => {
    expect(
      classifyTokenError(400, { error: 'invalid_grant', error_description: 'Account disabled' }, 'password'),
    ).toEqual({
      code: 'USER_BLOCKED',
      status: HttpStatus.FORBIDDEN,
    });
  });

  it('tài khoản chưa hoàn tất thiết lập coi như sai thông tin đăng nhập', () => {
    expect(
      classifyTokenError(400, { error: 'invalid_grant', error_description: 'Account is not fully set up' }, 'password'),
    ).toEqual({ code: 'INVALID_CREDENTIALS', status: HttpStatus.UNAUTHORIZED });
  });

  it('refresh token hết hạn hoặc phiên đã đăng xuất: 401 INVALID_TOKEN', () => {
    expect(
      classifyTokenError(400, { error: 'invalid_grant', error_description: 'Session not active' }, 'refresh'),
    ).toEqual({
      code: 'INVALID_TOKEN',
      status: HttpStatus.UNAUTHORIZED,
    });
    expect(
      classifyTokenError(400, { error: 'invalid_grant', error_description: 'Token is not active' }, 'refresh'),
    ).toEqual({
      code: 'INVALID_TOKEN',
      status: HttpStatus.UNAUTHORIZED,
    });
  });

  it('làm mới phiên của tài khoản bị khoá: 403 USER_BLOCKED', () => {
    expect(
      classifyTokenError(400, { error: 'invalid_grant', error_description: 'Account disabled' }, 'refresh'),
    ).toEqual({
      code: 'USER_BLOCKED',
      status: HttpStatus.FORBIDDEN,
    });
  });

  it('mã uỷ quyền sai hoặc đã dùng: 400 GOOGLE_LOGIN_FAILED', () => {
    expect(classifyTokenError(400, { error: 'invalid_grant', error_description: 'Code not valid' }, 'code')).toEqual({
      code: 'GOOGLE_LOGIN_FAILED',
      status: HttpStatus.BAD_REQUEST,
    });
  });

  it('lỗi cấu hình client, lỗi máy chủ, không kết nối được: 503 IDENTITY_PROVIDER_ERROR', () => {
    const expected = { code: 'IDENTITY_PROVIDER_ERROR', status: HttpStatus.SERVICE_UNAVAILABLE };
    expect(classifyTokenError(401, { error: 'unauthorized_client' }, 'password')).toEqual(expected);
    expect(classifyTokenError(500, undefined, 'password')).toEqual(expected);
    expect(classifyTokenError(undefined, undefined, 'refresh')).toEqual(expected);
  });
});

describe('classifyAdminError', () => {
  it('409 khi tạo người dùng: 409 EMAIL_EXISTS', () => {
    expect(classifyAdminError(409)).toEqual({ code: 'EMAIL_EXISTS', status: HttpStatus.CONFLICT });
  });

  it('404: 404 USER_NOT_FOUND', () => {
    expect(classifyAdminError(404)).toEqual({ code: 'USER_NOT_FOUND', status: HttpStatus.NOT_FOUND });
  });

  it('còn lại: 503 IDENTITY_PROVIDER_ERROR', () => {
    const expected = { code: 'IDENTITY_PROVIDER_ERROR', status: HttpStatus.SERVICE_UNAVAILABLE };
    expect(classifyAdminError(403)).toEqual(expected);
    expect(classifyAdminError(500)).toEqual(expected);
    expect(classifyAdminError(undefined)).toEqual(expected);
  });
});

describe('splitLocationId', () => {
  it('lấy id người dùng từ header Location của Keycloak', () => {
    expect(splitLocationId('http://kc:8080/admin/realms/r/users/3f1c-9a')).toBe('3f1c-9a');
  });

  it('header vắng hoặc rỗng thì trả null', () => {
    expect(splitLocationId(undefined)).toBeNull();
    expect(splitLocationId('')).toBeNull();
    expect(splitLocationId('http://kc/users/')).toBeNull();
  });
});
