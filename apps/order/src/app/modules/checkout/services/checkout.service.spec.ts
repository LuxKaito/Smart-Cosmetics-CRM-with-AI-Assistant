import { RpcException } from '@nestjs/microservices';
import { FlashSaleSnapshot, ProductSnapshotTcpResponse } from '@common/interfaces/tcp/contracts/catalog.contract';
import { CheckoutService, toSummaryItem } from './checkout.service';

// Các phụ thuộc kéo theo @nestjs/typeorm (ESM, jest không nạp được); mọi phụ thuộc đều được truyền tay vào constructor.
jest.mock('../../cart/services/cart.service', () => ({ CartService: class {} }));
jest.mock('../../integration/services/catalog.gateway', () => ({ CatalogGateway: class {} }));
jest.mock('../../integration/services/settings.gateway', () => ({ SettingsGateway: class {} }));
jest.mock('../../voucher/services/voucher.service', () => ({ VoucherService: class {} }));

const HOUR = 60 * 60 * 1000;

const product = (overrides: Partial<ProductSnapshotTcpResponse> = {}): ProductSnapshotTcpResponse => ({
  code: 'SP000001',
  name: 'Kem chống nắng',
  brand: null,
  imageUrl: null,
  salePrice: 159_000,
  originalPrice: null,
  stockQuantity: 50,
  isActive: true,
  flashSale: {
    itemId: '12',
    flashPrice: 99_000,
    remaining: 10,
    perOrderLimit: 2,
    endsAt: new Date(Date.now() + HOUR).toISOString(),
  },
  ...overrides,
});

const setup = (quantity: number, snapshot = product()) => {
  const cartService = {
    findCustomerCart: jest.fn().mockResolvedValue({
      id: '7',
      items: [{ productCode: 'SP000001', quantity, priceSnapshot: 159_000, nameSnapshot: 'Kem' }],
    }),
  };
  const catalogGateway = { getProducts: jest.fn().mockResolvedValue(new Map([['SP000001', snapshot]])) };
  const settingsGateway = {
    get: jest.fn().mockResolvedValue({
      shipping: {
        innerProvinces: [],
        innerDays: { min: 1, max: 2 },
        nationwideDays: { min: 3, max: 5 },
        innerHcmFee: 20_000,
        nationwideFee: 30_000,
        freeShippingThreshold: 500_000,
      },
      payment: { holdMinutes: 30, methods: {} },
    }),
  };
  const voucherService = { evaluateWallet: jest.fn().mockResolvedValue([]), pickFromWallet: jest.fn() };
  const service = new CheckoutService(
    cartService as never,
    catalogGateway as never,
    settingsGateway as never,
    voucherService as never,
  );
  return { service, voucherService };
};

describe('CheckoutService.calculate với flash sale', () => {
  it('dòng trong giới hạn: tính giá flash, mang khoá dòng flash, voucher xét trên tiền hàng sau giá flash', async () => {
    const { service, voucherService } = setup(2);

    const result = await service.calculate('KH0001', { province: 'Hà Nội' });

    expect(result.priced.items[0]).toMatchObject({ unitPrice: 99_000, lineTotal: 198_000, flashSaleItemId: '12' });
    expect(voucherService.evaluateWallet).toHaveBeenCalledWith('KH0001', 198_000);
  });

  it('số lượng vượt giới hạn mỗi đơn (quy tắc 4): FLASH_SALE_LIMIT_EXCEEDED 400 kèm mã SP và giới hạn', async () => {
    const { service } = setup(3);

    const error = await service.calculate('KH0001', {}).catch((caught: RpcException) => caught);

    expect((error as RpcException).getError()).toMatchObject({
      code: 'FLASH_SALE_LIMIT_EXCEEDED',
      statusCode: 400,
      details: { productCode: 'SP000001', limit: 2 },
    });
  });

  it('còn suất ít hơn số lượng: giá thường, không lỗi', async () => {
    const { service } = setup(
      2,
      product({ flashSale: { ...(product().flashSale as FlashSaleSnapshot), remaining: 1 } }),
    );

    const result = await service.calculate('KH0001', {});

    expect(result.priced.items[0]).toMatchObject({ unitPrice: 159_000 });
    expect(result.priced.items[0].flashSaleItemId).toBeUndefined();
  });

  it('tóm tắt thanh toán: gắn cờ flash_sale, không lộ khoá dòng flash', () => {
    const summary = toSummaryItem({
      productId: 'SP000001',
      name: 'Kem',
      image: null,
      quantity: 1,
      unitPrice: 99_000,
      originalUnitPrice: 159_000,
      lineTotal: 99_000,
      lineOriginalTotal: 159_000,
      lineDiscount: 60_000,
      priceSnapshot: 159_000,
      priceChanged: false,
      flashSaleItemId: '12',
    });

    expect(summary.flash_sale).toBe(true);
    expect(summary).not.toHaveProperty('flashSaleItemId');
  });
});
