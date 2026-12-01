import { RpcException } from '@nestjs/microservices';
import { SettingsService } from '../../settings/services/settings.service';
import { ProductImage } from '../entities/product-image.entity';
import { ProductVariant } from '../entities/product-variant.entity';
import { Product } from '../entities/product.entity';
import { LookupRepository } from '../repositories/lookup.repository';
import { ProductRepository } from '../repositories/product.repository';
import {
  ADD_VARIANT_STOCK_SQL,
  AdminProductService,
  SET_VARIANT_STOCK_SQL,
  STOCK_VARIANTS_SQL,
  SYNC_PRODUCT_FROM_VARIANTS_SQL,
  VARIANT_IN_USE_SQL,
} from './admin-product.service';
import { CategoryService } from './category.service';
import { ProductCodeService } from './product-code.service';
import { ProductEventService } from './product-event.service';

// @nestjs/typeorm chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được; test tự truyền phụ thuộc giả.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));
jest.mock('./product-event.service', () => ({ ProductEventService: class {} }));
jest.mock('./product-code.service', () => ({ ProductCodeService: class {} }));

const errorPayload = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RpcException) return error.getError();
    throw error;
  }
  throw new Error('Không ném lỗi');
};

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

    // Bộ lọc của thẻ "Sắp hết hàng": cùng ngưỡng với số trên thẻ.
    await service.getList({ stock: 'low' });
    expect(productRepository.findPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ stockState: 'low', lowStockThreshold: 4 }),
    );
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

  it('nhãn phân loại: thêm mới lưu nhãn đã chọn (thiếu = null); sửa ghi nhãn mới, null = về tự động', async () => {
    const { service, manager } = setup([]);
    await service.create({ name: 'Son Kem Lì', sale_price: 150000, variantLabel: 'Màu sắc' });
    expect(manager.insert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ variantLabel: 'Màu sắc' }),
    );

    const product = { id: '5', code: 'SP000005', name: 'Son Kem', slug: 'son-kem', variantLabel: 'Màu sắc' };
    const editing = setup([], product);
    await editing.service.update({ code: 'SP000005', payload: { variantLabel: null } });
    expect(editing.manager.update).toHaveBeenCalledWith(expect.anything(), '5', { variantLabel: null });

    await expect(service.update({ code: 'SP000005', payload: { variantLabel: 'Màu' } })).rejects.toBeDefined();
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

describe('AdminProductService: biến thể (đơn vị bán)', () => {
  const variantRow = (id: string, title: string, salePrice: number, stockQuantity: number) =>
    Object.assign(new ProductVariant(), {
      id,
      productId: '5',
      title,
      sku: null,
      salePrice,
      originalPrice: null,
      stockQuantity,
      imageUrl: null,
    });

  /** Transaction giả có biến thể; `inUse` = các biến thể đang bị đơn giữ hàng hoặc flash sale đang mở dùng. */
  const setup = (variants: ProductVariant[], inUse: Record<string, string> = {}) => {
    const current = {
      id: '5',
      code: 'SP002126',
      name: 'Sữa chống nắng',
      slug: 'sua',
      description: null,
      salePrice: 170000,
      originalPrice: 210000,
      stockQuantity: 72,
    };
    const queries: { sql: string; params: unknown[] }[] = [];
    const manager = {
      findOne: jest.fn(async (_entity: unknown, options: { where: { code?: string; slug?: string } }) =>
        options.where.code ? current : null,
      ),
      find: jest.fn(async (entity: unknown) => (entity === ProductVariant ? variants : [])),
      insert: jest.fn().mockResolvedValue({ identifiers: [{ id: '99' }] }),
      update: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(undefined),
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql === VARIANT_IN_USE_SQL) {
          const reason = inUse[String(params[1])];
          return reason ? [{ reason }] : [];
        }
        return [];
      }),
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
    const events = { emitUpserted: jest.fn() };
    const service = new AdminProductService(
      { createQueryRunner: () => queryRunner } as never,
      { findByCode: jest.fn().mockResolvedValue({ code: current.code, images: [], skinTypes: [], variants }) } as never,
      {} as LookupRepository,
      { getIndex: jest.fn().mockResolvedValue(index), invalidate: jest.fn() } as unknown as CategoryService,
      { next: jest.fn().mockResolvedValue('SP000099') } as unknown as ProductCodeService,
      events as unknown as ProductEventService,
      {} as SettingsService,
    );
    return { service, manager, queries, queryRunner, events };
  };

  it('sửa / tạo / xoá biến thể theo danh sách gửi lên, rồi tính lại tổng kho và giá mặc định trong cùng transaction', async () => {
    const { service, manager, queries, events } = setup([
      variantRow('31', '15ml', 170000, 4),
      variantRow('32', '50ml', 354000, 68),
    ]);

    await service.update({
      code: 'SP002126',
      payload: {
        sale_price: 1,
        stock: 999,
        variants: [
          { variantId: '31', title: '15ml', salePrice: 175000, originalPrice: 210000, stockQuantity: 10 },
          { title: '100ml', salePrice: 600000, stockQuantity: 5 },
        ],
      },
    });

    expect(manager.find).toHaveBeenCalledWith(
      ProductVariant,
      expect.objectContaining({ where: { productId: '5' }, order: { id: 'ASC' }, lock: { mode: 'pessimistic_write' } }),
    );
    expect(manager.update).toHaveBeenCalledWith(
      ProductVariant,
      '31',
      // Chỉ ghi các cột đổi (tên giữ nguyên thì không ghi).
      { salePrice: 175000, originalPrice: 210000, stockQuantity: 10 },
    );
    expect(manager.insert).toHaveBeenCalledWith(
      ProductVariant,
      expect.objectContaining({ productId: '5', title: '100ml', salePrice: 600000, stockQuantity: 5 }),
    );
    expect(manager.delete).toHaveBeenCalledWith(ProductVariant, ['32']);
    expect(queries.filter((query) => query.sql === SYNC_PRODUCT_FROM_VARIANTS_SQL)).toEqual([
      { sql: SYNC_PRODUCT_FROM_VARIANTS_SQL, params: ['5'] },
    ]);
    expect(SYNC_PRODUCT_FROM_VARIANTS_SQL).toMatch(/sum\(stock_quantity\)/);
    // Giá cấp sản phẩm = biến thể bán được VÀ còn hàng đầu tiên theo id; hết hàng cả thì bán được đầu tiên; không có
    // biến thể bán được thì id nhỏ nhất (như priceSourceOf).
    expect(SYNC_PRODUCT_FROM_VARIANTS_SQL).toMatch(
      /ORDER BY \(is_sellable AND coalesce\(sale_price, 0\) > 0\) DESC, \(stock_quantity > 0\) DESC, id\s+LIMIT 1/,
    );
    // Giá, tồn kho cấp sản phẩm gửi kèm bị bỏ qua: chỉ biến thể quyết định.
    for (const call of manager.update.mock.calls.filter((call) => call[0] !== ProductVariant)) {
      expect(call[2]).not.toHaveProperty('salePrice');
      expect(call[2]).not.toHaveProperty('stockQuantity');
    }
    expect(events.emitUpserted).toHaveBeenCalledWith(['5']);
  });

  it('bỏ biến thể đang có đơn giữ hàng (hoặc flash sale đang mở): 409 VARIANT_IN_USE, không ghi gì', async () => {
    const { service, manager, queryRunner, queries } = setup(
      [variantRow('31', '15ml', 170000, 4), variantRow('32', '50ml', 354000, 68)],
      { '32': 'RESERVED' },
    );

    await expect(
      errorPayload(
        service.update({
          code: 'SP002126',
          payload: { variants: [{ variantId: '31', title: '15ml', salePrice: 170000, stockQuantity: 4 }] },
        }),
      ),
    ).resolves.toMatchObject({
      code: 'VARIANT_IN_USE',
      statusCode: 409,
      details: { variantId: '32', reason: 'RESERVED' },
    });
    // Kiểm "đang dùng" xét cả bản ghi cũ chưa có biến thể (thuộc biến thể mặc định 31).
    expect(queries.find((query) => query.sql === VARIANT_IN_USE_SQL)?.params).toEqual(['5', '32', '31']);
    expect(manager.delete).not.toHaveBeenCalled();
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
  });

  it('expectedStockQuantity khác tồn kho hiện tại (đọc dưới khoá): 409 VARIANT_STOCK_CHANGED kèm số hiện tại, không ghi gì', async () => {
    const { service, manager } = setup([variantRow('31', '15ml', 170000, 3)]);

    await expect(
      errorPayload(
        service.update({
          code: 'SP002126',
          payload: {
            variants: [
              { variantId: '31', title: '15ml', salePrice: 170000, stockQuantity: 10, expectedStockQuantity: 4 },
            ],
          },
        }),
      ),
    ).resolves.toMatchObject({
      code: 'VARIANT_STOCK_CHANGED',
      statusCode: 409,
      details: { variantId: '31', current: 3 },
    });
    expect(manager.update).not.toHaveBeenCalledWith(ProductVariant, expect.anything(), expect.anything());
  });

  it('expectedStockQuantity khớp: ghi tồn kho mới; stockQuantity bằng tồn kho hiện tại thì không ghi cột tồn kho', async () => {
    const { service, manager } = setup([variantRow('31', '15ml', 170000, 4), variantRow('32', '50ml', 354000, 68)]);

    await service.update({
      code: 'SP002126',
      payload: {
        variants: [
          { variantId: '31', title: '15ml', salePrice: 170000, stockQuantity: 9, expectedStockQuantity: 4 },
          { variantId: '32', title: '50ml', salePrice: 350000, stockQuantity: 68 },
        ],
      },
    });

    expect(manager.update).toHaveBeenCalledWith(ProductVariant, '31', expect.objectContaining({ stockQuantity: 9 }));
    const call50 = manager.update.mock.calls.find((call) => call[0] === ProductVariant && call[1] === '32');
    expect(call50?.[2]).toMatchObject({ salePrice: 350000 });
    expect(call50?.[2]).not.toHaveProperty('stockQuantity');
  });

  it('ô tồn kho không sửa (stockQuantity = expectedStockQuantity) mà kho vừa đổi: không 409, không ghi tồn kho, không tính lại sản phẩm', async () => {
    // Form mở lúc 15ml còn 4; trong lúc đó có đơn giữ 1 (còn 3). Quản trị chỉ lưu lại form, không đụng ô tồn kho.
    const { service, manager, queries } = setup([
      variantRow('31', '15ml', 170000, 3),
      variantRow('32', '50ml', 354000, 68),
    ]);

    await service.update({
      code: 'SP002126',
      payload: {
        variants: [
          { variantId: '31', title: '15ml', salePrice: 170000, stockQuantity: 4, expectedStockQuantity: 4 },
          { variantId: '32', title: '50ml', salePrice: 354000, stockQuantity: 68, expectedStockQuantity: 68 },
        ],
      },
    });

    expect(manager.update.mock.calls.filter((call) => call[0] === ProductVariant)).toEqual([]);
    expect(queries.some((query) => query.sql === SYNC_PRODUCT_FROM_VARIANTS_SQL)).toBe(false);
  });

  it('lưu lại form không đổi gì ở biến thể có giá gốc 0 hoặc bằng giá bán (form hiện trống): không ghi gì', async () => {
    const zero = Object.assign(variantRow('31', '15ml', 59000, 4), { originalPrice: 0 });
    const equal = Object.assign(variantRow('32', '50ml', 59000, 2), { originalPrice: 59000 });
    const { service, manager, queries } = setup([zero, equal]);

    await service.update({
      code: 'SP002126',
      payload: {
        variants: [
          {
            variantId: '31',
            title: '15ml',
            salePrice: 59000,
            originalPrice: null,
            stockQuantity: 4,
            expectedStockQuantity: 4,
          },
          {
            variantId: '32',
            title: '50ml',
            salePrice: 59000,
            originalPrice: null,
            stockQuantity: 2,
            expectedStockQuantity: 2,
          },
        ],
      },
    });

    expect(manager.update.mock.calls.filter((call) => call[0] === ProductVariant)).toEqual([]);
    expect(queries.some((query) => query.sql === SYNC_PRODUCT_FROM_VARIANTS_SQL)).toBe(false);
  });

  it('ô tồn kho không sửa nhưng sửa giá: ghi giá, không ghi tồn kho, rồi tính lại sản phẩm', async () => {
    const { service, manager, queries } = setup([variantRow('31', '15ml', 170000, 3)]);

    await service.update({
      code: 'SP002126',
      payload: {
        variants: [{ variantId: '31', title: '15ml', salePrice: 165000, stockQuantity: 4, expectedStockQuantity: 4 }],
      },
    });

    const call = manager.update.mock.calls.find((item) => item[0] === ProductVariant && item[1] === '31');
    expect(call?.[2]).toMatchObject({ salePrice: 165000 });
    expect(call?.[2]).not.toHaveProperty('stockQuantity');
    expect(queries.filter((query) => query.sql === SYNC_PRODUCT_FROM_VARIANTS_SQL)).toHaveLength(1);
  });

  it('chỉ đổi tên biến thể: ghi tên, không cần tính lại tồn kho, giá sản phẩm', async () => {
    const { service, manager, queries } = setup([variantRow('31', '15ml', 170000, 4)]);

    await service.update({
      code: 'SP002126',
      payload: {
        variants: [{ variantId: '31', title: '15 ml', salePrice: 170000, stockQuantity: 4, expectedStockQuantity: 4 }],
      },
    });

    expect(manager.update).toHaveBeenCalledWith(ProductVariant, '31', { title: '15 ml' });
    expect(queries.some((query) => query.sql === SYNC_PRODUCT_FROM_VARIANTS_SQL)).toBe(false);
  });

  it('"Đang bán" tắt: ghi is_sellable, cho phép giá 0đ/1đ ở dòng không bán; dòng đang bán vẫn phải > 0', async () => {
    const { service, manager, queries } = setup([
      variantRow('31', '15ml', 170000, 4),
      variantRow('32', 'Tester', 0, 0),
    ]);

    await service.update({
      code: 'SP002126',
      payload: {
        variants: [
          { variantId: '31', title: '15ml', salePrice: 170000, stockQuantity: 4, expectedStockQuantity: 4 },
          {
            variantId: '32',
            title: 'Tester',
            salePrice: 0,
            stockQuantity: 0,
            expectedStockQuantity: 0,
            isSellable: false,
          },
          { title: 'Hàng tặng', salePrice: 1, stockQuantity: 10, isSellable: false },
        ],
      },
    });

    expect(manager.update).toHaveBeenCalledWith(ProductVariant, '32', { isSellable: false });
    expect(manager.insert).toHaveBeenCalledWith(
      ProductVariant,
      expect.objectContaining({ title: 'Hàng tặng', salePrice: 1, isSellable: false }),
    );
    expect(queries.filter((query) => query.sql === SYNC_PRODUCT_FROM_VARIANTS_SQL)).toHaveLength(1);

    await expect(
      errorPayload(
        service.update({
          code: 'SP002126',
          payload: { variants: [{ variantId: '32', title: 'Tester', salePrice: 0, stockQuantity: 0 }] },
        }),
      ),
    ).resolves.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('variants rỗng: 400 VARIANT_REQUIRED', async () => {
    const { service } = setup([variantRow('31', '15ml', 170000, 4)]);

    await expect(errorPayload(service.update({ code: 'SP002126', payload: { variants: [] } }))).resolves.toMatchObject({
      code: 'VARIANT_REQUIRED',
      statusCode: 400,
    });
  });

  it('giá gốc không lớn hơn giá bán: VALIDATION_ERROR', async () => {
    const { service } = setup([variantRow('31', '15ml', 170000, 4)]);

    await expect(
      errorPayload(
        service.update({
          code: 'SP002126',
          payload: {
            variants: [{ variantId: '31', title: '15ml', salePrice: 170000, originalPrice: 170000, stockQuantity: 4 }],
          },
        }),
      ),
    ).resolves.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('form cũ (không gửi variants) ở sản phẩm nhiều biến thể: giá đổi thì ghi vào biến thể mặc định; tồn kho đổi thì VARIANT_REQUIRED', async () => {
    const { service, manager, queries } = setup([
      variantRow('31', '15ml', 170000, 4),
      variantRow('32', '50ml', 354000, 68),
    ]);

    await service.update({ code: 'SP002126', payload: { sale_price: 160000, stock: 72 } });

    expect(manager.update).toHaveBeenCalledWith(ProductVariant, '31', expect.objectContaining({ salePrice: 160000 }));
    expect(queries.some((query) => query.sql === SYNC_PRODUCT_FROM_VARIANTS_SQL)).toBe(true);

    await expect(errorPayload(service.update({ code: 'SP002126', payload: { stock: 80 } }))).resolves.toMatchObject({
      code: 'VARIANT_REQUIRED',
    });
  });

  it('form cũ lưu lại không đổi gì (giá gốc null vì không cao hơn giá bán): không đụng biến thể nào', async () => {
    const { service, manager, queries } = setup([
      variantRow('31', '30ml', 175000, 4),
      variantRow('32', '100ml', 345000, 9),
    ]);
    const current = await manager.findOne(Product, { where: { code: 'SP002126' } });
    Object.assign(current as object, { salePrice: 345000, originalPrice: 345000 });

    await service.update({ code: 'SP002126', payload: { sale_price: 345000, original_price: null, stock: 72 } });

    expect(manager.update.mock.calls.filter((call) => call[0] === ProductVariant)).toEqual([]);
    expect(queries.some((query) => query.sql === SYNC_PRODUCT_FROM_VARIANTS_SQL)).toBe(false);
  });

  it('thêm sản phẩm không gửi variants: tạo biến thể "Mặc định" từ giá và tồn kho của form', async () => {
    const { service, manager, queries } = setup([]);

    await service.create({ name: 'Son Kem Lì', sale_price: 150000, original_price: 180000, stock: 12 });

    expect(manager.insert).toHaveBeenCalledWith(
      ProductVariant,
      expect.objectContaining({
        productId: '99',
        title: 'Mặc định',
        salePrice: 150000,
        originalPrice: 180000,
        stockQuantity: 12,
      }),
    );
    expect(queries.some((query) => query.sql === SYNC_PRODUCT_FROM_VARIANTS_SQL)).toBe(true);
  });

  it('thêm sản phẩm giá 0 không tạo được biến thể: VALIDATION_ERROR', async () => {
    const { service } = setup([]);

    await expect(errorPayload(service.create({ name: 'Son Kem Lì', sale_price: 0 }))).resolves.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });
});

describe('AdminProductService.updateStock: tồn kho theo biến thể', () => {
  const setup = (variants: { id: string }[]) => {
    const query = jest.fn(async (sql: string) => {
      if (sql === STOCK_VARIANTS_SQL) return variants;
      if (sql === SET_VARIANT_STOCK_SQL || sql === ADD_VARIANT_STOCK_SQL) return [{ id: '31' }];
      return [];
    });
    const queryRunner = {
      manager: { query },
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
    };
    const index = { chainOf: () => [], slugChainOf: () => [] };
    const product = { id: '5', code: 'SP002126', images: [], skinTypes: [], stockQuantity: 72 };
    const service = new AdminProductService(
      { createQueryRunner: () => queryRunner } as never,
      { findByCode: jest.fn().mockResolvedValue(product) } as never,
      {} as LookupRepository,
      { getIndex: jest.fn().mockResolvedValue(index) } as unknown as CategoryService,
      {} as ProductCodeService,
      { emitUpserted: jest.fn() } as unknown as ProductEventService,
      {} as SettingsService,
    );
    return { service, query };
  };

  it('sản phẩm nhiều biến thể mà không gửi variantId: 400 VARIANT_REQUIRED', async () => {
    const { service } = setup([{ id: '31' }, { id: '32' }]);

    await expect(errorPayload(service.updateStock({ code: 'SP002126', delta: 5 }))).resolves.toMatchObject({
      code: 'VARIANT_REQUIRED',
    });
  });

  it('cộng vào đúng biến thể (an toàn khi đang có đơn) rồi tính lại tổng kho và giá sản phẩm', async () => {
    const { service, query } = setup([{ id: '31' }, { id: '32' }]);

    await service.updateStock({ code: 'SP002126', variantId: '32', delta: 5 });

    expect(query).toHaveBeenCalledWith(ADD_VARIANT_STOCK_SQL, [5, '32', '5']);
    expect(ADD_VARIANT_STOCK_SQL).toMatch(/stock_quantity \+ \$1 >= 0/);
    // Biến thể làm nguồn giá có thể vừa hết hàng / có hàng lại: đồng bộ cả giá, không chỉ tổng tồn kho.
    expect(query).toHaveBeenCalledWith(SYNC_PRODUCT_FROM_VARIANTS_SQL, ['5']);
  });

  it('sản phẩm một biến thể: bỏ trống variantId được', async () => {
    const { service, query } = setup([{ id: '31' }]);

    await service.updateStock({ code: 'SP002126', stock: 9 });

    expect(query).toHaveBeenCalledWith(SET_VARIANT_STOCK_SQL, [9, '31', '5']);
  });
});

describe('AdminProductService.update: bộ ảnh sản phẩm (images[] thay cả bộ, ảnh đầu là ảnh đại diện)', () => {
  const A = 'https://cdn.example/a.png';
  const B = 'https://cdn.example/b.png';
  const C = 'https://cdn.example/c.png';
  const D = 'https://cdn.example/d.png';

  /** Sản phẩm SP000012 (id 12), không biến thể, đang có ảnh A (đại diện), B, C. */
  const setup = () => {
    const existing = [
      { id: '101', productId: '12', url: A, publicId: 'media/a', sortOrder: 0, isPrimary: true },
      { id: '102', productId: '12', url: B, publicId: 'media/b', sortOrder: 1, isPrimary: false },
      { id: '103', productId: '12', url: C, publicId: null, sortOrder: 2, isPrimary: false },
    ];
    const manager = {
      findOne: jest.fn().mockResolvedValue({ id: '12', code: 'SP000012', name: 'Kem', slug: 'kem' }),
      find: jest.fn(async (entity: unknown) => (entity === ProductImage ? existing : [])),
      insert: jest.fn().mockResolvedValue({ identifiers: [{ id: '999' }] }),
      update: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(undefined),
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
    const events = { emitUpserted: jest.fn() };
    const service = new AdminProductService(
      { createQueryRunner: () => queryRunner } as never,
      { findByCode: jest.fn().mockResolvedValue({ code: 'SP000012', images: [], skinTypes: [] }) } as never,
      {} as LookupRepository,
      {
        getIndex: jest.fn().mockResolvedValue({ chainOf: () => [], slugChainOf: () => [] }),
        invalidate: jest.fn(),
      } as unknown as CategoryService,
      {} as ProductCodeService,
      events as unknown as ProductEventService,
      {} as SettingsService,
    );
    const imageUpdates = () =>
      manager.update.mock.calls.filter(([entity]) => entity === ProductImage).map(([, id, patch]) => [id, patch]);
    return { service, manager, events, imageUpdates };
  };

  it('giữ dòng cũ cùng đường dẫn (không mất public_id), chỉ thêm ảnh mới; phát sự kiện sản phẩm', async () => {
    const { service, manager, events } = setup();

    await service.update({ code: 'SP000012', payload: { images: [A, B, C, D], image_url: A } });

    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.insert).toHaveBeenCalledTimes(1);
    expect(manager.insert).toHaveBeenCalledWith(ProductImage, {
      productId: '12',
      url: D,
      publicId: null,
      sortOrder: 3,
      isPrimary: false,
    });
    expect(events.emitUpserted).toHaveBeenCalledWith(['12']);
  });

  it('đổi thứ tự: ghi lại sort_order, ảnh đầu mới là ảnh đại diện, không thêm / xoá dòng nào', async () => {
    const { service, manager, imageUpdates } = setup();

    await service.update({ code: 'SP000012', payload: { images: [C, A, B], image_url: C } });

    expect(manager.insert).not.toHaveBeenCalled();
    expect(manager.delete).not.toHaveBeenCalled();
    expect(imageUpdates()).toEqual([
      ['103', { sortOrder: 0, isPrimary: true }],
      ['101', { sortOrder: 1, isPrimary: false }],
      ['102', { sortOrder: 2, isPrimary: false }],
    ]);
  });

  it('đặt ảnh đại diện (đưa lên đầu): chỉ dòng đổi vị trí mới được ghi', async () => {
    const { service, imageUpdates } = setup();

    await service.update({ code: 'SP000012', payload: { images: [B, A, C], image_url: B } });

    expect(imageUpdates()).toEqual([
      ['102', { sortOrder: 0, isPrimary: true }],
      ['101', { sortOrder: 1, isPrimary: false }],
    ]);
  });

  it('xoá ảnh: dòng không còn trong bộ bị xoá, ảnh còn lại dồn vị trí', async () => {
    const { service, manager, imageUpdates } = setup();

    await service.update({ code: 'SP000012', payload: { images: [A, C], image_url: A } });

    expect(manager.delete).toHaveBeenCalledWith(ProductImage, ['102']);
    expect(manager.insert).not.toHaveBeenCalled();
    expect(imageUpdates()).toEqual([['103', { sortOrder: 1, isPrimary: false }]]);
  });

  it('xoá hết ảnh: images [] (form đã hỏi xác nhận) xoá mọi dòng ảnh', async () => {
    const { service, manager } = setup();

    await service.update({ code: 'SP000012', payload: { images: [], image_url: '' } });

    expect(manager.delete).toHaveBeenCalledWith(ProductImage, ['101', '102', '103']);
    expect(manager.insert).not.toHaveBeenCalled();
  });

  it('không gửi trường ảnh nào thì không đụng bộ ảnh', async () => {
    const { service, manager } = setup();

    await service.update({ code: 'SP000012', payload: { name: 'Kem' } });

    expect(manager.find).not.toHaveBeenCalledWith(ProductImage, expect.anything());
    expect(manager.delete).not.toHaveBeenCalled();
  });
});
