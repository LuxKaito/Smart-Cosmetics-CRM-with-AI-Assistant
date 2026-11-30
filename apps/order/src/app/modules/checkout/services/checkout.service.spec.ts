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
      variantId: null,
      variantTitle: null,
      variantLabel: null,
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

describe('CheckoutService.calculate theo biến thể', () => {
  const flash50 = {
    itemId: '30',
    flashPrice: 300_000,
    remaining: 5,
    perOrderLimit: 2,
    endsAt: new Date(Date.now() + HOUR).toISOString(),
  };
  // SP002126: 15ml (15131, mặc định) 170.000đ còn 4; 50ml (15132) 354.000đ còn 68.
  const cocoon = (withFlash = false): ProductSnapshotTcpResponse => ({
    code: 'SP002126',
    name: 'Sữa chống nắng bí đao',
    brand: 'Cocoon',
    imageUrl: 'p.jpg',
    salePrice: 170_000,
    originalPrice: 210_000,
    stockQuantity: 72,
    isActive: true,
    variantLabel: 'Dung tích',
    flashSale: null,
    defaultVariantId: '15131',
    variants: [
      {
        variantId: '15131',
        title: '15ml',
        sku: null,
        salePrice: 170_000,
        originalPrice: 210_000,
        stockQuantity: 4,
        imageUrl: null,
        flashSale: null,
      },
      {
        variantId: '15132',
        title: '50ml',
        sku: null,
        salePrice: 354_000,
        originalPrice: 395_000,
        stockQuantity: 68,
        imageUrl: 'v50.jpg',
        flashSale: withFlash ? flash50 : null,
      },
    ],
  });
  const withCart = (lines: { variantId: string | null; quantity: number }[], snapshot = cocoon()) => {
    const context = setup(1, snapshot);
    const cartService = {
      findCustomerCart: jest.fn().mockResolvedValue({
        id: '7',
        items: lines.map((line) => ({
          productCode: 'SP002126',
          variantId: line.variantId,
          quantity: line.quantity,
          priceSnapshot: 170_000,
          nameSnapshot: 'Sữa chống nắng',
        })),
      }),
    };
    const catalogGateway = { getProducts: jest.fn().mockResolvedValue(new Map([['SP002126', snapshot]])) };
    return new CheckoutService(
      cartService as never,
      catalogGateway as never,
      (context.service as unknown as { settingsGateway: never }).settingsGateway,
      context.voucherService as never,
    );
  };

  it('dòng mang nhãn phân loại của sản phẩm (chụp vào đơn), tóm tắt trả variant_label', async () => {
    const service = withCart([{ variantId: '15132', quantity: 1 }]);

    const result = await service.calculate('KH0001', {});

    expect(result.priced.items[0]).toMatchObject({ variantTitle: '50ml', variantLabel: 'Dung tích' });
    const summary = toSummaryItem(result.priced.items[0]);
    expect(summary).toMatchObject({ variant_title: '50ml', variant_label: 'Dung tích' });
    expect(summary).not.toHaveProperty('variantLabel');
  });

  it('sản phẩm chưa chọn nhãn (catalog cũ không gửi variantLabel): null', async () => {
    const legacy = cocoon();
    delete legacy.variantLabel;
    const service = withCart([{ variantId: '15132', quantity: 1 }], legacy);

    const result = await service.calculate('KH0001', {});

    expect(result.priced.items[0].variantLabel).toBeNull();
  });

  it('dòng 50ml tính đúng giá 50ml, mang variantId và tên biến thể; dòng cũ không có biến thể = 15ml', async () => {
    const service = withCart([
      { variantId: '15132', quantity: 1 },
      { variantId: null, quantity: 2 },
    ]);

    const result = await service.calculate('KH0001', {});

    expect(
      result.priced.items.map((line) => [
        line.variantId,
        line.variantTitle,
        line.unitPrice,
        line.originalUnitPrice,
        line.image,
      ]),
    ).toEqual([
      ['15132', '50ml', 354_000, 395_000, 'v50.jpg'],
      ['15131', '15ml', 170_000, 210_000, 'p.jpg'],
    ]);
    expect(result.priced.merchandiseTotal).toBe(354_000 + 2 * 170_000);
    const summary = toSummaryItem(result.priced.items[0]);
    expect(summary).toMatchObject({ variant_id: '15132', variant_title: '50ml' });
    expect(summary).not.toHaveProperty('variantId');
  });

  it('biến thể không đủ hàng: OUT_OF_STOCK kèm productId, variantId, available', async () => {
    const service = withCart([{ variantId: '15131', quantity: 5 }]);

    const error = await service.calculate('KH0001', {}).catch((caught: RpcException) => caught);

    expect((error as RpcException).getError()).toMatchObject({
      code: 'OUT_OF_STOCK',
      statusCode: 400,
      details: { productId: 'SP002126', variantId: '15131', available: 4 },
    });
  });

  it('dòng giỏ của biến thể vừa bị tắt "Đang bán": VARIANT_INVALID, không tính tiền', async () => {
    const snapshot = cocoon();
    const variants = snapshot.variants ?? [];
    const service = withCart([{ variantId: '15132', quantity: 1 }], {
      ...snapshot,
      variants: [variants[0], { ...variants[1], isSellable: false }],
    });

    const error = await service.calculate('KH0001', {}).catch((caught: RpcException) => caught);

    expect((error as RpcException).getError()).toMatchObject({
      code: 'VARIANT_INVALID',
      details: { variantId: '15132' },
    });
  });

  it('biến thể đã bị xoá khỏi catalog: VARIANT_INVALID', async () => {
    const service = withCart([{ variantId: '999', quantity: 1 }]);

    const error = await service.calculate('KH0001', {}).catch((caught: RpcException) => caught);

    expect((error as RpcException).getError()).toMatchObject({
      code: 'VARIANT_INVALID',
      details: { variantId: '999' },
    });
  });

  it('flash gắn 50ml: chỉ dòng 50ml hưởng giá flash; mua 15ml là giá thường, không mang khoá flash', async () => {
    const service = withCart(
      [
        { variantId: '15132', quantity: 1 },
        { variantId: '15131', quantity: 1 },
      ],
      cocoon(true),
    );

    const result = await service.calculate('KH0001', {});

    expect(result.priced.items.map((line) => [line.variantId, line.unitPrice, line.flashSaleItemId ?? null])).toEqual([
      ['15132', 300_000, '30'],
      ['15131', 170_000, null],
    ]);
  });
});
