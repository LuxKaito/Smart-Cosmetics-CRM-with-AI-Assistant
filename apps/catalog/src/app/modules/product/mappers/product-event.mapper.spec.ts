import { Product } from '../entities/product.entity';
import { toProductUpsertedEvent } from './product-event.mapper';

const product = (over: Partial<Product> = {}): Product =>
  Object.assign(new Product(), {
    id: '10',
    code: 'SP000010',
    slug: 'phan-bat-sang-cheeryep',
    name: 'Phấn Bắt Sáng Cheeryep',
    nameEn: 'Pillow Gem Highlighting Powder',
    brand: { name: 'Cheeryep' },
    origin: 'Trung Quốc',
    salePrice: 245000,
    originalPrice: 350000,
    stockQuantity: 7,
    reservedQuantity: 3,
    soldCount: 4,
    isActive: true,
    description: 'Mô tả dài',
    usageInstructions: 'Dùng cọ',
    benefits: 'Bắt sáng',
    shortDescription: 'Mô tả ngắn',
    skinTypes: [
      { id: 1, name: 'Da dầu/Hỗn hợp dầu' },
      { id: 2, name: 'Da nhạy cảm' },
    ],
    images: [
      { url: 'https://cdn/2.png', sortOrder: 1, isPrimary: false },
      { url: 'https://cdn/1.png', sortOrder: 0, isPrimary: true },
    ],
    ...over,
  });

describe('toProductUpsertedEvent', () => {
  it('gửi nhóm danh mục là cấp 2 và danh mục là cấp sâu nhất', () => {
    const event = toProductUpsertedEvent(product(), ['Sức Khỏe - Làm Đẹp', 'Trang Điểm', 'Trang Điểm Mặt', 'Tạo Khối']);

    expect(event).toEqual({
      code: 'SP000010',
      slug: 'phan-bat-sang-cheeryep',
      name: 'Phấn Bắt Sáng Cheeryep',
      nameEn: 'Pillow Gem Highlighting Powder',
      brand: 'Cheeryep',
      origin: 'Trung Quốc',
      categoryGroup: 'Trang Điểm',
      category: 'Tạo Khối',
      categoryLevels: ['Sức Khỏe - Làm Đẹp', 'Trang Điểm', 'Trang Điểm Mặt', 'Tạo Khối'],
      skinType: 'Da dầu/Hỗn hợp dầu, Da nhạy cảm',
      salePrice: 245000,
      originalPrice: 350000,
      stockQuantity: 7,
      soldCount: 4,
      isActive: true,
      imageUrl: 'https://cdn/1.png',
      description: 'Mô tả dài',
      usageInstructions: 'Dùng cọ',
      benefits: 'Bắt sáng',
      shortDescription: 'Mô tả ngắn',
      variants: [],
    });
  });

  it('mang các biến thể theo id kèm giá, tồn kho và cờ còn bán (giá 0 hoặc hết hàng = không còn bán)', () => {
    const event = toProductUpsertedEvent(
      product({
        variants: [
          {
            id: '22',
            title: '50ml',
            sku: null,
            salePrice: 354000,
            originalPrice: 395000,
            stockQuantity: 68,
            imageUrl: null,
          },
          {
            id: '21',
            title: '15ml',
            sku: 'A1',
            salePrice: 170000,
            originalPrice: 170000,
            stockQuantity: 0,
            imageUrl: null,
          },
          {
            id: '23',
            title: 'Tester (KHÔNG BÁN)',
            sku: null,
            salePrice: 0,
            originalPrice: null,
            stockQuantity: 5,
            imageUrl: null,
          },
        ],
      } as never),
      [],
    );

    expect(event.variants).toEqual([
      {
        variantId: '21',
        title: '15ml',
        sku: 'A1',
        salePrice: 170000,
        originalPrice: null,
        stockQuantity: 0,
        available: false,
      },
      {
        variantId: '22',
        title: '50ml',
        sku: null,
        salePrice: 354000,
        originalPrice: 395000,
        stockQuantity: 68,
        available: true,
      },
      {
        variantId: '23',
        title: 'Tester (KHÔNG BÁN)',
        sku: null,
        salePrice: 0,
        originalPrice: null,
        stockQuantity: 5,
        available: false,
      },
    ]);
  });

  it('biến thể "Không bán" (hàng tặng 1đ còn 55 trong kho): available false để chatbot không mời mua', () => {
    const event = toProductUpsertedEvent(
      product({
        variants: [
          {
            id: '11762',
            title: '1 Túi (HÀNG TẶNG KHÔNG BÁN)',
            sku: null,
            salePrice: 1,
            originalPrice: null,
            stockQuantity: 55,
            imageUrl: null,
            isSellable: false,
          },
        ],
      } as never),
      [],
    );

    expect(event.variants?.[0]).toMatchObject({ variantId: '11762', stockQuantity: 55, available: false });
  });

  it('sản phẩm chỉ có danh mục cấp 1 hoặc cấp 2 thì hai trường trùng nhau; không có danh mục thì null', () => {
    expect(toProductUpsertedEvent(product(), ['Sức Khỏe - Làm Đẹp', 'Trang Điểm'])).toMatchObject({
      categoryGroup: 'Trang Điểm',
      category: 'Trang Điểm',
    });
    expect(toProductUpsertedEvent(product(), ['Sức Khỏe - Làm Đẹp'])).toMatchObject({
      categoryGroup: 'Sức Khỏe - Làm Đẹp',
      category: 'Sức Khỏe - Làm Đẹp',
    });
    expect(toProductUpsertedEvent(product(), [])).toMatchObject({ categoryGroup: null, category: null });
  });

  it('thiếu thương hiệu, loại da, ảnh thì gửi null', () => {
    expect(
      toProductUpsertedEvent(
        product({ brand: null, skinTypes: [], images: [], originalPrice: null, isActive: false }),
        [],
      ),
    ).toMatchObject({ brand: null, skinType: null, imageUrl: null, originalPrice: null, isActive: false });
  });
});
