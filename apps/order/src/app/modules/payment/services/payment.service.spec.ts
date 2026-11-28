import { HttpStatus } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { SepayWebhookDto } from '@common/interfaces/gateway/payment/payment.dto';
import { rpcError } from '@common/utils/rpc.util';
import { PAYMENT_RECORD_STATUS } from '../entities/payment.entity';
import { PAYMENT_CANCELLED_BY_CUSTOMER_REASON, PaymentService } from './payment.service';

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
  orderStatus: ORDER_STATUS.PENDING_PAYMENT,
  paymentMethod: PAYMENT_METHOD.SEPAY,
  paymentStatus: PAYMENT_STATUS.PENDING,
  refundRequired: false,
  paidAt: null,
  ...overrides,
});

const paymentOf = (overrides: Record<string, unknown> = {}) => ({
  id: 'p1',
  orderId: '9',
  method: PAYMENT_METHOD.SEPAY,
  status: PAYMENT_RECORD_STATUS.PENDING,
  amount: 250_000,
  paidAmount: 0,
  transferContent: 'LB001430',
  dueAt: new Date('2026-11-29T03:15:00.000Z'),
  paidAt: null,
  ...overrides,
});

const transferRow = (overrides: Record<string, unknown> = {}) => ({
  id: '5',
  sepayId: '92704',
  gateway: 'MBBank',
  accountNumber: '0000000000',
  content: 'chuyen tien',
  code: null,
  transferType: 'in',
  transferAmount: 250_000,
  referenceCode: 'FT26333000001',
  transactionDate: new Date('2026-11-29T03:00:00.000Z'),
  status: 'UNMATCHED',
  issue: 'NO_ORDER_CODE',
  excessAmount: 0,
  resolvedBy: null,
  resolvedNote: null,
  resolvedAt: null,
  createdAt: new Date('2026-11-29T03:00:01.000Z'),
  payment: null,
  ...overrides,
});

const setup = () => {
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
  const paymentRepository = {
    findByOrderId: jest.fn().mockResolvedValue(paymentOf()),
    findByTransferContent: jest.fn().mockResolvedValue(paymentOf()),
    lockByOrderId: jest.fn().mockResolvedValue(paymentOf()),
    update: jest.fn().mockResolvedValue(undefined),
  };
  const bankTransferRepository = {
    insertIfNew: jest.fn().mockResolvedValue('5'),
    update: jest.fn().mockResolvedValue(undefined),
    lockById: jest.fn(),
    findWithOrder: jest.fn().mockResolvedValue(transferRow()),
    findByPaymentId: jest.fn().mockResolvedValue([]),
    clearUnderpaidIssues: jest.fn().mockResolvedValue(undefined),
    findPage: jest.fn(),
  };
  const orderRepository = {
    findByCode: jest.fn().mockResolvedValue(orderOf()),
    findById: jest.fn().mockResolvedValue(orderOf()),
    lockById: jest.fn().mockResolvedValue(orderOf()),
    addHistory: jest.fn().mockResolvedValue(undefined),
  };
  const sepayService = {
    account: { bankCode: 'MB', bankName: 'MBBank', accountNumber: '0000000000', accountName: 'LUXBERRY' },
    qrUrl: jest.fn().mockReturnValue('https://qr.example/LB001430'),
    isReceivingAccount: jest.fn().mockReturnValue(true),
  };
  const eventPublisher = { publish: jest.fn() };
  const cancelService = { cancel: jest.fn().mockResolvedValue(orderOf({ orderStatus: ORDER_STATUS.CANCELLED })) };
  const service = new PaymentService(
    dataSource as never,
    paymentRepository as never,
    bankTransferRepository as never,
    orderRepository as never,
    sepayService as never,
    eventPublisher as never,
    cancelService as never,
  );
  return {
    service,
    manager,
    paymentRepository,
    bankTransferRepository,
    orderRepository,
    sepayService,
    eventPublisher,
    cancelService,
  };
};

const webhook = (overrides: Partial<SepayWebhookDto> = {}): SepayWebhookDto => ({
  id: '92704',
  gateway: 'MBBank',
  transactionDate: '2026-11-29 10:00:00',
  accountNumber: '0000000000',
  content: 'LB001430 thanh toan don hang',
  transferType: 'in',
  transferAmount: 250_000,
  referenceCode: 'FT26333000001',
  ...overrides,
});

describe('PaymentService.transferReceived: khớp mã và tài khoản', () => {
  it('bản tin thiếu transferType: ghi là tiền vào và khớp đơn bình thường', async () => {
    const { service, bankTransferRepository } = setup();
    const result = await service.transferReceived({ transfer: webhook({ transferType: undefined }), raw: {} });

    expect(bankTransferRepository.insertIfNew.mock.calls[0][0]).toMatchObject({ transferType: 'in' });
    expect(result).toMatchObject({ duplicate: false, status: 'MATCHED', issue: null, orderCode: 'DH001430' });
  });

  it('số tham chiếu dán liền trước mã thanh toán: vẫn khớp', async () => {
    const { service, paymentRepository } = setup();
    const result = await service.transferReceived({
      transfer: webhook({ content: 'MBVCB.123456LB001430.CT tu 0123' }),
      raw: {},
    });

    expect(paymentRepository.findByTransferContent).toHaveBeenCalledWith('LB001430', expect.anything());
    expect(result.status).toBe('MATCHED');
  });

  it('chữ cái dính liền trước mã (XLB…): không coi là mã, khoản chưa khớp NO_ORDER_CODE', async () => {
    const { service, paymentRepository } = setup();
    const result = await service.transferReceived({ transfer: webhook({ content: 'XLB001430' }), raw: {} });

    expect(paymentRepository.findByTransferContent).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'UNMATCHED', issue: 'NO_ORDER_CODE', orderCode: null });
  });

  it('tiền vào tài khoản khác mà có mã: chưa khớp OTHER_ACCOUNT, không ghi tiền vào đơn', async () => {
    const { service, sepayService, paymentRepository, bankTransferRepository } = setup();
    sepayService.isReceivingAccount.mockReturnValue(false);
    const result = await service.transferReceived({ transfer: webhook({ accountNumber: '9999999999' }), raw: {} });

    expect(result).toMatchObject({ status: 'UNMATCHED', issue: 'OTHER_ACCOUNT' });
    expect(paymentRepository.update).not.toHaveBeenCalled();
    expect(bankTransferRepository.update).toHaveBeenCalledWith(
      '5',
      expect.objectContaining({ status: 'UNMATCHED', issue: 'OTHER_ACCOUNT', paymentId: null }),
      expect.anything(),
    );
  });

  it('số tiền 0: bỏ qua với lý do ZERO_AMOUNT', async () => {
    const { service, paymentRepository } = setup();
    const result = await service.transferReceived({ transfer: webhook({ transferAmount: 0 }), raw: {} });

    expect(result).toMatchObject({ status: 'IGNORED', issue: 'ZERO_AMOUNT' });
    expect(paymentRepository.update).not.toHaveBeenCalled();
  });

  it('đủ tiền: phát order-paid kèm mã thanh toán và mã tham chiếu ngân hàng', async () => {
    const { service, bankTransferRepository, eventPublisher } = setup();
    bankTransferRepository.findByPaymentId.mockResolvedValue([
      transferRow({ status: 'MATCHED', issue: null, referenceCode: 'FT26333000001' }),
    ]);
    await service.transferReceived({ transfer: webhook(), raw: {} });

    expect(eventPublisher.publish).toHaveBeenCalledWith(KAFKA_TOPIC.ORDER_PAID, expect.anything(), {
      paymentReceipt: { transferContent: 'LB001430', bankReferences: ['FT26333000001'] },
    });
  });

  it('chuyển thừa: đơn bật cờ cần hoàn tiền (hoàn phần thừa ở đơn)', async () => {
    const { service, manager } = setup();
    const result = await service.transferReceived({ transfer: webhook({ transferAmount: 300_000 }), raw: {} });

    expect(result).toMatchObject({ status: 'MATCHED', issue: 'OVERPAID' });
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: '9' },
      expect.objectContaining({ orderStatus: ORDER_STATUS.PENDING_CONFIRMATION, refundRequired: true }),
    );
  });
});

describe('PaymentService.resolve: thao tác đối soát', () => {
  const resolve = (service: PaymentService, action: 'MATCH' | 'IGNORE' | 'REFUNDED', orderCode?: string) =>
    service.resolve({ id: '5', action, orderCode, adminId: '7' }).catch((caught: unknown) => caught);

  it('khoản thừa tiền (MATCHED/OVERPAID) không bỏ qua được: 409 INVALID_TRANSFER_ACTION, khoản vẫn MATCHED', async () => {
    const { service, bankTransferRepository } = setup();
    bankTransferRepository.lockById.mockResolvedValue(transferRow({ status: 'MATCHED', issue: 'OVERPAID' }));

    const error = await resolve(service, 'IGNORE');
    expect(error).toBeInstanceOf(RpcException);
    expect(errorOf(error)).toMatchObject({ code: 'INVALID_TRANSFER_ACTION', statusCode: HttpStatus.CONFLICT });
    expect(bankTransferRepository.update).not.toHaveBeenCalled();
  });

  it('khoản thừa tiền cũng không đánh dấu hoàn trên khoản được (hoàn ở đơn)', async () => {
    const { service, bankTransferRepository } = setup();
    bankTransferRepository.lockById.mockResolvedValue(transferRow({ status: 'MATCHED', issue: 'OVERPAID' }));

    expect(errorOf(await resolve(service, 'REFUNDED')).code).toBe('INVALID_TRANSFER_ACTION');
  });

  it('khoản chưa khớp: gắn vào đơn bằng mã thanh toán LB…', async () => {
    const { service, bankTransferRepository, paymentRepository, eventPublisher } = setup();
    bankTransferRepository.lockById.mockResolvedValue(transferRow());
    bankTransferRepository.findWithOrder.mockResolvedValue(
      transferRow({
        status: 'MATCHED',
        issue: null,
        payment: { order: { orderCode: 'DH001430', orderStatus: ORDER_STATUS.PENDING_CONFIRMATION } },
      }),
    );

    const result = await service.resolve({ id: '5', action: 'MATCH', orderCode: 'LB001430', adminId: '7' });

    expect(paymentRepository.findByTransferContent).toHaveBeenCalledWith('LB001430', expect.anything());
    expect(bankTransferRepository.update).toHaveBeenCalledWith(
      '5',
      expect.objectContaining({ status: 'MATCHED', issue: null, paymentId: 'p1', resolvedBy: '7' }),
      expect.anything(),
    );
    expect(eventPublisher.publish).toHaveBeenCalledWith(KAFKA_TOPIC.ORDER_PAID, expect.anything(), expect.anything());
    expect(result.transfer).toMatchObject({ orderCode: 'DH001430', canResolve: false, actions: [] });
  });

  it('gắn tay mà thành chuyển thừa: khoản chưa coi là xong (resolvedAt trống), vẫn chờ hoàn phần thừa ở đơn', async () => {
    const { service, bankTransferRepository, manager } = setup();
    bankTransferRepository.lockById.mockResolvedValue(transferRow({ transferAmount: 300_000 }));
    bankTransferRepository.findWithOrder.mockResolvedValue(
      transferRow({
        transferAmount: 300_000,
        status: 'MATCHED',
        issue: 'OVERPAID',
        excessAmount: 50_000,
        resolvedBy: '7',
        resolvedAt: null,
        payment: {
          order: { orderCode: 'DH001430', orderStatus: ORDER_STATUS.PENDING_CONFIRMATION, refundRequired: true },
        },
      }),
    );

    const result = await service.resolve({ id: '5', action: 'MATCH', orderCode: 'DH001430', adminId: '7' });

    expect(bankTransferRepository.update).toHaveBeenCalledWith(
      '5',
      expect.objectContaining({ status: 'MATCHED', issue: 'OVERPAID', resolvedBy: '7', resolvedAt: null }),
      expect.anything(),
    );
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: '9' },
      expect.objectContaining({ refundRequired: true }),
    );
    expect(result.transfer).toMatchObject({
      issueLabel: 'Chuyển thừa, hoàn phần thừa ở đơn',
      refundAtOrder: true,
      canResolve: false,
    });
  });

  it('khoản chưa khớp: bỏ qua được', async () => {
    const { service, bankTransferRepository } = setup();
    bankTransferRepository.lockById.mockResolvedValue(transferRow());

    await service.resolve({ id: '5', action: 'IGNORE', adminId: '7' });
    expect(bankTransferRepository.update).toHaveBeenCalledWith(
      '5',
      expect.objectContaining({ status: 'IGNORED', resolvedBy: '7' }),
      expect.anything(),
    );
  });
});

describe('PaymentService.getUnmatched: khoản chuyển thiếu không còn kẹt ở "Cần xử lý"', () => {
  it('khoản thiếu của đơn còn chờ: nhãn "Chờ khách chuyển nốt", không có nút Xử lý', async () => {
    const { service, bankTransferRepository } = setup();
    bankTransferRepository.findPage.mockResolvedValue([
      [
        transferRow({
          status: 'MATCHED',
          issue: 'UNDERPAID',
          payment: {
            order: { orderCode: 'DH001430', orderStatus: ORDER_STATUS.PENDING_PAYMENT, refundRequired: false },
          },
        }),
        transferRow({
          id: '6',
          status: 'MATCHED',
          issue: 'UNDERPAID',
          payment: { order: { orderCode: 'DH001431', orderStatus: ORDER_STATUS.CANCELLED, refundRequired: true } },
        }),
      ],
      2,
    ]);

    const { items } = await service.getUnmatched({ status: 'MATCHED' });
    expect(items[0]).toMatchObject({
      issueLabel: 'Chờ khách chuyển nốt',
      canResolve: false,
      actions: [],
      refundAtOrder: false,
      orderStatus: ORDER_STATUS.PENDING_PAYMENT,
    });
    expect(items[1]).toMatchObject({
      issueLabel: 'Đơn đã huỷ, hoàn tiền ở đơn',
      canResolve: false,
      refundAtOrder: true,
      orderRefundRequired: true,
    });
  });
});

describe('PaymentService.cancelByCustomer: "Huỷ thanh toán" ở trang QR', () => {
  const request = { customerCode: 'KH0401', orderCode: 'DH001430' };

  it('chủ đơn, đơn SePay chưa nhận đồng nào: huỷ qua saga huỷ đơn (trả hàng) với điều kiện kiểm sau khoá', async () => {
    const { service, cancelService, orderRepository, paymentRepository } = setup();
    orderRepository.findByCode
      .mockResolvedValueOnce(orderOf())
      .mockResolvedValue(orderOf({ orderStatus: ORDER_STATUS.CANCELLED, paymentStatus: PAYMENT_STATUS.CANCELLED }));
    paymentRepository.findByOrderId
      .mockResolvedValueOnce(paymentOf())
      .mockResolvedValue(paymentOf({ status: PAYMENT_RECORD_STATUS.CANCELLED }));

    const info = await service.cancelByCustomer(request, 'proc-1');

    expect(cancelService.cancel).toHaveBeenCalledWith(
      {
        orderCode: 'DH001430',
        actor: 'CUSTOMER',
        actorId: 'KH0401',
        ownerCustomerCode: 'KH0401',
        reason: PAYMENT_CANCELLED_BY_CUSTOMER_REASON,
        cause: 'CANCELLED',
        requireNothingPaid: true,
      },
      'proc-1',
    );
    expect(info).toMatchObject({ orderCode: 'DH001430', orderStatus: ORDER_STATUS.CANCELLED, qrUrl: null });
  });

  it('không phải chủ đơn: 404 như thể không có đơn', async () => {
    const { service, cancelService } = setup();
    const error = await service
      .cancelByCustomer({ ...request, customerCode: 'KH9999' })
      .catch((caught: unknown) => caught);

    expect(errorOf(error)).toMatchObject({ code: 'ORDER_NOT_FOUND', statusCode: HttpStatus.NOT_FOUND });
    expect(cancelService.cancel).not.toHaveBeenCalled();
  });

  it('đã nhận một phần tiền: 409 PAYMENT_CANNOT_BE_CANCELLED, không huỷ', async () => {
    const { service, cancelService, paymentRepository } = setup();
    paymentRepository.findByOrderId.mockResolvedValue(paymentOf({ paidAmount: 100_000 }));
    const error = await service.cancelByCustomer(request).catch((caught: unknown) => caught);

    expect(errorOf(error)).toMatchObject({ code: 'PAYMENT_CANNOT_BE_CANCELLED', statusCode: HttpStatus.CONFLICT });
    expect(cancelService.cancel).not.toHaveBeenCalled();
  });

  it('gọi lặp khi đơn đã huỷ: trả thông tin, không lỗi, không chạy saga lần nữa', async () => {
    const { service, cancelService, orderRepository, paymentRepository } = setup();
    orderRepository.findByCode.mockResolvedValue(orderOf({ orderStatus: ORDER_STATUS.CANCELLED }));
    paymentRepository.findByOrderId.mockResolvedValue(paymentOf({ status: PAYMENT_RECORD_STATUS.CANCELLED }));

    await expect(service.cancelByCustomer(request)).resolves.toMatchObject({ orderStatus: ORDER_STATUS.CANCELLED });
    expect(cancelService.cancel).not.toHaveBeenCalled();
  });

  it('thua một yêu cầu huỷ khác cùng lúc: đơn đã huỷ thì coi như thành công', async () => {
    const { service, cancelService, orderRepository } = setup();
    orderRepository.findByCode
      .mockResolvedValueOnce(orderOf())
      .mockResolvedValue(orderOf({ orderStatus: ORDER_STATUS.CANCELLED }));
    cancelService.cancel.mockRejectedValue(rpcError('ORDER_CANNOT_BE_CANCELLED', HttpStatus.BAD_REQUEST));

    await expect(service.cancelByCustomer(request)).resolves.toMatchObject({ orderStatus: ORDER_STATUS.CANCELLED });
  });

  it('tiền vừa về trong lúc huỷ (saga từ chối sau khoá): trả lỗi của saga', async () => {
    const { service, cancelService } = setup();
    cancelService.cancel.mockRejectedValue(rpcError('PAYMENT_CANNOT_BE_CANCELLED', HttpStatus.CONFLICT));

    const error = await service.cancelByCustomer(request).catch((caught: unknown) => caught);
    expect(errorOf(error).code).toBe('PAYMENT_CANNOT_BE_CANCELLED');
  });
});
