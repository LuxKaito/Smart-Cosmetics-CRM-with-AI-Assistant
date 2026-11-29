import { RpcException } from '@nestjs/microservices';
import { ProductSnapshotTcpResponse } from '@common/interfaces/tcp/contracts/catalog.contract';
import { linePricing, pickVariant, requireVariant } from './cart-variant.util';

const errorOf = (fn: () => unknown): { code: string; statusCode: number; details: unknown } => {
  try {
    fn();
  } catch (error) {
    if (error instanceof RpcException) return error.getError() as never;
    throw error;
  }
  throw new Error('Không ném lỗi');
};

// SP002126: 15ml (15131, mặc định) 170.000đ còn 4; 50ml (15132) 354.000đ còn 68.
const product = (overrides: Partial<ProductSnapshotTcpResponse> = {}): ProductSnapshotTcpResponse => ({
  code: 'SP002126',
  name: 'Sữa chống nắng bí đao',
  brand: 'Cocoon',
  imageUrl: 'p.jpg',
  salePrice: 170_000,
  originalPrice: 210_000,
  stockQuantity: 72,
  isActive: true,
  flashSale: null,
  defaultVariantId: '15131',
  variants: [
    {
      variantId: '15131',
      title: '15ml',
      sku: null,
      salePrice: 170_000,
      originalPrice: 210_000,
      stockQuantity: 4,
      imageUrl: null,
      flashSale: null,
    },
    {
      variantId: '15132',
      title: '50ml',
      sku: null,
      salePrice: 354_000,
      originalPrice: 395_000,
      stockQuantity: 68,
      imageUrl: 'v.jpg',
      flashSale: null,
    },
  ],
  ...overrides,
});

describe('pickVariant', () => {
  it('có variantId: đúng biến thể đó; không có: biến thể mặc định (dòng cũ)', () => {
    expect(pickVariant(product(), '15132')?.title).toBe('50ml');
    expect(pickVariant(product(), null)?.variantId).toBe('15131');
    expect(pickVariant(product(), undefined)?.variantId).toBe('15131');
  });

  it('variantId không còn trong catalog: undefined; sản phẩm không có biến thể: null', () => {
    expect(pickVariant(product(), '999')).toBeUndefined();
    expect(pickVariant(product({ variants: [], defaultVariantId: null }), null)).toBeNull();
    expect(pickVariant(product({ variants: undefined }), null)).toBeNull();
  });
});

describe('requireVariant (thêm vào giỏ)', () => {
  it('sản phẩm nhiều biến thể mà thiếu variantId: 400 VARIANT_REQUIRED', () => {
    expect(errorOf(() => requireVariant(product(), undefined))).toMatchObject({
      code: 'VARIANT_REQUIRED',
      statusCode: 400,
      details: { productId: 'SP002126' },
    });
  });

  it('variantId không thuộc sản phẩm: 400 VARIANT_INVALID', () => {
    expect(errorOf(() => requireVariant(product(), '999'))).toMatchObject({
      code: 'VARIANT_INVALID',
      statusCode: 400,
      details: { productId: 'SP002126', variantId: '999' },
    });
  });

  it('biến thể giá 0 (hàng tặng, tester "không bán"): VARIANT_INVALID', () => {
    const tester = product({
      variants: [
        {
          variantId: '1',
          title: 'Tester',
          sku: null,
          salePrice: 0,
          originalPrice: null,
          stockQuantity: 0,
          imageUrl: null,
          flashSale: null,
        },
      ],
      defaultVariantId: '1',
    });
    expect(errorOf(() => requireVariant(tester, '1')).code).toBe('VARIANT_INVALID');
  });

  it('biến thể quản trị để "Không bán" (hàng tặng 1đ còn hàng): VARIANT_INVALID', () => {
    const gift = product({
      variants: [
        {
          variantId: '11762',
          title: '1 Túi (HÀNG TẶNG KHÔNG BÁN)',
          sku: null,
          salePrice: 1,
          originalPrice: null,
          stockQuantity: 55,
          isSellable: false,
          imageUrl: null,
          flashSale: null,
        },
      ],
      defaultVariantId: '11762',
    });
    expect(errorOf(() => requireVariant(gift, '11762'))).toMatchObject({
      code: 'VARIANT_INVALID',
      details: { variantId: '11762' },
    });
  });

  it('sản phẩm một biến thể: bỏ trống variantId = biến thể đó', () => {
    const single = product({ variants: [product().variants?.[1] as never], defaultVariantId: '15132' });
    expect(requireVariant(single, undefined)?.variantId).toBe('15132');
  });
});

describe('linePricing', () => {
  it('giá, giá gốc, tồn kho, ảnh, flash của biến thể; sản phẩm không có biến thể thì của sản phẩm', () => {
    const p = product();
    expect(linePricing(p, pickVariant(p, '15132') ?? null)).toEqual({
      salePrice: 354_000,
      originalPrice: 395_000,
      stockQuantity: 68,
      imageUrl: 'v.jpg',
      flashSale: null,
    });
    expect(linePricing(p, null)).toEqual({
      salePrice: 170_000,
      originalPrice: 210_000,
      stockQuantity: 72,
      imageUrl: 'p.jpg',
      flashSale: null,
    });
  });
});
