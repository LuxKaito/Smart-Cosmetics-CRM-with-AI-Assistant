import { RpcException } from '@nestjs/microservices';
import {
  checkProducts,
  ExistingFlashItem,
  flashSaleCodePrefix,
  FlashSaleItemInput,
  flashSaleStatus,
  nextFlashSaleCode,
  normalizeItems,
  parseWindow,
  planItemChanges,
  resolveFlashVariant,
} from './flash-sale.util';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-11-29T08:00:00.000Z');
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

/** Mã lỗi và details của một lời gọi ném rpcError. */
const errorOf = (fn: () => unknown): { code: string; statusCode: number; details: unknown } => {
  try {
    fn();
  } catch (error) {
    if (error instanceof RpcException) return error.getError() as never;
    throw error;
  }
  throw new Error('Không ném lỗi');
};

describe('flashSaleStatus (quy tắc 1)', () => {
  const sale = (overrides = {}) => ({ isActive: true, startsAt: at(-HOUR), endsAt: at(HOUR), ...overrides });

  it('suy ra UPCOMING, ACTIVE, ENDED theo giờ; mốc bắt đầu tính là đang chạy, mốc kết thúc tính là đã kết thúc', () => {
    expect(flashSaleStatus(sale({ startsAt: at(1) }), NOW)).toBe('UPCOMING');
    expect(flashSaleStatus(sale({ startsAt: NOW }), NOW)).toBe('ACTIVE');
    expect(flashSaleStatus(sale({ endsAt: NOW }), NOW)).toBe('ENDED');
  });

  it('đợt đã dừng luôn là STOPPED, kể cả khi đã quá giờ hoặc chưa tới giờ', () => {
    expect(flashSaleStatus(sale({ isActive: false }), NOW)).toBe('STOPPED');
    expect(flashSaleStatus(sale({ isActive: false, endsAt: at(-1), startsAt: at(-2) }), NOW)).toBe('STOPPED');
  });
});

describe('parseWindow (quy tắc 1)', () => {
  it('nhận khung giờ hợp lệ, kể cả bắt đầu trong quá khứ khi chưa kết thúc', () => {
    expect(parseWindow(at(-HOUR).toISOString(), at(3 * DAY).toISOString(), NOW)).toEqual({
      startsAt: at(-HOUR),
      endsAt: at(3 * DAY),
    });
  });

  it.each([
    ['không đọc được ngày', 'abc', at(HOUR).toISOString(), 'INVALID_DATE'],
    ['bắt đầu không trước kết thúc', at(HOUR).toISOString(), at(HOUR).toISOString(), 'STARTS_AFTER_ENDS'],
    ['dài quá 7 ngày', at(0).toISOString(), at(7 * DAY + 1).toISOString(), 'TOO_LONG'],
    ['đã kết thúc', at(-2 * HOUR).toISOString(), at(-HOUR).toISOString(), 'ALREADY_ENDED'],
  ])('%s: FLASH_SALE_INVALID_WINDOW', (_label, startsAt, endsAt, reason) => {
    expect(errorOf(() => parseWindow(startsAt, endsAt, NOW))).toMatchObject({
      code: 'FLASH_SALE_INVALID_WINDOW',
      statusCode: 400,
      details: { reason },
    });
  });

  it('đúng 7 ngày vẫn hợp lệ', () => {
    expect(() => parseWindow(at(0).toISOString(), at(7 * DAY).toISOString(), NOW)).not.toThrow();
  });
});

describe('normalizeItems (quy tắc 2)', () => {
  const item = (overrides = {}) => ({ product_code: 'sp000001', flash_price: 99_000, quota: 100, ...overrides });

  it('viết hoa mã, giới hạn mỗi đơn mặc định 2 (không quá quota), thứ tự theo vị trí', () => {
    expect(normalizeItems([item(), item({ product_code: 'SP000002', quota: 1 })])).toEqual([
      { productCode: 'SP000001', flashPrice: 99_000, quota: 100, perOrderLimit: 2, sortOrder: 0 },
      { productCode: 'SP000002', flashPrice: 99_000, quota: 1, perOrderLimit: 1, sortOrder: 1 },
    ]);
  });

  it('một sản phẩm hai dòng: VALIDATION_ERROR', () => {
    expect(errorOf(() => normalizeItems([item(), item({ product_code: 'SP000001' })]))).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { productCode: 'SP000001' },
    });
  });

  it.each([
    ['quota 0', { quota: 0 }, 'VALIDATION_ERROR'],
    ['quota quá 10.000', { quota: 10_001 }, 'VALIDATION_ERROR'],
    ['giới hạn mỗi đơn lớn hơn quota', { quota: 5, per_order_limit: 6 }, 'VALIDATION_ERROR'],
    ['giới hạn mỗi đơn 0', { per_order_limit: 0 }, 'VALIDATION_ERROR'],
    ['giá flash 0', { flash_price: 0 }, 'FLASH_SALE_PRICE_INVALID'],
  ])('%s: lỗi %s', (_label, overrides, code) => {
    expect(errorOf(() => normalizeItems([item(overrides)])).code).toBe(code);
  });

  it('danh sách rỗng: VALIDATION_ERROR', () => {
    expect(errorOf(() => normalizeItems([])).code).toBe('VALIDATION_ERROR');
  });

  it('nhận variantId (hoặc variant_id) của biến thể được gắn suất; sai dạng thì VALIDATION_ERROR', () => {
    expect(normalizeItems([item({ variantId: '15132' }), item({ product_code: 'SP000002', variant_id: '7' })])).toEqual(
      [
        { productCode: 'SP000001', variantId: '15132', flashPrice: 99_000, quota: 100, perOrderLimit: 2, sortOrder: 0 },
        { productCode: 'SP000002', variantId: '7', flashPrice: 99_000, quota: 100, perOrderLimit: 2, sortOrder: 1 },
      ],
    );
    expect(errorOf(() => normalizeItems([item({ variantId: 'abc' })])).code).toBe('VALIDATION_ERROR');
  });
});

describe('checkProducts (quy tắc 2, 8)', () => {
  const input = (overrides: Partial<FlashSaleItemInput> = {}): FlashSaleItemInput => ({
    productCode: 'SP000001',
    flashPrice: 99_000,
    quota: 10,
    perOrderLimit: 2,
    sortOrder: 0,
    ...overrides,
  });
  const products = new Map([
    ['SP000001', { id: '1', code: 'SP000001', salePrice: 159_000, isActive: true, stockQuantity: 25 }],
    ['SP000002', { id: '2', code: 'SP000002', salePrice: 50_000, isActive: false, stockQuantity: 0 }],
    ['SP000003', { id: '3', code: 'SP000003', salePrice: 80_000, isActive: true, stockQuantity: 0 }],
  ]);

  it('giá flash dưới giá bán thường: hợp lệ', () => {
    expect(() => checkProducts([input()], products)).not.toThrow();
  });

  it('sản phẩm hết hàng hoặc suất vượt tồn kho: FLASH_SALE_QUOTA_EXCEEDS_STOCK kèm tồn kho', () => {
    expect(
      errorOf(() => checkProducts([input({ productCode: 'SP000003', flashPrice: 50_000 })], products)),
    ).toMatchObject({
      code: 'FLASH_SALE_QUOTA_EXCEEDS_STOCK',
      details: { productCode: 'SP000003', stock: 0, remaining: 10 },
    });
    expect(errorOf(() => checkProducts([input({ quota: 26 })], products)).code).toBe('FLASH_SALE_QUOTA_EXCEEDS_STOCK');
    expect(() => checkProducts([input({ quota: 25 })], products)).not.toThrow();
  });

  it('khi sửa: tính suất còn lại (trừ số đã bán), dòng không tăng suất thì không kiểm tồn kho', () => {
    const stock = (checked: boolean, sold: number) => ({ checked: () => checked, soldOf: () => sold });
    expect(() => checkProducts([input({ quota: 40 })], products, () => true, stock(true, 20))).not.toThrow();
    expect(errorOf(() => checkProducts([input({ quota: 50 })], products, () => true, stock(true, 20))).code).toBe(
      'FLASH_SALE_QUOTA_EXCEEDS_STOCK',
    );
    expect(() => checkProducts([input({ quota: 90 })], products, () => true, stock(false, 0))).not.toThrow();
  });

  it('giá flash bằng giá thường: FLASH_SALE_PRICE_INVALID kèm giá thường', () => {
    expect(errorOf(() => checkProducts([input({ flashPrice: 159_000 })], products))).toMatchObject({
      code: 'FLASH_SALE_PRICE_INVALID',
      details: { productCode: 'SP000001', regularPrice: 159_000 },
    });
  });

  it('dòng không phải kiểm giá (giữ nguyên giá khi sửa) thì không báo lỗi giá', () => {
    expect(() => checkProducts([input({ flashPrice: 200_000 })], products, () => false)).not.toThrow();
  });

  describe('theo biến thể được gắn suất', () => {
    // SP002126: 15ml (31, mặc định) 170.000đ còn 4; 50ml (32) 354.000đ còn 68.
    const withVariants = new Map([
      [
        'SP002126',
        {
          id: '5',
          code: 'SP002126',
          salePrice: 170_000,
          isActive: true,
          stockQuantity: 72,
          variants: [
            { id: '32', title: '50ml', salePrice: 354_000, stockQuantity: 68 },
            { id: '31', title: '15ml', salePrice: 170_000, stockQuantity: 4 },
          ],
        },
      ],
    ]);

    it('giá flash so với giá biến thể, suất so với tồn kho biến thể', () => {
      expect(() =>
        checkProducts(
          [input({ productCode: 'SP002126', variantId: '32', flashPrice: 300_000, quota: 50 })],
          withVariants,
        ),
      ).not.toThrow();
      expect(
        errorOf(() =>
          checkProducts([input({ productCode: 'SP002126', variantId: '31', flashPrice: 300_000 })], withVariants),
        ),
      ).toMatchObject({
        code: 'FLASH_SALE_PRICE_INVALID',
        details: { productCode: 'SP002126', variantId: '31', regularPrice: 170_000 },
      });
      expect(
        errorOf(() =>
          checkProducts(
            [input({ productCode: 'SP002126', variantId: '31', flashPrice: 99_000, quota: 5 })],
            withVariants,
          ),
        ),
      ).toMatchObject({
        code: 'FLASH_SALE_QUOTA_EXCEEDS_STOCK',
        details: { productCode: 'SP002126', variantId: '31', stock: 4, remaining: 5 },
      });
    });

    it('bỏ trống variantId: biến thể mặc định (id nhỏ nhất)', () => {
      expect(resolveFlashVariant(input({ productCode: 'SP002126' }), withVariants.get('SP002126') as never)?.id).toBe(
        '31',
      );
      expect(
        errorOf(() => checkProducts([input({ productCode: 'SP002126', flashPrice: 200_000 })], withVariants)),
      ).toMatchObject({ code: 'FLASH_SALE_PRICE_INVALID', details: { variantId: '31' } });
    });

    it('gắn suất vào biến thể "Không bán" (hàng tặng, tester): VARIANT_INVALID; dòng cũ không tăng suất thì không kiểm', () => {
      const gift = new Map([
        [
          'SP000702',
          {
            id: '702',
            code: 'SP000702',
            salePrice: 780_000,
            isActive: true,
            stockQuantity: 118,
            variants: [
              { id: '11761', title: 'Hộp', salePrice: 780_000, stockQuantity: 63 },
              { id: '11762', title: '1 Túi (HÀNG TẶNG KHÔNG BÁN)', salePrice: 1, stockQuantity: 55, isSellable: false },
            ],
          },
        ],
      ]);
      const item = input({ productCode: 'SP000702', variantId: '11762', flashPrice: 0, quota: 5 });

      expect(errorOf(() => checkProducts([item], gift, () => false))).toMatchObject({
        code: 'VARIANT_INVALID',
        details: { productCode: 'SP000702', variantId: '11762' },
      });
      expect(() => checkProducts([item], gift, () => false, { checked: () => false, soldOf: () => 0 })).not.toThrow();
    });

    it('biến thể không thuộc sản phẩm: VARIANT_INVALID', () => {
      expect(
        errorOf(() =>
          checkProducts([input({ productCode: 'SP002126', variantId: '999', flashPrice: 1 })], withVariants),
        ),
      ).toMatchObject({ code: 'VARIANT_INVALID', details: { productCode: 'SP002126', variantId: '999' } });
    });
  });

  it('sản phẩm không có hoặc đã ngừng bán', () => {
    expect(errorOf(() => checkProducts([input({ productCode: 'SP999999' })], products)).code).toBe('PRODUCT_NOT_FOUND');
    expect(errorOf(() => checkProducts([input({ productCode: 'SP000002', flashPrice: 1 })], products)).code).toBe(
      'PRODUCT_INACTIVE',
    );
  });
});

describe('planItemChanges (quy tắc 7)', () => {
  const existing = (overrides: Partial<ExistingFlashItem> = {}): ExistingFlashItem => ({
    id: '10',
    productId: '1',
    productCode: 'SP000001',
    flashPrice: 99_000,
    quota: 10,
    sold: 5,
    ...overrides,
  });
  const input = (overrides: Partial<FlashSaleItemInput> = {}): FlashSaleItemInput => ({
    productCode: 'SP000001',
    flashPrice: 99_000,
    quota: 10,
    perOrderLimit: 2,
    sortOrder: 0,
    ...overrides,
  });

  it('dòng đã có được sửa tại chỗ theo sản phẩm (giữ khoá chính), dòng mới được thêm, dòng chưa bán bị bỏ thì xoá', () => {
    const plan = planItemChanges(
      'ACTIVE',
      [existing(), existing({ id: '11', productId: '2', productCode: 'SP000002', sold: 0 })],
      [input({ quota: 20, sortOrder: 1 }), input({ productCode: 'SP000003', sortOrder: 0 })],
    );

    expect(plan.update).toEqual([{ id: '10', input: input({ quota: 20, sortOrder: 1 }) }]);
    expect(plan.insert.map((item) => item.productCode)).toEqual(['SP000003']);
    expect(plan.delete.map((item) => item.id)).toEqual(['11']);
  });

  it('hạ quota dưới số đã bán: FLASH_SALE_LOCKED', () => {
    expect(errorOf(() => planItemChanges('ACTIVE', [existing({ sold: 5 })], [input({ quota: 4 })]))).toMatchObject({
      code: 'FLASH_SALE_LOCKED',
      statusCode: 409,
      details: { reason: 'QUOTA_BELOW_SOLD', productCode: 'SP000001', sold: 5 },
    });
  });

  it('quota bằng số đã bán vẫn được (hết suất ngay)', () => {
    expect(() => planItemChanges('ACTIVE', [existing({ sold: 5 })], [input({ quota: 5 })])).not.toThrow();
  });

  it('đổi giá flash khi đợt đang chạy: FLASH_SALE_LOCKED; đợt sắp diễn ra thì đổi được', () => {
    expect(errorOf(() => planItemChanges('ACTIVE', [existing()], [input({ flashPrice: 89_000 })]))).toMatchObject({
      code: 'FLASH_SALE_LOCKED',
      details: { reason: 'PRICE_LOCKED' },
    });
    expect(() => planItemChanges('UPCOMING', [existing({ sold: 0 })], [input({ flashPrice: 89_000 })])).not.toThrow();
  });

  it('bỏ dòng đã bán suất: FLASH_SALE_LOCKED', () => {
    expect(
      errorOf(() => planItemChanges('ACTIVE', [existing({ sold: 1 })], [input({ productCode: 'SP000009' })])),
    ).toMatchObject({ code: 'FLASH_SALE_LOCKED', details: { reason: 'ITEM_HAS_SALES', productCode: 'SP000001' } });
  });

  it('đổi biến thể được gắn suất: đợt sắp diễn ra và chưa bán thì được (cập nhật tại chỗ), đang chạy hoặc đã bán thì khoá', () => {
    const plan = planItemChanges('UPCOMING', [existing({ sold: 0, variantId: '31' })], [input({ variantId: '32' })]);
    expect(plan.update).toEqual([{ id: '10', input: input({ variantId: '32' }) }]);

    expect(
      errorOf(() => planItemChanges('ACTIVE', [existing({ sold: 0, variantId: '31' })], [input({ variantId: '32' })])),
    ).toMatchObject({ code: 'FLASH_SALE_LOCKED', details: { reason: 'VARIANT_LOCKED', productCode: 'SP000001' } });
    expect(
      errorOf(() =>
        planItemChanges('UPCOMING', [existing({ sold: 2, variantId: '31' })], [input({ variantId: '32' })]),
      ),
    ).toMatchObject({ code: 'FLASH_SALE_LOCKED', details: { reason: 'VARIANT_LOCKED' } });
  });

  it.each(['ENDED', 'STOPPED'] as const)('đợt %s không sửa được', (status) => {
    expect(errorOf(() => planItemChanges(status, [], [input()]))).toMatchObject({
      code: 'FLASH_SALE_LOCKED',
      details: { reason: 'SALE_CLOSED', status },
    });
  });
});

describe('mã đợt FS-yyyymmdd-nn', () => {
  it('tiền tố theo ngày giờ Việt Nam', () => {
    expect(flashSaleCodePrefix(new Date('2026-11-29T16:59:59.000Z'))).toBe('FS-20261129-');
    expect(flashSaleCodePrefix(new Date('2026-11-29T17:00:00.000Z'))).toBe('FS-20261130-');
  });

  it('cấp số kế tiếp sau số lớn nhất cùng tiền tố, bỏ qua mã khác dạng', () => {
    expect(nextFlashSaleCode('FS-20261129-', [])).toBe('FS-20261129-01');
    expect(nextFlashSaleCode('FS-20261129-', ['FS-20261129-01', 'FS-20261129-07', 'FS-DEMO'])).toBe('FS-20261129-08');
  });
});
