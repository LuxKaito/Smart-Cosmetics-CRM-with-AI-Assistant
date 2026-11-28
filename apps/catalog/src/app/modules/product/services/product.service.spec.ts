import { ProductRepository } from '../repositories/product.repository';
import { CategoryService } from './category.service';
import { ProductService } from './product.service';

// @nestjs/typeorm 12 chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được. Test tự truyền repository giả vào
// constructor, nên chỉ cần thay decorator @InjectRepository bằng một decorator rỗng.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));

describe('ProductService.getFilters', () => {
  const createService = (repository: Partial<ProductRepository>) =>
    new ProductService(repository as ProductRepository, {} as CategoryService);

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
    });
  });

  it('trả mảng rỗng khi chưa có sản phẩm đang bán', async () => {
    const service = createService({
      activeBrandCounts: jest.fn().mockResolvedValue([]),
      activeSkinTypeCounts: jest.fn().mockResolvedValue([]),
    });

    await expect(service.getFilters()).resolves.toEqual({ brands: [], skinTypes: [] });
  });
});
