import {
  LOW_STOCK_VARIANTS_SQL,
  parseStockState,
  stockStateCondition,
  VARIANT_STOCK_STATS_SQL,
  toLowStockVariant,
} from './stock-alert.util';

describe('cảnh báo tồn kho theo PHÂN LOẠI đang bán', () => {
  it('danh sách sắp hết: phân loại bán được của sản phẩm đang bán, còn 1..ngưỡng (hết hàng tính riêng)', () => {
    expect(LOW_STOCK_VARIANTS_SQL).toMatch(/v\.stock_quantity BETWEEN 1 AND \$1/);
    expect(LOW_STOCK_VARIANTS_SQL).toMatch(/v\.is_sellable AND coalesce\(v\.sale_price, p\.sale_price\) > 0/);
    expect(LOW_STOCK_VARIANTS_SQL).toMatch(/p\.is_active/);
    expect(LOW_STOCK_VARIANTS_SQL).toMatch(/ORDER BY v\.stock_quantity ASC, p\.sold_count DESC, v\.id ASC\s+LIMIT \$2/);
  });

  it('thẻ số liệu đếm phân loại với cùng điều kiện: sắp hết 1..ngưỡng, hết hàng <= 0', () => {
    expect(VARIANT_STOCK_STATS_SQL).toMatch(/FILTER \(WHERE v\.stock_quantity BETWEEN 1 AND \$1\)/);
    expect(VARIANT_STOCK_STATS_SQL).toMatch(/FILTER \(WHERE v\.stock_quantity <= 0\)/);
    expect(VARIANT_STOCK_STATS_SQL).toMatch(/v\.is_sellable AND coalesce\(v\.sale_price, p\.sale_price\) > 0/);
  });

  it('bộ lọc danh sách sản phẩm quản trị (?stock=low|out): sản phẩm có ít nhất một phân loại ở trạng thái đó', () => {
    expect(parseStockState('low')).toBe('low');
    expect(parseStockState('OUT')).toBe('out');
    expect(parseStockState('khác')).toBeUndefined();
    expect(stockStateCondition('low')).toMatch(/EXISTS \(SELECT 1 FROM product_variants v WHERE v\.product_id = p\.id/);
    expect(stockStateCondition('low')).toMatch(/v\.stock_quantity BETWEEN 1 AND :lowStockThreshold/);
    expect(stockStateCondition('out')).toMatch(/v\.stock_quantity <= 0/);
  });

  it('dòng -> hợp đồng: mã SP, tên, phân loại, tồn kho của phân loại; ảnh phân loại, không có thì ảnh sản phẩm', () => {
    expect(
      toLowStockVariant({
        code: 'SP002126',
        name: 'Sữa chống nắng',
        sold_count: '12',
        variant_id: '15131',
        variant_title: '15ml',
        stock_quantity: 4,
        image: 'https://cdn/v.png',
      }),
    ).toEqual({
      productId: 'SP002126',
      name: 'Sữa chống nắng',
      image: 'https://cdn/v.png',
      variantId: '15131',
      variantTitle: '15ml',
      stock: 4,
      soldCount: 12,
    });
  });
});
