import { RpcException } from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { FlashSaleCacheService } from '../../flash-sale/services/flash-sale-cache.service';
import { ProductEventService } from '../../product/services/product-event.service';
import { PRICE_SOURCE_ORDER_SQL, SYNC_PRODUCT_PRICES_SQL } from '../../product/utils/price-source.sql';
import { RESERVATION_STATUS } from '../entities/stock-reservation.entity';
import {
  LOCK_PRODUCTS_SQL,
  LOCK_VARIANTS_SQL,
  RETURN_FLASH_QUOTA_SQL,
  RETURN_VARIANT_STOCK_SQL,
  StockService,
  TAKE_FLASH_QUOTA_SQL,
  TAKE_PRODUCT_STOCK_SQL,
  TAKE_VARIANT_STOCK_SQL,
} from './stock.service';

// @nestjs/typeorm 12 chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được; test tự truyền đồ giả vào constructor.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));

interface Call {
  sql: string;
  params: unknown[];
}

interface VariantRow {
  id: string;
  product_id: string;
  title: string;
  sale_price: number | null;
  stock_quantity: number;
  is_sellable?: boolean;
}

/**
 * QueryRunner giả: ghi lại mọi câu lệnh, trả kết quả theo `answer`. Giữ đúng hình dạng TypeORM trả khi gọi
 * `query(sql, params, true)`: `{ records, affected }`. Câu khoá biến thể trả `variants`.
 */
const setup = (options: {
  existing?: number;
  products?: { id: string; code: string; stockQuantity: number; isActive: boolean; salePrice: number }[];
  variants?: VariantRow[];
  answer?: (sql: string, params: unknown[]) => { records?: unknown[]; affected?: number } | undefined;
}) => {
  const calls: Call[] = [];
  const insert = jest.fn().mockResolvedValue(undefined);
  const builder = {
    select: () => builder,
    where: () => builder,
    orderBy: () => builder,
    setLock: () => builder,
    getMany: jest.fn().mockResolvedValue(options.products ?? []),
  };
  const queryRunner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      const answered = options.answer?.(sql, params);
      if (answered) return answered;
      if (sql === LOCK_VARIANTS_SQL) return { records: options.variants ?? [], affected: 0 };
      return { records: [], affected: 1 };
    }),
    manager: {
      count: jest.fn().mockResolvedValue(options.existing ?? 0),
      createQueryBuilder: () => builder,
      insert,
    },
  };
  const dataSource = { createQueryRunner: () => queryRunner } as unknown as DataSource;
  const events = { emitUpserted: jest.fn() } as unknown as ProductEventService;
  const cache = { refresh: jest.fn().mockResolvedValue(undefined) };
  const service = new StockService(dataSource, events, cache as unknown as FlashSaleCacheService);
  return { service, calls, insert, queryRunner, cache };
};

const product = (id: string, code: string, overrides = {}) => ({
  id,
  code,
  stockQuantity: 50,
  isActive: true,
  salePrice: 159_000,
  ...overrides,
});

const variant = (id: string, productId: string, overrides: Partial<VariantRow> = {}): VariantRow => ({
  id,
  product_id: productId,
  title: `V${id}`,
  sale_price: 159_000,
  stock_quantity: 25,
  ...overrides,
});

const errorPayload = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RpcException) return error.getError();
    throw error;
  }
  throw new Error('Không ném lỗi');
};

const sqlOf = (calls: Call[], sql: string) => calls.filter((call) => call.sql === sql);

describe('StockService.reserve: biến thể là đơn vị giữ hàng', () => {
  // SP002126: 15ml (id 31, mặc định) 170.000đ còn 4; 50ml (id 32) 354.000đ còn 68.
  const products = [product('5', 'SP002126', { stockQuantity: 72, salePrice: 170_000 })];
  const variants = [
    variant('31', '5', { title: '15ml', sale_price: 170_000, stock_quantity: 4 }),
    variant('32', '5', { title: '50ml', sale_price: 354_000, stock_quantity: 68 }),
  ];

  it('trừ đúng tồn kho biến thể (điều kiện >= số lượng) và trừ tồn kho sản phẩm trong cùng transaction', async () => {
    const { service, calls, insert, queryRunner } = setup({ products, variants });

    await service.reserve({
      orderCode: 'DH000200',
      customerCode: 'KH0001',
      items: [{ productCode: 'SP002126', variantId: '32', quantity: 3 }],
    });

    expect(sqlOf(calls, LOCK_VARIANTS_SQL)).toEqual([{ sql: LOCK_VARIANTS_SQL, params: [['5']] }]);
    expect(LOCK_VARIANTS_SQL).toMatch(/ORDER BY id/);
    expect(LOCK_VARIANTS_SQL).toMatch(/FOR UPDATE/);
    expect(sqlOf(calls, TAKE_VARIANT_STOCK_SQL)).toEqual([{ sql: TAKE_VARIANT_STOCK_SQL, params: [3, '32'] }]);
    expect(TAKE_VARIANT_STOCK_SQL).toMatch(/stock_quantity >= \$1/);
    expect(sqlOf(calls, TAKE_PRODUCT_STOCK_SQL)).toEqual([{ sql: TAKE_PRODUCT_STOCK_SQL, params: [3, '5'] }]);
    expect(TAKE_PRODUCT_STOCK_SQL).toMatch(/reserved_quantity = reserved_quantity \+ \$1/);
    // Biến thể trước, sản phẩm sau, cùng một transaction.
    const order = calls.map((call) => call.sql);
    expect(order.indexOf(TAKE_VARIANT_STOCK_SQL)).toBeLessThan(order.indexOf(TAKE_PRODUCT_STOCK_SQL));
    // Tồn kho biến thể đổi: đồng bộ giá cấp sản phẩm (biến thể làm nguồn giá có thể vừa hết hàng), một lần mỗi đơn,
    // sau khi đã trừ kho, trong cùng transaction.
    expect(sqlOf(calls, SYNC_PRODUCT_PRICES_SQL)).toEqual([{ sql: SYNC_PRODUCT_PRICES_SQL, params: [['5']] }]);
    expect(order.indexOf(TAKE_PRODUCT_STOCK_SQL)).toBeLessThan(order.indexOf(SYNC_PRODUCT_PRICES_SQL));
    expect(insert.mock.calls[0][1]).toEqual([
      expect.objectContaining({ productId: '5', variantId: '32', quantity: 3, flashSaleItemId: null }),
    ]);
    expect(queryRunner.commitTransaction).toHaveBeenCalled();
  });

  it('hai biến thể của cùng sản phẩm trong một đơn: hai dòng giữ hàng, theo thứ tự id biến thể', async () => {
    const { service, calls, insert } = setup({ products, variants });

    await service.reserve({
      orderCode: 'DH000201',
      customerCode: 'KH0001',
      items: [
        { productCode: 'SP002126', variantId: '32', quantity: 1 },
        { productCode: 'SP002126', variantId: '31', quantity: 2 },
      ],
    });

    expect(sqlOf(calls, TAKE_VARIANT_STOCK_SQL).map((call) => call.params)).toEqual([
      [2, '31'],
      [1, '32'],
    ]);
    expect(insert.mock.calls[0][1].map((row: { variantId: string }) => row.variantId)).toEqual(['31', '32']);
  });

  it('dòng không có variantId (đơn, saga cũ): giữ hàng của biến thể mặc định (id nhỏ nhất)', async () => {
    const { service, calls, insert } = setup({ products, variants });

    await service.reserve({
      orderCode: 'DH000202',
      customerCode: 'KH0001',
      items: [{ productCode: 'SP002126', quantity: 1 }],
    });

    expect(sqlOf(calls, TAKE_VARIANT_STOCK_SQL).map((call) => call.params)).toEqual([[1, '31']]);
    expect(insert.mock.calls[0][1][0]).toMatchObject({ variantId: '31' });
  });

  it('biến thể thiếu hàng: OUT_OF_STOCK kèm productId, variantId, available; không trừ gì', async () => {
    const { service, calls, insert, queryRunner } = setup({ products, variants });

    await expect(
      errorPayload(
        service.reserve({
          orderCode: 'DH000203',
          customerCode: 'KH0001',
          items: [{ productCode: 'SP002126', variantId: '31', quantity: 5 }],
        }),
      ),
    ).resolves.toMatchObject({
      code: 'OUT_OF_STOCK',
      statusCode: 400,
      details: { productId: 'SP002126', productCode: 'SP002126', variantId: '31', available: 4, requested: 5 },
    });
    expect(sqlOf(calls, TAKE_VARIANT_STOCK_SQL)).toEqual([]);
    expect(insert).not.toHaveBeenCalled();
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
  });

  it('câu trừ tồn biến thể không đổi dòng nào (đơn khác vừa lấy hết): OUT_OF_STOCK', async () => {
    const { service, insert } = setup({
      products,
      variants,
      answer: (sql) => (sql === TAKE_VARIANT_STOCK_SQL ? { records: [], affected: 0 } : undefined),
    });

    await expect(
      errorPayload(
        service.reserve({
          orderCode: 'DH000204',
          customerCode: 'KH0001',
          items: [{ productCode: 'SP002126', variantId: '32', quantity: 1 }],
        }),
      ),
    ).resolves.toMatchObject({ code: 'OUT_OF_STOCK', details: { variantId: '32' } });
    expect(insert).not.toHaveBeenCalled();
  });

  it('variantId không thuộc sản phẩm: VARIANT_INVALID', async () => {
    const { service } = setup({ products, variants });

    await expect(
      errorPayload(
        service.reserve({
          orderCode: 'DH000205',
          customerCode: 'KH0001',
          items: [{ productCode: 'SP002126', variantId: '999', quantity: 1 }],
        }),
      ),
    ).resolves.toMatchObject({ code: 'VARIANT_INVALID', statusCode: 400, details: { variantId: '999' } });
  });

  it('biến thể không bán (is_sellable false hoặc giá 0đ) dù còn hàng: VARIANT_INVALID, không trừ gì', async () => {
    const withGift = [
      ...variants,
      variant('33', '5', {
        title: '1 Túi (HÀNG TẶNG KHÔNG BÁN)',
        sale_price: 1,
        stock_quantity: 55,
        is_sellable: false,
      }),
      variant('34', '5', { title: 'Tester', sale_price: 0, stock_quantity: 5 }),
    ];
    for (const variantId of ['33', '34']) {
      const { service, calls, insert } = setup({ products, variants: withGift });

      await expect(
        errorPayload(
          service.reserve({
            orderCode: 'DH000206',
            customerCode: 'KH0001',
            items: [{ productCode: 'SP002126', variantId, quantity: 1 }],
          }),
        ),
      ).resolves.toMatchObject({ code: 'VARIANT_INVALID', statusCode: 400, details: { variantId } });
      expect(sqlOf(calls, TAKE_VARIANT_STOCK_SQL)).toEqual([]);
      expect(insert).not.toHaveBeenCalled();
    }
    expect(LOCK_VARIANTS_SQL).toMatch(/is_sellable/);
  });
});

describe('StockService.reserve với flash sale (quy tắc 5)', () => {
  const request = {
    orderCode: 'DH000100',
    customerCode: 'KH0001',
    items: [
      { productCode: 'SP000002', quantity: 1 },
      { productCode: 'SP000001', variantId: '52', quantity: 2, flashSaleItemId: '12' },
    ],
  };
  const products = [product('5', 'SP000001'), product('9', 'SP000002', { salePrice: 80_000 })];
  const variants = [
    variant('51', '5', { sale_price: 159_000 }),
    variant('52', '5', { sale_price: 210_000 }),
    variant('90', '9', { sale_price: 80_000 }),
  ];

  it('trừ suất với điều kiện đúng sản phẩm, đúng biến thể được gắn suất, giá thường của BIẾN THỂ; lưu flash_sale_item_id', async () => {
    const { service, calls, insert, queryRunner, cache } = setup({ products, variants });

    const result = await service.reserve(request);

    // Tham số: số lượng, dòng flash, sản phẩm, giá biến thể, biến thể mua, biến thể mặc định.
    expect(sqlOf(calls, TAKE_FLASH_QUOTA_SQL)).toEqual([
      { sql: TAKE_FLASH_QUOTA_SQL, params: [2, '12', '5', 210_000, '52', '51'] },
    ]);
    expect(TAKE_FLASH_QUOTA_SQL).toMatch(/i\.product_id = \$3/);
    // Dòng flash cũ chưa gắn biến thể thuộc biến thể mặc định.
    expect(TAKE_FLASH_QUOTA_SQL).toMatch(/COALESCE\(i\.variant_id, \$6::bigint\) IS NOT DISTINCT FROM \$5::bigint/);
    expect(TAKE_FLASH_QUOTA_SQL).toMatch(/s\.is_active/);
    expect(TAKE_FLASH_QUOTA_SQL).toMatch(/s\.ends_at > now\(\)/);
    expect(TAKE_FLASH_QUOTA_SQL).toMatch(/i\.sold \+ \$1 <= i\.quota/);
    expect(TAKE_FLASH_QUOTA_SQL).toMatch(/i\.flash_price < \$4/);

    expect(insert.mock.calls[0][1]).toEqual([
      expect.objectContaining({
        productId: '5',
        variantId: '52',
        quantity: 2,
        flashSaleItemId: '12',
        flashQuantity: 2,
      }),
      expect.objectContaining({
        productId: '9',
        variantId: '90',
        quantity: 1,
        flashSaleItemId: null,
        flashQuantity: 0,
      }),
    ]);
    expect(queryRunner.commitTransaction).toHaveBeenCalled();
    expect(result.flashChanged).toBe(true);
    expect(cache.refresh).toHaveBeenCalled();
  });

  it('không trừ được suất (hết suất, hết giờ, suất gắn biến thể khác…): FLASH_SALE_UNAVAILABLE 409, hoàn tác cả đơn', async () => {
    const { service, insert, queryRunner } = setup({
      products,
      variants,
      answer: (sql) => (sql === TAKE_FLASH_QUOTA_SQL ? { records: [], affected: 0 } : undefined),
    });

    await expect(errorPayload(service.reserve(request))).resolves.toMatchObject({
      code: 'FLASH_SALE_UNAVAILABLE',
      statusCode: 409,
      details: { productCode: 'SP000001', variantId: '52' },
    });
    expect(insert).not.toHaveBeenCalled();
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
    expect(queryRunner.commitTransaction).not.toHaveBeenCalled();
  });

  it('mua biến thể khác (dòng giá thường): không đụng tới bảng flash và không nạp lại bộ nhớ đệm', async () => {
    const { service, calls, cache } = setup({ products, variants });

    await service.reserve({ ...request, items: [{ productCode: 'SP000001', variantId: '51', quantity: 1 }] });

    expect(calls.some((call) => call.sql === TAKE_FLASH_QUOTA_SQL)).toBe(false);
    expect(cache.refresh).not.toHaveBeenCalled();
  });

  it('gọi lặp (đơn đã có bản ghi giữ hàng): không trừ suất lần nữa', async () => {
    const { service, calls } = setup({ existing: 2, products, variants });

    await expect(service.reserve(request)).resolves.toMatchObject({ affected: 0 });
    expect(calls.some((call) => call.sql === TAKE_FLASH_QUOTA_SQL)).toBe(false);
  });

  it('flashSaleItemId không phải chuỗi số: VALIDATION_ERROR, không mở transaction', async () => {
    const { service, queryRunner } = setup({});

    await expect(
      errorPayload(
        service.reserve({ ...request, items: [{ productCode: 'SP000001', quantity: 1, flashSaleItemId: '1; DROP' }] }),
      ),
    ).resolves.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(queryRunner.startTransaction).not.toHaveBeenCalled();
  });
});

describe('StockService.release / commit (quy tắc 6)', () => {
  const closedRows = [
    { product_id: '9', variant_id: '90', quantity: 1, flash_sale_item_id: null, flash_quantity: 0 },
    { product_id: '5', variant_id: '52', quantity: 2, flash_sale_item_id: '12', flash_quantity: 2 },
    // Bản ghi giữ hàng cũ (trước khi có biến thể): trả về biến thể mặc định.
    { product_id: '5', variant_id: null, quantity: 1, flash_sale_item_id: null, flash_quantity: 0 },
  ];
  const answerWith = (rows: unknown[]) => (sql: string) =>
    sql.startsWith('UPDATE stock_reservations') ? { records: rows, affected: rows.length } : undefined;

  it('trả hàng: cộng lại đúng biến thể (dòng cũ: biến thể mặc định), sản phẩm, rồi trả suất; không xuống dưới 0', async () => {
    const { service, calls, cache } = setup({ answer: answerWith(closedRows) });

    const result = await service.release({ orderCode: 'DH000100' });

    const closing = calls.find((call) => call.sql.startsWith('UPDATE stock_reservations')) as Call;
    expect(closing.sql).toMatch(/RETURNING product_id, variant_id, quantity, flash_sale_item_id, flash_quantity/);
    expect(closing.params).toEqual([RESERVATION_STATUS.RELEASED, 'DH000100', RESERVATION_STATUS.RESERVED]);

    // Khoá sản phẩm trước (cùng thứ tự với lúc giữ hàng), rồi mới cộng biến thể.
    expect(sqlOf(calls, LOCK_PRODUCTS_SQL)).toEqual([{ sql: LOCK_PRODUCTS_SQL, params: [['5', '9']] }]);
    expect(sqlOf(calls, RETURN_VARIANT_STOCK_SQL).map((call) => call.params)).toEqual([
      [2, '52', '5'],
      [1, null, '5'],
      [1, '90', '9'],
    ]);
    expect(RETURN_VARIANT_STOCK_SQL).toMatch(
      /COALESCE\(\$2::bigint, \(SELECT min\(id\) FROM product_variants WHERE product_id = \$3\)\)/,
    );
    expect(
      calls
        .filter((call) => call.sql.includes('UPDATE products') && call.sql !== SYNC_PRODUCT_PRICES_SQL)
        .map((call) => call.params[1]),
    ).toEqual(['5', '5', '9']);
    // Hàng trả về biến thể: đồng bộ lại giá cấp sản phẩm của mọi sản phẩm trong đơn bằng một câu lệnh.
    expect(sqlOf(calls, SYNC_PRODUCT_PRICES_SQL)).toEqual([{ sql: SYNC_PRODUCT_PRICES_SQL, params: [['5', '9']] }]);
    expect(sqlOf(calls, RETURN_FLASH_QUOTA_SQL)).toEqual([{ sql: RETURN_FLASH_QUOTA_SQL, params: [2, '12'] }]);
    expect(RETURN_FLASH_QUOTA_SQL).toMatch(/GREATEST\(sold - \$1, 0\)/);
    const order = calls.map((call) => call.sql).filter((sql) => !sql.startsWith('SELECT'));
    expect(order.indexOf(RETURN_FLASH_QUOTA_SQL)).toBe(order.length - 1);
    expect(result).toMatchObject({ affected: 3, flashChanged: true });
    expect(cache.refresh).toHaveBeenCalled();
  });

  it('gọi trả lần hai (saga hoàn tác rồi hết hạn thanh toán): không còn dòng RESERVED nên không trả gì lần nữa', async () => {
    const { service, calls, cache } = setup({ answer: answerWith([]) });

    await expect(service.release({ orderCode: 'DH000100' })).resolves.toMatchObject({ affected: 0 });
    expect(calls.some((call) => call.sql === RETURN_FLASH_QUOTA_SQL)).toBe(false);
    expect(calls.some((call) => call.sql === RETURN_VARIANT_STOCK_SQL)).toBe(false);
    expect(cache.refresh).not.toHaveBeenCalled();
  });

  it('chốt đơn đã giao: không đổi suất flash, không cộng lại tồn kho biến thể', async () => {
    const { service, calls } = setup({ answer: answerWith(closedRows) });

    const result = await service.commit({ orderCode: 'DH000100' });

    expect(calls.some((call) => call.sql === RETURN_FLASH_QUOTA_SQL)).toBe(false);
    expect(calls.some((call) => call.sql === RETURN_VARIANT_STOCK_SQL)).toBe(false);
    // Tồn kho biến thể không đổi lúc chốt: giá cấp sản phẩm không cần đồng bộ.
    expect(calls.some((call) => call.sql === SYNC_PRODUCT_PRICES_SQL)).toBe(false);
    expect(result.flashChanged).toBe(false);
  });
});

describe('SYNC_PRODUCT_PRICES_SQL: giá cấp sản phẩm theo biến thể làm nguồn giá', () => {
  it('bán được và còn hàng trước, rồi bán được, rồi id nhỏ nhất (như priceSourceOf); không đụng tồn kho', () => {
    expect(PRICE_SOURCE_ORDER_SQL).toBe(
      '(is_sellable AND coalesce(sale_price, 0) > 0) DESC, (stock_quantity > 0) DESC, id',
    );
    expect(SYNC_PRODUCT_PRICES_SQL).toContain(`ORDER BY product_id, ${PRICE_SOURCE_ORDER_SQL}`);
    expect(SYNC_PRODUCT_PRICES_SQL).toMatch(/product_id = ANY\(\$1::bigint\[\]\)/);
    expect(SYNC_PRODUCT_PRICES_SQL).not.toMatch(/SET[\s\S]*stock_quantity\s*=/);
  });
});
