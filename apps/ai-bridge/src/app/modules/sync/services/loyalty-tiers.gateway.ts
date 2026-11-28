import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom, timeout } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { SettingsGetTcpRequest, ShopSettingsTcpResponse } from '@common/interfaces/tcp/settings';
import { LoyaltyTier } from '../utils/chatbot-mapping.util';

/** Thời gian giữ bản hạng thành viên đọc được: admin đổi ngưỡng thì tối đa 5 phút sau ai-bridge mới tính theo. */
export const LOYALTY_CACHE_TTL_MS = 5 * 60_000;

/** Hạng hợp lệ của cài đặt: có tên, mức chi là số không âm; thiếu hoặc sai thì coi như không đọc được. */
const tiersOf = (settings: ShopSettingsTcpResponse | null | undefined): LoyaltyTier[] | null => {
  const raw = settings?.loyalty?.tiers;
  if (!Array.isArray(raw)) return null;
  const tiers = raw
    .filter((tier) => typeof tier?.name === 'string' && tier.name.trim() && Number.isFinite(tier.minSpent))
    .map((tier) => ({ name: tier.name.trim(), minSpent: Math.max(0, tier.minSpent) }));
  return tiers.length > 0 ? tiers : null;
};

/**
 * Hạng thành viên (`loyalty.tiers`) đọc từ cài đặt cửa hàng của catalog qua TCP (`catalog.settings.get`), cùng cách với
 * settings gateway của order / booking:
 * - giữ bản đọc được 5 phút;
 * - catalog lỗi mà đã có bản đọc trước đó: dùng bản đó (dù đã quá 5 phút);
 * - catalog lỗi và chưa từng đọc được: null, nơi gọi ghi hạng null. ai-bridge KHÔNG giữ ngưỡng dự phòng nào.
 * Không bao giờ ném lỗi: ghi khách / đơn sang chatbot không được hỏng vì chưa đọc được hạng.
 */
@Injectable()
export class LoyaltyTiersGateway {
  private readonly logger = new Logger(LoyaltyTiersGateway.name);
  private readonly timeoutMs: number;
  private cached: { value: LoyaltyTier[]; fetchedAt: number } | null = null;
  /** Lời gọi đang chạy: nhiều sự kiện cùng lúc khi cache hết hạn chỉ gọi catalog một lần. */
  private pending: Promise<LoyaltyTier[] | null> | null = null;

  constructor(
    @Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalog: TcpClient,
    configService: ConfigService,
  ) {
    this.timeoutMs = configService.get<number>('BRIDGE_CONFIG.REMOTE_TIMEOUT_MS') ?? 10_000;
  }

  /** Hạng hiện hành; null khi chưa từng đọc được cài đặt. */
  async tiers(): Promise<LoyaltyTier[] | null> {
    if (this.cached && Date.now() - this.cached.fetchedAt < LOYALTY_CACHE_TTL_MS) return this.cached.value;
    if (!this.pending) {
      this.pending = this.fetch().finally(() => {
        this.pending = null;
      });
    }
    return this.pending;
  }

  private async fetch(): Promise<LoyaltyTier[] | null> {
    try {
      const response = await firstValueFrom(
        this.catalog
          .send<ShopSettingsTcpResponse, SettingsGetTcpRequest>(TCP_REQUEST_MESSAGE.SETTINGS.GET, { data: {} })
          .pipe(timeout(this.timeoutMs)),
      );
      const tiers = tiersOf(response?.data);
      if (!tiers) throw new Error('catalog trả cài đặt thiếu loyalty.tiers');
      this.cached = { value: tiers, fetchedAt: Date.now() };
      return tiers;
    } catch (error) {
      const reason = (error as Error)?.message ?? JSON.stringify(error);
      if (this.cached) {
        this.logger.warn(
          `Không đọc được hạng thành viên từ catalog (${reason}); dùng bản đọc lúc ${new Date(this.cached.fetchedAt).toISOString()}`,
        );
        return this.cached.value;
      }
      this.logger.error(`Không đọc được hạng thành viên từ catalog và chưa có bản nào (${reason}); hạng ghi là null`);
      return null;
    }
  }
}
