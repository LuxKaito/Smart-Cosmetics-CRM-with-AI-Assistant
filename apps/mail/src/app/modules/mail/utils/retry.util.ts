export interface RetryOptions {
  /** Tổng số lần chạy, tính cả lần đầu. */
  attempts: number;
  /** Khoảng nghỉ trước lần thử thứ hai; các lần sau nhân lên theo số lần đã thất bại. */
  delayMs: number;
  sleep?: (ms: number) => Promise<unknown>;
  onFailure?: (error: unknown, attempt: number) => void;
}

const defaultSleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Chạy lại một việc có giới hạn số lần. Hết số lần thì ném lỗi cuối cùng để nơi gọi ghi log và đi tiếp,
 * không bao giờ thử vô hạn (consumer Kafka đang chờ hàm xử lý trả về).
 */
export const retry = async <T>(task: (attempt: number) => Promise<T>, options: RetryOptions): Promise<T> => {
  const attempts = Math.max(1, options.attempts);
  const sleep = options.sleep ?? defaultSleep;
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await task(attempt);
    } catch (error) {
      lastError = error;
      options.onFailure?.(error, attempt);
      if (attempt < attempts) await sleep(options.delayMs * attempt);
    }
  }
  throw lastError;
};
