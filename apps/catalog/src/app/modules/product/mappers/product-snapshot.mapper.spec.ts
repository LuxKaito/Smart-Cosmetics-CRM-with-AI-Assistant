import { Product } from '../entities/product.entity';
import { primaryImageUrl, toLowStockProduct, toProductSnapshot } from './product-snapshot.mapper';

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
    });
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

describe('toLowStockProduct', () => {
  it('dùng mã sản phẩm làm productId như các API khác', () => {
    expect(toLowStockProduct(product())).toEqual({
      productId: 'SP000010',
      name: 'Phấn Bắt Sáng Cheeryep',
      image: 'https://cdn/1.png',
      stock: 7,
      soldCount: 4,
    });
  });
});
