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
      getIndex: jest.fn().mockResolvedValue({
        idsUnder: () => [],
        chainOf: () => [],
        slugChainOf: () => [],
        summary: () => ({ categories: [] }),
      }),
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

describe('AdminProductService: slug theo tên sản phẩm', () => {
  /** Transaction giả: `taken` là các slug đã có sản phẩm khác dùng; `current` là sản phẩm đang sửa. */
  const setup = (
    taken: string[],
    current?: { id: string; code: string; name: string; slug: string; description?: string | null },
  ) => {
    const manager = {
      findOne: jest.fn(async (_entity: unknown, options: { where: { code?: string; slug?: string } }) => {
        if (options.where.code) return current ?? null;
        return options.where.slug && taken.includes(options.where.slug) ? { id: 'khac' } : null;
      }),
      insert: jest.fn().mockResolvedValue({ identifiers: [{ id: '99' }] }),
      update: jest.fn().mockResolvedValue(undefined),
      find: jest.fn().mockResolvedValue([]),
      query: jest.fn().mockResolvedValue([]),
    };
    const queryRunner = {
      manager,
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
    };
    const index = { chainOf: () => [], slugChainOf: () => [] };
    const service = new AdminProductService(
      { createQueryRunner: () => queryRunner } as never,
      { findByCode: jest.fn().mockResolvedValue({ code: 'SP000099', images: [], skinTypes: [] }) } as never,
      {} as LookupRepository,
      { getIndex: jest.fn().mockResolvedValue(index), invalidate: jest.fn() } as unknown as CategoryService,
      { next: jest.fn().mockResolvedValue('SP000099') } as unknown as ProductCodeService,
      { emitUpserted: jest.fn() } as unknown as ProductEventService,
      {} as SettingsService,
    );
    return { service, manager };
  };

  it('thêm mới: slug = slugify(tên), không ghép thương hiệu hay mã SP; trùng thì -2', async () => {
    const { service, manager } = setup(['son-kem-li']);

    await service.create({ name: 'Son Kem Lì', sale_price: 150000 });

    expect(manager.insert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ slug: 'son-kem-li-2' }));
  });

  it('đổi tên: slug đổi theo tên mới (slug cũ không giữ)', async () => {
    const product = { id: '5', code: 'SP000005', name: 'Son Kem', slug: 'son-kem-sp000005' };
    const { service, manager } = setup([], product);

    await service.update({ code: 'SP000005', payload: { name: 'Son Tint Bóng', slug: 'son-kem-sp000005' } });

    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      '5',
      expect.objectContaining({ slug: 'son-tint-bong' }),
    );
  });

  it('không đổi tên (form gửi lại tên và slug đang có): giữ slug, kể cả slug quản trị tự gõ', async () => {
    const product = { id: '5', code: 'SP000005', name: 'Son Kem', slug: 'son-dep-nhat' };
    const { service, manager } = setup([], product);

    await service.update({ code: 'SP000005', payload: { name: 'Son Kem', slug: 'son-dep-nhat', sale_price: 99000 } });

    expect(manager.update.mock.calls[0][2]).not.toHaveProperty('slug');
  });

  it('slug quản trị tự gõ khác slug đang có thì dùng slug đó', async () => {
    const product = { id: '5', code: 'SP000005', name: 'Son Kem', slug: 'son-kem' };
    const { service, manager } = setup([], product);

    await service.update({ code: 'SP000005', payload: { name: 'Son Kem Mới', slug: 'son-moi' } });

    expect(manager.update).toHaveBeenCalledWith(expect.anything(), '5', expect.objectContaining({ slug: 'son-moi' }));
  });
});

describe('AdminProductService.update: mô tả HTML khi quản trị sửa mô tả', () => {
  const setup = (current: { id: string; code: string; name: string; slug: string; description: string | null }) => {
    const manager = {
      findOne: jest.fn(async (_entity: unknown, options: { where: { code?: string } }) =>
        options.where.code ? current : null,
      ),
      update: jest.fn().mockResolvedValue(undefined),
      find: jest.fn().mockResolvedValue([]),
      query: jest.fn().mockResolvedValue([]),
    };
    const queryRunner = {
      manager,
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
    };
    const index = { chainOf: () => [], slugChainOf: () => [] };
    const service = new AdminProductService(
      { createQueryRunner: () => queryRunner } as never,
      { findByCode: jest.fn().mockResolvedValue({ code: current.code, images: [], skinTypes: [] }) } as never,
      {} as LookupRepository,
      { getIndex: jest.fn().mockResolvedValue(index), invalidate: jest.fn() } as unknown as CategoryService,
      {} as ProductCodeService,
      { emitUpserted: jest.fn() } as unknown as ProductEventService,
      {} as SettingsService,
    );
    return { service, manager };
  };
  const product = { id: '7', code: 'SP000007', name: 'Son Kem', slug: 'son-kem', description: 'Mô tả cũ\nDòng 2' };

  it('mô tả đổi thì xoá description_html trong cùng lần ghi', async () => {
    const { service, manager } = setup(product);

    await service.update({ code: 'SP000007', payload: { name: 'Son Kem', slug: 'son-kem', description: 'Mô tả mới' } });

    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      '7',
      expect.objectContaining({ description: 'Mô tả mới', descriptionHtml: null }),
    );
  });

  it('form gửi lại đúng mô tả đang có (chỉ khác khoảng trắng) hoặc không gửi mô tả thì giữ description_html', async () => {
    const { service, manager } = setup(product);

    await service.update({ code: 'SP000007', payload: { name: 'Son Kem', description: '  Mô tả cũ \n Dòng 2 ' } });
    await service.update({ code: 'SP000007', payload: { sale_price: 120000 } });

    for (const call of manager.update.mock.calls) expect(call[2]).not.toHaveProperty('descriptionHtml');
  });
});
