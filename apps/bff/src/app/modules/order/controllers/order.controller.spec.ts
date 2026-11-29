import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { firstValueFrom, of } from 'rxjs';
import { CreateOrderDto } from '@common/interfaces/gateway/order/order.dto';
import { OrderClient } from '../client/order.client';
import { OrderController } from './order.controller';

const body = (overrides: Record<string, unknown> = {}) => ({
  shippingAddress: {
    fullName: 'Nguyễn Thị A',
    phone: '0901234567',
    address: '1 Lê Lợi',
    ward: 'Bến Nghé',
    province: 'TP. Hồ Chí Minh',
  },
  paymentMethod: 'COD',
  ...overrides,
});

describe('POST /orders: expectedTotal (tổng khách vừa thấy ở tóm tắt)', () => {
  it('DTO nhận số nguyên >= 0, bỏ trống được', async () => {
    const fields = async (input: Record<string, unknown>) =>
      (await validate(plainToInstance(CreateOrderDto, input))).map((error) => error.property);

    expect(await fields(body({ expectedTotal: '384000' }))).not.toContain('expectedTotal');
    expect(plainToInstance(CreateOrderDto, body({ expectedTotal: '384000' })).expectedTotal).toBe(384000);
    expect(await fields(body())).not.toContain('expectedTotal');
    expect(await fields(body({ expectedTotal: -1 }))).toContain('expectedTotal');
    expect(await fields(body({ expectedTotal: 1.5 }))).toContain('expectedTotal');
  });

  it('chuyển expectedTotal sang dịch vụ order', async () => {
    const send = jest.fn().mockReturnValue(of({ order: {} }));
    const controller = new OrderController({ send } as unknown as OrderClient);

    await firstValueFrom(
      controller.create(
        plainToInstance(CreateOrderDto, body({ expectedTotal: 384000 })),
        { customerCode: 'KH0412', name: 'A', email: 'a@example.test' } as never,
        'p-1',
      ),
    );

    expect(send.mock.calls[0][1]).toMatchObject({ expectedTotal: 384000, paymentMethod: 'COD' });
  });
});
