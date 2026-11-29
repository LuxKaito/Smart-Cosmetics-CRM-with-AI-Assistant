import { findShortage, normalizeOrderCode, normalizeStockItems } from './stock.util';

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

describe('normalizeOrderCode', () => {
  it('bỏ khoảng trắng và viết hoa', () => {
    expect(normalizeOrderCode(' dh000123 ')).toBe('DH000123');
  });

  it.each([undefined, null, '', '   ', 123])('trả null với %p', (value) => {
    expect(normalizeOrderCode(value)).toBeNull();
  });
});

describe('findShortage', () => {
  const stock = new Map([
    ['SP000001', 5],
    ['SP000002', 0],
  ]);

  it('trả null khi mọi dòng đều đủ tồn, kể cả khi lấy đúng bằng số tồn', () => {
    expect(findShortage([{ productCode: 'SP000001', quantity: 5 }], stock)).toBeNull();
  });

  it('trả dòng đầu tiên thiếu hàng kèm số còn bán được', () => {
    expect(
      findShortage(
        [
          { productCode: 'SP000001', quantity: 6 },
          { productCode: 'SP000002', quantity: 1 },
        ],
        stock,
      ),
    ).toEqual({ productCode: 'SP000001', available: 5, requested: 6 });
  });

  it('một dòng thiếu là đủ để từ chối cả đơn', () => {
    expect(
      findShortage(
        [
          { productCode: 'SP000001', quantity: 1 },
          { productCode: 'SP000002', quantity: 1 },
        ],
        stock,
      ),
    ).toEqual({ productCode: 'SP000002', available: 0, requested: 1 });
  });

  it('sản phẩm không có trong bảng tồn coi như còn 0', () => {
    expect(findShortage([{ productCode: 'SP999999', quantity: 1 }], stock)).toEqual({
      productCode: 'SP999999',
      available: 0,
      requested: 1,
    });
  });
});
