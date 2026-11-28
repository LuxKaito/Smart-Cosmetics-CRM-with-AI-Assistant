import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Transport } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import { SettingsUpdateTcpRequest, ShopSettingsTcpResponse } from '@common/interfaces/tcp/settings';
import { SettingsService } from '../services/settings.service';

/**
 * Thông điệp TCP của cài đặt cửa hàng. BFF, order, mail đọc; chỉ BFF gửi lệnh sửa, sau khi đã kiểm quyền
 * `settings.manage`.
 */
@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.SETTINGS.GET, Transport.TCP)
  async getSettings(): Promise<Response<ShopSettingsTcpResponse>> {
    return Response.success(await this.settingsService.getSettings());
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.SETTINGS.UPDATE, Transport.TCP)
  async updateSettings(@RequestParams() request: SettingsUpdateTcpRequest): Promise<Response<ShopSettingsTcpResponse>> {
    return Response.success(await this.settingsService.updateSettings(request));
  }
}
