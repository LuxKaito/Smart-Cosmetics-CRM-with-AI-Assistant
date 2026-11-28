/** Tiền tố của mã lịch mới. `LB` là tiền tố cũ của chatbot (trùng với mã chuyển khoản LB + 6 số) nên đã đổi sang `LH`. */
export const APPOINTMENT_CODE_PREFIX = 'LH';
/** Mọi tiền tố đã cấp; số NNN của một ngày xét CHUNG các tiền tố này (giống Python). */
export const APPOINTMENT_CODE_PREFIXES = ['LH', 'LB'] as const;

/** Số lần thử số kế tiếp khi va chạm chỉ mục duy nhất của mã (có mã ghi ngoài service, vd. lịch chép từ chatbot). */
export const APPOINTMENT_CODE_ATTEMPTS = 5;

/** `2026-12-01` → `20261201`. */
export const codeStampOf = (date: string): string => date.replace(/-/g, '');

/** Biểu thức PostgreSQL (`~`) khớp mọi mã của một ngày, mọi tiền tố: `^(LH|LB)-20261201-[0-9]+$`. */
export const sameDayCodePattern = (date: string): string =>
  `^(${APPOINTMENT_CODE_PREFIXES.join('|')})-${codeStampOf(date)}-[0-9]+$`;

/** Phần số NNN của một mã; null khi mã không đúng dạng. */
export const numberOfCode = (code: string): number | null => {
  const match = /^(?:LH|LB)-\d{8}-(\d+)$/.exec((code ?? '').trim().toUpperCase());
  return match ? Number(match[1]) : null;
};

/**
 * Mã lịch kế tiếp của ngày `date` (giờ Việt Nam): `LH-YYYYMMDD-NNN`, NNN = số lớn nhất đã cấp trong ngày (mọi tiền tố,
 * tính cả lịch đã huỷ) + 1. Lấy số lớn nhất chứ không đếm, nên không cấp lại số của một mã bị ghi lẻ.
 * CHỈ gọi khi đang giữ khoá advisory của ngày đó. `skip` > 0 khi va chạm chỉ mục duy nhất, để thử số kế tiếp.
 */
export const nextAppointmentCode = (date: string, maxNumber: number, skip = 0): string =>
  `${APPOINTMENT_CODE_PREFIX}-${codeStampOf(date)}-${String(maxNumber + 1 + skip).padStart(3, '0')}`;

/** Chuẩn hoá mã khách gõ (chữ thường, khoảng trắng). */
export const normalizeCode = (code: string): string => (code ?? '').trim().toUpperCase();
