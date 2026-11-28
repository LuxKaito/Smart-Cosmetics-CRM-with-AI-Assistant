import { registerAs } from '@nestjs/config';

const numberOf = (key: string, fallback: number): number => Number(process.env[key]) || fallback;

/** Cấu hình riêng của module ai ở BFF (chuyển tiếp sang smart-cosmetics-chatbot). */
export const bffAiConfig = registerAs('bffAi', () => ({
  /** Địa chỉ gốc của chatbot, không kèm /api/v1. Trong mạng Docker chung là http://chatbot-api:8000. */
  chatbotUrl: (process.env['CHATBOT_URL'] || 'http://localhost:8001').replace(/\/+$/, ''),
  chatbotApiPrefix: process.env['CHATBOT_API_PREFIX'] || '/api/v1',
  /** Giới hạn thân request của các đường không nhận ảnh (hỏi đáp, quyết định, trí nhớ...). */
  maxBodyBytes: numberOf('AI_MAX_BODY_BYTES', 256 * 1024),
  /** Giới hạn thân request của /ai/skin/* và /ai/vision/*: 1–3 ảnh base64 kèm điểm mốc khuôn mặt, tới khoảng 24 MB. */
  maxImageBodyBytes: numberOf('AI_MAX_IMAGE_BODY_BYTES', 24 * 1024 * 1024),
  /**
   * Thời gian tối đa đường truyền tới chatbot được im lặng (ms). Chatbot gửi dòng giữ kết nối trong luồng SSE,
   * và một lượt phân tích da có thể mất vài chục giây, nên để rộng.
   */
  upstreamIdleTimeoutMs: numberOf('AI_UPSTREAM_IDLE_TIMEOUT_MS', 180_000),
  /** Token chatbot còn ít hơn chừng này thì xin authorizer ký token mới (giây). */
  tokenRefreshMarginSeconds: numberOf('AI_TOKEN_REFRESH_MARGIN_SECONDS', 60),
  /** Cookie httpOnly giữ mã phiên của khách vãng lai. */
  guestCookieName: process.env['AI_GUEST_COOKIE_NAME'] || 'ai_guest',
  guestCookieMaxAgeMs: numberOf('AI_GUEST_COOKIE_DAYS', 30) * 24 * 60 * 60 * 1000,
  cookieSecure: process.env['COOKIE_SECURE'] === 'true',
}));

export type BffAiConfig = ReturnType<typeof bffAiConfig>;
