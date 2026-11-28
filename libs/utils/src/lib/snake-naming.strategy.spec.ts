import { SnakeNamingStrategy } from './snake-naming.strategy';

describe('SnakeNamingStrategy', () => {
  const strategy = new SnakeNamingStrategy();

  it('đổi tên thuộc tính camelCase thành cột snake_case', () => {
    expect(strategy.columnName('salePrice', '', [])).toBe('sale_price');
    expect(strategy.columnName('createdAt', '', [])).toBe('created_at');
  });

  it('giữ nguyên tên cột khi entity đã đặt tên riêng', () => {
    expect(strategy.columnName('salePrice', 'gia_ban', [])).toBe('gia_ban');
  });

  it('đặt tên cột khoá ngoại theo quan hệ và cột được tham chiếu', () => {
    expect(strategy.joinColumnName('brand', 'id')).toBe('brand_id');
    expect(strategy.joinColumnName('parentCategory', 'id')).toBe('parent_category_id');
  });

  it('đặt tên cột của bảng nối theo bảng và cột', () => {
    expect(strategy.joinTableColumnName('products', 'id')).toBe('products_id');
    expect(strategy.joinTableColumnName('products', 'id', 'product_id')).toBe('product_id');
  });
});
