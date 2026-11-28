import { v4 } from 'uuid';

export const getProcessId = (prefix?: string) => {
  return prefix ? `${prefix}-${v4()}` : v4();
};

/** Bỏ dấu tiếng Việt: tách dấu ra khỏi chữ (NFD) rồi xoá, riêng `đ`/`Đ` phải đổi tay vì không phải chữ ghép dấu. */
export const removeDiacritics = (text: string): string => {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
};

/** Tên bất kỳ -> slug chữ thường, không dấu, nối bằng gạch ngang. */
export const slugify = (text: string): string => {
  return removeDiacritics(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
};
