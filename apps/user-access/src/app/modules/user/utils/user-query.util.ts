const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

export interface Paging {
  page: number;
  limit: number;
  skip: number;
}

/** Trang và cỡ trang an toàn dù tham số thiếu hay sai; dịch vụ không tin việc kiểm tra ở BFF vì còn bên gọi khác qua TCP. */
export const normalizePaging = (page: number | undefined, limit: number | undefined): Paging => {
  const safePage = Number.isInteger(page) && (page as number) > 0 ? (page as number) : 1;
  const safeLimit =
    Number.isInteger(limit) && (limit as number) > 0 ? Math.min(limit as number, MAX_LIMIT) : DEFAULT_LIMIT;
  return { page: safePage, limit: safeLimit, skip: (safePage - 1) * safeLimit };
};

export const buildPagination = (page: number, limit: number, total: number) => ({
  page,
  limit,
  total,
  pages: Math.max(1, Math.ceil(total / limit)),
});

/** Mẫu cho `LIKE ... ESCAPE '\'`: từ khoá viết thường, ký tự % _ \ do người dùng nhập được coi là chữ thường. */
export const likePattern = (search: string | undefined | null): string | null => {
  const term = (search ?? '').trim().toLowerCase();
  if (!term) return null;
  return `%${term.replace(/[\\%_]/g, (char) => '\\' + char)}%`;
};
