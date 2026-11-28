import { HttpStatus } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { PAYMENT_RECORD_STATUS } from '../../payment/entities/payment.entity';
import { CancelRequest, OrderCancelSaga } from './order-cancel.saga';

// @nestjs/typeorm và @nestjs/schedule là ESM, jest không nạp được; mọi phụ thuộc được truyền tay vào constructor nên chỉ
// cần decorator rỗng.
jest.mock('@nestjs/typeorm', () => ({
  InjectDataSource: () => () => undefined,
  InjectRepository: () => () => undefined,
}));
jest.mock('@nestjs/schedule', () => ({ Interval: () => () => undefined, Cron: () => () => undefined }));

const errorOf = (caught: unknown) => (caught as RpcException).getError() as { code: string; statusCode: number };

/** Chạy riêng bước 1 (CANCEL_ORDER) của saga huỷ với đơn và thanh toán đọc được SAU khi khoá. */
const runCancelStep = async (request: CancelRequest, payment: Record<string, unknown>) => {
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
  const orderRepository = {
    lockByCode: jest.fn().mockResolvedValue({
      id: '9',
      orderCode: 'DH001430',
      customerCode: 'KH0401',
      orderStatus: ORDER_STATUS.PENDING_PAYMENT,
      paymentMethod: PAYMENT_METHOD.SEPAY,
      paymentStatus: PAYMENT_STATUS.PENDING,
    }),
    addHistory: jest.fn().mockResolvedValue(undefined),
  };
  const paymentRepository = {
    lockByOrderId: jest.fn().mockResolvedValue({ id: 'p1', dueAt: null, ...payment }),
    update: jest.fn().mockResolvedValue(undefined),
  };
  const voucherRepository = { releaseRedemption: jest.fn().mockResolvedValue(undefined) };
  const saga = new OrderCancelSaga(
    dataSource as never,
    orderRepository as never,
    paymentRepository as never,
    voucherRepository as never,
    {} as never,
  );
  const handle = { commit: jest.fn().mockResolvedValue(undefined) };
  const outcome = await saga
    .definition(request)
    .steps[0].execute({ orderCode: request.orderCode }, handle as never)
    .then(() => null)
    .catch((caught: unknown) => caught);
  return { outcome, manager, handle };
};

const customerCancel: CancelRequest = {
  orderCode: 'DH001430',
  actor: 'CUSTOMER',
  actorId: 'KH0401',
  ownerCustomerCode: 'KH0401',
  reason: 'Khách huỷ thanh toán chuyển khoản',
  cause: 'CANCELLED',
  requireNothingPaid: true,
};

describe('OrderCancelSaga: "Huỷ thanh toán" kiểm "chưa nhận đồng nào" sau khi khoá', () => {
  it('chưa nhận đồng nào: huỷ đơn', async () => {
    const { outcome, handle } = await runCancelStep(customerCancel, {
      status: PAYMENT_RECORD_STATUS.PENDING,
      paidAmount: 0,
    });
    expect(outcome).toBeNull();
    expect(handle.commit).toHaveBeenCalled();
  });

  it('tiền vừa về trước khi có khoá: 409 PAYMENT_CANNOT_BE_CANCELLED, không đổi gì', async () => {
    const { outcome, manager } = await runCancelStep(customerCancel, {
      status: PAYMENT_RECORD_STATUS.PENDING,
      paidAmount: 50_000,
    });
    expect(errorOf(outcome)).toMatchObject({ code: 'PAYMENT_CANNOT_BE_CANCELLED', statusCode: HttpStatus.CONFLICT });
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('khách tự huỷ ở trang đơn hàng (không có cờ): giữ quy tắc cũ, đơn chuyển thiếu vẫn huỷ được', async () => {
    const { outcome } = await runCancelStep(
      { ...customerCancel, requireNothingPaid: undefined },
      { status: PAYMENT_RECORD_STATUS.PENDING, paidAmount: 50_000 },
    );
    expect(outcome).toBeNull();
  });
});
