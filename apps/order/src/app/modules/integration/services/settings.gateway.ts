import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { SettingsGetTcpRequest, ShopSettingsTcpResponse } from '@common/interfaces/tcp/settings';
import { rpcError } from '@common/utils/rpc.util';
import { callRemote, errorCodeOf } from '../utils/remote-call.util';

/** Thời gian giữ bản cài đặt đọc được: admin đổi phí giao hàng thì tối đa 60 giây sau checkout mới thấy. */
export const SETTINGS_CACHE_TTL_MS = 60_000;

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isDayRange = (value: { min?: unknown; max?: unknown } | null | undefined): boolean =>
  !!value && isNumber(value.min) && isNumber(value.max);

/**
 * Đủ các giá trị order dùng tới (phí giao, tỉnh nội thành, số ngày giao, thời gian giữ đơn, phương thức thanh toán);
 * thiếu thì coi như không đọc được, không đoán.
 */
const isUsable = (settings: ShopSettingsTcpResponse | null | undefined): settings is ShopSettingsTcpResponse =>
  !!settings &&
  isNumber(settings.shipping?.innerHcmFee) &&
  isNumber(settings.shipping?.nationwideFee) &&
  isNumber(settings.shipping?.freeShippingThreshold) &&
  Array.isArray(settings.shipping?.innerProvinces) &&
  isDayRange(settings.shipping?.innerDays) &&
  isDayRange(settings.shipping?.nationwideDays) &&
  isNumber(settings.payment?.holdMinutes) &&
  typeof settings.payment?.methods?.cod === 'boolean' &&
  typeof settings.payment?.methods?.sepay === 'boolean' &&
  typeof settings.shop?.name === 'string';

/**
 * Cài đặt cửa hàng đọc từ catalog qua TCP (phí giao hàng, thời gian giữ đơn, thông tin in trên hoá đơn).
 * - Giữ bản đọc được 60 giây.
 * - Catalog lỗi mà đã có bản đọc trước đó: dùng bản đó (dù đã quá 60 giây).
 * - Catalog lỗi và chưa từng đọc được: SETTINGS_UNAVAILABLE 503. Order KHÔNG giữ số dự phòng nào: giá trị khởi tạo
 *   chỉ nằm ở catalog, đoán sai phí giao hàng nguy hiểm hơn là báo khách thử lại.
 */
@Injectable()
export class SettingsGateway {
  private readonly logger = new Logger(SettingsGateway.name);
  private readonly timeoutMs: number;
  private cached: { value: ShopSettingsTcpResponse; fetchedAt: number } | null = null;
  /** Lời gọi đang chạy: nhiều checkout cùng lúc khi cache hết hạn chỉ gọi catalog một lần. */
  private pending: Promise<ShopSettingsTcpResponse> | null = null;

  constructor(
    @Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly client: TcpClient,
    configService: ConfigService,
  ) {
    this.timeoutMs = configService.get<number>('ORDER_CONFIG.REMOTE_TIMEOUT_MS') ?? 5_000;
  }

  async get(processId?: string): Promise<ShopSettingsTcpResponse> {
    if (this.cached && Date.now() - this.cached.fetchedAt < SETTINGS_CACHE_TTL_MS) return this.cached.value;
    if (!this.pending) {
      this.pending = this.fetch(processId).finally(() => {
        this.pending = null;
      });
    }
    return this.pending;
  }

  private async fetch(processId?: string): Promise<ShopSettingsTcpResponse> {
    try {
      const settings = await callRemote<ShopSettingsTcpResponse, SettingsGetTcpRequest>(
        this.client,
        TCP_REQUEST_MESSAGE.SETTINGS.GET,
        {},
        { service: 'catalog', timeoutMs: this.timeoutMs, processId },
      );
      if (!isUsable(settings)) throw new Error('catalog trả cài đặt thiếu trường');
      this.cached = { value: settings, fetchedAt: Date.now() };
      return settings;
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
