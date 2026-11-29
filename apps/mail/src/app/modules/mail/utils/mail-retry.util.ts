/** Trường của sự kiện mang liên kết có mã bí mật (xác thực email, đặt lại mật khẩu). */
const SECRET_LINK_FIELDS = ['verifyUrl', 'resetUrl'] as const;
const REDACTED = '[đã xoá]';

/**
 * Bản sao của thư để lưu lâu dài (danh sách thư không gửi được): bỏ các liên kết có mã bí mật, chỉ giữ người nhận,
 * chủ đề, lỗi để người vận hành biết thư nào không tới. Khách xin lại liên kết mới nếu cần.
 */
export const redactSecretLinks = <T extends { payload: object }>(entry: T): T => {
  const payload = { ...(entry.payload as Record<string, unknown>) };
  for (const field of SECRET_LINK_FIELDS) {
    if (payload[field] !== undefined && payload[field] !== null) payload[field] = REDACTED;
  }
  return { ...entry, payload };
};

/**
 * Liên kết trong thư đã hết hạn chưa (`expiresAt` của thư đặt lại mật khẩu). Gửi lại liên kết đã hết hạn vô ích, chỉ
 * kéo dài thời gian mã bí mật nằm trong hàng đợi.
 */
export const isLinkExpired = (payload: object, now: number): boolean => {
  const expiresAt = (payload as { expiresAt?: unknown }).expiresAt;
  if (typeof expiresAt !== 'string') return false;
  const time = Date.parse(expiresAt);
  return Number.isFinite(time) && time <= now;
};

/**
 * Khoảng chờ trước lần gửi lại thứ `attempt + 1` của hàng đợi bền, khi đã có `attempt` lần gửi hỏng:
 * `baseMs × 2^(attempt - 1)`, không quá `maxMs`. Mặc định 1, 2, 4, 8, 16 phút…
 */
export const retryDelayMs = (attempt: number, baseMs: number, maxMs: number): number => {
  const exponent = Math.max(0, Math.floor(attempt) - 1);
  // 2^31 đã vượt mọi trần hợp lý; chặn số mũ để không ra Infinity.
  return Math.min(maxMs, baseMs * 2 ** Math.min(exponent, 30));
};
