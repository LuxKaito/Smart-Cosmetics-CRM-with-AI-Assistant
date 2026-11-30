import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import {
  AdminProductPayloadDto,
  AdminProductStockDto,
  AdminProductUpdateDto,
} from '@common/interfaces/gateway/admin-product/admin-product.dto';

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

const variant = (overrides: Record<string, unknown> = {}) => ({
  variantId: '15132',
  title: '50ml',
  salePrice: 354000,
  originalPrice: 395000,
  stockQuantity: 68,
  expectedStockQuantity: 68,
  ...overrides,
});

describe('AdminProductUpdateDto.variantLabel', () => {
  it('nhận một nhãn của danh sách, hai nhãn ghép " / ", và null (tự động)', async () => {
    for (const variantLabel of ['Dung tích', 'Màu sắc', 'Phân loại', 'Màu sắc / Dung tích', null]) {
      expect((await check(AdminProductUpdateDto, { variantLabel })).fields).toEqual([]);
    }
    expect((await check(AdminProductUpdateDto, {})).fields).toEqual([]);
  });

  it('từ chối nhãn ngoài danh sách, nhãn lặp, quá hai nhãn, không phải chuỗi', async () => {
    for (const variantLabel of ['Màu', 'dung tích', 'Màu sắc / Màu sắc', 'Màu sắc / Dung tích / Mùi hương', 5, '']) {
      expect((await check(AdminProductUpdateDto, { variantLabel })).fields).toEqual(['variantLabel']);
    }
  });
});

describe('AdminProductUpdateDto.variants', () => {
  it('nhận cả bộ biến thể (camelCase), biến thể mới không có variantId', async () => {
    const { dto, fields } = await check(AdminProductUpdateDto, {
      variants: [
        variant(),
        variant({ variantId: undefined, expectedStockQuantity: undefined, title: '100ml', salePrice: '600000' }),
      ],
    });
    expect(fields).toEqual([]);
    expect(dto.variants?.[1].salePrice).toBe(600000);
  });

  it('kiểm từng biến thể lồng nhau; mảng rỗng qua được để catalog trả VARIANT_REQUIRED', async () => {
    const { fields } = await check(AdminProductUpdateDto, {
      variants: [variant({ variantId: 'x', title: '', salePrice: 0, stockQuantity: -1, expectedStockQuantity: -1 })],
    });
    expect(fields).toEqual(
      expect.arrayContaining([
        'variants.0.variantId',
        'variants.0.title',
        'variants.0.salePrice',
        'variants.0.stockQuantity',
        'variants.0.expectedStockQuantity',
      ]),
    );
    expect((await check(AdminProductUpdateDto, { variants: [] })).fields).toEqual([]);
  });

  it('dòng "Không bán" (isSellable false) được giá 0đ / 1đ; dòng đang bán vẫn phải > 0', async () => {
    const { dto, fields } = await check(AdminProductUpdateDto, {
      variants: [
        variant({ isSellable: false, salePrice: 0, originalPrice: null }),
        variant({ variantId: '15133', title: 'Hàng tặng', isSellable: false, salePrice: 1, originalPrice: null }),
      ],
    });
    expect(fields).toEqual([]);
    expect(dto.variants?.[0].isSellable).toBe(false);
    expect((await check(AdminProductUpdateDto, { variants: [variant({ salePrice: 0 })] })).fields).toEqual([
      'variants.0.salePrice',
    ]);
    expect(
      (await check(AdminProductUpdateDto, { variants: [variant({ isSellable: false, salePrice: -1 })] })).fields,
    ).toEqual(['variants.0.salePrice']);
    expect((await check(AdminProductUpdateDto, { variants: [variant({ isSellable: 'không' })] })).fields).toEqual([
      'variants.0.isSellable',
    ]);
  });

  it('thêm sản phẩm kèm variants vẫn hợp lệ', async () => {
    const { fields } = await check(AdminProductPayloadDto, {
      name: 'Sữa chống nắng',
      sale_price: 170000,
      stock: 0,
      variants: [variant({ variantId: undefined, expectedStockQuantity: undefined })],
    });
    expect(fields).toEqual([]);
  });
});

describe('AdminProductStockDto.variantId', () => {
  it('tuỳ chọn, là chuỗi số', async () => {
    expect((await check(AdminProductStockDto, { delta: 5, variantId: '15132' })).fields).toEqual([]);
    expect((await check(AdminProductStockDto, { delta: 5, variantId: 'a' })).fields).toEqual(['variantId']);
  });
});
