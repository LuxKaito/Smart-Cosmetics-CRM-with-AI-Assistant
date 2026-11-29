import { createHash, timingSafeEqual } from 'crypto';
import { isIP } from 'net';

/**
 * Giá trị của biến TRUST_PROXY cho `app.set('trust proxy', …)` của Express (xem "Express behind proxies"):
 * - bỏ trống / `false` / `0` / `off`: không tin proxy nào, `req.ip` là địa chỉ kết nối (mặc định, chạy máy cá nhân);
 * - số (`1`, `2`): số bước proxy phía trước BFF. Trả kiểu number: chuỗi `"1"` bị Express đọc như danh sách địa chỉ;
 * - `true`: tin mọi proxy (chỉ khi mọi đường vào BFF đều qua proxy ghi đè X-Forwarded-For);
 * - danh sách cách nhau dấu phẩy: tên mạng (`loopback`, `linklocal`, `uniquelocal`), địa chỉ hoặc dải CIDR được tin.
 */
export const parseTrustProxy = (value: string | undefined): boolean | number | string[] => {
  const raw = (value ?? '').trim();
  if (!raw || /^(false|0|off|no)$/i.test(raw)) return false;
  if (/^true$/i.test(raw)) return true;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
};

/** Header Next server gửi kèm khi gọi BFF (server component, route handler); trình duyệt không bao giờ có khoá này. */
export const INTERNAL_API_KEY_HEADER = 'x-internal-api-key';

const digest = (value: string) => new Uint8Array(createHash('sha256').update(value, 'utf8').digest());

/**
 * Yêu cầu có mang đúng khoá nội bộ không. So sánh thời gian hằng (băm trước để hai chuỗi khác độ dài vẫn so được).
 * Khoá của BFF để trống thì không yêu cầu nào khớp, kể cả header rỗng.
 */
export const hasInternalApiKey = (
  headers: Record<string, string | string[] | undefined> | undefined,
  expectedKey: string,
): boolean => {
  const provided = headers?.[INTERNAL_API_KEY_HEADER];
  if (!expectedKey || typeof provided !== 'string' || !provided) return false;
  return timingSafeEqual(digest(provided), digest(expectedKey));
};

/** Phần của request Express mà `clientIp` đọc (khai riêng để dùng được ở libs và trong spec). */
export interface ProxyAwareRequest {
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
  app?: { get: (name: string) => unknown };
}

/**
 * Địa chỉ của người dùng thật, dùng làm khoá giới hạn tần suất.
 * - Mặc định là `req.ip`: Express đã tính theo `trust proxy` (X-Forwarded-For chỉ được đọc khi proxy được tin).
 * - Qua Cloudflare: `CF-Connecting-IP` là địa chỉ khách mà Cloudflare thấy. Chỉ đọc khi TRUST_PROXY bật VÀ kết nối tới
 *   BFF đến từ một proxy được tin (`trust proxy fn` của Express với địa chỉ kết nối), vì ai gọi thẳng BFF cũng tự đặt
 *   được header này.
 */
export const clientIp = (request: ProxyAwareRequest): string => {
  const fallback = request.ip || request.socket?.remoteAddress || 'unknown';
  const trusts = request.app?.get('trust proxy fn');
  const peer = request.socket?.remoteAddress;
  if (typeof trusts !== 'function' || !peer || !(trusts as (address: string, index: number) => boolean)(peer, 0)) {
    return fallback;
  }
  const header = request.headers['cf-connecting-ip'];
  const candidate = typeof header === 'string' ? header.trim() : '';
  return candidate && isIP(candidate) ? candidate : fallback;
};
