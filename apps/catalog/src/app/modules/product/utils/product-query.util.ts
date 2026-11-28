import { PaginationDto } from '@common/interfaces/gateway/product/product.dto';
import { removeDiacritics } from '@common/utils/string.util';

/** `discountPercent` không phải cột: repository sắp theo biểu thức của `PRODUCT_SORT_EXPRESSIONS`. */
export type ProductSortField =
  'createdAt' | 'soldCount' | 'salePrice' | 'ratingAvg' | 'stockQuantity' | 'name' | 'discountPercent';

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
  // % giảm so với giá gốc; `-discountPercent` là "Deal hot" (giảm nhiều nhất trước).
  discountPercent: 'discountPercent',
  discount_percent: 'discountPercent',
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

/**
 * Biểu thức ORDER BY của từng cách sắp xếp (alias `p` là bảng products). `discountPercent` tính như `discount_percent`
 * của product.mapper: (giá gốc − giá bán) / giá gốc khi giá gốc cao hơn giá bán, còn lại là 0. Ép numeric trước khi
 * chia vì chia hai số nguyên trong PostgreSQL bị làm tròn xuống 0.
 */
export const PRODUCT_SORT_EXPRESSIONS: Record<ProductSortField, string> = {
  createdAt: 'p.createdAt',
  soldCount: 'p.soldCount',
  salePrice: 'p.salePrice',
  ratingAvg: 'p.ratingAvg',
  stockQuantity: 'p.stockQuantity',
  name: 'p.name',
  discountPercent:
    'CASE WHEN p.originalPrice > p.salePrice AND p.originalPrice > 0 ' +
    'THEN (p.originalPrice - p.salePrice)::numeric / p.originalPrice ELSE 0 END',
};

export const MAX_BRAND_FILTERS = 50;

/**
 * Lọc thương hiệu -> danh sách tên viết thường, bỏ trùng, tối đa 50. Nhận `brand` (một tên, như trước) và `brands`
 * (mảng, hoặc chuỗi cách nhau bằng dấu phẩy khi gọi TCP thẳng không qua BFF); gửi cả hai thì gộp lại.
 * Mảng rỗng nghĩa là không lọc theo thương hiệu.
 */
export const parseBrandNames = (brand: unknown, brands: unknown): string[] => {
  const fromBrands = Array.isArray(brands) ? brands : typeof brands === 'string' ? brands.split(',') : [];
  const names = [brand, ...fromBrands]
    .filter((name): name is string => typeof name === 'string')
    .map((name) => name.normalize('NFC').trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(names)].slice(0, MAX_BRAND_FILTERS);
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
