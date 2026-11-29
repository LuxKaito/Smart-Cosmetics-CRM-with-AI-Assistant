import { FlashEntry } from '../../flash-sale/mappers/flash-sale.mapper';
import { Product } from '../entities/product.entity';
import { primaryImageUrl, toProductSnapshot } from './product-snapshot.mapper';

const product = (over: Partial<Product> = {}): Product =>
  Object.assign(new Product(), {
    id: '10',
    code: 'SP000010',
    name: 'Phấn Bắt Sáng Cheeryep',
    slug: 'phan-bat-sang-cheeryep',
    brand: { name: 'Cheeryep' },
    salePrice: 245000,
    originalPrice: 350000,
    stockQuantity: 7,
    reservedQuantity: 3,
    soldCount: 4,
    isActive: true,
    images: [
      { url: 'https://cdn/2.png', sortOrder: 1, isPrimary: false },
      { url: 'https://cdn/1.png', sortOrder: 0, isPrimary: true },
    ],
    ...over,
  });

describe('primaryImageUrl', () => {
  it('ưu tiên ảnh chính, sau đó tới thứ tự sắp xếp', () => {
    expect(primaryImageUrl(product())).toBe('https://cdn/1.png');
  });

  it('trả null khi sản phẩm chưa có ảnh', () => {
    expect(primaryImageUrl(product({ images: [] }))).toBeNull();
    expect(primaryImageUrl(product({ images: undefined }))).toBeNull();
  });
});

describe('toProductSnapshot', () => {
  it('trả giá, ảnh chính và tồn còn bán được (đã trừ phần đang giữ cho đơn)', () => {
    expect(toProductSnapshot(product())).toEqual({
      code: 'SP000010',
      name: 'Phấn Bắt Sáng Cheeryep',
      slug: 'phan-bat-sang-cheeryep',
      brand: 'Cheeryep',
      imageUrl: 'https://cdn/1.png',
      salePrice: 245000,
      originalPrice: 350000,
      stockQuantity: 7,
      isActive: true,
      variantLabel: null,
      flashSale: null,
      defaultVariantId: null,
      variants: [],
    });
  });

  it('gửi nhãn phân loại của sản phẩm để order chụp vào dòng đơn', () => {
    expect(toProductSnapshot(product({ variantLabel: 'Màu sắc / Dung tích' })).variantLabel).toBe(
      'Màu sắc / Dung tích',
    );
  });

  it('không trả giá gốc khi không cao hơn giá bán, giống API sản phẩm', () => {
    expect(toProductSnapshot(product({ originalPrice: 245000 })).originalPrice).toBeNull();
    expect(toProductSnapshot(product({ originalPrice: null })).originalPrice).toBeNull();
  });

  it('vẫn trả sản phẩm đã ẩn kèm cờ isActive = false để bên gọi tự từ chối', () => {
    expect(toProductSnapshot(product({ isActive: false, brand: null }))).toMatchObject({
      isActive: false,
      brand: null,
    });
  });
});

describe('toProductSnapshot: biến thể và flash sale theo biến thể', () => {
  const NOW = new Date('2026-11-29T08:00:00.000Z');
  const withVariants = product({
    salePrice: 170000,
    originalPrice: 210000,
    stockQuantity: 72,
    variants: [
      {
        id: '15132',
        title: '50ml',
        sku: 'B',
        salePrice: 354000,
        originalPrice: 395000,
        stockQuantity: 68,
        imageUrl: null,
      },
      {
        id: '15131',
        title: '15ml',
        sku: 'A',
        salePrice: 170000,
        originalPrice: 210000,
        stockQuantity: 4,
        imageUrl: 'v.png',
      },
    ],
  } as never);
  const entry = (variantId: string | null): FlashEntry => ({
    itemId: '30',
    productId: '10',
    variantId,
    saleCode: 'FS-TEST',
    flashPrice: 300000,
    quota: 10,
    sold: 2,
    perOrderLimit: 2,
    sortOrder: 0,
    startsAt: new Date(NOW.getTime() - 60_000),
    endsAt: new Date(NOW.getTime() + 60_000),
    saleIsActive: true,
  });

  it('gửi các biến thể theo id, giá và tồn kho của riêng từng biến thể, biến thể mặc định là id nhỏ nhất', () => {
    const snapshot = toProductSnapshot(withVariants, null, NOW);

    expect(snapshot.defaultVariantId).toBe('15131');
    expect(snapshot.variants).toEqual([
      {
        variantId: '15131',
        title: '15ml',
        sku: 'A',
        salePrice: 170000,
        originalPrice: 210000,
        stockQuantity: 4,
        isSellable: true,
        imageUrl: 'v.png',
        flashSale: null,
      },
      {
        variantId: '15132',
        title: '50ml',
        sku: 'B',
        salePrice: 354000,
        originalPrice: 395000,
        stockQuantity: 68,
        isSellable: true,
        imageUrl: null,
        flashSale: null,
      },
    ]);
  });

  it('suất flash gắn biến thể 50ml: chỉ biến thể đó có flashSale, giá flash so với giá biến thể; cấp sản phẩm không có', () => {
    const snapshot = toProductSnapshot(withVariants, entry('15132'), NOW);

    expect(snapshot.flashSale).toBeNull();
    expect(snapshot.variants?.map((variant) => variant.flashSale?.itemId ?? null)).toEqual([null, '30']);
    expect(snapshot.variants?.[1].flashSale).toMatchObject({ flashPrice: 300000, remaining: 8, perOrderLimit: 2 });
  });

  it('dòng flash cũ chưa gắn biến thể: thuộc biến thể mặc định; giá flash không thấp hơn giá biến thể thì không có', () => {
    const snapshot = toProductSnapshot(withVariants, entry(null), NOW);

    // 300.000đ không thấp hơn giá 15ml (170.000đ): không còn là flash sale (quy tắc 8).
    expect(snapshot.variants?.map((variant) => variant.flashSale)).toEqual([null, null]);
    expect(toProductSnapshot(withVariants, { ...entry(null), flashPrice: 99000 }, NOW).flashSale).toMatchObject({
      itemId: '30',
      flashPrice: 99000,
    });
  });

  it('biến thể id nhỏ nhất hết hàng: defaultVariantId vẫn là id nhỏ nhất, flash cấp sản phẩm theo biến thể còn hàng', () => {
    const soldOutFirst = product({
      salePrice: 354000,
      originalPrice: 395000,
      stockQuantity: 68,
      variants: (withVariants.variants ?? []).map((variant) =>
        variant.id === '15131' ? { ...variant, stockQuantity: 0 } : variant,
      ),
    } as never);

    const snapshot = toProductSnapshot(soldOutFirst, entry('15132'), NOW);

    // Dòng giỏ / giữ hàng cũ không mang biến thể vẫn hiểu là 15131: không đổi theo tồn kho.
    expect(snapshot.defaultVariantId).toBe('15131');
    // Giá sản phẩm là của 50ml (bán được, còn hàng), nên flash cấp sản phẩm là flash của 50ml.
    expect(snapshot.flashSale).toMatchObject({ itemId: '30', flashPrice: 300000 });
  });
});

describe('toProductSnapshot: biến thể không bán', () => {
  it('isSellable false khi quản trị tắt "Đang bán" hoặc giá 0đ; cấp sản phẩm lấy flash của biến thể làm nguồn giá', () => {
    const NOW = new Date('2026-11-29T08:00:00.000Z');
    const snapshot = toProductSnapshot(
      product({
        salePrice: 100000,
        variants: [
          {
            id: '13144',
            title: 'Quà tặng',
            sku: null,
            salePrice: 100000,
            originalPrice: null,
            stockQuantity: 0,
            imageUrl: null,
            isSellable: false,
          },
          {
            id: '13145',
            title: '10ml',
            sku: null,
            salePrice: 100000,
            originalPrice: null,
            stockQuantity: 5,
            imageUrl: null,
            isSellable: true,
          },
          {
            id: '13146',
            title: 'Tester',
            sku: null,
            salePrice: 0,
            originalPrice: null,
            stockQuantity: 0,
            imageUrl: null,
            isSellable: true,
          },
        ],
      } as never),
      {
        itemId: '40',
        productId: '10',
        variantId: '13145',
        saleCode: 'FS-TEST',
        flashPrice: 80000,
        quota: 10,
        sold: 0,
        perOrderLimit: 2,
        sortOrder: 0,
        startsAt: new Date(NOW.getTime() - 60_000),
        endsAt: new Date(NOW.getTime() + 60_000),
        saleIsActive: true,
      },
      NOW,
    );

    expect(snapshot.variants?.map((variant) => [variant.variantId, variant.isSellable])).toEqual([
      ['13144', false],
      ['13145', true],
      ['13146', false],
    ]);
    // Giá sản phẩm là giá của 13145 (biến thể bán được đầu tiên), nên flash cấp sản phẩm là flash của 13145.
    expect(snapshot.flashSale).toMatchObject({ itemId: '40', flashPrice: 80000 });
  });
});
