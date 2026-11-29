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
  variantId: null,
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

  describe('suất gắn với một biến thể', () => {
    const sellable = { available: true, is_sellable: true, stock_quantity: 80 };
    const withVariants = () =>
      response({
        default_variant_id: '1',
        price_min: 159_000,
        price_max: 354_000,
        variants: [
          { variant_id: '1', variant_title: '15ml', sale_price: 159_000, original_price: 180_000, ...sellable },
          { variant_id: '2', variant_title: '50ml', sale_price: 354_000, original_price: 395_000, ...sellable },
        ] as ProductResponseDto['variants'],
      });

    it('biến thể mặc định (variantId trống = mặc định): đổi giá sản phẩm và đúng biến thể đó, biến thể khác giữ giá', () => {
      const result = applyFlashSale(withVariants(), entry(), NOW);

      expect(result).toMatchObject({
        sale_price: 99_000,
        original_price: 159_000,
        price_min: 99_000,
        price_max: 354_000,
      });
      expect(result.flash_sale).toMatchObject({ variant_id: '1', variant_title: '15ml', regular_price: 159_000 });
      expect(result.variants).toMatchObject([
        {
          variant_id: '1',
          sale_price: 99_000,
          original_price: 180_000,
          flash_sale: { item_id: '12', variant_id: '1' },
        },
        { variant_id: '2', sale_price: 354_000, original_price: 395_000, flash_sale: null },
      ]);
    });

    it('biến thể khác mặc định: giá sản phẩm giữ nguyên, flash_sale cấp sản phẩm báo đúng biến thể, giá flash so với giá biến thể', () => {
      const result = applyFlashSale(withVariants(), entry({ variantId: '2', flashPrice: 300_000 }), NOW);

      expect(result).toMatchObject({
        sale_price: 159_000,
        original_price: null,
        price_min: 159_000,
        price_max: 300_000,
      });
      expect(result.flash_sale).toMatchObject({
        variant_id: '2',
        variant_title: '50ml',
        flash_price: 300_000,
        regular_price: 354_000,
      });
      expect(result.variants).toMatchObject([
        { variant_id: '1', sale_price: 159_000, flash_sale: null },
        { variant_id: '2', sale_price: 300_000, original_price: 395_000, flash_sale: { flash_price: 300_000 } },
      ]);
    });

    it('suất còn lại không vượt số còn bán được của biến thể: remaining = min(quota − sold, variant_stock)', () => {
      const product = withVariants();
      product.variants = product.variants?.map((variant) =>
        variant.variant_id === '1' ? { ...variant, stock_quantity: 4 } : variant,
      );

      const result = applyFlashSale(product, entry(), NOW);

      expect(result.flash_sale).toMatchObject({ remaining: 4, variant_stock: 4, quota: 100, sold: 37 });
      expect(result.sale_price).toBe(99_000);
    });

    it('biến thể được gắn suất hết hàng: không đổi giá sang giá flash, flash_sale báo remaining 0, variant_stock 0', () => {
      // FS-20261129-01, SP002134 "Brick Red": còn 50 suất nhưng biến thể còn 0.
      const product = withVariants();
      product.variants = product.variants?.map((variant) =>
        variant.variant_id === '1' ? { ...variant, stock_quantity: 0, available: false } : variant,
      );

      const result = applyFlashSale(product, entry(), NOW);

      expect(result).toMatchObject({ sale_price: 159_000, original_price: null, price_min: 354_000 });
      expect(result.flash_sale).toMatchObject({ remaining: 0, variant_stock: 0, variant_id: '1' });
      expect(result.variants?.[0]).toMatchObject({ sale_price: 159_000, flash_sale: { remaining: 0 } });
    });

    it('biến thể mặc định không bán: giá sản phẩm là của biến thể bán được đầu tiên, flash gắn biến thể đó đổi giá sản phẩm', () => {
      // SP001357: 13144 "QUÀ TẶNG KHÔNG BÁN" (id nhỏ nhất) và 13145 bán 175.000đ.
      const product = response({
        sale_price: 175_000,
        default_variant_id: '13144',
        variants: [
          {
            variant_id: '13144',
            variant_title: 'Quà tặng',
            sale_price: 100_000,
            original_price: null,
            available: false,
            is_sellable: false,
            stock_quantity: 13,
          },
          { variant_id: '13145', variant_title: '10ml', sale_price: 175_000, original_price: null, ...sellable },
        ] as ProductResponseDto['variants'],
      });

      expect(applyFlashSale(product, entry({ variantId: '13145' }), NOW)).toMatchObject({
        sale_price: 99_000,
        original_price: 175_000,
        flash_sale: { variant_id: '13145', remaining: 63 },
      });
      // Suất gắn biến thể không bán: không bán được nên không có giá flash.
      expect(applyFlashSale(product, entry({ variantId: '13144' }), NOW)).toMatchObject({
        sale_price: 175_000,
        flash_sale: { variant_id: '13144', remaining: 0, variant_stock: 0 },
      });
    });

    it('biến thể được gắn suất đã bị xoá: không có flash', () => {
      expect(applyFlashSale(withVariants(), entry({ variantId: '9' }), NOW)).toMatchObject({
        sale_price: 159_000,
        flash_sale: null,
      });
    });

    /** Biến thể 15ml (id nhỏ nhất) hết hàng: nguồn giá và biến thể chọn sẵn là 50ml còn hàng. */
    const firstSoldOut = () => {
      const product = withVariants();
      product.sale_price = 354_000;
      product.original_price = 395_000;
      product.default_variant_id = '2';
      product.variants = product.variants?.map((variant) =>
        variant.variant_id === '1' ? { ...variant, stock_quantity: 0, available: false } : variant,
      );
      return product;
    };

    it('biến thể đầu hết hàng: suất gắn biến thể còn hàng làm nguồn giá thì đổi giá sản phẩm', () => {
      const result = applyFlashSale(firstSoldOut(), entry({ variantId: '2', flashPrice: 300_000 }), NOW);

      expect(result).toMatchObject({
        sale_price: 300_000,
        original_price: 395_000,
        price_min: 300_000,
        price_max: 300_000,
        flash_sale: { variant_id: '2', remaining: 63 },
      });
    });

    it('dòng flash cũ chưa gắn biến thể thuộc biến thể id nhỏ nhất, không theo default_variant_id', () => {
      const result = applyFlashSale(firstSoldOut(), entry(), NOW);

      expect(result.flash_sale).toMatchObject({ variant_id: '1', remaining: 0, variant_stock: 0 });
      expect(result).toMatchObject({ sale_price: 354_000, price_min: 354_000, price_max: 354_000 });
    });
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
      {
        id: '21',
        productId: '8',
        variantId: null,
        flashPrice: 50_000,
        quota: 10,
        sold: 0,
        perOrderLimit: 1,
        sortOrder: 1,
      },
      {
        id: '20',
        productId: '7',
        variantId: '72',
        flashPrice: 99_000,
        quota: 100,
        sold: 37,
        perOrderLimit: 2,
        sortOrder: 0,
      },
    ] as FlashSaleItem[];
    const products = new Map([
      [
        '7',
        {
          code: 'SP000007',
          name: 'Kem',
          variantLabel: 'Dung tích',
          salePrice: 120_000,
          images: [{ url: 'a.jpg', isPrimary: true, sortOrder: 0 }],
          variants: [
            { id: '72', title: '50ml', salePrice: 159_000, originalPrice: null, stockQuantity: 40 },
            { id: '71', title: '15ml', salePrice: 120_000, originalPrice: null, stockQuantity: 5 },
          ],
        },
      ],
      [
        '8',
        {
          code: 'SP000008',
          name: 'Son',
          salePrice: 80_000,
          images: [],
          variants: [{ id: '80', title: 'Mặc định', salePrice: 80_000, originalPrice: null, stockQuantity: 12 }],
        },
      ],
    ] as unknown as [string, Product][]);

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
        variant_id: '72',
        variant_title: '50ml',
        variant_label: 'Dung tích',
        variant_stock: 40,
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
        // Dòng cũ chưa gắn biến thể: biến thể mặc định.
        variant_id: '80',
        variant_title: 'Mặc định',
        variant_label: null,
        variant_stock: 12,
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
