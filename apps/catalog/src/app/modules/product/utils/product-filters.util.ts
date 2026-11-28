import { PriceRangeDto, ProductFilterOptionDto } from '@common/interfaces/gateway/product/product.dto';

/** Một dòng GROUP BY: PostgreSQL trả `count(*)` dạng chuỗi (bigint) để không mất độ chính xác. */
export interface FilterCountRow {
  name: string;
  count: string | number;
}

/** Bỏ dòng không có tên hay không còn sản phẩm nào, đổi số đếm sang số. Giữ nguyên thứ tự của `rows`. */
const toOptions = (rows: FilterCountRow[]): ProductFilterOptionDto[] =>
  rows
    .map((row) => ({ name: String(row.name ?? '').trim(), count: Number(row.count) }))
    .filter((option) => option.name !== '' && Number.isFinite(option.count) && option.count > 0);

/** Thương hiệu cho bộ lọc: nhiều sản phẩm trước (khách hay tìm thương hiệu lớn), cùng số thì theo tên. */
export const toBrandOptions = (rows: FilterCountRow[]): ProductFilterOptionDto[] =>
  toOptions(rows).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'));

/** Loại da cho bộ lọc: giữ thứ tự của bảng tra cứu (đã sắp theo khoá chính), giống ô chọn của form quản trị. */
export const toSkinTypeOptions = (rows: FilterCountRow[]): ProductFilterOptionDto[] => toOptions(rows);

/** Dòng min/max giá bán: PostgreSQL trả số dạng chuỗi hoặc số, null khi không có dòng nào. */
export interface PriceRangeRow {
  min: string | number | null;
  max: string | number | null;
}

/** Khoảng giá cho thanh trượt, làm tròn ra ngoài về số nguyên; chưa có sản phẩm đang bán thì { min: 0, max: 0 }. */
export const toPriceRange = (row: PriceRangeRow | null | undefined): PriceRangeDto => {
  if (row?.min === null || row?.min === undefined || row?.max === null || row?.max === undefined) {
    return { min: 0, max: 0 };
  }
  const min = Number(row.min);
  const max = Number(row.max);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 0 };
  return { min: Math.max(0, Math.floor(min)), max: Math.max(0, Math.ceil(max)) };
};
