import { RpcException } from '@nestjs/microservices';
import { PAYMENT_METHOD } from '@common/constants/enum/order.enum';
import { OrderCreateTcpRequest } from '@common/interfaces/tcp/order';
import { OrderService } from './order.service';

// Các phụ thuộc kéo theo @nestjs/typeorm, @nestjs/schedule (ESM, jest không nạp được); ở đây chỉ cần lớp rỗng vì
// mọi phụ thuộc đều được truyền tay vào constructor.
jest.mock('@common/saga-orchestration/saga-orchestrator', () => ({ SagaOrchestrator: class {} }));
jest.mock('../../checkout/services/checkout.service', () => ({ CheckoutService: class {} }));
jest.mock('../../payment/repositories/bank-transfer.repository', () => ({ BankTransferRepository: class {} }));
jest.mock('../../payment/repositories/payment.repository', () => ({ PaymentRepository: class {} }));
jest.mock('../../saga/services/saga-recovery.service', () => ({ SagaRecoveryService: class {} }));
jest.mock('../repositories/order.repository', () => ({ OrderRepository: class {} }));
jest.mock('../sagas/order-place.saga', () => ({ OrderPlaceSaga: class {} }));
jest.mock('./order-cancel.service', () => ({ OrderCancelService: class {} }));
jest.mock('./order-event.publisher', () => ({ OrderEventPublisher: class {} }));

const request = (paymentMethod: PAYMENT_METHOD): OrderCreateTcpRequest =>
  ({
    customerCode: 'KH0412',
    customerName: 'Nguyễn Thị A',
    customerEmail: 'a@example.test',
    shippingAddress: { province: 'Hà Nội' },
    paymentMethod,
  }) as unknown as OrderCreateTcpRequest;

const setup = (paymentMethods: PAYMENT_METHOD[]) => {
  const orchestrator = { execute: jest.fn() };
  const checkoutService = { calculate: jest.fn().mockResolvedValue({ paymentMethods }) };
  const service = new OrderService(
    orchestrator as never,
    { definition: jest.fn() } as never,
    { register: jest.fn() } as never,
    checkoutService as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, orchestrator, checkoutService };
};

describe('OrderService.create: phương thức thanh toán theo Cài đặt', () => {
  it('phương thức đã tắt trong Cài đặt: 400 PAYMENT_METHOD_DISABLED, không chạy saga đặt hàng', async () => {
    const { service, orchestrator } = setup([PAYMENT_METHOD.COD]);

    const error = await service.create(request(PAYMENT_METHOD.SEPAY)).catch((caught: RpcException) => caught);

    expect(error).toBeInstanceOf(RpcException);
    expect((error as RpcException).getError()).toMatchObject({
      code: 'PAYMENT_METHOD_DISABLED',
      statusCode: 400,
      details: { paymentMethod: 'SEPAY', availablePaymentMethods: ['COD'] },
    });
    expect(orchestrator.execute).not.toHaveBeenCalled();
  });

  it('phương thức ngoài COD / SEPAY vẫn là UNSUPPORTED_PAYMENT_METHOD, không cần đọc cài đặt', async () => {
    const { service, checkoutService } = setup([PAYMENT_METHOD.COD]);

    const error = await service.create(request(PAYMENT_METHOD.MOMO)).catch((caught: RpcException) => caught);

    expect((error as RpcException).getError()).toMatchObject({ code: 'UNSUPPORTED_PAYMENT_METHOD', statusCode: 400 });
    expect(checkoutService.calculate).not.toHaveBeenCalled();
  });
});
