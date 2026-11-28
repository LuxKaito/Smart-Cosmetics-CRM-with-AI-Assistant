import { ProductRepository } from '../repositories/product.repository';
import { SettingsService } from '../../settings/services/settings.service';
import { CategoryService } from './category.service';
import { ProductService } from './product.service';

// @nestjs/typeorm 12 chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được. Test tự truyền repository giả vào
// constructor, nên chỉ cần thay decorator @InjectRepository bằng một decorator rỗng.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));

describe('ProductService.getFilters', () => {
  const createService = (repository: Partial<ProductRepository>) =>
    new ProductService(repository as ProductRepository, {} as CategoryService, {} as SettingsService);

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
    const categoryService = { getIndex: jest.fn().mockResolvedValue({ chainOf: () => [] }) };
    const service = new ProductService(
      { findPage } as unknown as ProductRepository,
      categoryService as unknown as CategoryService,
      {} as SettingsService,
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
