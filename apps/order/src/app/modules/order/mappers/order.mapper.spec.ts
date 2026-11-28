import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { Order } from '../entities/order.entity';
import { toOrderEvent } from './order.mapper';

const orderOf = (overrides: Partial<Order> = {}): Order =>
  ({
    orderCode: 'DH001430',
    customerCode: 'KH0401',
    customerName: 'Trần Thị Ánh Nguyệt',
    customerEmail: 'nguyet@example.com',
    orderStatus: ORDER_STATUS.CANCELLED,
    paymentMethod: PAYMENT_METHOD.SEPAY,
    paymentStatus: PAYMENT_STATUS.CANCELLED,
    refundRequired: true,
    items: [
      {
        productCode: 'SP000001',
        nameSnapshot: 'Phấn Bắt Sáng',
        quantity: 2,
        unitPrice: 245000,
        lineTotal: 490000,
      },
    ],
    subtotal: 490000,
    itemDiscount: 10000,
    voucherDiscount: 20000,
    shippingFee: 30000,
    totalAmount: 490000,
    voucherCode: 'CHAO20',
    shipAddressLine: '12 Lê Lợi',
    shipWard: 'Bến Nghé',
    shipDistrict: 'Quận 1',
    shipProvince: 'Hồ Chí Minh',
    createdAt: new Date('2026-11-26T17:30:00.000Z'),
    ...overrides,
  }) as unknown as Order;

describe('toOrderEvent', () => {
  it('mang trạng thái thanh toán và cờ hoàn tiền của đơn (ai-bridge ghi sang chatbot)', () => {
    const event = toOrderEvent(orderOf());
    expect(event).toMatchObject({
      orderCode: 'DH001430',
      status: ORDER_STATUS.CANCELLED,
      paymentStatus: PAYMENT_STATUS.CANCELLED,
      refundRequired: true,
      discount: 30000,
      shippingAddress: '12 Lê Lợi, Bến Nghé, Quận 1, Hồ Chí Minh',
    });
    expect(event.items).toEqual([
      { productCode: 'SP000001', name: 'Phấn Bắt Sáng', quantity: 2, unitPrice: 245000, lineTotal: 490000 },
    ]);
  });

  it('đơn không phải hoàn tiền (hoặc cột chưa có giá trị) thì refundRequired = false', () => {
    expect(toOrderEvent(orderOf({ refundRequired: false })).refundRequired).toBe(false);
    expect(toOrderEvent(orderOf({ refundRequired: undefined })).refundRequired).toBe(false);
  });
});
