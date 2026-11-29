// @nestjs/typeorm chỉ có bản ESM mà jest của dự án không biên dịch: thay bằng decorator rỗng (chỉ cần cho DI).
jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
  InjectDataSource: () => () => undefined,
}));

import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import { createHash } from 'crypto';
import { DataSource, FindOperator } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { PasswordResetRequestedEvent } from '@common/interfaces/queue/events.interface';
import { KafkaService } from '@common/kafka/kafka.service';
import { rpcError } from '@common/utils/rpc.util';
import { PasswordResetToken } from '../entities/password-reset-token.entity';
import { User } from '../entities/user.entity';
import { UserRepository } from '../repositories/user.repository';
import { passwordResetDecision } from '../utils/password-reset.util';
import { AuthorizerClientService } from './authorizer-client.service';
import { PasswordResetService } from './password-reset.service';
import { UserService } from './user.service';

const MINUTE = 60_000;
// Giờ thật (làm tròn phút): bước đặt lại mật khẩu so hạn của mã với đồng hồ thật.
const START = new Date(Math.floor(Date.now() / MINUTE) * MINUTE);
const at = (minutes: number) => new Date(START.getTime() + minutes * MINUTE);
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const CONFIG: Record<string, unknown> = {
  'USER_CONFIG.FRONTEND_URL': 'http://shop.local/',
  'USER_CONFIG.PASSWORD_RESET_TTL_MINUTES': 30,
  'USER_CONFIG.PASSWORD_RESET_MAX_PER_HOUR': 3,
  'USER_CONFIG.PASSWORD_RESET_COOLDOWN_SECONDS': 60,
};

const makeUser = (overrides: Partial<User> = {}): User =>
  ({
    id: '501',
    keycloakUserId: 'kc-501',
    customerCode: 'KH0501',
    email: 'lan@example.test',
    name: 'Lan',
    phone: null,
    isBlocked: false,
    emailVerified: false,
    ...overrides,
  }) as User;

/**
 * Database giả trong bộ nhớ, đủ cho các lệnh mà PasswordResetService dùng (findOne, find, update, create, save).
 * `clock` là giờ database ghi vào `created_at` của dòng mới.
 */
const setup = (users: User[] = [makeUser()]) => {
  const tokens: PasswordResetToken[] = [];
  const state = { clock: START, nextId: 1 };
  const matches = (row: object, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, expected]) => {
      const actual = (row as Record<string, unknown>)[key];
      if (expected instanceof FindOperator) {
        if (expected.type === 'isNull') return actual === null || actual === undefined;
        if (expected.type === 'moreThan') return (actual as Date).getTime() > (expected.value as Date).getTime();
        throw new Error(`Chưa hỗ trợ ${expected.type}`);
      }
      return actual === expected;
    });
  const tableOf = (entity: unknown): object[] => (entity === User ? users : tokens);

  const manager = {
    findOne: jest.fn(async (entity: unknown, options: { where: Record<string, unknown> }) => {
      const row = tableOf(entity).find((item) => matches(item, options.where));
      return row ? { ...row } : null;
    }),
    find: jest.fn(async (entity: unknown, options: { where: Record<string, unknown> }) =>
      tableOf(entity)
        .filter((item) => matches(item, options.where))
        .map((item) => ({ ...item })),
    ),
    update: jest.fn(async (entity: unknown, where: Record<string, unknown>, changes: object) => {
      tableOf(entity)
        .filter((item) => matches(item, where))
        .forEach((item) => Object.assign(item, changes));
    }),
    create: jest.fn((_entity: unknown, values: object) => ({ ...values })),
    save: jest.fn(async (values: Partial<PasswordResetToken>) => {
      const row = { usedAt: null, ...values, id: String(state.nextId++), createdAt: state.clock } as PasswordResetToken;
      tokens.push(row);
      return row;
    }),
  };
  const queryRunner = {
    manager,
    connect: jest.fn(async () => undefined),
    startTransaction: jest.fn(async () => undefined),
    commitTransaction: jest.fn(async () => undefined),
    rollbackTransaction: jest.fn(async () => undefined),
    release: jest.fn(async () => undefined),
  };
  const dataSource = { createQueryRunner: () => queryRunner } as unknown as DataSource;
  const repository = {
    findByEmail: jest.fn(
      async (email: string) => users.find((user) => user.email === email.trim().toLowerCase()) ?? null,
    ),
  };
  const userService = { emitCustomerUpdated: jest.fn(async () => undefined) };
  const authorizer = { resetPassword: jest.fn(async () => undefined) };
  const kafka = { emit: jest.fn(async () => true) };
  const config = { getOrThrow: (key: string) => CONFIG[key] } as unknown as ConfigService;

  const service = new PasswordResetService(
    dataSource,
    repository as unknown as UserRepository,
    userService as unknown as UserService,
    authorizer as unknown as AuthorizerClientService,
    kafka as unknown as KafkaService,
    config,
  );

  /** Gửi yêu cầu quên mật khẩu lúc `now` (giờ database cũng là `now`). */
  const forgot = (email: string, now: Date) => {
    state.clock = now;
    return service.forgotPassword(email, now);
  };
  const sentEvents = () => kafka.emit.mock.calls.map((call) => (call as unknown[])[1] as PasswordResetRequestedEvent);
  const tokenOf = (event: PasswordResetRequestedEvent) =>
    decodeURIComponent(new URL(event.resetUrl).searchParams.get('token') ?? '');

  return {
    service,
    users,
    tokens,
    manager,
    queryRunner,
    repository,
    userService,
    authorizer,
    kafka,
    forgot,
    sentEvents,
    tokenOf,
  };
};

const errorCodeOf = async (promise: Promise<unknown>): Promise<{ code?: string; statusCode?: number }> => {
  try {
    await promise;
  } catch (error) {
    return (error as RpcException).getError() as { code?: string; statusCode?: number };
  }
  throw new Error('Yêu cầu lẽ ra phải bị từ chối');
};

describe('PasswordResetService.forgotPassword: không lộ email có tồn tại hay không', () => {
  it('email không có tài khoản, tài khoản bị khoá, tài khoản bình thường: cùng một kết quả; chỉ tài khoản bình thường có thư', async () => {
    const ctx = setup([makeUser(), makeUser({ id: '502', email: 'khoa@example.test', isBlocked: true })]);
    const missing = await ctx.forgot('khong-co@example.test', at(0));
    const blocked = await ctx.forgot('khoa@example.test', at(0));
    const existing = await ctx.forgot('  LAN@example.test ', at(0));

    expect(missing).toEqual({ accepted: true });
    expect(blocked).toEqual(missing);
    expect(existing).toEqual(missing);
    expect(ctx.kafka.emit).toHaveBeenCalledTimes(1);
    expect(ctx.tokens.map((token) => token.userId)).toEqual(['501']);
  });

  it('email rỗng thì không tra database', async () => {
    const ctx = setup();
    expect(await ctx.forgot('', at(0))).toEqual({ accepted: true });
    expect(ctx.repository.findByEmail).not.toHaveBeenCalled();
  });
});

describe('PasswordResetService.forgotPassword: mã và sự kiện', () => {
  it('mã 32 byte base64url; database chỉ giữ băm SHA-256; hạn 30 phút; sự kiện đủ trường', async () => {
    const ctx = setup();
    await ctx.forgot('lan@example.test', at(0));

    expect(ctx.kafka.emit).toHaveBeenCalledWith(KAFKA_TOPIC.PASSWORD_RESET_REQUESTED, expect.any(Object), 'KH0501');
    const [event] = ctx.sentEvents();
    const token = ctx.tokenOf(event);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(event).toEqual({
      email: 'lan@example.test',
      name: 'Lan',
      resetUrl: `http://shop.local/reset-password?token=${token}`,
      expiresAt: at(30).toISOString(),
    });

    const [row] = ctx.tokens;
    expect(row.tokenHash).toBe(sha256(token));
    expect(row.tokenHash).not.toContain(token);
    expect(JSON.stringify(ctx.tokens)).not.toContain(token);
    expect(row.expiresAt).toEqual(at(30));
    expect(row.usedAt).toBeNull();
  });

  it('mã mới làm mã cũ còn hiệu lực mất hiệu lực', async () => {
    const ctx = setup();
    await ctx.forgot('lan@example.test', at(0));
    await ctx.forgot('lan@example.test', at(2));
    const [oldEvent, newEvent] = ctx.sentEvents();

    expect(ctx.tokens[0].usedAt).toEqual(at(2));
    expect(ctx.tokens[1].usedAt).toBeNull();
    expect(
      await errorCodeOf(ctx.service.resetPassword({ token: ctx.tokenOf(oldEvent), newPassword: 'MatKhauMoi1' })),
    ).toMatchObject({ code: ERROR_CODE.RESET_TOKEN_INVALID });
    await expect(
      ctx.service.resetPassword({ token: ctx.tokenOf(newEvent), newPassword: 'MatKhauMoi1' }),
    ).resolves.toEqual({
      passwordReset: true,
    });
  });
});

describe('PasswordResetService.forgotPassword: giới hạn theo email', () => {
  it('cách nhau dưới 60 giây thì không gửi thư mới, mã đang có vẫn dùng được', async () => {
    const ctx = setup();
    await ctx.forgot('lan@example.test', at(0));
    expect(await ctx.forgot('lan@example.test', at(0.5))).toEqual({ accepted: true });

    expect(ctx.kafka.emit).toHaveBeenCalledTimes(1);
    expect(ctx.tokens).toHaveLength(1);
    expect(ctx.tokens[0].usedAt).toBeNull();
  });

  it('tối đa 3 thư trong một giờ; qua một giờ kể từ thư đầu thì gửi được tiếp', async () => {
    const ctx = setup();
    for (const minute of [0, 2, 4, 6, 30]) await ctx.forgot('lan@example.test', at(minute));
    expect(ctx.kafka.emit).toHaveBeenCalledTimes(3);

    await ctx.forgot('lan@example.test', at(61));
    expect(ctx.kafka.emit).toHaveBeenCalledTimes(4);
  });

  it('khoá dòng người dùng trước khi đếm, để hai yêu cầu cùng lúc không cùng lọt qua', async () => {
    const ctx = setup();
    await ctx.forgot('lan@example.test', at(0));
    expect(ctx.manager.findOne).toHaveBeenCalledWith(User, {
      where: { id: '501' },
      lock: { mode: 'pessimistic_write' },
    });
  });

  it('passwordResetDecision: thứ tự kiểm 60 giây rồi mới tới 3 thư/giờ', () => {
    const limits = { maxPerHour: 3, cooldownSeconds: 60 };
    expect(passwordResetDecision([], limits, at(0))).toBe('allowed');
    expect(passwordResetDecision([at(0)], limits, at(0.9))).toBe('cooldown');
    expect(passwordResetDecision([at(0)], limits, at(1))).toBe('allowed');
    expect(passwordResetDecision([at(0), at(5), at(10)], limits, at(20))).toBe('hourly_limit');
    expect(passwordResetDecision([at(0), at(5), at(10)], limits, at(60))).toBe('allowed');
  });
});

describe('PasswordResetService.resetPassword', () => {
  const issue = async (ctx: ReturnType<typeof setup>, minute = 0) => {
    await ctx.forgot('lan@example.test', at(minute));
    return ctx.tokenOf(ctx.sentEvents().at(-1) as PasswordResetRequestedEvent);
  };

  it('đặt mật khẩu ở Keycloak rồi mới đánh dấu mã đã dùng và email đã xác thực', async () => {
    const ctx = setup();
    const token = await issue(ctx);
    await expect(ctx.service.resetPassword({ token, newPassword: 'MatKhauMoi1' }, 'p-1')).resolves.toEqual({
      passwordReset: true,
    });

    expect(ctx.authorizer.resetPassword).toHaveBeenCalledWith(
      { keycloakUserId: 'kc-501', newPassword: 'MatKhauMoi1', markEmailVerified: true },
      'p-1',
    );
    expect(ctx.tokens[0].usedAt).toBeInstanceOf(Date);
    expect(ctx.users[0].emailVerified).toBe(true);
    expect(ctx.userService.emitCustomerUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ id: '501', emailVerified: true }),
    );
    // Khoá dòng mã để hai yêu cầu cùng mã chỉ một yêu cầu dùng được.
    expect(ctx.manager.findOne).toHaveBeenCalledWith(PasswordResetToken, {
      where: { tokenHash: sha256(token) },
      lock: { mode: 'pessimistic_write' },
    });
  });

  it('mã chỉ dùng được một lần', async () => {
    const ctx = setup();
    const token = await issue(ctx);
    await ctx.service.resetPassword({ token, newPassword: 'MatKhauMoi1' });
    expect(await errorCodeOf(ctx.service.resetPassword({ token, newPassword: 'MatKhauKhac2' }))).toEqual(
      expect.objectContaining({ code: ERROR_CODE.RESET_TOKEN_INVALID, statusCode: HttpStatus.BAD_REQUEST }),
    );
    expect(ctx.authorizer.resetPassword).toHaveBeenCalledTimes(1);
  });

  it('mã sai và mã hết hạn cùng một lỗi RESET_TOKEN_INVALID, không gọi Keycloak', async () => {
    const ctx = setup();
    const token = await issue(ctx);
    ctx.tokens[0].expiresAt = new Date(Date.now() - 1000);

    const expired = await errorCodeOf(ctx.service.resetPassword({ token, newPassword: 'MatKhauMoi1' }));
    const unknown = await errorCodeOf(
      ctx.service.resetPassword({ token: 'khong-ton-tai', newPassword: 'MatKhauMoi1' }),
    );
    const empty = await errorCodeOf(ctx.service.resetPassword({ token: '', newPassword: 'MatKhauMoi1' }));
    expect(expired).toEqual({
      code: ERROR_CODE.RESET_TOKEN_INVALID,
      statusCode: HttpStatus.BAD_REQUEST,
      message: 'RESET_TOKEN_INVALID',
    });
    expect(unknown).toEqual(expired);
    expect(empty).toEqual(expired);
    expect(ctx.authorizer.resetPassword).not.toHaveBeenCalled();
  });

  it('Keycloak lỗi thì không đánh dấu mã đã dùng (rollback), thử lại bằng cùng mã vẫn được', async () => {
    const ctx = setup();
    const token = await issue(ctx);
    ctx.authorizer.resetPassword.mockRejectedValueOnce(
      rpcError(ERROR_CODE.IDENTITY_PROVIDER_ERROR, HttpStatus.SERVICE_UNAVAILABLE),
    );

    expect(await errorCodeOf(ctx.service.resetPassword({ token, newPassword: 'MatKhauMoi1' }))).toMatchObject({
      code: ERROR_CODE.IDENTITY_PROVIDER_ERROR,
    });
    expect(ctx.manager.update.mock.calls.filter((call) => call[0] === PasswordResetToken)).toHaveLength(1); // chỉ lần phát mã
    expect(ctx.tokens[0].usedAt).toBeNull();
    expect(ctx.users[0].emailVerified).toBe(false);
    expect(ctx.queryRunner.rollbackTransaction).toHaveBeenCalled();
    expect(ctx.userService.emitCustomerUpdated).not.toHaveBeenCalled();

    await expect(ctx.service.resetPassword({ token, newPassword: 'MatKhauMoi1' })).resolves.toEqual({
      passwordReset: true,
    });
    expect(ctx.tokens[0].usedAt).toBeInstanceOf(Date);
  });

  it('tài khoản bị khoá sau khi nhận thư: RESET_TOKEN_INVALID, không đặt mật khẩu', async () => {
    const ctx = setup();
    const token = await issue(ctx);
    ctx.users[0].isBlocked = true;

    expect(await errorCodeOf(ctx.service.resetPassword({ token, newPassword: 'MatKhauMoi1' }))).toMatchObject({
      code: ERROR_CODE.RESET_TOKEN_INVALID,
    });
    expect(ctx.authorizer.resetPassword).not.toHaveBeenCalled();
    expect(ctx.tokens[0].usedAt).toBeNull();
  });

  it('email đã xác thực sẵn (ví dụ tài khoản Google) thì không phát customer-updated', async () => {
    const ctx = setup([makeUser({ emailVerified: true })]);
    const token = await issue(ctx);
    await ctx.service.resetPassword({ token, newPassword: 'MatKhauMoi1' });
    expect(ctx.authorizer.resetPassword).toHaveBeenCalled();
    expect(ctx.userService.emitCustomerUpdated).not.toHaveBeenCalled();
  });

  it('mật khẩu mới sai luật đăng ký (8–72 ký tự) thì VALIDATION_ERROR, mã còn nguyên', async () => {
    const ctx = setup();
    const token = await issue(ctx);
    expect(await errorCodeOf(ctx.service.resetPassword({ token, newPassword: 'ngan' }))).toMatchObject({
      code: ERROR_CODE.VALIDATION_ERROR,
    });
    expect(await errorCodeOf(ctx.service.resetPassword({ token, newPassword: 'x'.repeat(73) }))).toMatchObject({
      code: ERROR_CODE.VALIDATION_ERROR,
    });
    expect(ctx.tokens[0].usedAt).toBeNull();
  });
});
