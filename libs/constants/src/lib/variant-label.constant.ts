/**
 * Nhãn phân loại của sản phẩm (`products.variant_label`): chữ đứng trước tên biến thể ở trang sản phẩm, thẻ flash sale,
 * giỏ, đơn, email, hoá đơn ("Dung tích: 15ml", "Màu sắc: Brick Red"). null = khách thấy "Phân loại".
 *
 * `tools/seed/variant-label.js` giữ bản sao của danh sách (test so hai bản): sửa ở đây thì sửa cả ở đó.
 */
export const VARIANT_LABELS = ['Dung tích', 'Khối lượng', 'Màu sắc', 'Mùi hương', 'Kích thước', 'Phân loại'] as const;

export type VariantLabelPart = (typeof VARIANT_LABELS)[number];

/** Nhãn hiện khi sản phẩm chưa chọn nhãn (null) và với đơn cũ. */
export const DEFAULT_VARIANT_LABEL: VariantLabelPart = 'Phân loại';

/** Độ dài cột `variant_label`. */
export const VARIANT_LABEL_MAX_LENGTH = 40;

/** Sản phẩm hai lựa chọn ghép hai nhãn bằng dấu này, cùng dấu với tên biến thể ("Đỏ / 50ml" -> "Màu sắc / Dung tích"). */
export const VARIANT_LABEL_SEPARATOR = ' / ';

/** Nhãn hợp lệ: một nhãn của `VARIANT_LABELS`, hoặc hai nhãn khác nhau ghép bằng " / " ("Màu sắc / Dung tích"). */
export const isVariantLabel = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > VARIANT_LABEL_MAX_LENGTH) return false;
  const parts = value.split(VARIANT_LABEL_SEPARATOR);
  return (
    parts.length <= 2 &&
    new Set(parts).size === parts.length &&
    parts.every((part) => (VARIANT_LABELS as readonly string[]).includes(part))
  );
};

/** "{nhãn}: {tên biến thể}" cho email, hoá đơn; nhãn trống (sản phẩm chưa chọn, đơn cũ) là "Phân loại". */
export const variantCaption = (title: string, label: string | null | undefined): string =>
  `${label?.trim() || DEFAULT_VARIANT_LABEL}: ${title}`;
