import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { SettingsGetTcpRequest, ShopSettingsTcpResponse } from '@common/interfaces/tcp/settings';
import { rpcError } from '@common/utils/rpc.util';
import { BookingRules, bookingRulesOf } from '../../appointment/utils/booking-rules.util';
import { callRemote, errorCodeOf } from '../utils/remote-call.util';

/** Thời gian giữ bản cài đặt đọc được: admin đổi giờ nhận lịch thì tối đa 60 giây sau booking mới thấy. */
export const SETTINGS_CACHE_TTL_MS = 60_000;

/**
 * Quy tắc đặt lịch đọc từ cài đặt cửa hàng của catalog qua TCP (`catalog.settings.get`), cùng cách với order:
 * - Giữ bản đọc được 60 giây.
 * - Catalog lỗi mà đã có bản đọc trước đó: dùng bản đó (dù đã quá 60 giây).
 * - Catalog lỗi và chưa từng đọc được: SETTINGS_UNAVAILABLE 503. Booking KHÔNG giữ giờ mở cửa hay số phòng tư vấn dự
 *   phòng nào: đoán sai thì nhận lịch vào giờ cửa hàng không làm việc.
 */
@Injectable()
export class SettingsGateway {
  private readonly logger = new Logger(SettingsGateway.name);
  private readonly timeoutMs: number;
  private cached: { value: BookingRules; fetchedAt: number } | null = null;
  /** Lời gọi đang chạy: nhiều yêu cầu cùng lúc khi cache hết hạn chỉ gọi catalog một lần. */
  private pending: Promise<BookingRules> | null = null;

  constructor(
    @Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly client: TcpClient,
    configService: ConfigService,
  ) {
    this.timeoutMs = configService.get<number>('BOOKING_CONFIG.REMOTE_TIMEOUT_MS') ?? 5_000;
  }

  /** Quy tắc hiện hành; chưa từng đọc được thì ném SETTINGS_UNAVAILABLE 503. */
  async get(processId?: string): Promise<BookingRules> {
    if (this.cached && Date.now() - this.cached.fetchedAt < SETTINGS_CACHE_TTL_MS) return this.cached.value;
    if (!this.pending) {
      this.pending = this.fetch(processId).finally(() => {
        this.pending = null;
      });
    }
    return this.pending;
  }

  /** Như get() nhưng trả null thay vì ném lỗi: dùng cho thao tác chỉ xem (danh sách lịch vẫn xem được khi catalog tắt). */
  async getOrNull(processId?: string): Promise<BookingRules | null> {
    try {
      return await this.get(processId);
    } catch {
      return null;
    }
  }

  private async fetch(processId?: string): Promise<BookingRules> {
    try {
      const settings = await callRemote<ShopSettingsTcpResponse, SettingsGetTcpRequest>(
        this.client,
        TCP_REQUEST_MESSAGE.SETTINGS.GET,
        {},
        { service: 'catalog', timeoutMs: this.timeoutMs, processId },
      );
      const rules = bookingRulesOf(settings);
      if (!rules) throw new Error('catalog trả cài đặt lịch hẹn thiếu hoặc sai trường');
      this.cached = { value: rules, fetchedAt: Date.now() };
      return rules;
    } catch (error) {
      const reason = errorCodeOf(error) ?? (error as Error)?.message ?? String(error);
      if (this.cached) {
        this.logger.warn(`Không đọc được cài đặt từ catalog (${reason}); dùng bản đọc lúc ${this.isoOf(this.cached)}`);
        return this.cached.value;
      }
      this.logger.error(`Không đọc được cài đặt từ catalog và chưa có bản nào: ${reason}`);
      throw rpcError(ERROR_CODE.SETTINGS_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, { service: 'catalog' });
    }
  }

  private isoOf(cached: { fetchedAt: number }): string {
    return new Date(cached.fetchedAt).toISOString();
  }
}
