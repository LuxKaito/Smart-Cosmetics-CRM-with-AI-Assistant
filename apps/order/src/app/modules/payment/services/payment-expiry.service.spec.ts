import { PAYMENT_EXPIRED_CANCEL_REASON, PaymentExpiryService } from './payment-expiry.service';

// @nestjs/typeorm và @nestjs/schedule là ESM, jest không nạp được; mọi phụ thuộc được truyền tay vào constructor nên chỉ
// cần decorator rỗng.
jest.mock('@nestjs/typeorm', () => ({
  InjectDataSource: () => () => undefined,
  InjectRepository: () => () => undefined,
}));
jest.mock('@nestjs/schedule', () => ({ Interval: () => () => undefined, Cron: () => () => undefined }));

describe('PaymentExpiryService.cancelExpired', () => {
  const setup = (expired: unknown[]) => {
    const paymentRepository = { findExpired: jest.fn().mockResolvedValue(expired) };
    const cancelService = { cancel: jest.fn().mockResolvedValue({}) };
    const service = new PaymentExpiryService(paymentRepository as never, cancelService as never);
    return { service, cancelService };
  };

  it('huỷ theo mã đơn của đơn đã nạp kèm', async () => {
    const { service, cancelService } = setup([{ transferContent: 'LB001430', order: { orderCode: 'DH001430' } }]);
    await expect(service.cancelExpired()).resolves.toBe(1);
    expect(cancelService.cancel).toHaveBeenCalledWith({
      orderCode: 'DH001430',
      actor: 'SYSTEM',
      actorId: 'SYSTEM',
      reason: PAYMENT_EXPIRED_CANCEL_REASON,
      cause: 'EXPIRED',
    });
  });

  it('đơn chưa nạp kèm: đổi mã thanh toán LB… về mã đơn DH…, không dùng LB làm mã đơn', async () => {
    const { service, cancelService } = setup([{ transferContent: 'LB001431', order: undefined }]);
    await service.cancelExpired();
    expect(cancelService.cancel).toHaveBeenCalledWith(expect.objectContaining({ orderCode: 'DH001431' }));
  });
});
