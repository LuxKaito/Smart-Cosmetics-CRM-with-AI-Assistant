import { In, MoreThan, Repository } from 'typeorm';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { Order } from '../entities/order.entity';
import { VISIBLE_ORDER_STATUSES } from '../utils/order-state.util';
import { OrderEventPublisher } from './order-event.publisher';
import { OrderEventReplayService } from './order-event-replay.service';

// @nestjs/typeorm và @nestjs/schedule là ESM, jest không nạp được; kho dữ liệu được truyền tay vào constructor nên chỉ
// cần decorator rỗng.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));
jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }));

const order = (id: string, orderCode: string): Order =>
  ({
    id,
    orderCode,
    customerCode: 'KH0401',
    customerName: 'Trần Thị Ánh Nguyệt',
    customerEmail: null,
    orderStatus: ORDER_STATUS.DELIVERED,
    paymentMethod: PAYMENT_METHOD.COD,
    paymentStatus: PAYMENT_STATUS.PAID,
    refundRequired: false,
    subtotal: 200000,
    itemDiscount: 0,
    voucherDiscount: 0,
    shippingFee: 30000,
    totalAmount: 230000,
    voucherCode: null,
    shipAddressLine: '12 Lê Lợi',
    createdAt: new Date('2026-11-30T20:00:00.000Z'),
    updatedAt: new Date('2026-12-01T01:00:00.000Z'),
    refundedAt: null,
    items: [{ productCode: 'SP000001', nameSnapshot: 'Kem', quantity: 2, unitPrice: 100000, lineTotal: 200000 }],
  }) as unknown as Order;

const setup = () => {
  const repository = { find: jest.fn() };
  const service = new OrderEventReplayService(
    repository as unknown as Repository<Order>,
    {} as unknown as OrderEventPublisher,
  );
  return { repository, service };
};

describe('OrderEventReplayService.getSyncPage', () => {
  it('lấy khoá theo trang (chỉ trạng thái nhìn thấy), rồi nạp đơn kèm dòng hàng ở dạng sự kiện đơn hàng', async () => {
    const { repository, service } = setup();
    repository.find
      .mockResolvedValueOnce([{ id: '11' }, { id: '12' }])
      .mockResolvedValueOnce([order('11', 'DH000001'), order('12', 'DH000002')]);

    const page = await service.getSyncPage({ afterId: '10', limit: 2 });

    expect(repository.find).toHaveBeenNthCalledWith(1, {
      select: { id: true },
      where: { orderStatus: In(VISIBLE_ORDER_STATUSES), id: MoreThan('10') },
      order: { id: 'ASC' },
      take: 2,
    });
    expect(repository.find).toHaveBeenNthCalledWith(2, expect.objectContaining({ relations: { items: true } }));
    expect(page.nextAfterId).toBe('12');
    expect(page.items[0]).toMatchObject({
      orderCode: 'DH000001',
      status: ORDER_STATUS.DELIVERED,
      paymentMethod: PAYMENT_METHOD.COD,
      totalAmount: 230000,
      createdAt: '2026-11-30T20:00:00.000Z',
      items: [{ productCode: 'SP000001', quantity: 2, lineTotal: 200000 }],
    });
  });

  it('trang cuối (ít hơn limit) trả nextAfterId null; afterId sai dạng và limit quá lớn bị chặn', async () => {
    const { repository, service } = setup();
    repository.find.mockResolvedValueOnce([{ id: '1' }]).mockResolvedValueOnce([order('1', 'DH000001')]);

    const page = await service.getSyncPage({ afterId: "1' OR 1=1", limit: 100000 });

    expect(repository.find).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ where: { orderStatus: In(VISIBLE_ORDER_STATUSES) }, take: 500 }),
    );
    expect(page.nextAfterId).toBeNull();
  });

  it('hết đơn: trang rỗng, không nạp gì thêm', async () => {
    const { repository, service } = setup();
    repository.find.mockResolvedValueOnce([]);
    await expect(service.getSyncPage({})).resolves.toEqual({ items: [], nextAfterId: null });
    expect(repository.find).toHaveBeenCalledTimes(1);
  });
});
