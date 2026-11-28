import type { NextFunction, Request, Response } from 'express';

/** Thuộc tính trên request giữ Content-Type gốc của khách cho AiProxyService. */
export const AI_ORIGINAL_CONTENT_TYPE = Symbol('aiOriginalContentType');

export type AiRequest = Request & { [AI_ORIGINAL_CONTENT_TYPE]?: string; rawBody?: Buffer };

/**
 * Gắn trong main.ts TRƯỚC khi Nest đăng ký body parser, chỉ cho tiền tố `/<prefix>/ai`:
 *   app.use(`/${globalPrefix}/ai`, aiBodyPassthrough);
 *
 * Việc cần làm: để thân request của nhóm /ai đi thẳng sang chatbot dưới dạng luồng, không bị parser JSON toàn cục
 * đọc vào bộ nhớ (ảnh phân tích da tới khoảng 24 MB, trong khi giới hạn mặc định của parser là 100 KB, và
 * LoggerMiddleware in nguyên thân đã parse vào log).
 *
 * Cách làm: parser của Express chỉ đọc thân khi Content-Type khớp loại nó nhận (tuỳ chọn `type` của body-parser).
 * Cất Content-Type sang một thuộc tính riêng rồi bỏ header, parser sẽ bỏ qua và luồng còn nguyên.
 * Các đường khác (kể cả webhook SePay cần rawBody) không đi qua middleware này nên không đổi gì.
 */
export function aiBodyPassthrough(request: Request, _response: Response, next: NextFunction): void {
  const contentType = request.headers['content-type'];
  if (contentType) {
    (request as AiRequest)[AI_ORIGINAL_CONTENT_TYPE] = contentType;
    delete request.headers['content-type'];
  }
  next();
}
