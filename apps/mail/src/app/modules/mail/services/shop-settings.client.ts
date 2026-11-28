import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom, timeout } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { SettingsGetTcpRequest, ShopSettingsTcpResponse } from '@common/interfaces/tcp/settings';

/** Thời gian dùng lại một bản cài đặt đã đọc trước khi hỏi lại catalog. */
export const SHOP_SETTINGS_CACHE_MS = 60_000;

/**
 * Đọc cài đặt cửa hàng (tên, địa chỉ, hotline, email, link bản đồ, website) từ catalog qua TCP (`catalog.settings.get`).
 * - Giữ bản đọc được 60 giây.
 * - Catalog lỗi hoặc không trả lời: dùng bản đọc được gần nhất và chờ thêm một chu kỳ cache mới hỏi lại, để catalog
 *   đang sập không làm thư nào cũng phải chờ hết thời hạn.
 * - Chưa từng đọc được: trả null (thư vẫn gửi, chỉ in tên mặc định), không ghi nhớ lỗi: thư sau hỏi lại.
 * KHÔNG BAO GIỜ ném lỗi: nơi gọi là hàm xử lý sự kiện Kafka.
 */
@Injectable()
export class ShopSettingsClient {
  private readonly logger = new Logger(ShopSettingsClient.name);
  private readonly timeoutMs: number;
  /** readAt: lúc đọc được bản này; checkedAt: lần hỏi catalog gần nhất (kể cả lần lỗi). */
  private cached: { value: ShopSettingsTcpResponse; readAt: number; checkedAt: number } | null = null;
  /** Lần đọc đang chạy: nhiều thư tới cùng lúc chỉ gửi một yêu cầu tới catalog. */
  private loading: Promise<ShopSettingsTcpResponse | null> | null = null;

  constructor(
    @Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalog: TcpClient,
    configService: ConfigService,
  ) {
    this.timeoutMs = configService.get<number>('MAIL_CONFIG.SETTINGS_TIMEOUT_MS') ?? 3000;
  }

  async get(): Promise<ShopSettingsTcpResponse | null> {
    if (this.cached && Date.now() - this.cached.checkedAt < SHOP_SETTINGS_CACHE_MS) return this.cached.value;
    if (!this.loading) {
      this.loading = this.load().finally(() => {
        this.loading = null;
      });
    }
    return this.loading;
  }

  private async load(): Promise<ShopSettingsTcpResponse | null> {
    try {
      const response = await firstValueFrom(
        this.catalog
          .send<ShopSettingsTcpResponse, SettingsGetTcpRequest>(TCP_REQUEST_MESSAGE.SETTINGS.GET, { data: {} })
          .pipe(timeout(this.timeoutMs)),
      );
      const value = response?.data;
      if (!value?.shop) throw new Error('catalog trả về cài đặt rỗng');
      const now = Date.now();
      this.cached = { value, readAt: now, checkedAt: now };
      return value;
    } catch (error) {
      const reason = (error as { message?: string })?.message || String(error);
      if (this.cached) {
        const readAt = new Date(this.cached.readAt).toISOString();
        this.logger.warn(`Không đọc được cài đặt cửa hàng, dùng bản đọc lúc ${readAt}: ${reason}`);
        this.cached = { ...this.cached, checkedAt: Date.now() };
        return this.cached.value;
      }
      this.logger.warn(`Không đọc được cài đặt cửa hàng, thư chỉ in tên người gửi mặc định: ${reason}`);
      return null;
    }
  }
}
