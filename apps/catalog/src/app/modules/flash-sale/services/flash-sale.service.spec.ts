import { RpcException } from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { Product } from '../../product/entities/product.entity';
import { ProductRepository } from '../../product/repositories/product.repository';
import { CategoryService } from '../../product/services/category.service';
import { FlashSaleItem } from '../entities/flash-sale-item.entity';
import { FlashSale } from '../entities/flash-sale.entity';
import { FlashSaleRepository } from '../repositories/flash-sale.repository';
import { FlashSaleCacheService } from './flash-sale-cache.service';
import { FlashSaleService } from './flash-sale.service';

// @nestjs/typeorm 12 chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được; test tự truyền đồ giả vào constructor.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));

const HOUR = 60 * 60 * 1000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

const product = (id: string, code: string, overrides: Partial<Product> = {}) =>
  ({
    id,
    code,
    name: `Sản phẩm ${code}`,
    salePrice: 159_000,
    originalPrice: null,
    isActive: true,
    images: [],
    ...overrides,
  }) as Product;

const sale = (overrides: Partial<FlashSale> = {}) =>
  ({
    id: '3',
    code: 'FS-20261129-01',
    name: 'Flash Sale cuối tuần',
    startsAt: new Date(Date.now() - HOUR),
    endsAt: new Date(Date.now() + HOUR),
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    items: [],
    ...overrides,
  }) as FlashSale;

const item = (overrides: Partial<FlashSaleItem> = {}) =>
  ({
    id: '20',
    flashSaleId: '3',
    productId: '1',
    flashPrice: 99_000,
    quota: 100,
    sold: 0,
    perOrderLimit: 2,
    sortOrder: 0,
    ...overrides,
  }) as FlashSaleItem;

const errorPayload = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RpcException) return error.getError();
    throw error;
  }
  throw new Error('Không ném lỗi');
};

const setup = (options: {
  locked?: Product[];
  lockedItems?: FlashSaleItem[];
  overlap?: { productId: string; saleCode: string } | null;
  existingCodes?: string[];
  saleByCode?: FlashSale | null;
  updateAffected?: number;
}) => {
  const productBuilder = {
    select: () => productBuilder,
    where: () => productBuilder,
    orWhere: () => productBuilder,
    orderBy: () => productBuilder,
    setLock: jest.fn(() => productBuilder),
    getMany: jest.fn().mockResolvedValue(options.locked ?? []),
  };
  const updateExecute = jest.fn().mockResolvedValue({ affected: options.updateAffected ?? 1 });
  const updateBuilder = {
    update: () => updateBuilder,
    set: jest.fn(() => updateBuilder),
    where: jest.fn(() => updateBuilder),
    execute: updateExecute,
  };
  const manager = {
    query: jest.fn().mockResolvedValue([]),
    createQueryBuilder: jest.fn((entity?: unknown) => (entity ? productBuilder : updateBuilder)),
    create: jest.fn((_entity: unknown, value: object) => value),
    save: jest.fn(async (_entity: unknown, value: object) => ({ id: '3', ...value })),
    insert: jest.fn().mockResolvedValue(undefined),
    find: jest.fn().mockResolvedValue(options.lockedItems ?? []),
    update: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
  };
  const queryRunner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager,
  };
  const dataSource = { createQueryRunner: () => queryRunner, manager } as unknown as DataSource;
  const repository = {
    findOverlap: jest.fn().mockResolvedValue(options.overlap ?? null),
    codesWithPrefix: jest.fn().mockResolvedValue(options.existingCodes ?? []),
    findByCode: jest.fn().mockResolvedValue(options.saleByCode === undefined ? sale() : options.saleByCode),
    findActiveEndingFirst: jest.fn().mockResolvedValue(null),
    findUpcomingStartingFirst: jest.fn().mockResolvedValue(null),
  };
  const cache = { refresh: jest.fn().mockResolvedValue(undefined) };
  const products = { findByIds: jest.fn().mockResolvedValue(options.locked ?? []) };
  const categories = { getIndex: jest.fn().mockResolvedValue({ chainOf: () => [], slugChainOf: () => [] }) };
  const service = new FlashSaleService(
    dataSource,
    repository as unknown as FlashSaleRepository,
    cache as unknown as FlashSaleCacheService,
    products as unknown as ProductRepository,
    categories as unknown as CategoryService,
  );
  return { service, manager, queryRunner, repository, cache, products, productBuilder, updateBuilder };
};

const payload = (items = [{ product_code: 'SP000001', flash_price: 99_000, quota: 100 }]) => ({
  name: ' Flash Sale cuối tuần ',
  starts_at: iso(-HOUR),
  ends_at: iso(2 * HOUR),
  items,
});

describe('FlashSaleService.adminCreate', () => {
  it('sản phẩm đã ở đợt khác chồng giờ (quy tắc 2): FLASH_SALE_OVERLAP kèm mã SP và mã đợt, không ghi gì', async () => {
    const { service, manager, queryRunner, cache } = setup({
      locked: [product('1', 'SP000001')],
      overlap: { productId: '1', saleCode: 'FS-20261128-01' },
    });

    await expect(errorPayload(service.adminCreate(payload()))).resolves.toMatchObject({
      code: 'FLASH_SALE_OVERLAP',
      statusCode: 409,
      details: { productCode: 'SP000001', saleCode: 'FS-20261128-01' },
    });
    expect(manager.insert).not.toHaveBeenCalled();
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
    expect(cache.refresh).not.toHaveBeenCalled();
  });

  it('kiểm chồng giờ trên đúng khung giờ, không loại trừ đợt nào khi tạo mới', async () => {
    const { service, repository } = setup({ locked: [product('1', 'SP000001')] });

    await service.adminCreate(payload());

    const [, productIds, startsAt, endsAt, exclude] = repository.findOverlap.mock.calls[0];
    expect(productIds).toEqual(['1']);
    expect(endsAt.getTime() - startsAt.getTime()).toBe(3 * HOUR);
    expect(exclude).toBeNull();
  });

  it('giá flash không thấp hơn giá thường: FLASH_SALE_PRICE_INVALID kèm giá thường', async () => {
    const { service } = setup({ locked: [product('1', 'SP000001', { salePrice: 90_000 })] });

    await expect(errorPayload(service.adminCreate(payload()))).resolves.toMatchObject({
      code: 'FLASH_SALE_PRICE_INVALID',
      details: { productCode: 'SP000001', regularPrice: 90_000 },
    });
  });

  it('tạo thành công: cấp mã kế tiếp, khoá sản phẩm FOR SHARE, sold = 0, nạp lại bộ nhớ đệm', async () => {
    const { service, manager, cache, repository, productBuilder } = setup({
      locked: [product('1', 'SP000001')],
      existingCodes: ['FS-20990101-01'],
    });
    repository.codesWithPrefix.mockImplementation(async (_manager: unknown, prefix: string) => [`${prefix}01`]);

    await service.adminCreate(payload());

    const saved = manager.save.mock.calls[0][1] as { code: string };
    expect(saved).toMatchObject({ name: 'Flash Sale cuối tuần', isActive: true });
    expect(saved.code).toMatch(/^FS-\d{8}-02$/);
    expect(productBuilder.setLock).toHaveBeenCalledWith('pessimistic_read');
    expect(manager.insert.mock.calls[0][1]).toEqual([
      { flashSaleId: '3', productId: '1', flashPrice: 99_000, quota: 100, sold: 0, perOrderLimit: 2, sortOrder: 0 },
    ]);
    expect(cache.refresh).toHaveBeenCalled();
  });
});

describe('FlashSaleService.adminUpdate (quy tắc 7)', () => {
  it('sửa dòng đã có tại chỗ theo sản phẩm (giữ khoá chính và sold), điều kiện sold <= quota nằm trong câu lệnh', async () => {
    const current = sale({ items: [item({ id: '20', productId: '1', sold: 5 })] });
    const { service, manager, repository, updateBuilder } = setup({
      saleByCode: current,
      locked: [product('1', 'SP000001'), product('2', 'SP000002')],
      lockedItems: [item({ id: '20', productId: '1', sold: 5 })],
    });

    await service.adminUpdate({
      code: 'FS-20261129-01',
      payload: payload([
        { product_code: 'SP000002', flash_price: 50_000, quota: 10 },
        { product_code: 'SP000001', flash_price: 99_000, quota: 50 },
      ]),
    });

    expect(updateBuilder.set).toHaveBeenCalledWith({ flashPrice: 99_000, quota: 50, perOrderLimit: 2, sortOrder: 1 });
    expect(updateBuilder.where).toHaveBeenCalledWith('id = :id AND sold <= :quota', { id: '20', quota: 50 });
    expect(manager.insert.mock.calls[0][1]).toEqual([
      expect.objectContaining({ productId: '2', flashPrice: 50_000, sold: 0, sortOrder: 0 }),
    ]);
    expect(manager.delete).not.toHaveBeenCalled();
    // Kiểm chồng giờ loại trừ chính đợt đang sửa.
    expect(repository.findOverlap.mock.calls[0][4]).toBe('3');
  });

  it('câu lệnh sửa không đổi dòng nào (vừa bán thêm, quota mới dưới sold): FLASH_SALE_LOCKED', async () => {
    const { service } = setup({
      saleByCode: sale({ items: [item()] }),
      locked: [product('1', 'SP000001')],
      lockedItems: [item()],
      updateAffected: 0,
    });

    await expect(
      errorPayload(service.adminUpdate({ code: 'FS-20261129-01', payload: payload() })),
    ).resolves.toMatchObject({ code: 'FLASH_SALE_LOCKED', details: { reason: 'QUOTA_BELOW_SOLD' } });
  });

  it('đợt đang chạy mà giá thường đã hạ dưới giá flash: dòng giữ nguyên giá thì vẫn sửa được tên, giờ', async () => {
    const { service } = setup({
      saleByCode: sale({ items: [item()] }),
      locked: [product('1', 'SP000001', { salePrice: 90_000 })],
      lockedItems: [item()],
    });

    await expect(service.adminUpdate({ code: 'FS-20261129-01', payload: payload() })).resolves.toBeDefined();
  });

  it('không có đợt: FLASH_SALE_NOT_FOUND', async () => {
    const { service } = setup({ saleByCode: null });

    await expect(errorPayload(service.adminUpdate({ code: 'FS-X', payload: payload() }))).resolves.toMatchObject({
      code: 'FLASH_SALE_NOT_FOUND',
      statusCode: 404,
    });
  });
});

describe('FlashSaleService.adminDelete / adminStop', () => {
  it('đã bán suất: FLASH_SALE_LOCKED, không xoá', async () => {
    const { service, manager } = setup({ lockedItems: [item({ sold: 3 })] });

    await expect(errorPayload(service.adminDelete('FS-20261129-01'))).resolves.toMatchObject({
      code: 'FLASH_SALE_LOCKED',
      details: { reason: 'HAS_SALES', sold: 3 },
    });
    expect(manager.delete).not.toHaveBeenCalled();
  });

  it('chưa bán suất nào: xoá các dòng rồi xoá đợt, nạp lại bộ nhớ đệm', async () => {
    const { service, manager, cache } = setup({ lockedItems: [item()] });

    await expect(service.adminDelete('FS-20261129-01')).resolves.toEqual({ deleted: true, code: 'FS-20261129-01' });
    expect(manager.delete).toHaveBeenCalledTimes(2);
    expect(cache.refresh).toHaveBeenCalled();
  });

  it('dừng đợt đang chạy: is_active = false; đợt đã kết thúc thì giữ nguyên', async () => {
    const running = setup({});
    await running.service.adminStop('FS-20261129-01');
    expect(running.manager.update).toHaveBeenCalledWith(FlashSale, { id: '3' }, { isActive: false });

    const ended = setup({
      saleByCode: sale({ endsAt: new Date(Date.now() - 1), startsAt: new Date(Date.now() - HOUR) }),
    });
    await ended.service.adminStop('FS-20261129-01');
    expect(ended.manager.update).not.toHaveBeenCalled();
  });
});

describe('FlashSaleService.getCurrent', () => {
  it('không có đợt nào: flash_sale = null, vẫn có server_time', async () => {
    const { service } = setup({});

    const result = await service.getCurrent();

    expect(result.flash_sale).toBeNull();
    expect(Number.isNaN(Date.parse(result.server_time))).toBe(false);
  });

  it('đợt đang chạy: theo sort_order, gồm dòng hết suất, bỏ sản phẩm đã ẩn và dòng giá flash không dưới giá thường', async () => {
    const { service, repository } = setup({
      locked: [
        product('1', 'SP000001'),
        product('2', 'SP000002'),
        product('3', 'SP000003', { isActive: false }),
        product('4', 'SP000004', { salePrice: 99_000 }),
      ],
    });
    repository.findActiveEndingFirst.mockResolvedValue(
      sale({
        items: [
          item({ id: '21', productId: '2', sortOrder: 1, sold: 100 }),
          item({ id: '20', productId: '1', sortOrder: 0, sold: 37 }),
          item({ id: '22', productId: '3', sortOrder: 2 }),
          item({ id: '23', productId: '4', sortOrder: 3 }),
        ],
      }),
    );

    const result = await service.getCurrent();

    expect(result.flash_sale).toMatchObject({ code: 'FS-20261129-01', status: 'ACTIVE' });
    expect(result.flash_sale?.items.map((row) => [row._id, row.sale_price, row.flash_sale?.remaining])).toEqual([
      ['SP000001', 99_000, 63],
      ['SP000002', 159_000, 0],
    ]);
  });

  it('chỉ có đợt sắp diễn ra: gắn flash_sale (UPCOMING) nhưng giữ giá thường', async () => {
    const { service, repository } = setup({ locked: [product('1', 'SP000001')] });
    repository.findUpcomingStartingFirst.mockResolvedValue(
      sale({ startsAt: new Date(Date.now() + HOUR), endsAt: new Date(Date.now() + 2 * HOUR), items: [item()] }),
    );

    const result = await service.getCurrent();

    expect(result.flash_sale?.status).toBe('UPCOMING');
    expect(result.flash_sale?.items[0]).toMatchObject({
      sale_price: 159_000,
      flash_sale: { status: 'UPCOMING', flash_price: 99_000 },
    });
  });
});
