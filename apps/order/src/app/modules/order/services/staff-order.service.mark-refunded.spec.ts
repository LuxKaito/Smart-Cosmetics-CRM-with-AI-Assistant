import { HttpStatus } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { PAYMENT_RECORD_STATUS } from '../../payment/entities/payment.entity';
import { StaffOrderService } from './staff-order.service';

// @nestjs/typeorm và @nestjs/schedule là ESM, jest không nạp được; mọi phụ thuộc được truyền tay vào constructor nên chỉ
// cần decorator rỗng.
jest.mock('@nestjs/typeorm', () => ({
  InjectDataSource: () => () => undefined,
  InjectRepository: () => () => undefined,
}));
jest.mock('@nestjs/schedule', () => ({ Interval: () => () => undefined, Cron: () => () => undefined }));

const errorOf = (caught: unknown) => (caught as RpcException).getError() as { code: string; statusCode: number };

const orderOf = (overrides: Record<string, unknown> = {}) => ({
  id: '9',
  orderCode: 'DH001430',
  customerCode: 'KH0401',
  customerName: 'Trần Thị Ánh Nguyệt',
  customerEmail: 'nguyet@example.com',
  orderStatus: ORDER_STATUS.CANCELLED,
  paymentMethod: PAYMENT_METHOD.SEPAY,
  paymentStatus: PAYMENT_STATUS.PAID,
  refundRequired: true,
  refundedAt: null,
  refundedBy: null,
  refundReference: null,
  refundNote: null,
  items: [],
  statusHistory: [],
  subtotal: 250_000,
  itemDiscount: 0,
  voucherDiscount: 0,
  shippingFee: 0,
  totalAmount: 250_000,
  shipFullName: 'Nguyệt',
  shipPhone: '0901234567',
  shipProvince: 'Hồ Chí Minh',
  shipDistrict: 'Quận 1',
  shipWard: 'Bến Nghé',
  shipAddressLine: '12 Lê Lợi',
  cancelReason: 'Khách đổi ý',
  createdAt: new Date('2026-11-20T03:00:00.000Z'),
  updatedAt: new Date('2026-11-20T03:00:00.000Z'),
  ...overrides,
});

const payment = {
  id: 'p1',
  orderId: '9',
  method: PAYMENT_METHOD.SEPAY,
  status: PAYMENT_RECORD_STATUS.PAID,
  amount: 250_000,
  paidAmount: 250_000,
  transferContent: 'LB001430',
  dueAt: null,
};

const setup = (locked: Record<string, unknown> = {}) => {
  const manager = { update: jest.fn().mockResolvedValue(undefined) };
  const dataSource = {
    createQueryRunner: () => ({
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn().mockResolvedValue(undefined),
      release: jest.fn(),
      manager,
    }),
  };
  const refunded = orderOf({
    refundRequired: false,
    refundedAt: new Date('2026-11-29T03:00:00.000Z'),
    refundedBy: 'staff@luxberry.test',
    refundReference: 'FT26333123456',
    refundNote: 'Hoàn qua MB',
  });
  const orderRepository = {
    lockByCode: jest.fn().mockResolvedValue(orderOf(locked)),
    findById: jest.fn().mockResolvedValue(refunded),
    findByCode: jest.fn().mockResolvedValue(refunded),
    addHistory: jest.fn().mockResolvedValue(undefined),
  };
  const paymentRepository = {
    lockByOrderId: jest.fn().mockResolvedValue(payment),
    findByOrderId: jest.fn().mockResolvedValue(payment),
  };
  const bankTransferRepository = {
    hasPendingExcess: jest.fn().mockResolvedValue(false),
    resolveRefundedAtOrder: jest.fn().mockResolvedValue(undefined),
    findByPaymentId: jest.fn().mockResolvedValue([]),
  };
  const eventPublisher = { publish: jest.fn() };
  const service = new StaffOrderService(
    dataSource as never,
    {} as never,
    {} as never,
    {} as never,
    orderRepository as never,
    paymentRepository as never,
    bankTransferRepository as never,
    {} as never,
    eventPublisher as never,
  );
  return { service, manager, orderRepository, bankTransferRepository, eventPublisher };
};

const request = {
  orderCode: 'DH001430',
  staffId: '7',
  staffEmail: 'staff@luxberry.test',
  bankReference: ' FT26333123456 ',
  note: 'Hoàn qua MB',
};

describe('StaffOrderService.markRefunded ("Đã hoàn tiền")', () => {
  it('đơn cần hoàn: lưu mã tham chiếu, email nhân viên, tắt cờ, ghi lịch sử giữ nguyên trạng thái, phát sự kiện', async () => {
    const { service, manager, orderRepository, bankTransferRepository, eventPublisher } = setup();

    const result = await service.markRefunded(request);

    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: '9' },
      {
        refundRequired: false,
        refundedAt: expect.any(Date),
        refundedBy: 'staff@luxberry.test',
        refundReference: 'FT26333123456',
        refundNote: 'Hoàn qua MB',
        updatedAt: expect.any(Date),
      },
    );
    const written = manager.update.mock.calls[0][2] as { refundedAt: Date; updatedAt: Date };
    expect(written.updatedAt).toBe(written.refundedAt);
    expect(bankTransferRepository.resolveRefundedAtOrder).toHaveBeenCalledWith(
      'p1',
      { resolvedBy: '7', resolvedNote: 'Đã hoàn tiền: FT26333123456', resolvedAt: expect.any(Date) },
      expect.anything(),
    );
    expect(orderRepository.addHistory).toHaveBeenCalledWith(
      '9',
      ORDER_STATUS.CANCELLED,
      '7',
      'Đã hoàn tiền: FT26333123456',
      expect.anything(),
    );
    expect(eventPublisher.publish).toHaveBeenCalledWith(KAFKA_TOPIC.ORDER_STATUS_CHANGED, expect.anything(), {
      reason: 'Khách đổi ý',
    });
    expect(result.order).toMatchObject({
      refundRequired: false,
      refundedBy: 'staff@luxberry.test',
      refundReference: 'FT26333123456',
      refundNote: 'Hoàn qua MB',
      refundedAt: '2026-11-29T03:00:00.000Z',
      payment: { transferContent: 'LB001430', paidAmount: 250_000, remaining: 0, transfers: [] },
    });
  });

  it('gọi lặp khi đã hoàn: 409 ORDER_ALREADY_REFUNDED, không ghi gì', async () => {
    const { service, manager } = setup({ refundRequired: false, refundedAt: new Date('2026-11-29T03:00:00.000Z') });

    const error = await service.markRefunded(request).catch((caught: unknown) => caught);
    expect(errorOf(error)).toMatchObject({ code: 'ORDER_ALREADY_REFUNDED', statusCode: HttpStatus.CONFLICT });
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('đơn không cần hoàn: 409 ORDER_REFUND_NOT_REQUIRED', async () => {
    const { service, manager } = setup({ refundRequired: false, orderStatus: ORDER_STATUS.DELIVERED });

    const error = await service.markRefunded(request).catch((caught: unknown) => caught);
    expect(errorOf(error)).toMatchObject({ code: 'ORDER_REFUND_NOT_REQUIRED', statusCode: HttpStatus.CONFLICT });
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('mã tham chiếu quá ngắn: 400, không khoá đơn', async () => {
    const { service, orderRepository } = setup();

    const error = await service.markRefunded({ ...request, bankReference: 'FT' }).catch((caught: unknown) => caught);
    expect(errorOf(error)).toMatchObject({ code: 'VALIDATION_ERROR', statusCode: HttpStatus.BAD_REQUEST });
    expect(orderRepository.lockByCode).not.toHaveBeenCalled();
  });
});
