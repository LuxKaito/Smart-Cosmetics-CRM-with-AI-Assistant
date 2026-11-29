import { Product } from '../entities/product.entity';
import { ProductRepository } from '../repositories/product.repository';
import { FlashEntry } from '../../flash-sale/mappers/flash-sale.mapper';
import { FlashSaleCacheService } from '../../flash-sale/services/flash-sale-cache.service';
import { SettingsService } from '../../settings/services/settings.service';
import { CategoryService } from './category.service';
import { ProductService } from './product.service';

// @nestjs/typeorm 12 chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được. Test tự truyền repository giả vào
// constructor, nên chỉ cần thay decorator @InjectRepository bằng một decorator rỗng.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));

/** Bộ nhớ đệm flash sale rỗng: các test không nói tới flash sale. */
const noFlashSale = { activeEntry: () => null } as unknown as FlashSaleCacheService;

describe('ProductService.getFilters', () => {
  const createService = (repository: Partial<ProductRepository>) =>
    new ProductService(repository as ProductRepository, {} as CategoryService, {} as SettingsService, noFlashSale);

  it('trả thương hiệu và loại da kèm số sản phẩm đang bán', async () => {
    const service = createService({
      activeBrandCounts: jest.fn().mockResolvedValue([
        { name: 'CeraVe', count: '8' },
        { name: 'Eucerin', count: '18' },
      ]),
      activeSkinTypeCounts: jest.fn().mockResolvedValue([
        { name: 'Da dầu', count: '40' },
        { name: 'Da khô', count: '12' },
      ]),
      activePriceRange: jest.fn().mockResolvedValue({ min: '25000', max: '3788000' }),
    });

    await expect(service.getFilters()).resolves.toEqual({
      brands: [
        { name: 'Eucerin', count: 18 },
        { name: 'CeraVe', count: 8 },
      ],
      skinTypes: [
        { name: 'Da dầu', count: 40 },
        { name: 'Da khô', count: 12 },
      ],
      priceRange: { min: 25000, max: 3788000 },
    });
  });

  it('trả mảng rỗng khi chưa có sản phẩm đang bán', async () => {
    const service = createService({
      activeBrandCounts: jest.fn().mockResolvedValue([]),
      activeSkinTypeCounts: jest.fn().mockResolvedValue([]),
      activePriceRange: jest.fn().mockResolvedValue({ min: null, max: null }),
    });

    await expect(service.getFilters()).resolves.toEqual({ brands: [], skinTypes: [], priceRange: { min: 0, max: 0 } });
  });
});

describe('ProductService.getList', () => {
  it('lọc nhiều thương hiệu: gộp brand và brands (mảng hoặc chuỗi cách nhau bằng dấu phẩy), sắp theo % giảm', async () => {
    const findPage = jest.fn().mockResolvedValue([[], 0]);
    const categoryService = { getIndex: jest.fn().mockResolvedValue({ chainOf: () => [], slugChainOf: () => [] }) };
    const service = new ProductService(
      { findPage } as unknown as ProductRepository,
      categoryService as unknown as CategoryService,
      {} as SettingsService,
      noFlashSale,
    );

    await service.getList({ brand: 'CeraVe', brands: ['Eucerin', 'cerave'], sort: '-discountPercent' });
    await service.getList({ brands: 'Bioderma,La Roche-Posay' as unknown as string[] });

    expect(findPage.mock.calls[0][0]).toMatchObject({
      brands: ['cerave', 'eucerin'],
      sort: { field: 'discountPercent', direction: 'DESC' },
      isActive: true,
    });
    expect(findPage.mock.calls[1][0].brands).toEqual(['bioderma', 'la roche-posay']);
  });
});

describe('ProductService.getLowStock', () => {
  const setup = (lowStockThreshold: number) => {
    const findLowStock = jest.fn().mockResolvedValue([]);
    const inventory = jest.fn().mockResolvedValue({ lowStockThreshold, bestSellerMinSold: 7 });
    const service = new ProductService(
      { findLowStock } as unknown as ProductRepository,
      {} as CategoryService,
      { inventory } as unknown as SettingsService,
      noFlashSale,
    );
    return { service, findLowStock, inventory };
  };

  it('không gửi ngưỡng: dùng inventory.lowStockThreshold của trang Cài đặt', async () => {
    const { service, findLowStock } = setup(3);

    await service.getLowStock({ limit: 5 });

    expect(findLowStock).toHaveBeenCalledWith(3, 5);
  });

  it('gửi ngưỡng thì dùng ngưỡng đó, không đọc cài đặt', async () => {
    const { service, findLowStock, inventory } = setup(3);

    await service.getLowStock({ threshold: 20, limit: 5 });

    expect(findLowStock).toHaveBeenCalledWith(20, 5);
    expect(inventory).not.toHaveBeenCalled();
  });
});

describe('ProductService: giá flash sale ở API công khai và ảnh chụp gửi order', () => {
  const HOUR = 60 * 60 * 1000;
  const product = {
    id: '7',
    code: 'SP000007',
    name: 'Kem chống nắng',
    nameEn: null,
    slug: 'kem-chong-nang',
    sku: null,
    brand: { name: 'Anessa' },
    categoryId: null,
    salePrice: 159_000,
    originalPrice: 200_000,
    stockQuantity: 40,
    soldCount: 10,
    ratingAvg: 4.8,
    reviewCount: 3,
    isActive: true,
    images: [],
    skinTypes: [],
  } as unknown as Product;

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
    startsAt: new Date(Date.now() - HOUR),
    endsAt: new Date(Date.now() + HOUR),
    saleIsActive: true,
    ...overrides,
  });

  const setup = (flash: FlashEntry | null) => {
    const cache = { activeEntry: jest.fn().mockReturnValue(flash) } as unknown as FlashSaleCacheService;
    const repository = {
      findPage: jest.fn().mockResolvedValue([[product], 1]),
      findByCodes: jest.fn().mockResolvedValue([product]),
    } as unknown as ProductRepository;
    const categoryService = { getIndex: jest.fn().mockResolvedValue({ chainOf: () => [], slugChainOf: () => [] }) };
    return new ProductService(repository, categoryService as unknown as CategoryService, {} as SettingsService, cache);
  };

  it('danh sách: dòng còn suất hiện giá flash, giá gạch là giá gốc, % giảm tính lại, kèm flash_sale', async () => {
    const { items } = await setup(entry()).getList({});

    expect(items[0]).toMatchObject({
      sale_price: 99_000,
      original_price: 200_000,
      discount_percent: 51,
      // Còn 63 suất nhưng sản phẩm chỉ còn 40: suất còn mua được = 40.
      flash_sale: { item_id: '12', flash_price: 99_000, regular_price: 159_000, remaining: 40, status: 'ACTIVE' },
    });
  });

  it('không có flash sale: flash_sale = null, giữ giá thường', async () => {
    const { items } = await setup(null).getList({});

    expect(items[0]).toMatchObject({ sale_price: 159_000, original_price: 200_000, flash_sale: null });
  });

  it('ảnh chụp gửi order: salePrice vẫn là giá thường, flash đi riêng trong flashSale', async () => {
    const [snapshot] = await setup(entry()).getByCodes(['SP000007']);

    expect(snapshot.salePrice).toBe(159_000);
    expect(snapshot.flashSale).toEqual({
      itemId: '12',
      flashPrice: 99_000,
      remaining: 63,
      perOrderLimit: 2,
      endsAt: expect.any(String),
    });
  });

  describe('biến thể', () => {
    const withVariants = {
      ...product,
      salePrice: 170_000,
      originalPrice: 210_000,
      variants: [
        {
          id: '32',
          title: '50ml',
          sku: null,
          salePrice: 354_000,
          originalPrice: 395_000,
          stockQuantity: 68,
          imageUrl: null,
        },
        {
          id: '31',
          title: '15ml',
          sku: null,
          salePrice: 170_000,
          originalPrice: 210_000,
          stockQuantity: 4,
          imageUrl: null,
        },
      ],
    } as unknown as Product;
    const setupWith = (flash: FlashEntry | null) => {
      const cache = { activeEntry: jest.fn().mockReturnValue(flash) } as unknown as FlashSaleCacheService;
      const repository = {
        findPage: jest.fn().mockResolvedValue([[withVariants], 1]),
        findActiveByCode: jest.fn().mockResolvedValue(withVariants),
        findByCodes: jest.fn().mockResolvedValue([withVariants]),
      } as unknown as ProductRepository;
      const categoryService = { getIndex: jest.fn().mockResolvedValue({ chainOf: () => [], slugChainOf: () => [] }) };
      return new ProductService(
        repository,
        categoryService as unknown as CategoryService,
        {} as SettingsService,
        cache,
      );
    };

    it('danh sách: có price_min / price_max, không kèm mảng biến thể', async () => {
      const { items } = await setupWith(null).getList({});

      expect(items[0]).toMatchObject({ price_min: 170_000, price_max: 354_000, default_variant_id: '31' });
      expect(items[0]).not.toHaveProperty('variants');
    });

    it('chi tiết: flash gắn 50ml chỉ đổi giá 50ml; ảnh chụp gửi order mang flash ở đúng biến thể đó', async () => {
      const flash = entry({ variantId: '32', flashPrice: 300_000 });
      const { product: detail } = await setupWith(flash).getOne('SP000007');

      expect(detail).toMatchObject({ sale_price: 170_000, price_min: 170_000, price_max: 300_000 });
      expect(
        detail.variants?.map((variant) => [
          variant.variant_id,
          variant.sale_price,
          variant.flash_sale?.item_id ?? null,
        ]),
      ).toEqual([
        ['31', 170_000, null],
        ['32', 300_000, '12'],
      ]);

      const [snapshot] = await setupWith(flash).getByCodes(['SP000007']);
      expect(snapshot.flashSale).toBeNull();
      expect(snapshot.variants?.find((variant) => variant.variantId === '32')?.flashSale).toMatchObject({
        itemId: '12',
      });
    });
  });

  it('ảnh chụp: giá flash không còn thấp hơn giá thường (quy tắc 8) thì flashSale = null', async () => {
    const [snapshot] = await setup(entry({ flashPrice: 159_000 })).getByCodes(['SP000007']);

    expect(snapshot.flashSale).toBeNull();
  });
});
