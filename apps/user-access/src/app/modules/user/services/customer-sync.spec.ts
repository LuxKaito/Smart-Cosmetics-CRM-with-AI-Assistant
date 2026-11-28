// @nestjs/typeorm chỉ có bản ESM mà jest của dự án không biên dịch: thay bằng decorator rỗng (chỉ cần cho DI).
jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
  InjectDataSource: () => () => undefined,
}));

import { DataSource } from 'typeorm';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { KafkaService } from '@common/kafka/kafka.service';
import { RoleService } from '../../role/services/role.service';
import { User } from '../entities/user.entity';
import { UserRepository } from '../repositories/user.repository';
import { AuthorizerClientService } from './authorizer-client.service';
import { CustomerService } from './customer.service';
import { UserService } from './user.service';

const user = (overrides: Partial<User> = {}): User =>
  ({
    id: '403',
    customerCode: 'KH0403',
    email: 'lan@example.test',
    name: 'Lan',
    phone: null,
    emailVerified: true,
    ...overrides,
  }) as User;

describe('UserService.emitCustomerUpdated', () => {
  const setup = () => {
    const kafka = { emit: jest.fn(async () => true) };
    const service = new UserService(
      {} as DataSource,
      {} as UserRepository,
      {} as RoleService,
      {} as AuthorizerClientService,
      kafka as unknown as KafkaService,
    );
    return { kafka, service };
  };

  it('chỉ lần phát ngay sau khi vừa xác thực email mới mang emailVerified: true', async () => {
    const { kafka, service } = setup();
    await service.emitCustomerUpdated(user(), true);
    expect(kafka.emit).toHaveBeenCalledWith(
      KAFKA_TOPIC.CUSTOMER_UPDATED,
      { customerCode: 'KH0403', email: 'lan@example.test', name: 'Lan', phone: null, emailVerified: true },
      'KH0403',
    );
  });

  it('các lần phát khác không mang cờ, kể cả khi tài khoản đã xác thực từ trước (tài khoản mẫu)', async () => {
    const { kafka, service } = setup();
    await service.emitCustomerUpdated(user({ emailVerified: true }));
    const [, event] = kafka.emit.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(event).not.toHaveProperty('emailVerified');
  });

  it('tài khoản không phải khách hàng thì không phát', async () => {
    const { kafka, service } = setup();
    await service.emitCustomerUpdated(user({ customerCode: null }), true);
    expect(kafka.emit).not.toHaveBeenCalled();
  });
});

describe('CustomerService.getSyncPage', () => {
  const setup = (rows: User[]) => {
    const repository = { findCustomersAfter: jest.fn(async () => rows) };
    return { repository, service: new CustomerService(repository as unknown as UserRepository, {} as UserService) };
  };

  it('trả khách ở dạng sự kiện customer-updated, không có emailVerified; đủ trang thì có khoá trang sau', async () => {
    const { repository, service } = setup([
      user({ id: '10', customerCode: 'KH0001', phone: '0901' }),
      user({ id: '11', customerCode: 'KH0002' }),
    ]);
    const page = await service.getSyncPage({ afterId: '9', limit: 2 });
    expect(repository.findCustomersAfter).toHaveBeenCalledWith('9', 2);
    expect(page).toEqual({
      items: [
        { customerCode: 'KH0001', email: 'lan@example.test', name: 'Lan', phone: '0901' },
        { customerCode: 'KH0002', email: 'lan@example.test', name: 'Lan', phone: null },
      ],
      nextAfterId: '11',
    });
  });

  it('trang cuối: nextAfterId null; tham số sai được thay bằng giá trị an toàn', async () => {
    const { repository, service } = setup([user()]);
    await expect(service.getSyncPage({ afterId: '1 OR 1=1', limit: 10_000 })).resolves.toMatchObject({
      nextAfterId: null,
    });
    expect(repository.findCustomersAfter).toHaveBeenCalledWith(null, 500);
    await service.getSyncPage({});
    expect(repository.findCustomersAfter).toHaveBeenLastCalledWith(null, 200);
  });
});
