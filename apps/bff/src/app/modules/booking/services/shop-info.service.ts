import { Inject, Injectable, Logger } from '@nestjs/common';
import { catchError, firstValueFrom, map, of, timeout } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { SettingsGetTcpRequest, ShopSettingsTcpResponse } from '@common/interfaces/tcp/settings';
import { LegacyShop } from '../utils/legacy-appointment.util';

/** Thời hạn chờ catalog trả cài đặt; phần cửa hàng chỉ để in địa điểm nên không chờ lâu. */
export const SHOP_INFO_TIMEOUT_MS = 3_000;

/**
 * Tên, địa chỉ, link bản đồ của cửa hàng (cài đặt của catalog, `catalog.settings.get`), để in địa điểm trên lịch hẹn
 * dạng cũ của `/ai/appointments`. Catalog không trả lời thì trả null: lịch hẹn vẫn hiện, chỉ thiếu địa điểm, không
 * in địa chỉ đoán.
 */
@Injectable()
export class ShopInfoService {
  private readonly logger = new Logger(ShopInfoService.name);

  constructor(@Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient) {}

  get(processId?: string): Promise<LegacyShop> {
    return firstValueFrom(
      this.catalogClient
        .send<ShopSettingsTcpResponse, SettingsGetTcpRequest>(TCP_REQUEST_MESSAGE.SETTINGS.GET, { data: {}, processId })
        .pipe(
          timeout(SHOP_INFO_TIMEOUT_MS),
          map(({ data }): LegacyShop => {
            const shop = data?.shop;
            if (!shop?.name) return null;
            return { name: shop.name, address: shop.address ?? '', mapsUrl: shop.mapsUrl ?? '' };
          }),
          catchError((error: unknown) => {
            this.logger.warn(
              `Không đọc được thông tin cửa hàng: ${(error as Error)?.message ?? JSON.stringify(error)}`,
            );
            return of(null);
          }),
        ),
    );
  }
}
