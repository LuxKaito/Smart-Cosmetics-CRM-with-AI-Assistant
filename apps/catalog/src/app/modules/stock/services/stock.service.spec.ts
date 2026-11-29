import { RpcException } from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { FlashSaleCacheService } from '../../flash-sale/services/flash-sale-cache.service';
import { ProductEventService } from '../../product/services/product-event.service';
import { RESERVATION_STATUS } from '../entities/stock-reservation.entity';
import { RETURN_FLASH_QUOTA_SQL, StockService, TAKE_FLASH_QUOTA_SQL } from './stock.service';

// @nestjs/typeorm 12 chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được; test tự truyền đồ giả vào constructor.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));

interface Call {
  sql: string;
  params: unknown[];
}

/**
 * QueryRunner giả: ghi lại mọi câu lệnh, trả kết quả theo `answer`. Giữ đúng hình dạng TypeORM trả khi gọi
 * `query(sql, params, true)`: `{ records, affected }`.
 */
const setup = (options: {
  existing?: number;
  products?: { id: string; code: string; stockQuantity: number; isActive: boolean; salePrice: number }[];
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
      return options.answer?.(sql, params) ?? { records: [], affected: 1 };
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

const errorPayload = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RpcException) return error.getError();
    throw error;
  }
  throw new Error('Không ném lỗi');
};

describe('StockService.reserve với flash sale (quy tắc 5)', () => {
  const request = {
    orderCode: 'DH000100',
    customerCode: 'KH0001',
    items: [
      { productCode: 'SP000002', quantity: 1 },
      { productCode: 'SP000001', quantity: 2, flashSaleItemId: '12' },
    ],
  };

  it('trừ suất trong cùng transaction với điều kiện đúng sản phẩm, giá thường hiện tại; lưu flash_sale_item_id', async () => {
    const { service, calls, insert, queryRunner, cache } = setup({
      products: [product('5', 'SP000001'), product('9', 'SP000002', { salePrice: 80_000 })],
    });

    const result = await service.reserve(request);

    const flash = calls.filter((call) => call.sql === TAKE_FLASH_QUOTA_SQL);
    expect(flash).toEqual([{ sql: TAKE_FLASH_QUOTA_SQL, params: [2, '12', '5', 159_000] }]);
    // Câu lệnh trừ suất tự chứa mọi điều kiện: đúng sản phẩm, đợt chưa dừng và trong giờ, đủ suất, dưới giá thường.
    expect(TAKE_FLASH_QUOTA_SQL).toMatch(/i\.product_id = \$3/);
    expect(TAKE_FLASH_QUOTA_SQL).toMatch(/s\.is_active/);
    expect(TAKE_FLASH_QUOTA_SQL).toMatch(/s\.ends_at > now\(\)/);
    expect(TAKE_FLASH_QUOTA_SQL).toMatch(/i\.sold \+ \$1 <= i\.quota/);
    expect(TAKE_FLASH_QUOTA_SQL).toMatch(/i\.flash_price < \$4/);

    expect(insert.mock.calls[0][1]).toEqual([
      expect.objectContaining({ productId: '5', quantity: 2, flashSaleItemId: '12', flashQuantity: 2 }),
      expect.objectContaining({ productId: '9', quantity: 1, flashSaleItemId: null, flashQuantity: 0 }),
    ]);
    expect(queryRunner.commitTransaction).toHaveBeenCalled();
    expect(result.flashChanged).toBe(true);
    expect(cache.refresh).toHaveBeenCalled();
  });

  it('không trừ được suất (hết suất, hết giờ, dòng thuộc sản phẩm khác…): FLASH_SALE_UNAVAILABLE 409, hoàn tác cả đơn', async () => {
    const { service, insert, queryRunner } = setup({
      products: [product('5', 'SP000001'), product('9', 'SP000002')],
      answer: (sql) => (sql === TAKE_FLASH_QUOTA_SQL ? { records: [], affected: 0 } : undefined),
    });

    await expect(errorPayload(service.reserve(request))).resolves.toMatchObject({
      code: 'FLASH_SALE_UNAVAILABLE',
      statusCode: 409,
      details: { productCode: 'SP000001' },
    });
    expect(insert).not.toHaveBeenCalled();
    expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
    expect(queryRunner.commitTransaction).not.toHaveBeenCalled();
  });

  it('đơn không có dòng flash thì không đụng tới bảng flash và không nạp lại bộ nhớ đệm', async () => {
    const { service, calls, cache } = setup({ products: [product('9', 'SP000002')] });

    await service.reserve({ ...request, items: [{ productCode: 'SP000002', quantity: 1 }] });

    expect(calls.some((call) => call.sql === TAKE_FLASH_QUOTA_SQL)).toBe(false);
    expect(cache.refresh).not.toHaveBeenCalled();
  });

  it('gọi lặp (đơn đã có bản ghi giữ hàng): không trừ suất lần nữa', async () => {
    const { service, calls } = setup({ existing: 2, products: [product('5', 'SP000001')] });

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
    { product_id: '9', quantity: 1, flash_sale_item_id: null, flash_quantity: 0 },
    { product_id: '5', quantity: 2, flash_sale_item_id: '12', flash_quantity: 2 },
  ];
  const answerWith = (rows: unknown[]) => (sql: string) =>
    sql.startsWith('UPDATE stock_reservations') ? { records: rows, affected: rows.length } : undefined;

  it('trả hàng: trả suất theo đúng các dòng vừa chuyển khỏi RESERVED, không xuống dưới 0', async () => {
    const { service, calls, cache } = setup({ answer: answerWith(closedRows) });

    const result = await service.release({ orderCode: 'DH000100' });

    const closing = calls.find((call) => call.sql.startsWith('UPDATE stock_reservations')) as Call;
    expect(closing.sql).toMatch(/RETURNING product_id, quantity, flash_sale_item_id, flash_quantity/);
    expect(closing.params).toEqual([RESERVATION_STATUS.RELEASED, 'DH000100', RESERVATION_STATUS.RESERVED]);
    expect(calls.filter((call) => call.sql === RETURN_FLASH_QUOTA_SQL)).toEqual([
      { sql: RETURN_FLASH_QUOTA_SQL, params: [2, '12'] },
    ]);
    expect(RETURN_FLASH_QUOTA_SQL).toMatch(/GREATEST\(sold - \$1, 0\)/);
    // Phần sản phẩm cập nhật trước, theo thứ tự id (5 rồi 9), rồi mới tới suất flash.
    const order = calls.map((call) => call.sql).filter((sql) => !sql.startsWith('SELECT'));
    expect(order.indexOf(RETURN_FLASH_QUOTA_SQL)).toBe(order.length - 1);
    expect(calls.filter((call) => call.sql.includes('UPDATE products')).map((call) => call.params[1])).toEqual([
      '5',
      '9',
    ]);
    expect(result).toMatchObject({ affected: 2, flashChanged: true });
    expect(cache.refresh).toHaveBeenCalled();
  });

  it('gọi trả lần hai (saga hoàn tác rồi hết hạn thanh toán): không còn dòng RESERVED nên không trả suất lần nữa', async () => {
    const { service, calls, cache } = setup({ answer: answerWith([]) });

    await expect(service.release({ orderCode: 'DH000100' })).resolves.toMatchObject({ affected: 0 });
    expect(calls.some((call) => call.sql === RETURN_FLASH_QUOTA_SQL)).toBe(false);
    expect(cache.refresh).not.toHaveBeenCalled();
  });

  it('chốt đơn đã giao: không đổi suất flash', async () => {
    const { service, calls } = setup({ answer: answerWith(closedRows) });

    const result = await service.commit({ orderCode: 'DH000100' });

    expect(calls.some((call) => call.sql === RETURN_FLASH_QUOTA_SQL)).toBe(false);
    expect(result.flashChanged).toBe(false);
  });
});
