import { StringDecoder } from 'string_decoder';
import { Transform, TransformCallback } from 'stream';

/** Ranh giới giữa hai khung SSE: một dòng trống (chấp nhận cả \n và \r\n, theo đặc tả EventSource). */
const FRAME_END = /\r\n\r\n|\n\n|\r\r/;

/**
 * Xoá vài trường khỏi dữ liệu JSON của một loại sự kiện SSE, các khung khác chuyển nguyên văn.
 * Dùng để khách hàng không nhận số liệu nội bộ của chatbot (token, chi phí, mã theo dõi) trong sự kiện `final`.
 * Khung hỏng (không phải JSON) cũng chuyển nguyên văn để không làm hỏng câu trả lời.
 */
export function stripSseFields(frame: string, event: string, fields: readonly string[]): string {
  const lines = frame.split(/\r\n|\n|\r/);
  if (!lines.some((line) => line.startsWith('event:') && line.slice('event:'.length).trim() === event)) return frame;
  const dataLines = lines.filter((line) => line.startsWith('data:'));
  if (!dataLines.length) return frame;
  let payload: unknown;
  try {
    payload = JSON.parse(dataLines.map((line) => line.replace(/^data:\s?/, '')).join('\n'));
  } catch {
    return frame;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return frame;
  const record = payload as Record<string, unknown>;
  if (!fields.some((field) => field in record)) return frame;
  for (const field of fields) delete record[field];
  const newline = frame.includes('\r\n') ? '\r\n' : '\n';
  const kept = lines.filter((line) => !line.startsWith('data:'));
  return [...kept, `data: ${JSON.stringify(record)}`].join(newline);
}

/**
 * Transform đọc luồng SSE, gom đủ từng khung rồi mới xử lý (một khung có thể bị cắt giữa hai gói TCP, kể cả giữa
 * một ký tự tiếng Việt nhiều byte: StringDecoder giữ lại byte dở). Khung được đẩy ra ngay khi đủ, không chờ hết luồng.
 */
export function createSseFieldFilter(event: string, fields: readonly string[]): Transform {
  const decoder = new StringDecoder('utf8');
  let pending = '';

  const drain = (push: (chunk: string) => void) => {
    let match = FRAME_END.exec(pending);
    while (match) {
      const end = match.index + match[0].length;
      push(stripSseFields(pending.slice(0, match.index), event, fields) + match[0]);
      pending = pending.slice(end);
      match = FRAME_END.exec(pending);
    }
  };

  return new Transform({
    transform(chunk: Buffer | string, _encoding: BufferEncoding, callback: TransformCallback) {
      pending += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      drain((text) => this.push(Buffer.from(text, 'utf8')));
      callback();
    },
    flush(callback: TransformCallback) {
      pending += decoder.end();
      drain((text) => this.push(Buffer.from(text, 'utf8')));
      // Phần dư không kết thúc bằng dòng trống (luồng bị cắt): chuyển nguyên văn.
      if (pending) this.push(Buffer.from(pending, 'utf8'));
      pending = '';
      callback();
    },
  });
}
