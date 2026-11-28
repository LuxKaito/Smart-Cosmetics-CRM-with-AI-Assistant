import { PaginationDto } from '@common/interfaces/gateway/product/product.dto';
import { removeDiacritics } from '@common/utils/string.util';

export type ProductSortField = 'createdAt' | 'soldCount' | 'salePrice' | 'ratingAvg' | 'stockQuantity' | 'name';

export interface ProductSort {
  field: ProductSortField;
  direction: 'ASC' | 'DESC';
}

const DEFAULT_SORT: ProductSort = { field: 'createdAt', direction: 'DESC' };

/** Tên frontend gửi -> cột được phép sắp xếp. `price` là tên frontend dùng cho giá bán. */
const SORTABLE: Record<string, ProductSortField> = {
  createdAt: 'createdAt',
  soldCount: 'soldCount',
  price: 'salePrice',
  sale_price: 'salePrice',
  rating: 'ratingAvg',
  // Hai cột dưới dùng ở trang quản trị.
  stock: 'stockQuantity',
  name: 'name',
};

export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 20;
const MAX_SEARCH_TERMS = 8;

/** `-soldCount` -> giảm dần theo số đã bán. Giá trị không có trong danh sách thì dùng mặc định. */
export const parseSort = (sort: string | undefined): ProductSort => {
  if (!sort) return DEFAULT_SORT;

  const descending = sort.startsWith('-');
  const field = SORTABLE[descending ? sort.slice(1) : sort];
  return field ? { field, direction: descending ? 'DESC' : 'ASC' } : DEFAULT_SORT;
};

export const clampPage = (page: number | undefined) => Math.max(1, Math.trunc(page || 1));

export const clampLimit = (limit: number | undefined) =>
  Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(limit || DEFAULT_PAGE_SIZE)));

export const toPagination = (page: number, limit: number, total: number): PaginationDto => {
  const safeLimit = clampLimit(limit);
  return { page: clampPage(page), limit: safeLimit, total, pages: Math.ceil(total / safeLimit) };
};

/**
 * Từ khoá người dùng gõ -> các từ đã bỏ dấu, viết thường. Chỉ giữ chữ và số, nên `%` và `_` (ký tự đại diện của LIKE)
 * không lọt vào mẫu tìm kiếm.
 */
export const searchTerms = (search: string | undefined): string[] => {
  if (!search) return [];

  return removeDiacritics(search)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .slice(0, MAX_SEARCH_TERMS);
};

/**
 * Mẫu LIKE để đưa sản phẩm có TÊN chứa các từ khoá theo đúng thứ tự lên đầu kết quả tìm kiếm. Việc lọc vẫn tìm trên cả
 * thương hiệu, công dụng…, nên "nước hoa" cũng khớp một kem chống nắng có "nước" và "hoá" trong phần công dụng; xếp
 * hạng theo tên giữ cho nước hoa thật đứng trước (giống tầng "ưu tiên" của backend cũ). `null` khi không tìm kiếm.
 */
export const nameRankPattern = (terms: string[]): string | null => (terms.length > 0 ? `%${terms.join('%')}%` : null);

/**
 * Đầu vào của catalog.product.get_by_codes -> danh sách mã SP sạch. Hợp đồng là mảng mã; dạng `{ codes }` cũng được nhận
 * vì công cụ gọi thử (tools/dev/tcp-call.mjs) gửi như vậy. Viết hoa, bỏ trùng, giữ thứ tự đầu tiên, tối đa `max` mã.
 */
export const parseProductCodes = (request: unknown, max: number): string[] => {
  const raw = Array.isArray(request)
    ? request
    : typeof request === 'object' && request !== null && Array.isArray((request as { codes?: unknown }).codes)
      ? (request as { codes: unknown[] }).codes
      : [];

  const codes = raw
    .filter((code): code is string => typeof code === 'string')
    .map((code) => code.trim().toUpperCase())
    .filter(Boolean);
  return [...new Set(codes)].slice(0, max);
};
