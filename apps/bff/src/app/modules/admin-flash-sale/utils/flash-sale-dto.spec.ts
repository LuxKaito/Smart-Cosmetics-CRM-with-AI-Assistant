import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { AdminFlashSaleListQueryDto, FlashSalePayloadDto } from '@common/interfaces/gateway/flash-sale/flash-sale.dto';

/** Kiểm như ValidationPipe của BFF: chuyển kiểu rồi kiểm ràng buộc; trả đường dẫn các trường lỗi (kể cả lồng nhau). */
const check = async <T extends object>(type: new () => T, body: Record<string, unknown>) => {
  const dto = plainToInstance(type, body);
  const paths = (errors: ValidationError[], prefix = ''): string[] =>
    errors.flatMap((error) => {
      const path = prefix ? `${prefix}.${error.property}` : error.property;
      return error.children?.length ? paths(error.children, path) : [path];
    });
  return { dto, fields: paths(await validate(dto)) };
};

const body = (items: unknown[] = [{ product_code: 'SP000001', flash_price: 99000, quota: 100 }]) => ({
  name: 'Flash Sale cuối tuần',
  starts_at: '2026-11-29T01:00:00.000Z',
  ends_at: '2026-12-02T01:00:00.000Z',
  items,
});

describe('FlashSalePayloadDto', () => {
  it('nhận variantId (hoặc variant_id) của biến thể được gắn suất; sai dạng thì lỗi', async () => {
    const ok = await check(
      FlashSalePayloadDto,
      body([{ product_code: 'SP002126', variantId: '15132', flash_price: 300000, quota: 5 }]),
    );
    expect(ok.fields).toEqual([]);
    expect(ok.dto.items[0].variantId).toBe('15132');
    const bad = await check(
      FlashSalePayloadDto,
      body([{ product_code: 'SP002126', variantId: 'x', flash_price: 300000, quota: 5 }]),
    );
    expect(bad.fields).toEqual(['items.0.variantId']);
  });

  it('thân hợp lệ; per_order_limit bỏ trống được', async () => {
    const { dto, fields } = await check(FlashSalePayloadDto, body());
    expect(fields).toEqual([]);
    expect(dto.items[0].flash_price).toBe(99000);
  });

  it('chuyển số dạng chuỗi trong items thành số', async () => {
    const { dto, fields } = await check(
      FlashSalePayloadDto,
      body([{ product_code: 'SP000001', flash_price: '99000', quota: '5' }]),
    );
    expect(fields).toEqual([]);
    expect(dto.items[0].quota).toBe(5);
  });

  it('kiểm từng dòng lồng nhau: mã sản phẩm, giá flash, quota 1–10.000, giới hạn mỗi đơn', async () => {
    const { fields } = await check(
      FlashSalePayloadDto,
      body([
        { product_code: 'ABC', flash_price: 0, quota: 10001, per_order_limit: 0 },
        { product_code: 'SP000002', flash_price: 1000, quota: 0 },
      ]),
    );
    expect(fields).toEqual(
      expect.arrayContaining([
        'items.0.product_code',
        'items.0.flash_price',
        'items.0.quota',
        'items.0.per_order_limit',
        'items.1.quota',
      ]),
    );
  });

  it('thiếu tên, ngày sai dạng, danh sách rỗng: bị từ chối', async () => {
    const { fields } = await check(FlashSalePayloadDto, { ...body([]), name: '', starts_at: 'hôm nay' });
    expect(fields).toEqual(expect.arrayContaining(['name', 'starts_at', 'items']));
  });
});

describe('AdminFlashSaleListQueryDto', () => {
  it('nhận đúng bốn trạng thái, đọc page/limit từ chuỗi', async () => {
    const { dto, fields } = await check(AdminFlashSaleListQueryDto, { status: 'ACTIVE', page: '2', limit: '20' });
    expect(fields).toEqual([]);
    expect(dto.page).toBe(2);
    expect((await check(AdminFlashSaleListQueryDto, { status: 'RUNNING' })).fields).toContain('status');
  });
});
