import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { createClient } from '@keyv/redis';
import { REDIS_NAMESPACE, redisConfig, RedisConfiguration } from '@common/configuration/redis.config';
import { MailRetryEntry, MailRetryStore } from './mail-retry.store';
import { redactSecretLinks } from '../utils/mail-retry.util';

/** ZSET: thành viên = id thư, điểm = thời điểm tới hạn (ms). */
const QUEUE_KEY = `${REDIS_NAMESPACE}:mail:retry:queue`;
/** Bản ghi của từng thư (JSON). */
const ENTRY_PREFIX = `${REDIS_NAMESPACE}:mail:retry:entry:`;
/** HASH id → JSON: thư hết số lần thử, giữ lại để người vận hành xem và gửi bù. */
const DEAD_KEY = `${REDIS_NAMESPACE}:mail:retry:dead`;

// Mỗi thao tác là MỘT đoạn Lua cố định (EVAL của Redis), nên các bước đi cùng nhau không bị lượt chạy khác chen giữa.
// Dữ liệu đi qua KEYS / ARGV, không ghép vào mã Lua.
const ENQUEUE = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
redis.call('SET', KEYS[2], ARGV[2])
redis.call('ZADD', KEYS[1], ARGV[3], ARGV[1])
return 1`;
const RESCHEDULE = `
redis.call('SET', KEYS[2], ARGV[2])
redis.call('ZADD', KEYS[1], ARGV[3], ARGV[1])
return 1`;
// Lấy thư tới hạn và dời hạn sang lúc hết thuê trong cùng một lệnh. Thư mất bản ghi (lỗi cũ) thì bỏ khỏi hàng đợi.
const CLAIM = `
local ids = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[3]))
local out = {}
for _, id in ipairs(ids) do
  local value = redis.call('GET', ARGV[4] .. id)
  if value then
    redis.call('ZADD', KEYS[1], ARGV[2], id)
    table.insert(out, value)
  else
    redis.call('ZREM', KEYS[1], id)
  end
end
return out`;
const COMPLETE = `
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('DEL', KEYS[2])
return 1`;
const MARK_DEAD = `
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('DEL', KEYS[2])
redis.call('HSET', KEYS[3], ARGV[1], ARGV[2])
return 1`;

/**
 * Hàng đợi gửi lại thư trong Redis (cùng Redis với bộ chống trùng). Chọn Redis vì dịch vụ mail không có database, Redis
 * đã có sẵn và bền qua lần khởi động lại (AOF/RDB của container), còn ZSET theo thời điểm cho đúng kiểu "hẹn giờ gửi
 * lại" mà Kafka không có (một topic gửi lại phải tự chờ, chặn phân vùng). Kết nối riêng bằng `createClient` của
 * @keyv/redis (gói đã dùng cho bộ đệm), không thêm phụ thuộc mới.
 */
@Injectable()
export class RedisMailRetryStore extends MailRetryStore implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisMailRetryStore.name);
  private readonly client: ReturnType<typeof createClient>;

  constructor(@Inject(redisConfig.KEY) config: ConfigType<typeof redisConfig>) {
    super();
    // disableOfflineQueue: mất kết nối thì lệnh lỗi ngay (nơi gọi ghi log) thay vì treo chờ, chặn consumer Kafka.
    this.client = createClient({ url: RedisConfiguration.url(config), disableOfflineQueue: true });
    this.client.on('error', (error: Error) => this.logger.warn(`Redis (hàng đợi gửi lại thư): ${error?.message}`));
  }

  /**
   * Không chờ kết nối: Redis chưa lên thì `connect()` có thể treo trong lúc node-redis thử lại, và dịch vụ mail phải khởi
   * động được như trước (gửi thư không cần Redis). Trong lúc chưa nối, thư gửi hỏng chỉ được ghi log (mail_lost).
   */
  onModuleInit(): void {
    this.client.connect().catch((error: unknown) => {
      this.logger.error(`Chưa nối được Redis cho hàng đợi gửi lại thư: ${(error as Error)?.message}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.isOpen) await this.client.close();
  }

  private run(script: string, keys: string[], args: Array<string | number>): Promise<unknown> {
    return this.client.eval(script, { keys, arguments: args.map(String) });
  }

  async enqueue(entry: MailRetryEntry, dueAt: number): Promise<boolean> {
    const added = await this.run(
      ENQUEUE,
      [QUEUE_KEY, ENTRY_PREFIX + entry.id],
      [entry.id, JSON.stringify(entry), dueAt],
    );
    return Number(added) === 1;
  }

  async reschedule(entry: MailRetryEntry, dueAt: number): Promise<void> {
    await this.run(RESCHEDULE, [QUEUE_KEY, ENTRY_PREFIX + entry.id], [entry.id, JSON.stringify(entry), dueAt]);
  }

  async claimDue(now: number, leaseMs: number, limit: number): Promise<MailRetryEntry[]> {
    const values = (await this.run(CLAIM, [QUEUE_KEY], [now, now + leaseMs, limit, ENTRY_PREFIX])) as string[] | null;
    return (values ?? []).flatMap((value) => {
      try {
        return [JSON.parse(value) as MailRetryEntry];
      } catch {
        return [];
      }
    });
  }

  async complete(id: string): Promise<void> {
    await this.run(COMPLETE, [QUEUE_KEY, ENTRY_PREFIX + id], [id]);
  }

  async markDead(entry: MailRetryEntry): Promise<void> {
    // Danh sách thư không gửi được giữ lâu dài: không bao giờ lưu liên kết có mã bí mật (xác thực, đặt lại mật khẩu).
    const dead = JSON.stringify({ ...redactSecretLinks(entry), deadAt: new Date().toISOString() });
    await this.run(MARK_DEAD, [QUEUE_KEY, ENTRY_PREFIX + entry.id, DEAD_KEY], [entry.id, dead]);
  }
}
