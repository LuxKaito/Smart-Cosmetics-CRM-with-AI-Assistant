import { SettingsService } from '../../settings/services/settings.service';
import { LookupRepository } from '../repositories/lookup.repository';
import { ProductRepository } from '../repositories/product.repository';
import { AdminProductService } from './admin-product.service';
import { CategoryService } from './category.service';
import { ProductCodeService } from './product-code.service';
import { ProductEventService } from './product-event.service';

// @nestjs/typeorm chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được; test tự truyền phụ thuộc giả.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));
jest.mock('./product-event.service', () => ({ ProductEventService: class {} }));
jest.mock('./product-code.service', () => ({ ProductCodeService: class {} }));

describe('AdminProductService.getList: ngưỡng thống kê lấy từ Cài đặt', () => {
  it('thống kê "sắp hết hàng" và "bán chạy" dùng inventory.* của cài đặt, không dùng hằng số', async () => {
    const stats = jest.fn().mockResolvedValue({ total: 0, active: 0, inactive: 0, lowStock: 0, bestseller: 0 });
    const productRepository = { findPage: jest.fn().mockResolvedValue([[], 0]), stats };
    const lookupRepository = { brandNames: jest.fn().mockResolvedValue([]) };
    const categoryService = {
      getIndex: jest
        .fn()
        .mockResolvedValue({ idsUnder: () => [], chainOf: () => [], summary: () => ({ categories: [] }) }),
    };
    const settingsService = { inventory: jest.fn().mockResolvedValue({ lowStockThreshold: 4, bestSellerMinSold: 25 }) };
    const service = new AdminProductService(
      {} as never,
      productRepository as unknown as ProductRepository,
      lookupRepository as unknown as LookupRepository,
      categoryService as unknown as CategoryService,
      {} as ProductCodeService,
      {} as ProductEventService,
      settingsService as unknown as SettingsService,
    );

    await service.getList({});

    expect(stats).toHaveBeenCalledWith(4, 25);
  });
});
