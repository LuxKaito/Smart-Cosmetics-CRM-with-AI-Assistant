const PREFIX = 'KH';
const MIN_DIGITS = 4;

/** Mã khách hàng từ số thứ tự của sequence customer_code_seq: 1 → KH0001, 12345 → KH12345. */
export const formatCustomerCode = (sequenceValue: number | string): string => {
  const value = Number(sequenceValue);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Số thứ tự mã khách hàng không hợp lệ');
  return PREFIX + String(value).padStart(MIN_DIGITS, '0');
};

/** Số thứ tự trong mã khách hàng; null khi chuỗi không đúng dạng KH + chữ số. */
export const parseCustomerCode = (code: string | null | undefined): number | null => {
  const match = /^KH(\d+)$/.exec(code ?? '');
  return match ? Number(match[1]) : null;
};
