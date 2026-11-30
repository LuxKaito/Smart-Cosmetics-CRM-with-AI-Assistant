import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { Order } from '../entities/order.entity';
import { toInvoiceRequest, toOrderDto, toOrderEvent } from './order.mapper';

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

describe('biến thể trên đơn', () => {
  const withVariant = orderOf({
    items: [
      {
        productCode: 'SP002126',
        variantId: '15132',
        variantTitle: '50ml',
        variantLabel: 'Dung tích',
        nameSnapshot: 'Sữa chống nắng bí đao',
        imageSnapshot: null,
        quantity: 1,
        unitPrice: 354000,
        originalUnitPrice: 395000,
        lineTotal: 354000,
        flashSaleItemId: null,
      },
    ],
    updatedAt: new Date('2026-11-26T17:30:00.000Z'),
  } as never);

  it('đơn (khách, nhân viên) mang variant_id, variant_title của dòng', () => {
    expect(toOrderDto(withVariant).items[0]).toMatchObject({
      productId: 'SP002126',
      variant_id: '15132',
      variant_title: '50ml',
      variant_label: 'Dung tích',
      priceSnapshot: 354000,
    });
  });

  it('đơn cũ (trước khi có biến thể) vẫn map được: variant_id, variant_title, variant_label = null', () => {
    const dto = toOrderDto(orderOf({ updatedAt: new Date() } as never));
    expect(dto.items[0]).toMatchObject({
      productId: 'SP000001',
      variant_id: null,
      variant_title: null,
      variant_label: null,
    });
  });

  it('sự kiện đơn và hoá đơn PDF mang tên biến thể và nhãn phân loại lúc đặt', () => {
    expect(toOrderEvent(withVariant).items[0]).toMatchObject({
      variantId: '15132',
      variantTitle: '50ml',
      variantLabel: 'Dung tích',
    });
    const shop = { name: 'Shop', address: 'A', hotline: '1', email: 'a@b.c', websiteUrl: 'https://x' };
    expect(toInvoiceRequest(withVariant, shop as never).items[0]).toMatchObject({
      variantTitle: '50ml',
      variantLabel: 'Dung tích',
    });
  });
});
