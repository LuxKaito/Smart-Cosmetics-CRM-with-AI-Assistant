// @nestjs/typeorm chỉ có bản ESM mà jest của dự án không biên dịch: thay bằng decorator rỗng (chỉ cần cho DI).
jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
  InjectDataSource: () => () => undefined,
}));

import { DataSource } from 'typeorm';
import { ROLE } from '@common/constants/enum/role.enum';
import { KafkaService } from '@common/kafka/kafka.service';
import { RoleService } from '../../role/services/role.service';
import { User } from '../entities/user.entity';
import { UserRepository } from '../repositories/user.repository';
import { AdminUserService } from './admin-user.service';
import { AuthorizerClientService } from './authorizer-client.service';
import { UserService } from './user.service';

const account = (id: string, role: ROLE, overrides: Partial<User> = {}): User =>
  ({
    id,
    keycloakUserId: `kc-${id}`,
    email: `${id}@example.test`,
    name: `Người ${id}`,
    isBlocked: false,
    roles: [{ name: role }],
    ...overrides,
  }) as unknown as User;

const rpcCode = async (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: { getError?: () => { code?: string } }) => error.getError?.()?.code,
  );

const setup = (users: User[]) => {
  const calls: string[] = [];
  const byId = new Map(users.map((user) => [String(user.id), user]));
  const userService = {
    requireUser: jest.fn(async (id: string) => byId.get(String(id)) as User),
    getProfile: jest.fn(async (id: string) => ({ _id: id })),
  };
  const userRepository = {
    findByEmail: jest.fn(async () => null),
    updateFields: jest.fn(async (_id: string, fields: Partial<User>) => {
      calls.push(`db:${JSON.stringify(fields)}`);
    }),
  };
  const authorizer = {
    createUser: jest.fn(async () => 'kc-new'),
    setEnabled: jest.fn(async (_kc: string, enabled: boolean) => void calls.push(`setEnabled:${enabled}`)),
    invalidate: jest.fn(async (kc: string) => void calls.push(`invalidate:${kc}`)),
    deleteUser: jest.fn(async () => undefined),
    bestEffort: jest.fn(async (_description: string, fn: () => Promise<void>) => {
      try {
        await fn();
      } catch {
        calls.push('bestEffort:swallowed');
      }
    }),
  };
  const service = new AdminUserService(
    {} as DataSource,
    userRepository as unknown as UserRepository,
    userService as unknown as UserService,
    {} as RoleService,
    authorizer as unknown as AuthorizerClientService,
    { emit: jest.fn() } as unknown as KafkaService,
  );
  return { service, calls, authorizer, userRepository };
};

describe('AdminUserService.setBlocked: xoá đệm xác thực SAU khi ghi database', () => {
  const admin = account('1', ROLE.ADMIN);

  it('khoá: Keycloak trước, database sau, rồi xoá đệm lần nữa (yêu cầu chen giữa không giữ trạng thái cũ trong đệm)', async () => {
    const { service, calls } = setup([admin, account('2', ROLE.STAFF)]);
    await service.setBlocked({ actorId: '1', targetId: '2', isBlocked: true });
    expect(calls).toEqual(['setEnabled:false', 'db:{"isBlocked":true}', 'invalidate:kc-2']);
  });

  it('mở khoá cũng xoá đệm sau khi ghi database', async () => {
    const { service, calls } = setup([admin, account('2', ROLE.STAFF, { isBlocked: true })]);
    await service.setBlocked({ actorId: '1', targetId: '2', isBlocked: false });
    expect(calls).toEqual(['setEnabled:true', 'db:{"isBlocked":false}', 'invalidate:kc-2']);
  });

  it('xoá đệm lỗi thì chỉ ghi log, việc khoá vẫn thành công', async () => {
    const { service, authorizer, calls } = setup([admin, account('2', ROLE.STAFF)]);
    authorizer.invalidate.mockRejectedValueOnce(new Error('authorizer down'));
    await expect(service.setBlocked({ actorId: '1', targetId: '2', isBlocked: true })).resolves.toEqual({ _id: '2' });
    expect(calls).toContain('bestEffort:swallowed');
  });

  it('ghi database lỗi: hoàn tác Keycloak, không xoá đệm thêm', async () => {
    const { service, userRepository, calls } = setup([admin, account('2', ROLE.STAFF)]);
    userRepository.updateFields.mockRejectedValueOnce(new Error('db down'));
    await expect(service.setBlocked({ actorId: '1', targetId: '2', isBlocked: true })).rejects.toThrow('db down');
    expect(calls).toEqual(['setEnabled:false', 'setEnabled:true']);
  });
});

describe('AdminUserService: không có quản trị viên bị khoá', () => {
  it('tạo quản trị viên ở trạng thái khoá: 400, không tạo gì ở Keycloak', async () => {
    const { service, authorizer } = setup([]);
    const code = await rpcCode(
      service.create({
        email: 'new@example.test',
        name: 'Mới',
        password: 'MatKhau123',
        role: 'admin',
        isBlocked: true,
      }),
    );
    expect(code).toBe('BLOCKED_ADMIN_NOT_ALLOWED');
    expect(authorizer.createUser).not.toHaveBeenCalled();
  });

  it('nâng nhân viên đang bị khoá lên quản trị viên: từ chối, không đổi vai trò', async () => {
    const { service, authorizer } = setup([account('1', ROLE.ADMIN), account('2', ROLE.STAFF, { isBlocked: true })]);
    const code = await rpcCode(service.assignRole({ actorId: '1', targetId: '2', role: 'admin' }));
    expect(code).toBe('BLOCKED_ADMIN_NOT_ALLOWED');
    expect(authorizer.invalidate).not.toHaveBeenCalled();
  });
});
