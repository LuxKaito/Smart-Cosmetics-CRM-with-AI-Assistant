import { Controller, Get, Inject, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { map } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { PublicShopInfoDto, ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { SettingsGetTcpRequest, ShopSettingsTcpResponse } from '@common/interfaces/tcp/settings';

/**
 * Phần công khai của cài đặt: bỏ `payment.holdMinutes`, `loyalty`, `inventory`, `updatedAt`, `updatedBy`;
 * `booking.services` chỉ giữ dịch vụ đang nhận lịch (`active`). Chọn từng nhóm, từng trường để trường mới không tự lộ
 * ra ngoài.
 */
export const toPublicShopInfo = (settings: ShopSettingsDto): PublicShopInfoDto => ({
  shop: settings.shop,
  shipping: settings.shipping,
  booking: {
    ...settings.booking,
    services: (settings.booking?.services ?? []).filter((service) => service.active),
  },
  payment: { methods: { cod: settings.payment.methods.cod, sepay: settings.payment.methods.sepay } },
});

/** Thông tin cửa hàng cho frontend và chatbot: tên, địa chỉ, hotline, phí giao hàng, giờ nhận lịch tư vấn. */
@ApiTags('Shop')
@Controller('shop')
export class ShopController {
  constructor(@Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient) {}

  @Get()
  @ApiOperation({
    summary: 'Thông tin cửa hàng, phí giao hàng, giờ nhận lịch tư vấn (không cần đăng nhập; cache công khai 60 giây)',
  })
  @ApiOkResponse({ type: PublicShopInfoDto })
  getShop(@Res({ passthrough: true }) response: Response, @ProcessId() processId: string) {
    return this.catalogClient
      .send<ShopSettingsTcpResponse, SettingsGetTcpRequest>(TCP_REQUEST_MESSAGE.SETTINGS.GET, {
        data: {},
        processId,
      })
      .pipe(
        map(({ data }) => {
          // Đặt header ở đây chứ không dùng @Header(): @Header() gắn cả vào phản hồi lỗi, trình duyệt sẽ giữ lỗi 60 giây.
          response.set('Cache-Control', 'public, max-age=60');
          return new ResponseDto<PublicShopInfoDto>({ data: toPublicShopInfo(data as ShopSettingsDto) });
        }),
      );
  }
}
