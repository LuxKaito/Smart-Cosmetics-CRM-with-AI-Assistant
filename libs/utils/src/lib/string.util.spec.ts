import { getProcessId, removeDiacritics, slugify } from './string.util';

describe('string.util', () => {
  describe('removeDiacritics', () => {
    it('bỏ dấu tiếng Việt, kể cả chữ đ', () => {
      expect(removeDiacritics('Đặc Trị Mụn')).toBe('Dac Tri Mun');
      expect(removeDiacritics('sữa rửa mặt dưỡng ẩm')).toBe('sua rua mat duong am');
    });
  });

  describe('slugify', () => {
    it('chuyển tên có dấu thành slug chữ thường nối bằng gạch ngang', () => {
      expect(slugify('Kem Chống Nắng La Roche-Posay')).toBe('kem-chong-nang-la-roche-posay');
    });

    it('gộp ký tự đặc biệt và khoảng trắng thừa thành một gạch ngang', () => {
      expect(slugify('  Serum   Vitamin C 10% ')).toBe('serum-vitamin-c-10');
      expect(slugify('Tạo Khối / Highlight')).toBe('tao-khoi-highlight');
    });

    it('trả chuỗi rỗng khi không còn ký tự hợp lệ', () => {
      expect(slugify(' /// ')).toBe('');
    });
  });

  describe('getProcessId', () => {
    it('thêm tiền tố khi được truyền vào', () => {
      expect(getProcessId('bff')).toMatch(/^bff-[0-9a-f-]{36}$/);
    });
  });
});
