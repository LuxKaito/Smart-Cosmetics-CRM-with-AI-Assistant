import {
  nameRankPattern,
  parseBrandNames,
  parseProductCodes,
  parseSort,
  PRODUCT_SORT_EXPRESSIONS,
  searchTerms,
  toPagination,
} from './product-query.util';

describe('product-query.util', () => {
  describe('parseSort', () => {
    it('mặc định là mới nhất trước', () => {
      expect(parseSort(undefined)).toEqual({ field: 'createdAt', direction: 'DESC' });
    });

    it('hiểu price và sale_price là giá bán, dấu trừ là giảm dần', () => {
      expect(parseSort('price')).toEqual({ field: 'salePrice', direction: 'ASC' });
      expect(parseSort('-price')).toEqual({ field: 'salePrice', direction: 'DESC' });
      expect(parseSort('-sale_price')).toEqual({ field: 'salePrice', direction: 'DESC' });
    });

    it('nhận soldCount và rating', () => {
      expect(parseSort('-soldCount')).toEqual({ field: 'soldCount', direction: 'DESC' });
      expect(parseSort('rating')).toEqual({ field: 'ratingAvg', direction: 'ASC' });
    });

    it('nhận discountPercent cả tăng và giảm', () => {
      expect(parseSort('-discountPercent')).toEqual({ field: 'discountPercent', direction: 'DESC' });
      expect(parseSort('discountPercent')).toEqual({ field: 'discountPercent', direction: 'ASC' });
      expect(parseSort('-discount_percent')).toEqual({ field: 'discountPercent', direction: 'DESC' });
    });

    it('mọi cách sắp xếp đều có biểu thức ORDER BY; % giảm chia trên numeric, giá gốc không cao hơn thì là 0', () => {
      expect(PRODUCT_SORT_EXPRESSIONS.salePrice).toBe('p.salePrice');
      expect(PRODUCT_SORT_EXPRESSIONS.discountPercent).toContain(
        '(p.originalPrice - p.salePrice)::numeric / p.originalPrice',
      );
      expect(PRODUCT_SORT_EXPRESSIONS.discountPercent).toContain('WHEN p.originalPrice > p.salePrice');
      expect(PRODUCT_SORT_EXPRESSIONS.discountPercent).toMatch(/ELSE 0 END$/);
    });

    it('giá trị lạ thì dùng mặc định thay vì báo lỗi', () => {
      expect(parseSort('-password')).toEqual({ field: 'createdAt', direction: 'DESC' });
    });
  });

  describe('toPagination', () => {
    it('tính số trang và kẹp limit trong khoảng 1 đến 100', () => {
      expect(toPagination(2, 20, 45)).toEqual({ page: 2, limit: 20, total: 45, pages: 3 });
      expect(toPagination(0, 500, 0)).toEqual({ page: 1, limit: 100, total: 0, pages: 0 });
    });
  });

  describe('searchTerms', () => {
    it('tách từ khoá, bỏ dấu, viết thường, bỏ ký tự đại diện của LIKE', () => {
      expect(searchTerms('  Sữa  rửa mặt 100% ')).toEqual(['sua', 'rua', 'mat', '100']);
      expect(searchTerms('a_b')).toEqual(['a', 'b']);
      expect(searchTerms(undefined)).toEqual([]);
    });

    it('giới hạn số từ khoá để truy vấn không phình to', () => {
      expect(searchTerms('a b c d e f g h i j k l')).toHaveLength(8);
    });
  });
});

describe('parseProductCodes', () => {
  it('nhận mảng mã như hợp đồng, viết hoa, bỏ khoảng trắng, bỏ trùng và giữ thứ tự', () => {
    expect(parseProductCodes([' sp000002', 'SP000001', 'sp000002', ''], 10)).toEqual(['SP000002', 'SP000001']);
  });

  it('nhận cả dạng { codes } (công cụ gọi thử) và bỏ phần tử không phải chuỗi', () => {
    expect(parseProductCodes({ codes: ['sp000001', 7, null] }, 10)).toEqual(['SP000001']);
  });

  it('trả mảng rỗng với đầu vào không đọc được', () => {
    expect(parseProductCodes(undefined, 10)).toEqual([]);
    expect(parseProductCodes('SP000001', 10)).toEqual([]);
    expect(parseProductCodes({ codes: 'SP000001' }, 10)).toEqual([]);
  });

  it('chặn số mã tối đa của một lời gọi', () => {
    expect(parseProductCodes(['SP1', 'SP2', 'SP3'], 2)).toEqual(['SP1', 'SP2']);
  });
});

describe('nameRankPattern', () => {
  it('ghép các từ khoá theo đúng thứ tự gõ thành một mẫu LIKE trên tên', () => {
    expect(nameRankPattern(['nuoc', 'hoa'])).toBe('%nuoc%hoa%');
  });

  it('không có từ khoá thì không xếp hạng', () => {
    expect(nameRankPattern([])).toBeNull();
  });
});

describe('parseBrandNames', () => {
  it('brand một tên như trước: viết thường, bỏ khoảng trắng', () => {
    expect(parseBrandNames('  La Roche-Posay ', undefined)).toEqual(['la roche-posay']);
  });

  it('brands dạng mảng hoặc chuỗi cách nhau bằng dấu phẩy, gộp với brand, bỏ trùng', () => {
    expect(parseBrandNames(undefined, ['CeraVe', 'Eucerin'])).toEqual(['cerave', 'eucerin']);
    expect(parseBrandNames('cerave', 'CeraVe, Bioderma,,')).toEqual(['cerave', 'bioderma']);
  });

  it('không gửi gì hoặc gửi sai kiểu thì không lọc; tối đa 50 tên', () => {
    expect(parseBrandNames(undefined, undefined)).toEqual([]);
    expect(parseBrandNames(5, { a: 1 })).toEqual([]);
    expect(
      parseBrandNames(
        undefined,
        Array.from({ length: 80 }, (_, i) => `b${i}`),
      ),
    ).toHaveLength(50);
  });
});
