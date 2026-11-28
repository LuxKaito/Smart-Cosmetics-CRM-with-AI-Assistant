import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export type SignatureCheck =
  { ok: true } | { ok: false; reason: 'NO_KEY' | 'MISSING_HEADERS' | 'EXPIRED' | 'INVALID_SIGNATURE' };

/**
 * Thời điểm trong header X-SePay-Timestamp. Thiết kế không nói đơn vị: số nhỏ hơn 10^12 là giây (Unix time),
 * lớn hơn là mili giây.
 */
export const parseSepayTimestamp = (value: string): number | null => {
  if (!/^\d{9,14}$/.test(value)) return null;
  const parsed = Number(value);
  return parsed < 1e12 ? parsed * 1000 : parsed;
};

/** HMAC-SHA256 của chuỗi "{thời gian}.{thân bản tin gốc}" (mục 9.1 của tài liệu thiết kế), dạng hex. */
export const signSepayPayload = (key: string, timestamp: string, rawBody: Buffer | string): string =>
  createHmac('sha256', key)
    .update(`${timestamp}.`)
    .update(typeof rawBody === 'string' ? rawBody : new Uint8Array(rawBody))
    .digest('hex');

// Chép sang Uint8Array vì kiểu Buffer của @types/node không khớp ArrayBufferView của TypeScript 6.
const safeEqual = (a: Buffer, b: Buffer): boolean =>
  a.length === b.length && timingSafeEqual(new Uint8Array(a), new Uint8Array(b));

const API_KEY_HEADER = /^\s*Apikey\s+(.*?)\s*$/i;

/**
 * Kiểu chứng thực "API Key" của SePay: SePay gửi `Authorization: Apikey <khoá>` thay cho chữ ký HMAC.
 * Khoá đi trên đường truyền nên kém an toàn hơn HMAC; vẫn nhận vì người quản trị có thể chọn kiểu này trên my.sepay.vn.
 * So sánh bản băm SHA-256 của hai bên để `timingSafeEqual` nhận được hai chuỗi khác độ dài mà không lộ độ dài khoá.
 */
export const verifySepayApiKey = (key: string, authorization: string | undefined): SignatureCheck => {
  if (!key) return { ok: false, reason: 'NO_KEY' };
  const given = API_KEY_HEADER.exec(authorization ?? '')?.[1];
  if (given === undefined) return { ok: false, reason: 'MISSING_HEADERS' };
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return safeEqual(digest(given), digest(key)) ? { ok: true } : { ok: false, reason: 'INVALID_SIGNATURE' };
};

/**
 * Kiểm chữ ký webhook SePay trên đúng các byte thân bản tin nhận được (`req.rawBody`), không trên JSON đã phân tích:
 * phân tích rồi viết lại có thể đổi thứ tự khoá, khoảng trắng, cách viết số.
 * Chữ ký nhận dạng hex (có thể kèm tiền tố "sha256=") hoặc base64; so sánh bằng `timingSafeEqual`.
 * @param nowMs giờ hiện tại, tách ra để test
 */
export const verifySepaySignature = (input: {
  key: string;
  signature: string | undefined;
  timestamp: string | undefined;
  rawBody: Buffer | undefined;
  toleranceSeconds: number;
  nowMs?: number;
}): SignatureCheck => {
  // Chưa cấu hình khoá thì không có cách nào phân biệt bản tin thật với bản tin giả: từ chối hết.
  if (!input.key) return { ok: false, reason: 'NO_KEY' };
  const signature = input.signature?.trim().replace(/^sha256=/i, '');
  const timestamp = input.timestamp?.trim();
  if (!signature || !timestamp || !input.rawBody) return { ok: false, reason: 'MISSING_HEADERS' };

  const sentAt = parseSepayTimestamp(timestamp);
  const now = input.nowMs ?? Date.now();
  if (sentAt === null || Math.abs(now - sentAt) > input.toleranceSeconds * 1000)
    return { ok: false, reason: 'EXPIRED' };

  const expected = Buffer.from(signSepayPayload(input.key, timestamp, input.rawBody), 'hex');
  const asHex = /^[0-9a-f]+$/i.test(signature) ? Buffer.from(signature, 'hex') : Buffer.alloc(0);
  const asBase64 = Buffer.from(signature, 'base64');
  return safeEqual(expected, asHex) || safeEqual(expected, asBase64)
    ? { ok: true }
    : { ok: false, reason: 'INVALID_SIGNATURE' };
};
