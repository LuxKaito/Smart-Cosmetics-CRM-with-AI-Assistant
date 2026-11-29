import { ProductSnapshotTcpResponse } from '@common/interfaces/tcp/contracts/catalog.contract';
import { discountPercent, orderFavorites, toFavoriteProduct } from './favorite.mapper';

const product = (code: string, overrides: Partial<ProductSnapshotTcpResponse> = {}): ProductSnapshotTcpResponse => ({
  code,
  slug: 'sua-rua-mat-' + code.toLowerCase(),
  name: 'Sữa rửa mặt ' + code,
  brand: 'CeraVe',
  imageUrl: 'https://example.com/' + code + '.jpg',
  salePrice: 300000,
  originalPrice: 400000,
  stockQuantity: 12,
  isActive: true,
  ...overrides,
});

describe('discountPercent', () => {
  it('tính phần trăm giảm, làm tròn', () => {
    expect(discountPercent(300000, 400000)).toBe(25);
    expect(discountPercent(199000, 299000)).toBe(33);
  });

  it('không có giá gốc hoặc giá gốc không cao hơn giá bán thì là 0', () => {
    expect(discountPercent(300000, null)).toBe(0);
    expect(discountPercent(300000, 300000)).toBe(0);
    expect(discountPercent(300000, 250000)).toBe(0);
    expect(discountPercent(300000, 0)).toBe(0);
  });
});

describe('toFavoriteProduct', () => {
  it('đổi sang dạng thẻ sản phẩm của frontend, _id là mã SP', () => {
    expect(toFavoriteProduct(product('SP000001'))).toEqual({
      _id: 'SP000001',
      code: 'SP000001',
      slug: 'sua-rua-mat-sp000001',
      name: 'Sữa rửa mặt SP000001',
      product_name_vn: 'Sữa rửa mặt SP000001',
      brand: 'CeraVe',
      image_url: 'https://example.com/SP000001.jpg',
      sale_price: 300000,
      original_price: 400000,
      discount_percent: 25,
      stock: 12,
      isActive: true,
    });
  });

  it('catalog cũ không gửi slug thì slug = null (frontend dựng link bằng mã)', () => {
    expect(toFavoriteProduct(product('SP000002', { slug: undefined })).slug).toBeNull();
  });
});

describe('orderFavorites', () => {
  it('giữ thứ tự của danh sách mã đã lưu, không theo thứ tự catalog trả về', () => {
    const items = orderFavorites(
      ['SP000003', 'SP000001', 'SP000002'],
      [product('SP000001'), product('SP000002'), product('SP000003')],
    );
    expect(items.map((item) => item._id)).toEqual(['SP000003', 'SP000001', 'SP000002']);
  });

  it('bỏ mã mà catalog không còn', () => {
    expect(orderFavorites(['SP000009', 'SP000001'], [product('SP000001')]).map((item) => item._id)).toEqual([
      'SP000001',
    ]);
  });

  it('danh sách rỗng', () => {
    expect(orderFavorites([], [product('SP000001')])).toEqual([]);
    expect(orderFavorites(['SP000001'], [])).toEqual([]);
  });
});
