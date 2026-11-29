import { RpcException } from '@nestjs/microservices';
import { normalizeVariantInputs, planVariantChanges } from './variant-input.util';

const errorOf = (fn: () => unknown): { code: string; statusCode: number; details: unknown } => {
  try {
    fn();
  } catch (error) {
    if (error instanceof RpcException) return error.getError() as never;
    throw error;
  }
  throw new Error('Không ném lỗi');
};

describe('normalizeVariantInputs', () => {
  const variant = (overrides = {}) => ({
    title: ' 50ml ',
    salePrice: 354000,
    originalPrice: 395000,
    stockQuantity: 68,
    ...overrides,
  });

  it('không gửi variants: undefined (giữ nguyên biến thể đang có)', () => {
    expect(normalizeVariantInputs(undefined)).toEqual({ value: undefined, errors: [] });
  });

  it('chuẩn hoá tên, sku, ảnh; giữ variantId; giá gốc trống là null', () => {
    expect(
      normalizeVariantInputs([
        variant({ variantId: '15132', sku: ' 8936 ', imageUrl: 'https://cdn/a.jpg' }),
        variant({ title: '15ml', salePrice: 170000, originalPrice: null, stockQuantity: 4 }),
      ]),
    ).toEqual({
      value: [
        {
          variantId: '15132',
          title: '50ml',
          sku: '8936',
          salePrice: 354000,
          originalPrice: 395000,
          stockQuantity: 68,
          isSellable: true,
          imageUrl: 'https://cdn/a.jpg',
        },
        {
          variantId: undefined,
          title: '15ml',
          sku: null,
          salePrice: 170000,
          originalPrice: null,
          stockQuantity: 4,
          isSellable: true,
          imageUrl: null,
        },
      ],
      errors: [],
    });
  });

  it.each([
    ['giá bán 0', { salePrice: 0 }, 'variants[0].salePrice'],
    ['giá gốc không lớn hơn giá bán', { originalPrice: 354000 }, 'variants[0].originalPrice'],
    ['tồn kho âm', { stockQuantity: -1 }, 'variants[0].stockQuantity'],
    ['tồn kho lẻ', { stockQuantity: 1.5 }, 'variants[0].stockQuantity'],
    ['thiếu tên', { title: '  ' }, 'variants[0].title'],
    ['variantId sai dạng', { variantId: 'x1' }, 'variants[0].variantId'],
  ])('%s: lỗi ở %s', (_label, overrides, field) => {
    const { errors } = normalizeVariantInputs([variant(overrides)]);
    expect(errors.some((error) => error.startsWith(field))).toBe(true);
  });

  it('hai dòng cùng variantId hoặc cùng tên: lỗi', () => {
    expect(
      normalizeVariantInputs([variant({ variantId: '1' }), variant({ variantId: '1', title: 'Khác' })]).errors,
    ).not.toEqual([]);
    expect(normalizeVariantInputs([variant(), variant({ title: '50ML' })]).errors).not.toEqual([]);
  });

  it('dòng không bán (isSellable false): nhận giá 0đ, 1đ; dòng đang bán thì không', () => {
    const { value, errors } = normalizeVariantInputs([
      variant({ title: 'Tester', salePrice: 0, originalPrice: null, isSellable: false }),
      variant({ title: 'Hàng tặng', salePrice: 1, originalPrice: null, isSellable: false }),
    ]);
    expect(errors).toEqual([]);
    expect(value?.map((item) => [item.salePrice, item.isSellable])).toEqual([
      [0, false],
      [1, false],
    ]);
    expect(normalizeVariantInputs([variant({ salePrice: 0 })]).errors[0]).toMatch(/^variants\[0\]\.salePrice/);
    expect(normalizeVariantInputs([variant({ salePrice: -1, isSellable: false })]).errors).not.toEqual([]);
    expect(normalizeVariantInputs([variant({ isSellable: 'không' })]).errors[0]).toMatch(/isSellable/);
  });

  it('tên trùng theo đúng quy tắc của chỉ mục database: bỏ qua hoa thường và khoảng trắng thừa', () => {
    expect(
      normalizeVariantInputs([variant({ title: '1 Miếng (Random)' }), variant({ title: ' 1  miếng (random) ' })])
        .errors,
    ).toEqual(['variants[1].title: trùng tên với biến thể khác']);
  });

  it('không phải mảng: lỗi', () => {
    expect(normalizeVariantInputs('50ml').errors).not.toEqual([]);
  });
});

describe('planVariantChanges', () => {
  const input = (variantId: string | undefined, title: string) => ({
    variantId,
    title,
    sku: null,
    salePrice: 100000,
    originalPrice: null,
    stockQuantity: 1,
    isSellable: true,
    imageUrl: null,
  });

  it('có id = sửa, thiếu id = tạo mới, biến thể đang có không còn trong danh sách = xoá', () => {
    const plan = planVariantChanges(['31', '32', '33'], [input('32', '50ml'), input(undefined, '100ml')]);

    expect(plan.update.map((item) => item.id)).toEqual(['32']);
    expect(plan.create.map((item) => item.title)).toEqual(['100ml']);
    expect(plan.remove).toEqual(['31', '33']);
  });

  it('danh sách rỗng: 400 VARIANT_REQUIRED (sản phẩm phải còn ít nhất một biến thể)', () => {
    expect(errorOf(() => planVariantChanges(['31'], []))).toMatchObject({ code: 'VARIANT_REQUIRED', statusCode: 400 });
  });

  it('variantId không thuộc sản phẩm: 400 VARIANT_INVALID', () => {
    expect(errorOf(() => planVariantChanges(['31'], [input('99', 'x')]))).toMatchObject({
      code: 'VARIANT_INVALID',
      statusCode: 400,
      details: { variantId: '99' },
    });
  });
});
