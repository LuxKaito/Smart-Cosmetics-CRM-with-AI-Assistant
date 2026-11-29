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

describe('OrderService.create: dòng flash sale', () => {
  it('saga mang flashSaleItemId của dòng hưởng giá flash sang bước giữ hàng; dòng giá thường không có khoá này', async () => {
    const { service, orchestrator, checkoutService } = setup([PAYMENT_METHOD.COD]);
    checkoutService.calculate.mockResolvedValue({
      paymentMethods: [PAYMENT_METHOD.COD],
      cart: { id: '7' },
      priced: {
        items: [
          { productId: 'SP000001', quantity: 2, flashSaleItemId: '12' },
          { productId: 'SP000002', quantity: 1 },
        ],
      },
    });
    const failure = new RpcException({ code: 'FLASH_SALE_UNAVAILABLE', statusCode: 409 });
    orchestrator.execute.mockResolvedValue({ status: 'COMPENSATED', error: failure });

    const error = await service.create(request(PAYMENT_METHOD.COD)).catch((caught: RpcException) => caught);

    expect(orchestrator.execute.mock.calls[0][1].items).toEqual([
      { productCode: 'SP000001', quantity: 2, flashSaleItemId: '12' },
      { productCode: 'SP000002', quantity: 1 },
    ]);
    // Hết suất lúc giữ hàng: lỗi của catalog trả nguyên cho khách (saga đã hoàn tác).
    expect(error).toBe(failure);
  });
});

describe('OrderService.create: giá đổi giữa lúc xem tóm tắt và lúc đặt (expectedTotal)', () => {
  const calculation = {
    paymentMethods: [PAYMENT_METHOD.COD],
    cart: { id: '7' },
    priced: { items: [{ productId: 'SP002126', variantId: '15132', quantity: 1 }] },
    total: 384_000,
  };
  const withTotal = (expectedTotal?: number) =>
    ({
      ...request(PAYMENT_METHOD.COD),
      ...(expectedTotal === undefined ? {} : { expectedTotal }),
    }) as OrderCreateTcpRequest;

  it('tổng tính lại khác tổng khách đã thấy: 409 PRICE_CHANGED kèm tóm tắt mới, không giữ hàng, không tạo đơn', async () => {
    const { service, orchestrator, checkoutService } = setup([PAYMENT_METHOD.COD]);
    checkoutService.calculate.mockResolvedValue(calculation);
    const summary = { cartId: '7', total: 384_000, items: [] };
    (checkoutService as unknown as { toSummary: jest.Mock }).toSummary = jest.fn().mockReturnValue(summary);

    const error = await service.create(withTotal(354_000)).catch((caught: RpcException) => caught);

    expect((error as RpcException).getError()).toMatchObject({
      code: 'PRICE_CHANGED',
      statusCode: 409,
      details: { expectedTotal: 354_000, total: 384_000, summary },
    });
    expect(orchestrator.execute).not.toHaveBeenCalled();
  });

  it('tổng khớp, hoặc client cũ không gửi expectedTotal: đặt hàng như thường', async () => {
    for (const expectedTotal of [384_000, undefined]) {
      const { service, orchestrator, checkoutService } = setup([PAYMENT_METHOD.COD]);
      checkoutService.calculate.mockResolvedValue(calculation);
      const failure = new RpcException({ code: 'OUT_OF_STOCK', statusCode: 400 });
      orchestrator.execute.mockResolvedValue({ status: 'COMPENSATED', error: failure });

      await expect(service.create(withTotal(expectedTotal))).rejects.toBe(failure);
      expect(orchestrator.execute).toHaveBeenCalledTimes(1);
    }
  });
});
