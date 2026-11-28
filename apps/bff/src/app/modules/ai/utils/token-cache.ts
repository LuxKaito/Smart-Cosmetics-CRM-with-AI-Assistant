export interface TokenCacheOptions {
  /** Khoảng dự phòng trước lúc hết hạn: token còn ít hơn chừng này thì coi như đã hết hạn. */
  marginMs: number;
  /** Số danh tính tối đa giữ trong bộ nhớ. */
  maxEntries: number;
  now?: () => number;
}

/**
 * Bộ đệm token chatbot trong bộ nhớ của một tiến trình BFF: danh tính -> token còn hạn.
 * Mất bộ đệm (khởi động lại, nhiều bản BFF) chỉ khiến BFF xin authorizer ký lại, không sai nghiệp vụ.
 */
export class TokenCache {
  private readonly entries = new Map<string, { token: string; expiresAt: number }>();
  private readonly now: () => number;

  constructor(private readonly options: TokenCacheOptions) {
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.entries.size;
  }

  get(identity: string): string | undefined {
    const entry = this.entries.get(identity);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(identity);
      return undefined;
    }
    return entry.token;
  }

  /** @param expiresInSeconds số giây còn hiệu lực do authorizer trả về */
  set(identity: string, token: string, expiresInSeconds: number): void {
    const expiresAt = this.now() + expiresInSeconds * 1000 - this.options.marginMs;
    this.entries.delete(identity);
    if (expiresAt <= this.now()) return;
    if (this.entries.size >= this.options.maxEntries) this.evict();
    this.entries.set(identity, { token, expiresAt });
  }

  delete(identity: string): void {
    this.entries.delete(identity);
  }

  /** Dọn mục đã hết hạn; nếu vẫn đầy thì bỏ mục được lưu sớm nhất (Map giữ thứ tự chèn). */
  private evict(): void {
    const now = this.now();
    for (const [identity, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(identity);
    }
    while (this.entries.size >= this.options.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
