import { ProductFilterOptionDto } from '@common/interfaces/gateway/product/product.dto';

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
