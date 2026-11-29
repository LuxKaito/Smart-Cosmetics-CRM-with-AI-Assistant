import { normalizeOrderCode, normalizeStockItems, stockLineKey } from './stock.util';

describe('normalizeStockItems', () => {
  it('chuẩn hoá mã (bỏ khoảng trắng, viết hoa) và sắp theo mã để thứ tự khoá dòng luôn giống nhau', () => {
    expect(
      normalizeStockItems([
        { productCode: ' sp000002 ', quantity: 1 },
        { productCode: 'SP000001', quantity: 3 },
      ]),
    ).toEqual([
      { productCode: 'SP000001', quantity: 3 },
      { productCode: 'SP000002', quantity: 1 },
    ]);
  });

  it('gộp các dòng trùng mã thành một dòng, cộng số lượng', () => {
    expect(
      normalizeStockItems([
        { productCode: 'SP000001', quantity: 2 },
        { productCode: 'sp000001', quantity: 3 },
      ]),
    ).toEqual([{ productCode: 'SP000001', quantity: 5 }]);
  });

  it.each([
    ['danh sách rỗng', []],
    ['không phải mảng', undefined],
    ['số lượng bằng 0', [{ productCode: 'SP000001', quantity: 0 }]],
    ['số lượng âm', [{ productCode: 'SP000001', quantity: -1 }]],
    ['số lượng lẻ', [{ productCode: 'SP000001', quantity: 1.5 }]],
    ['số lượng là chuỗi', [{ productCode: 'SP000001', quantity: '2' }]],
    ['thiếu mã', [{ productCode: '  ', quantity: 1 }]],
  ])('trả null khi %s', (_label, items) => {
    expect(normalizeStockItems(items as never)).toBeNull();
  });

  it('giữ flashSaleItemId của dòng giá flash; dòng giá thường không có khoá này', () => {
    expect(
      normalizeStockItems([
        { productCode: 'SP000002', quantity: 1 },
        { productCode: 'SP000001', quantity: 2, flashSaleItemId: '12' },
      ]),
    ).toEqual([
      { productCode: 'SP000001', quantity: 2, flashSaleItemId: '12' },
      { productCode: 'SP000002', quantity: 1 },
    ]);
  });

  it.each([
    ['flashSaleItemId không phải chuỗi số', [{ productCode: 'SP000001', quantity: 1, flashSaleItemId: 'abc' }]],
    [
      'hai dòng trùng mã mang hai dòng flash khác nhau',
      [
        { productCode: 'SP000001', quantity: 1, flashSaleItemId: '12' },
        { productCode: 'SP000001', quantity: 1 },
      ],
    ],
  ])('trả null khi %s', (_label, items) => {
    expect(normalizeStockItems(items as never)).toBeNull();
  });
});

describe('normalizeStockItems: biến thể', () => {
  it('giữ variantId; hai biến thể của cùng sản phẩm là hai dòng, cùng biến thể thì gộp', () => {
    expect(
      normalizeStockItems([
        { productCode: 'SP002126', variantId: '15132', quantity: 1 },
        { productCode: 'SP002126', variantId: '15131', quantity: 2 },
        { productCode: 'sp002126', variantId: '15132', quantity: 1 },
      ]),
    ).toEqual([
      { productCode: 'SP002126', variantId: '15131', quantity: 2 },
      { productCode: 'SP002126', variantId: '15132', quantity: 2 },
    ]);
  });

  it('dòng không có variantId giữ nguyên dạng cũ (biến thể mặc định do catalog chọn)', () => {
    expect(normalizeStockItems([{ productCode: 'SP000001', quantity: 1, variantId: undefined }])).toEqual([
      { productCode: 'SP000001', quantity: 1 },
    ]);
  });

  it('variantId không phải chuỗi số: null', () => {
    expect(normalizeStockItems([{ productCode: 'SP000001', quantity: 1, variantId: '1 OR 1=1' }])).toBeNull();
  });

  it('stockLineKey phân biệt sản phẩm và biến thể', () => {
    expect(stockLineKey({ productCode: 'SP000001', variantId: '7' })).not.toBe(
      stockLineKey({ productCode: 'SP000001' }),
    );
    expect(stockLineKey({ productCode: 'SP000001', variantId: null })).toBe(stockLineKey({ productCode: 'SP000001' }));
  });
});

describe('normalizeOrderCode', () => {
  it('bỏ khoảng trắng và viết hoa', () => {
    expect(normalizeOrderCode(' dh000123 ')).toBe('DH000123');
  });

  it.each([undefined, null, '', '   ', 123])('trả null với %p', (value) => {
    expect(normalizeOrderCode(value)).toBeNull();
  });
});
