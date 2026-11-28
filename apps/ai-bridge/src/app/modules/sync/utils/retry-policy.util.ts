// Quy tắc thử lại của ai-bridge (Task 3.1): sự kiện ghi sang chatbot lỗi không bao giờ bị bỏ.
// - Lỗi tạm thời: thử ngắn trong hàm xử lý, còn lỗi thì sang `ai-bridge.retry` và ghi lại sau 1, 5, 15, 60 phút...
// - Lỗi dữ liệu (vi phạm ràng buộc, dữ liệu sai kiểu, sự kiện không đọc được): thử lại cũng vô ích, sang thẳng `ai-bridge.dead`.
// - Quá 24 giờ kể từ lần lỗi đầu: sang `ai-bridge.dead`, ghi log lỗi; phát lại bằng `nx run ai-bridge:replay-dead`.

/** Lỗi do dữ liệu của sự kiện (không phải do chatbot đang hỏng): thử lại không bao giờ thành công. */
export class SyncDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncDataError';
  }
}

/**
 * Phân loại lỗi khi ghi sang chatbot. Chỉ những lỗi CHẮC CHẮN do dữ liệu mới là 'data':
 * SQLSTATE lớp 22 (dữ liệu sai: quá dài, sai kiểu, ngoài khoảng) và lớp 23 (vi phạm ràng buộc), hoặc SyncDataError.
 * Mọi lỗi khác, kể cả lỗi lạ (ENOTFOUND khi container database đang dừng, hết thời gian, mất quyền...), là 'transient':
 * coi nhầm lỗi tạm thời là lỗi dữ liệu thì sự kiện vào hàng chết ngay khi chatbot chỉ đang khởi động lại.
 */
export const classifyError = (error: unknown): 'transient' | 'data' => {
  if (error instanceof SyncDataError) return 'data';
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^2[23][0-9A-Z]{3}$/.test(code) ? 'data' : 'transient';
};

export const describeError = (error: unknown): string => {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  return ([code, message].filter(Boolean).join(' ') || String(error)).slice(0, 1000);
};

/** Nội dung sự kiện Kafka đã đọc được thành đối tượng JSON. Chuỗi, số, null (JSON hỏng, bên phát sai) là không đọc được. */
export const isEventObject = (payload: unknown): payload is Record<string, unknown> =>
  typeof payload === 'object' && payload !== null && !Array.isArray(payload) && !Buffer.isBuffer(payload);

/**
 * Phong bì của một sự kiện đang chờ ghi lại, nằm trong `ai-bridge.retry`. Mọi trạng thái nằm trong thông điệp
 * (không giữ trong bộ nhớ), nên dịch vụ khởi động lại giữa chừng vẫn tiếp tục đúng.
 */
export interface RetryEnvelope {
  /** Chủ đề gốc (user-registered, product-upserted...), quyết định cách ghi và nơi phát lại. */
  originalTopic: string;
  /** Khoá phân vùng của thông điệp gốc (mã KH, SP, DH). */
  key: string | null;
  /** Nội dung gốc của sự kiện. */
  payload: unknown;
  /** Số lượt đã thất bại; lượt trong hàm xử lý chính là 1. */
  attempt: number;
  /** ISO: lần thất bại đầu tiên, dùng để tính hạn 24 giờ. */
  firstFailedAt: string;
  /** ISO: chưa tới lúc này thì chưa ghi lại. */
  notBefore: string;
  lastError: string;
}

export type DeadReason = 'unparseable' | 'data-error' | 'expired' | 'unknown-topic';

/** Phong bì trong `ai-bridge.dead`: đủ để phát lại sự kiện gốc vào đúng chủ đề với đúng khoá. */
export interface DeadEnvelope {
  originalTopic: string;
  key: string | null;
  payload: unknown;
  attempt: number;
  firstFailedAt: string;
  lastError: string;
  reason: DeadReason;
  deadAt: string;
}

export interface RetryPolicy {
  /** Khoảng chờ trước lượt ghi lại thứ n (theo số lượt đã thất bại); hết danh sách thì dùng khoảng cuối. */
  delaysMs: number[];
  /** Tuổi tối đa tính từ lần lỗi đầu. */
  maxAgeMs: number;
}

export const retryDelayMs = (attempt: number, delaysMs: number[]): number =>
  delaysMs[Math.min(Math.max(attempt, 1), delaysMs.length) - 1] ?? 60_000;

/**
 * Phân vùng của `ai-bridge.retry` cho một phong bì: mỗi mức chờ một phân vùng (mức cuối gom các lượt còn lại).
 * Trong một phân vùng mọi thông điệp có cùng khoảng chờ nên notBefore tăng dần theo thứ tự ghi: consumer chỉ cần dừng
 * ở thông điệp đầu chưa tới hạn mà không chặn nhầm một thông điệp ngắn hạn đứng sau một thông điệp chờ 60 phút.
 */
export const retryPartition = (attempt: number, partitions: number): number =>
  Math.min(Math.max(attempt, 1), partitions) - 1;

export const firstRetry = (
  originalTopic: string,
  key: string | null,
  payload: unknown,
  error: string,
  policy: RetryPolicy,
  now = new Date(),
): RetryEnvelope => ({
  originalTopic,
  key,
  payload,
  attempt: 1,
  firstFailedAt: now.toISOString(),
  notBefore: new Date(now.getTime() + retryDelayMs(1, policy.delaysMs)).toISOString(),
  lastError: error,
});

export const toDead = (
  base: Pick<RetryEnvelope, 'originalTopic' | 'key' | 'payload' | 'attempt' | 'firstFailedAt'>,
  reason: DeadReason,
  error: string,
  now = new Date(),
): DeadEnvelope => ({
  originalTopic: base.originalTopic,
  key: base.key,
  payload: base.payload,
  attempt: base.attempt,
  firstFailedAt: base.firstFailedAt,
  lastError: error,
  reason,
  deadAt: now.toISOString(),
});

/** Lượt ghi lại vừa thất bại tạm thời: hẹn lượt sau, hoặc sang hàng chết nếu đã quá hạn tuổi. */
export const nextRetry = (
  envelope: RetryEnvelope,
  error: string,
  policy: RetryPolicy,
  now = new Date(),
): { kind: 'retry'; envelope: RetryEnvelope } | { kind: 'dead'; envelope: DeadEnvelope } => {
  const attempt = envelope.attempt + 1;
  const age = now.getTime() - new Date(envelope.firstFailedAt).getTime();
  if (!(age < policy.maxAgeMs))
    return { kind: 'dead', envelope: toDead({ ...envelope, attempt }, 'expired', error, now) };
  return {
    kind: 'retry',
    envelope: {
      ...envelope,
      attempt,
      lastError: error,
      notBefore: new Date(now.getTime() + retryDelayMs(attempt, policy.delaysMs)).toISOString(),
    },
  };
};

/** Còn bao nhiêu mili giây nữa mới tới hạn ghi lại (≤ 0: đã tới hạn). */
export const msUntilDue = (envelope: RetryEnvelope, now = new Date()): number =>
  new Date(envelope.notBefore).getTime() - now.getTime();

const isIsoDate = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(new Date(value).getTime());

/** Đọc phong bì từ giá trị thô của thông điệp; null nếu hỏng (thông điệp đó sang hàng chết). */
export const parseRetryEnvelope = (raw: Buffer | string | null | undefined): RetryEnvelope | null => {
  if (raw === null || raw === undefined) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw.toString());
  } catch {
    return null;
  }
  const candidate = value as Partial<RetryEnvelope>;
  if (!isEventObject(value) || typeof candidate.originalTopic !== 'string' || !candidate.originalTopic) return null;
  if (!Number.isInteger(candidate.attempt) || !isIsoDate(candidate.firstFailedAt) || !isIsoDate(candidate.notBefore))
    return null;
  return {
    originalTopic: candidate.originalTopic,
    key: typeof candidate.key === 'string' ? candidate.key : null,
    payload: candidate.payload,
    attempt: candidate.attempt as number,
    firstFailedAt: candidate.firstFailedAt,
    notBefore: candidate.notBefore,
    lastError: String(candidate.lastError ?? ''),
  };
};

/** Đọc phong bì của hàng chết (lệnh replay-dead); null nếu không đủ thông tin để phát lại. */
export const parseDeadEnvelope = (raw: Buffer | string | null | undefined): DeadEnvelope | null => {
  if (raw === null || raw === undefined) return null;
  try {
    const value = JSON.parse(raw.toString()) as Partial<DeadEnvelope>;
    if (!isEventObject(value) || typeof value.originalTopic !== 'string' || !value.originalTopic) return null;
    return value as DeadEnvelope;
  } catch {
    return null;
  }
};

/**
 * Giá trị thông điệp khi phát lại sự kiện gốc: cùng cách ClientKafka của Nest tuần tự hoá (JSON), để bên nghe đọc như
 * sự kiện thường. Nội dung vốn là chuỗi (sự kiện gốc không đọc được) thì giữ nguyên chuỗi.
 */
export const originalValueOf = (payload: unknown): string =>
  typeof payload === 'string' ? payload : JSON.stringify(payload ?? null);
