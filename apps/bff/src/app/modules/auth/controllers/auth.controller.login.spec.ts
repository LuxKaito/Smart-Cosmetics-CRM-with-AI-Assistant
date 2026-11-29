import { HttpStatus } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Request, Response } from 'express';
import { of, throwError } from 'rxjs';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import type { AuthCacheService } from '@common/guards/auth-cache.service';
import type { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { authConfig } from '../auth.config';
import type { ForgotPasswordLimiter } from '../services/forgot-password-limiter.service';
import type { LoginFailureLimiter, LoginGate } from '../services/login-failure-limiter.service';
import { AuthController } from './auth.controller';

// Kéo theo cache-manager (ESM) mà Jest không nạp được; ở đây không dùng tới.
jest.mock('@common/guards/auth-cache.service', () => ({ AuthCacheService: class {} }));
jest.mock('@common/configuration/redis.config', () => ({ redisConfig: { KEY: 'REDIS_CONFIG' } }));
jest.mock('../services/login-failure-limiter.service', () => ({ LoginFailureLimiter: class {} }));

const user = { id: '9', customerCode: null };

const setup = (gate: LoginGate = { allowed: true }) => {
  const authorizer = {
    send: jest.fn((pattern: string) =>
      pattern === TCP_REQUEST_MESSAGE.AUTHORIZER.LOGIN
        ? of({ data: { accessToken: 'a', refreshToken: 'r', user } })
        : of({ data: {} }),
    ),
  };
  const users = { send: jest.fn(() => of({ data: { user } })) };
  const limiter = {
    check: jest.fn(async () => gate),
    recordFailure: jest.fn(async () => undefined),
    reset: jest.fn(async () => undefined),
  };
  const controller = new AuthController(
    authorizer as unknown as TcpClient,
    users as unknown as TcpClient,
    { send: jest.fn() } as unknown as TcpClient,
    { COOKIE_SECURE: false } as ConfigType<typeof authConfig>,
    {} as AuthCacheService,
    {} as ForgotPasswordLimiter,
    limiter as unknown as LoginFailureLimiter,
  );
  const response = { setHeader: jest.fn(), cookie: jest.fn() } as unknown as Response & {
    setHeader: jest.Mock;
  };
  const login = (email = 'Lan@Example.test') =>
    controller.login({ email, password: 'sai-mat-khau' }, { cookies: {} } as Request, response, 'p-1');
  return { authorizer, limiter, response, login };
};

describe('AuthController.login: giới hạn đăng nhập sai theo tài khoản', () => {
  it('đang bị chặn: 429 LOGIN_TEMPORARILY_LOCKED kèm Retry-After, KHÔNG gọi authorizer (Keycloak không đếm thêm)', async () => {
    const { authorizer, response, login } = setup({ allowed: false, retryAfterSeconds: 840 });
    await expect(login()).rejects.toMatchObject({
      code: 'LOGIN_TEMPORARILY_LOCKED',
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
    });
    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', '840');
    expect(authorizer.send).not.toHaveBeenCalled();
  });

  it('sai mật khẩu (INVALID_CREDENTIALS): ghi một lần sai rồi ném lại đúng lỗi đó', async () => {
    const { authorizer, limiter, login } = setup();
    const invalid = { code: 'INVALID_CREDENTIALS', statusCode: 401, message: 'INVALID_CREDENTIALS' };
    authorizer.send.mockReturnValueOnce(throwError(() => invalid));
    await expect(login()).rejects.toBe(invalid);
    expect(limiter.recordFailure).toHaveBeenCalledWith('Lan@Example.test');
  });

  it('lỗi khác (tài khoản bị khoá, chưa xác thực, dịch vụ lỗi): không tính là lần sai', async () => {
    const { authorizer, limiter, login } = setup();
    authorizer.send.mockReturnValueOnce(throwError(() => ({ code: 'USER_BLOCKED', statusCode: 403 })));
    await expect(login()).rejects.toMatchObject({ code: 'USER_BLOCKED' });
    expect(limiter.recordFailure).not.toHaveBeenCalled();
  });

  it('đăng nhập đúng: xoá bộ đếm', async () => {
    const { limiter, login } = setup();
    await login();
    expect(limiter.reset).toHaveBeenCalledWith('Lan@Example.test');
    expect(limiter.recordFailure).not.toHaveBeenCalled();
  });
});
