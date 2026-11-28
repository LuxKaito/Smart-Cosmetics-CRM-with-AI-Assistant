import { toBrandOptions, toPriceRange, toSkinTypeOptions } from './product-filters.util';

describe('toBrandOptions', () => {
  it('đổi count dạng chuỗi của PostgreSQL sang số', () => {
    expect(toBrandOptions([{ name: 'Cocoon', count: '16' }])).toEqual([{ name: 'Cocoon', count: 16 }]);
  });

  it('xếp thương hiệu nhiều sản phẩm trước, cùng số thì theo tên tiếng Việt', () => {
    const rows = [
      { name: 'Vichy', count: '6' },
      { name: 'Eucerin', count: '18' },
      { name: 'Bioderma', count: '6' },
      { name: 'Đà Lạt Xanh', count: '6' },
    ];

    expect(toBrandOptions(rows).map((option) => option.name)).toEqual(['Eucerin', 'Bioderma', 'Đà Lạt Xanh', 'Vichy']);
  });

  it('bỏ dòng không có tên hoặc không có sản phẩm nào', () => {
    const rows = [
      { name: '  ', count: '3' },
      { name: 'Cocoon', count: '0' },
      { name: 'Hada Labo', count: 'abc' },
      { name: ' CeraVe ', count: 8 },
    ];

    expect(toBrandOptions(rows)).toEqual([{ name: 'CeraVe', count: 8 }]);
  });
});

describe('toSkinTypeOptions', () => {
  it('giữ nguyên thứ tự truy vấn trả về (thứ tự của bảng tra cứu)', () => {
    const rows = [
      { name: 'Da dầu', count: '40' },
      { name: 'Da khô', count: '120' },
      { name: 'Mọi loại da', count: '7' },
    ];

    expect(toSkinTypeOptions(rows)).toEqual([
      { name: 'Da dầu', count: 40 },
      { name: 'Da khô', count: 120 },
      { name: 'Mọi loại da', count: 7 },
    ]);
  });

  it('bỏ loại da không còn sản phẩm đang bán', () => {
    expect(toSkinTypeOptions([{ name: 'Da nhạy cảm', count: '0' }])).toEqual([]);
  });
});

describe('toPriceRange', () => {
  it('đổi min/max giá bán sang số, làm tròn ra ngoài', () => {
    expect(toPriceRange({ min: '25000', max: '3788000' })).toEqual({ min: 25000, max: 3788000 });
    expect(toPriceRange({ min: 1000.4, max: 2000.2 })).toEqual({ min: 1000, max: 2001 });
  });

  it('chưa có sản phẩm đang bán thì { min: 0, max: 0 }', () => {
    expect(toPriceRange({ min: null, max: null })).toEqual({ min: 0, max: 0 });
    expect(toPriceRange(undefined)).toEqual({ min: 0, max: 0 });
  });
});
