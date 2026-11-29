import { isSellableVariant, priceSourceOf, sellableStock, variantPriceRange } from './product-variant.util';

const variant = (id: string, overrides: Partial<{ salePrice: number | null; isSellable: boolean }> = {}) => ({
  id,
  salePrice: 100_000,
  originalPrice: null,
  isSellable: true,
  stockQuantity: 5,
  ...overrides,
});

describe('isSellableVariant', () => {
  it('đang bán và giá > 0 mới bán được', () => {
    expect(isSellableVariant(variant('1'))).toBe(true);
    expect(isSellableVariant(variant('1', { isSellable: false }))).toBe(false);
    expect(isSellableVariant(variant('1', { salePrice: 0 }))).toBe(false);
  });

  it('biến thể không có giá riêng (dữ liệu cũ) bán theo giá sản phẩm', () => {
    expect(isSellableVariant(variant('1', { salePrice: null }), { salePrice: 120_000 })).toBe(true);
    expect(isSellableVariant(variant('1', { salePrice: null }))).toBe(false);
  });
});

describe('priceSourceOf: biến thể quyết định giá cấp sản phẩm', () => {
  it('biến thể bán được và còn hàng đầu tiên theo id (so id theo số)', () => {
    const variants = [variant('13144', { isSellable: false }), variant('13145'), variant('9999')];
    expect(priceSourceOf(variants)?.id).toBe('9999');
    expect(priceSourceOf(variants.slice(0, 2))?.id).toBe('13145');
  });

  it('biến thể bán được đầu tiên hết hàng, biến thể sau còn hàng: lấy biến thể còn hàng (VD SP002029)', () => {
    const variants = [
      { ...variant('14884', { salePrice: 26_000 }), stockQuantity: 0 },
      { ...variant('14885', { salePrice: 1_530_000 }), stockQuantity: 2 },
    ];
    expect(priceSourceOf(variants)?.id).toBe('14885');
  });

  it('biến thể không bán còn hàng không được ưu tiên hơn biến thể bán được đã hết hàng', () => {
    const variants = [{ ...variant('10'), stockQuantity: 0 }, variant('20', { isSellable: false })];
    expect(priceSourceOf(variants)?.id).toBe('10');
  });

  it('mọi biến thể bán được đều hết hàng: biến thể bán được đầu tiên theo id', () => {
    const variants = [
      { ...variant('30'), stockQuantity: 0 },
      variant('10', { salePrice: 0 }),
      { ...variant('20'), stockQuantity: 0 },
    ];
    expect(priceSourceOf(variants)?.id).toBe('20');
  });

  it('không có biến thể bán được: biến thể mặc định (id nhỏ nhất)', () => {
    expect(priceSourceOf([variant('20', { salePrice: 0 }), variant('10', { isSellable: false })])?.id).toBe('10');
    expect(priceSourceOf([])).toBeNull();
  });
});

describe('sellableStock', () => {
  it('biến thể không bán: 0, dù cột tồn kho còn số', () => {
    expect(sellableStock(variant('1', { isSellable: false }))).toBe(0);
    expect(sellableStock(variant('1'))).toBe(5);
  });
});

describe('variantPriceRange', () => {
  it('bỏ biến thể không bán (giá 1đ của hàng tặng) khỏi khoảng giá', () => {
    expect(
      variantPriceRange(
        [
          { sale_price: 1, available: false, is_sellable: false },
          { sale_price: 780_000, available: true, is_sellable: true },
          { sale_price: 900_000, available: false, is_sellable: true },
        ],
        780_000,
      ),
    ).toEqual({ min: 780_000, max: 780_000 });
    expect(
      variantPriceRange(
        [
          { sale_price: 1, available: false, is_sellable: false },
          { sale_price: 900_000, available: false, is_sellable: true },
        ],
        900_000,
      ),
    ).toEqual({ min: 900_000, max: 900_000 });
  });
});
