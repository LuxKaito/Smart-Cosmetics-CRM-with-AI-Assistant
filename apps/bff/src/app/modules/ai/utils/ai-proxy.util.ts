import { randomBytes } from 'crypto';
import type { IncomingHttpHeaders } from 'http';

/**
 * Một đoạn đường dẫn gửi sang chatbot: mã hội thoại, mã phân tích da (SA-...), mã lịch hẹn (LB-...), mã ghi nhớ (UF-...).
 * Chỉ nhận chữ, số và vài dấu nối; không có "/", "\", "%", "?", "#" nên không thể đổi hướng sang đường dẫn khác
 * của chatbot (ví dụ các đường đăng nhập thử).
 */
const SAFE_SEGMENT = /^[A-Za-z0-9_.:~-]{1,128}$/;

/**
 * Đường dẫn phía chatbot ứng với một route của BFF.
 * @returns null khi có đoạn không an toàn; nơi gọi trả 404 thay vì chuyển tiếp
 */
export const buildUpstreamPath = (apiPrefix: string, segments: string[], query?: string): string | null => {
  const safe = segments.every((segment) => SAFE_SEGMENT.test(segment) && segment !== '.' && segment !== '..');
  if (!safe) return null;
  const path = `${apiPrefix.replace(/\/+$/, '')}/${segments.join('/')}`;
  return query ? `${path}?${query}` : path;
};

/**
 * Header gửi sang chatbot. Không chuyển cookie và Authorization của khách (đó là phiên của cửa hàng);
 * chatbot chỉ nhận token do authorizer ký riêng cho nó.
 */
export const buildUpstreamHeaders = (input: {
  incoming: IncomingHttpHeaders;
  token: string;
  contentType?: string;
  contentLength?: number;
  requestId?: string;
}): Record<string, string> => {
  const accept = input.incoming['accept'];
  const headers: Record<string, string> = {
    accept: (Array.isArray(accept) ? accept.join(', ') : accept) || 'application/json',
    authorization: `Bearer ${input.token}`,
    // Không cho chatbot nén phản hồi: BFF chuyển nguyên byte, và luồng SSE nén sẽ bị gom lại thành khối.
    'accept-encoding': 'identity',
  };
  if (input.contentType) headers['content-type'] = input.contentType;
  if (input.contentLength !== undefined) headers['content-length'] = String(input.contentLength);
  if (input.requestId) headers['x-request-id'] = input.requestId;
  return headers;
};

export const isEventStream = (contentType: string | string[] | undefined): boolean =>
  String(Array.isArray(contentType) ? contentType[0] : (contentType ?? ''))
    .toLowerCase()
    .startsWith('text/event-stream');

/** Header của chatbot được giữ lại cho trình duyệt. Các header nối tiếp (connection, transfer-encoding) do Node tự đặt. */
const PASS_THROUGH_RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'content-disposition',
  'cache-control',
  'www-authenticate',
  'retry-after',
  'etag',
  'last-modified',
];

/** Header trả về trình duyệt. Với luồng SSE thêm các header cấm đệm và cấm biến đổi ở proxy phía trước (nginx, CDN). */
export const pickResponseHeaders = (upstream: IncomingHttpHeaders): Record<string, string> => {
  const headers: Record<string, string> = {};
  for (const name of PASS_THROUGH_RESPONSE_HEADERS) {
    const value = upstream[name];
    if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(', ') : value;
  }
  if (isEventStream(upstream['content-type'])) {
    headers['cache-control'] = 'no-cache, no-transform';
    headers['x-accel-buffering'] = 'no';
    headers['connection'] = 'keep-alive';
  }
  return headers;
};

/**
 * Chatbot trả 401 vì token (hỏng, hết hạn, sai chữ ký) hay vì chức năng cần khách hàng đăng nhập.
 * Chỉ trường hợp đầu mới phải bỏ token đang lưu; khách vãng lai mở trang trí nhớ, lịch hẹn nhận 401 LOGIN_REQUIRED
 * với token vẫn còn tốt, bỏ token lúc đó chỉ khiến BFF xin authorizer ký lại vô ích.
 */
export const isTokenRejection = (status: number, body: string): boolean => {
  if (status !== 401) return false;
  try {
    return (JSON.parse(body) as { code?: unknown })?.code !== 'LOGIN_REQUIRED';
  } catch {
    return true;
  }
};

/** Nhóm đường nhận ảnh dạng base64 trong thân JSON; thân có thể tới khoảng 24 MB. */
const IMAGE_ROUTE_GROUPS = ['skin', 'vision'];

export const bodyLimitOf = (segments: string[], limits: { maxBodyBytes: number; maxImageBodyBytes: number }): number =>
  IMAGE_ROUTE_GROUPS.includes(segments[0]) ? limits.maxImageBodyBytes : limits.maxBodyBytes;

const GUEST_ID = /^[A-Za-z0-9_-]{16,64}$/;

/** Mã phiên khách vãng lai: 128 bit ngẫu nhiên, không đoán được nên không ai mạo danh được khách khác. */
export const newGuestId = (): string => randomBytes(16).toString('hex');

/** Giá trị cookie do trình duyệt gửi lên có đúng dạng mã phiên do BFF sinh không. */
export const isValidGuestId = (value: unknown): value is string => typeof value === 'string' && GUEST_ID.test(value);
