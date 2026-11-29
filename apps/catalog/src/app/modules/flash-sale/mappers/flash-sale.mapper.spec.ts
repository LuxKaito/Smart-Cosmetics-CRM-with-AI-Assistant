import { ProductResponseDto } from '@common/interfaces/gateway/product/product.dto';
import { Product } from '../../product/entities/product.entity';
import { FlashSaleItem } from '../entities/flash-sale-item.entity';
import { FlashSale } from '../entities/flash-sale.entity';
import { applyFlashSale, FlashEntry, toAdminDetail, toFlashInfo, toFlashSnapshot } from './flash-sale.mapper';

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-11-29T08:00:00.000Z');
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

const entry = (overrides: Partial<FlashEntry> = {}): FlashEntry => ({
  itemId: '12',
  productId: '7',
  saleCode: 'FS-20261129-01',
  flashPrice: 99_000,
  quota: 100,
  sold: 37,
  perOrderLimit: 2,
  sortOrder: 0,
  startsAt: at(-HOUR),
  endsAt: at(HOUR),
  saleIsActive: true,
  ...overrides,
});

const response = (overrides: Partial<ProductResponseDto> = {}): ProductResponseDto =>
  ({
    _id: 'SP000007',
    name: 'Kem chống nắng',
    sale_price: 159_000,
    original_price: null,
    discount_percent: 0,
    ...overrides,
  }) as ProductResponseDto;

describe('toFlashInfo', () => {
  it('đúng hợp đồng FlashInfo (snake_case, mốc giờ ISO)', () => {
    expect(toFlashInfo(entry(), 159_000, NOW)).toEqual({
      item_id: '12',
      sale_code: 'FS-20261129-01',
      flash_price: 99_000,
      regular_price: 159_000,
      quota: 100,
      sold: 37,
      remaining: 63,
      per_order_limit: 2,
      starts_at: '2026-11-29T07:00:00.000Z',
      ends_at: '2026-11-29T09:00:00.000Z',
      status: 'ACTIVE',
    });
  });
});

describe('applyFlashSale', () => {
  it('còn suất, không có giá gốc: sale_price = giá flash, original_price = giá thường, % giảm tính lại', () => {
    expect(applyFlashSale(response(), entry(), NOW)).toMatchObject({
      sale_price: 99_000,
      original_price: 159_000,
      discount_percent: 38,
      flash_sale: { remaining: 63, status: 'ACTIVE' },
    });
  });

  it('còn suất, có giá gốc: giá gạch là giá gốc', () => {
    expect(applyFlashSale(response({ original_price: 200_000, discount_percent: 21 }), entry(), NOW)).toMatchObject({
      sale_price: 99_000,
      original_price: 200_000,
      discount_percent: 51,
    });
  });

  it('hết suất: giữ giá thường, flash_sale.remaining = 0', () => {
    expect(applyFlashSale(response(), entry({ sold: 100 }), NOW)).toMatchObject({
      sale_price: 159_000,
      original_price: null,
      discount_percent: 0,
      flash_sale: { remaining: 0, sold: 100 },
    });
  });

  it.each([
    ['đợt đã hết giờ', entry({ endsAt: NOW })],
    ['đợt chưa tới giờ', entry({ startsAt: at(1) })],
    ['đợt đã dừng', entry({ saleIsActive: false })],
    ['giá thường đã hạ xuống bằng giá flash (quy tắc 8)', entry({ flashPrice: 159_000 })],
  ])('%s: flash_sale = null, giữ giá thường', (_label, flash) => {
    expect(applyFlashSale(response(), flash, NOW)).toMatchObject({ sale_price: 159_000, flash_sale: null });
  });

  it('không có dòng flash: flash_sale = null', () => {
    expect(applyFlashSale(response(), null, NOW).flash_sale).toBeNull();
  });

  it('biến thể (API chi tiết) cũng hiện giá flash vì đơn tính giá theo sản phẩm', () => {
    const result = applyFlashSale(
      response({
        variants: [
          { variant_id: '1', sale_price: 159_000, original_price: 180_000 },
          { variant_id: '2', sale_price: 159_000, original_price: null },
        ] as ProductResponseDto['variants'],
      }),
      entry(),
      NOW,
    );

    expect(result.variants).toMatchObject([
      { variant_id: '1', sale_price: 99_000, original_price: 180_000 },
      { variant_id: '2', sale_price: 99_000, original_price: 159_000 },
    ]);
  });

  it('không đổi đối tượng đầu vào', () => {
    const input = response();
    applyFlashSale(input, entry(), NOW);
    expect(input.sale_price).toBe(159_000);
    expect(input.flash_sale).toBeUndefined();
  });
});

describe('toFlashSnapshot', () => {
  it('đợt đang chạy: gửi order khoá dòng, giá flash, suất còn lại, giới hạn, giờ kết thúc', () => {
    expect(toFlashSnapshot(entry(), 159_000, NOW)).toEqual({
      itemId: '12',
      flashPrice: 99_000,
      remaining: 63,
      perOrderLimit: 2,
      endsAt: '2026-11-29T09:00:00.000Z',
    });
  });

  it('hết suất vẫn gửi (remaining 0) để order tính giá thường', () => {
    expect(toFlashSnapshot(entry({ sold: 100 }), 159_000, NOW)?.remaining).toBe(0);
  });

  it('hết giờ hoặc giá flash không thấp hơn giá thường: null', () => {
    expect(toFlashSnapshot(entry({ endsAt: NOW }), 159_000, NOW)).toBeNull();
    expect(toFlashSnapshot(entry(), 99_000, NOW)).toBeNull();
  });
});

describe('toAdminDetail', () => {
  it('dòng theo sort_order, kèm giá thường hiện tại, ảnh chính và số liệu tổng', () => {
    const sale = {
      id: '3',
      code: 'FS-20261129-01',
      name: 'Flash Sale cuối tuần',
      startsAt: at(-HOUR),
      endsAt: at(HOUR),
      isActive: true,
      createdAt: at(-2 * HOUR),
      updatedAt: at(-2 * HOUR),
    } as FlashSale;
    const items = [
      { id: '21', productId: '8', flashPrice: 50_000, quota: 10, sold: 0, perOrderLimit: 1, sortOrder: 1 },
      { id: '20', productId: '7', flashPrice: 99_000, quota: 100, sold: 37, perOrderLimit: 2, sortOrder: 0 },
    ] as FlashSaleItem[];
    const products = new Map([
      [
        '7',
        {
          code: 'SP000007',
          name: 'Kem',
          salePrice: 159_000,
          images: [{ url: 'a.jpg', isPrimary: true, sortOrder: 0 }],
        },
      ],
      ['8', { code: 'SP000008', name: 'Son', salePrice: 80_000, images: [] }],
    ] as [string, Product][]);

    const detail = toAdminDetail(sale, items, products, NOW);

    expect(detail).toMatchObject({
      code: 'FS-20261129-01',
      status: 'ACTIVE',
      is_active: true,
      item_count: 2,
      total_quota: 110,
      total_sold: 37,
    });
    expect(detail.items).toEqual([
      {
        product_code: 'SP000007',
        name: 'Kem',
        image_url: 'a.jpg',
        regular_price: 159_000,
        flash_price: 99_000,
        quota: 100,
        sold: 37,
        per_order_limit: 2,
        sort_order: 0,
      },
      {
        product_code: 'SP000008',
        name: 'Son',
        image_url: null,
        regular_price: 80_000,
        flash_price: 50_000,
        quota: 10,
        sold: 0,
        per_order_limit: 1,
        sort_order: 1,
      },
    ]);
  });
});
