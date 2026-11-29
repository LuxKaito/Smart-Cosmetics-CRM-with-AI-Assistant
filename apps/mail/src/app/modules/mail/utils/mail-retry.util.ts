/**
 * Khoảng chờ trước lần gửi lại thứ `attempt + 1` của hàng đợi bền, khi đã có `attempt` lần gửi hỏng:
 * `baseMs × 2^(attempt - 1)`, không quá `maxMs`. Mặc định 1, 2, 4, 8, 16 phút…
 */
export const retryDelayMs = (attempt: number, baseMs: number, maxMs: number): number => {
  const exponent = Math.max(0, Math.floor(attempt) - 1);
  // 2^31 đã vượt mọi trần hợp lý; chặn số mũ để không ra Infinity.
  return Math.min(maxMs, baseMs * 2 ** Math.min(exponent, 30));
};
